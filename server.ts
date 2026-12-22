import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Runtime-generated HMAC secrets with optional env override (never hardcoded)
const OTP_SECRET = process.env.OTP_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');
const QR_SECRET = process.env.QR_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const VALID_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
type BloodGroup = (typeof VALID_BLOOD_GROUPS)[number];

// Exact clinical RBC compatibility: recipient -> compatible donor blood groups
const COMPATIBLE_DONORS: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
};

function isValidBloodGroup(value: unknown): value is BloodGroup {
  return typeof value === 'string' && (VALID_BLOOD_GROUPS as readonly string[]).includes(value);
}

function sanitizeDigits(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\D/g, '').slice(0, 15);
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

function hmacHex(secret: string, value: string): string {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function daysSinceIso(dateStr: unknown): number | null {
  if (typeof dateStr !== 'string' || !dateStr.trim()) return null;
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
}

// In-memory rate limiter for OTP & AI routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

// In-memory OTP store (hashed codes only, never plaintext)
interface OtpEntry {
  phoneDigits: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
}
const otpStore = new Map<string, OtpEntry>();

// Signed QR verification registry
interface SignedQrRecord {
  kind: 'donor' | 'donation';
  code: string;
  subjectId: string;
  bloodGroup: BloodGroup;
  label: string;
  issuedDate: string;
  signature: string;
  issuedAt: number;
}
const qrRegistry = new Map<string, SignedQrRecord>();

function signQrRecord(data: Omit<SignedQrRecord, 'signature' | 'issuedAt'>): SignedQrRecord {
  const issuedAt = Date.now();
  const canonical = `${data.kind}|${data.code}|${data.subjectId}|${data.bloodGroup}|${data.issuedDate}`;
  const signature = hmacHex(QR_SECRET, canonical).slice(0, 32).toUpperCase();
  const record: SignedQrRecord = { ...data, signature, issuedAt };
  qrRegistry.set(data.code.toUpperCase(), record);
  return record;
}

function verifyQrSignature(record: {
  kind: string;
  code: string;
  subjectId: string;
  bloodGroup: string;
  issuedDate: string;
  signature: string;
}): boolean {
  const canonical = `${record.kind}|${record.code}|${record.subjectId}|${record.bloodGroup}|${record.issuedDate}`;
  const expected = hmacHex(QR_SECRET, canonical).slice(0, 32).toUpperCase();
  return safeEqualHex(expected, record.signature.toUpperCase());
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

// Security headers (preserve iframe embedding in AI Studio preview)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'PulseLink', timestamp: new Date().toISOString() });
});

// Send mobile OTP
app.post('/api/otp/send', async (req: Request, res: Response) => {
  try {
    const rawPhone = req.body?.phone;
    const phoneDigits = sanitizeDigits(rawPhone);
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      res.status(400).json({ error: 'Enter a valid mobile number with country code (8 to 15 digits).' });
      return;
    }

    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`otp-ip:${clientIp}`, 12, 10 * 60_000) || !checkRateLimit(`otp-phone:${phoneDigits}`, 4, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes before retrying.' });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hmacHex(OTP_SECRET, `${phoneDigits}:${code}`);
    const expiresAt = Date.now() + 5 * 60_000;
    otpStore.set(phoneDigits, { phoneDigits, codeHash, expiresAt, attempts: 0 });

    const smsWebhook = process.env.SMS_WEBHOOK_URL?.trim();
    if (smsWebhook) {
      try {
        const parsed = new URL(smsWebhook);
        const host = parsed.hostname.toLowerCase();
        const isPrivateOrLocal =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host === '::1' ||
          host.startsWith('10.') ||
          host.startsWith('192.168.') ||
          host.startsWith('169.254.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
        if (parsed.protocol === 'https:' && !isPrivateOrLocal) {
          const smsRes = await fetch(parsed.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to: `+${phoneDigits}`,
              message: `Your PulseLink verification code is ${code}. Valid for 5 minutes.`,
            }),
          });
          if (!smsRes.ok) {
            res.status(502).json({ error: 'SMS gateway rejected delivery. Please check SMS_WEBHOOK_URL.' });
            return;
          }
          res.json({ sent: true, expiresInSeconds: 300, deliveryMode: 'sms' });
          return;
        }
      } catch (err) {
        console.error('SMS webhook delivery error:', err);
        res.status(502).json({ error: 'Failed to reach SMS gateway.' });
        return;
      }
    }

    // Preview delivery mode when no external SMS gateway is configured
    res.json({
      sent: true,
      expiresInSeconds: 300,
      deliveryMode: 'preview',
      previewCode: code,
    });
  } catch (err) {
    console.error('OTP send error:', err);
    res.status(500).json({ error: 'Unable to send verification code.' });
  }
});

// Verify mobile OTP
app.post('/api/otp/verify', (req: Request, res: Response) => {
  try {
    const phoneDigits = sanitizeDigits(req.body?.phone);
    const code = sanitizeDigits(req.body?.code);
    if (phoneDigits.length < 8 || code.length !== 6) {
      res.status(400).json({ error: 'Provide a valid mobile number and 6-digit verification code.' });
      return;
    }

    const entry = otpStore.get(phoneDigits);
    if (!entry) {
      res.status(400).json({ error: 'No active code found for this number. Request a new code.' });
      return;
    }

    if (Date.now() > entry.expiresAt) {
      otpStore.delete(phoneDigits);
      res.status(400).json({ error: 'This verification code has expired. Request a new code.' });
      return;
    }

    if (entry.attempts >= 5) {
      otpStore.delete(phoneDigits);
      res.status(429).json({ error: 'Maximum attempts exceeded. Please request a new code.' });
      return;
    }

    entry.attempts += 1;
    const candidateHash = hmacHex(OTP_SECRET, `${phoneDigits}:${code}`);
    if (!safeEqualHex(candidateHash, entry.codeHash)) {
      const remaining = Math.max(0, 5 - entry.attempts);
      res.status(400).json({ error: `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.` });
      return;
    }

    otpStore.delete(phoneDigits);
    const verifiedAt = new Date().toISOString();
    const verifiedToken = hmacHex(OTP_SECRET, `VERIFIED|${phoneDigits}|${verifiedAt}`).slice(0, 24).toUpperCase();
    res.json({ verified: true, phoneDigits, verifiedAt, verifiedToken });
  } catch (err) {
    console.error('OTP verify error:', err);
    res.status(500).json({ error: 'Unable to verify code.' });
  }
});

// Sign QR identity or donation record
app.post('/api/qr/sign', (req: Request, res: Response) => {
  try {
    const kind = req.body?.kind === 'donation' ? 'donation' : req.body?.kind === 'donor' ? 'donor' : null;
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
    const subjectId = typeof req.body?.subjectId === 'string' ? req.body.subjectId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) : '';
    const bloodGroup = req.body?.bloodGroup;
    const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 120) : '';
    const issuedDate = typeof req.body?.issuedDate === 'string' ? req.body.issuedDate.trim().slice(0, 32) : new Date().toISOString().slice(0, 10);

    if (!kind || !code || !subjectId || !isValidBloodGroup(bloodGroup) || !label) {
      res.status(400).json({ error: 'Incomplete QR certificate fields.' });
      return;
    }

    const record = signQrRecord({ kind, code: code.toUpperCase(), subjectId, bloodGroup, label, issuedDate });
    const payload = JSON.stringify({
      v: 1,
      iss: 'PulseLink',
      k: record.kind,
      c: record.code,
      s: record.subjectId,
      bg: record.bloodGroup,
      l: record.label,
      d: record.issuedDate,
      sig: record.signature,
    });

    res.json({
      payload,
      code: record.code,
      signature: record.signature,
      issuedDate: record.issuedDate,
    });
  } catch (err) {
    console.error('QR sign error:', err);
    res.status(500).json({ error: 'Failed to sign QR verification token.' });
  }
});

// Verify QR payload JSON or certificate code
app.post('/api/qr/verify', (req: Request, res: Response) => {
  try {
    const raw = typeof req.body?.input === 'string' ? req.body.input.trim().slice(0, 2048) : '';
    if (!raw) {
      res.status(400).json({ valid: false, reason: 'Enter a certificate code or paste scanned QR payload.' });
      return;
    }

    if (raw.startsWith('{')) {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        res.json({ valid: false, reason: 'Malformed QR payload JSON.' });
        return;
      }

      if (parsed.iss !== 'PulseLink' || typeof parsed.c !== 'string' || typeof parsed.sig !== 'string') {
        res.json({ valid: false, reason: 'Unrecognized QR issuer or missing signature.' });
        return;
      }

      const valid = verifyQrSignature({
        kind: String(parsed.k || ''),
        code: String(parsed.c || ''),
        subjectId: String(parsed.s || ''),
        bloodGroup: String(parsed.bg || ''),
        issuedDate: String(parsed.d || ''),
        signature: String(parsed.sig || ''),
      });

      if (!valid) {
        res.json({ valid: false, reason: 'Cryptographic signature mismatch. This QR code may be altered or expired.' });
        return;
      }

      res.json({
        valid: true,
        record: {
          kind: String(parsed.k),
          code: String(parsed.c),
          bloodGroup: String(parsed.bg),
          label: String(parsed.l || 'Verified Record'),
          issuedDate: String(parsed.d || ''),
          signature: String(parsed.sig),
        },
      });
      return;
    }

    // Direct lookup by certificate code
    const normalized = raw.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const record = qrRegistry.get(normalized);
    if (!record) {
      res.json({
        valid: false,
        reason: 'Certificate code not found in active signing ledger. Paste the full QR JSON payload or generate the QR pass first.',
      });
      return;
    }

    const ok = verifyQrSignature(record);
    if (!ok) {
      res.json({ valid: false, reason: 'Stored record failed integrity verification.' });
      return;
    }

    res.json({
      valid: true,
      record: {
        kind: record.kind,
        code: record.code,
        bloodGroup: record.bloodGroup,
        label: record.label,
        issuedDate: record.issuedDate,
        signature: record.signature,
      },
    });
  } catch (err) {
    console.error('QR verify error:', err);
    res.status(500).json({ valid: false, reason: 'Verification service error.' });
  }
});

// AI donor matching using server-side Gemini Interactions API
interface CandidateInput {
  id: string;
  displayName: string;
  bloodGroup: BloodGroup;
  city: string;
  lat: number;
  lng: number;
  lastDonationDate?: string;
  totalDonations: number;
  phoneVerified: boolean;
  whatsappOptIn: boolean;
  whatsappDigits?: string;
}

app.post('/api/ai/match-donors', async (req: Request, res: Response) => {
  try {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`ai-match:${clientIp}`, 15, 5 * 60_000)) {
      res.status(429).json({ error: 'Rate limit reached for AI matching. Please try again in a few minutes.' });
      return;
    }

    const requestData = req.body?.request;
    const rawDonors = req.body?.donors;

    if (!requestData || !isValidBloodGroup(requestData.bloodGroup) || !isValidCoord(requestData.lat, requestData.lng)) {
      res.status(400).json({ error: 'Valid blood group and hospital coordinates are required.' });
      return;
    }
    if (!Array.isArray(rawDonors) || rawDonors.length === 0) {
      res.status(400).json({ error: 'Provide at least one available donor to evaluate.' });
      return;
    }

    const targetGroup: BloodGroup = requestData.bloodGroup;
    const compatibleGroups = COMPATIBLE_DONORS[targetGroup];
    const hospitalLat = Number(requestData.lat);
    const hospitalLng = Number(requestData.lng);
    const hospitalName = typeof requestData.hospitalName === 'string' ? requestData.hospitalName.slice(0, 160) : 'Selected Hospital';
    const urgency = ['critical', 'urgent', 'standard'].includes(requestData.urgency) ? requestData.urgency : 'urgent';
    const unitsNeeded = Math.max(1, Math.min(20, Number(requestData.unitsNeeded) || 1));
    const notes = typeof requestData.notes === 'string' ? requestData.notes.slice(0, 300) : '';

    // Server-side deterministic clinical compatibility + distance calculation
    const evaluated = rawDonors
      .slice(0, 30)
      .filter(
        (d): d is CandidateInput =>
          d &&
          typeof d.id === 'string' &&
          typeof d.displayName === 'string' &&
          isValidBloodGroup(d.bloodGroup) &&
          isValidCoord(d.lat, d.lng)
      )
      .map((d) => {
        const distanceKm = haversineKm(hospitalLat, hospitalLng, d.lat, d.lng);
        const compatible = compatibleGroups.includes(d.bloodGroup);
        const exactMatch = d.bloodGroup === targetGroup;
        const daysSince = daysSinceIso(d.lastDonationDate);
        const eligibleWindow = daysSince === null || daysSince >= 56;
        return {
          id: d.id,
          displayName: d.displayName.slice(0, 100),
          bloodGroup: d.bloodGroup,
          city: typeof d.city === 'string' ? d.city.slice(0, 80) : '',
          distanceKm,
          compatible,
          exactMatch,
          daysSinceLastDonation: daysSince,
          eligibleWindow,
          totalDonations: Math.max(0, Number(d.totalDonations) || 0),
          phoneVerified: Boolean(d.phoneVerified),
          whatsappOptIn: Boolean(d.whatsappOptIn),
          whatsappDigits: d.whatsappOptIn ? sanitizeDigits(d.whatsappDigits) : '',
        };
      })
      .filter((d) => d.compatible)
      .sort((a, b) => {
        if (a.eligibleWindow !== b.eligibleWindow) return a.eligibleWindow ? -1 : 1;
        if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
        return a.distanceKm - b.distanceKm;
      })
      .slice(0, 10);

    if (evaluated.length === 0) {
      res.json({
        targetBloodGroup: targetGroup,
        compatibleGroups,
        summaryNote: `No currently available donors match compatible blood types (${compatibleGroups.join(', ')}). Expand radius or alert nearby hospitals.`,
        matches: [],
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to run AI donor matching.',
      });
      return;
    }

    const promptPayload = {
      request: {
        bloodGroup: targetGroup,
        compatibleGroups,
        unitsNeeded,
        urgency,
        hospitalName,
        notes,
      },
      compatibleCandidates: evaluated.map((c) => ({
        id: c.id,
        displayName: c.displayName,
        bloodGroup: c.bloodGroup,
        exactMatch: c.exactMatch,
        distanceKm: c.distanceKm,
        eligibleWindow: c.eligibleWindow,
        daysSinceLastDonation: c.daysSinceLastDonation,
        phoneVerified: c.phoneVerified,
        totalDonations: c.totalDonations,
      })),
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'You are a clinical blood-bank dispatch coordinator. Rank the provided pre-filtered ABO/Rh-compatible donor candidates strictly by medical suitability, 56-day whole-blood donation eligibility, proximity to the hospital, OTP phone verification, and urgency. Do not invent donors or IDs not in the input. Keep rationale concise, factual, and human-readable (1 sentence each). Never claim a donor is medically cleared beyond preliminary registry screening.',
      input: `Rank the compatible donors for this blood request and return structured JSON matching the schema:\n${JSON.stringify(promptPayload)}`,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summaryNote: { type: 'string', description: 'Brief 1-2 sentence clinical dispatch summary.' },
            matches: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  donorId: { type: 'string' },
                  matchScore: { type: 'integer', description: 'Score from 1 to 100.' },
                  priorityTier: { type: 'string', description: 'Primary, Secondary, or Standby.' },
                  rationale: { type: 'string', description: 'One concise factual sentence explaining rank.' },
                  recommendedAction: { type: 'string', description: 'Short dispatch step.' },
                },
                required: ['donorId', 'matchScore', 'priorityTier', 'rationale', 'recommendedAction'],
              },
            },
          },
          required: ['summaryNote', 'matches'],
        },
      },
    });

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      res.status(502).json({ error: 'AI matching returned an empty response. Please retry.' });
      return;
    }

    let parsed: {
      summaryNote: string;
      matches: Array<{
        donorId: string;
        matchScore: number;
        priorityTier: string;
        rationale: string;
        recommendedAction: string;
      }>;
    };
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      res.status(502).json({ error: 'Unable to parse AI donor matching response.' });
      return;
    }

    const byId = new Map(evaluated.map((c) => [c.id, c]));
    const rankedMatches = (Array.isArray(parsed.matches) ? parsed.matches : [])
      .filter((m) => m && typeof m.donorId === 'string' && byId.has(m.donorId))
      .map((m) => {
        const donor = byId.get(m.donorId)!;
        return {
          ...donor,
          matchScore: Math.max(1, Math.min(100, Math.round(Number(m.matchScore) || 70))),
          priorityTier: typeof m.priorityTier === 'string' ? m.priorityTier.slice(0, 24) : 'Secondary',
          rationale: typeof m.rationale === 'string' ? m.rationale.slice(0, 260) : '',
          recommendedAction: typeof m.recommendedAction === 'string' ? m.recommendedAction.slice(0, 140) : 'Contact via WhatsApp',
        };
      });

    res.json({
      targetBloodGroup: targetGroup,
      compatibleGroups,
      summaryNote: typeof parsed.summaryNote === 'string' ? parsed.summaryNote.slice(0, 400) : '',
      matches: rankedMatches,
    });
  } catch (err: unknown) {
    console.error('AI donor matching error:', err);
    const status = (err as { status?: number })?.status;
    if (status === 429) {
      res.status(429).json({ error: 'Gemini API rate limit or quota exceeded. Check Settings > Secrets.' });
      return;
    }
    if (status === 403 || status === 400) {
      res.status(status).json({ error: 'Gemini API key verification failed. Check GEMINI_API_KEY in Settings > Secrets.' });
      return;
    }
    res.status(500).json({ error: 'AI donor matching service encountered an error. Please try again.' });
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PulseLink server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PulseLink server:', err);
  process.exit(1);
});
