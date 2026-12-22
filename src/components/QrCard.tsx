import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ShieldCheck, Copy, Check } from 'lucide-react';
import { BloodGroup } from '../types';

interface QrCardProps {
  kind: 'donor' | 'donation';
  code: string;
  subjectId: string;
  bloodGroup: BloodGroup;
  label: string;
  issuedDate: string;
}

export function QrCard({ kind, code, subjectId, bloodGroup, label, issuedDate }: QrCardProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [payload, setPayload] = useState<string>('');
  const [signature, setSignature] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    async function generate() {
      setError(null);
      try {
        const res = await fetch('/api/qr/sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, code, subjectId, bloodGroup, label, issuedDate }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Could not sign QR code.');
        const url = await QRCode.toDataURL(data.payload, {
          width: 200,
          margin: 1,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
        if (active) {
          setPayload(data.payload);
          setSignature(data.signature);
          setDataUrl(url);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'QR signing failed.');
      }
    }
    void generate();
    return () => {
      active = false;
    };
  }, [kind, code, subjectId, bloodGroup, label, issuedDate]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload || code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row items-center gap-5">
      <div className="w-36 h-36 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-center shrink-0 overflow-hidden">
        {dataUrl ? (
          <img src={dataUrl} alt={`Signed PulseLink QR code for ${code}`} className="w-full h-full object-contain" />
        ) : (
          <span className="text-xs text-slate-400 text-center px-2">{error || 'Signing...'}</span>
        )}
      </div>

      <div className="flex-1 min-w-0 text-center sm:text-left">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mb-1">
          <ShieldCheck className="w-4 h-4" />
          Signed {kind === 'donor' ? 'Donor Identity Pass' : 'Donation Certificate'}
        </div>
        <p className="font-display text-lg font-bold text-slate-900 truncate">{label}</p>
        <p className="text-xs text-slate-600 mt-1">
          Blood Group <span className="font-mono font-semibold text-red-700">{bloodGroup}</span> · Issued {issuedDate}
        </p>
        <p className="font-mono text-xs text-slate-500 mt-2 truncate">Code: {code}</p>
        {signature && (
          <p className="font-mono text-[11px] text-slate-400 truncate">Sig: {signature.slice(0, 16)}…</p>
        )}
        <button
          onClick={handleCopy}
          className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Payload Copied' : 'Copy QR Payload'}
        </button>
      </div>
    </div>
  );
}
