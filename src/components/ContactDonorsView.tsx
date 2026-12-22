import React, { useMemo, useState } from 'react';
import {
  Phone,
  MessageCircle,
  MessageSquare,
  Copy,
  Check,
  Search,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Send,
} from 'lucide-react';
import {
  BLOOD_GROUPS,
  BloodGroup,
  BloodRequest,
  DonorListing,
  LatLngLiteral,
  NearbyHospital,
} from '../types';
import {
  COMPATIBLE_DONORS,
  buildSmsUrl,
  buildTelUrl,
  buildWhatsAppUrl,
  daysSince,
  formatPhoneDisplay,
  haversineKm,
  sanitizePhoneDigits,
} from '../lib/blood';
import { useAuth } from '../context/AuthContext';

interface ContactDonorsViewProps {
  donors: DonorListing[];
  requests: BloodRequest[];
  hospitals: NearbyHospital[];
  userLocation: LatLngLiteral | null;
  onOpenAuthPrompt: () => void;
  onNavigateMap: () => void;
}

export function ContactDonorsView({
  donors,
  requests,
  hospitals,
  userLocation,
  onOpenAuthPrompt,
  onNavigateMap,
}: ContactDonorsViewProps) {
  const { user } = useAuth();

  // Filters & search
  const [searchTerm, setSearchTerm] = useState('');
  const [bloodFilter, setBloodFilter] = useState<'ALL' | BloodGroup>('ALL');
  const [matchMode, setMatchMode] = useState<'exact' | 'compatible'>('compatible');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [contactableOnly, setContactableOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'distance' | 'donations' | 'name'>('distance');

  // Reusable requestor message composer
  const firstOpenReq = requests.find((r) => r.status === 'open' || r.status === 'matched');
  const [neededGroup, setNeededGroup] = useState<BloodGroup>(firstOpenReq?.bloodGroup || 'O+');
  const [targetHospital, setTargetHospital] = useState(
    firstOpenReq?.hospitalName || hospitals[0]?.name || ''
  );
  const [unitsNeeded, setUnitsNeeded] = useState(firstOpenReq?.unitsNeeded || 1);
  const [urgency, setUrgency] = useState<'critical' | 'urgent' | 'standard'>(
    firstOpenReq?.urgency || 'urgent'
  );
  const [callbackPhone, setCallbackPhone] = useState('');
  const [extraNote, setExtraNote] = useState('');

  // Manual quick-dial / WhatsApp card
  const [manualPhone, setManualPhone] = useState('');
  const [manualName, setManualName] = useState('');

  // Clipboard feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = userLocation || { lat: 13.0827, lng: 80.2707 };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures in restricted browsers
    }
  };

  const buildPersonalizedMessage = (donorName: string, donorGroup: BloodGroup): string => {
    const urgencyLabel =
      urgency === 'critical'
        ? 'CRITICAL / IMMEDIATE'
        : urgency === 'urgent'
        ? 'Urgent'
        : 'Scheduled';
    const parts = [
      `Hello${donorName ? ` ${donorName}` : ''},`,
      `I am contacting you via PulseLink regarding a ${urgencyLabel} blood request.`,
      `Needed: ${unitsNeeded} unit(s) of ${neededGroup} (your group ${donorGroup} is compatible).`,
    ];
    if (targetHospital.trim()) parts.push(`Hospital: ${targetHospital.trim()}.`);
    const cleanCallback = sanitizePhoneDigits(callbackPhone);
    if (cleanCallback.length >= 8) parts.push(`You can reach me at +${cleanCallback}.`);
    if (extraNote.trim()) parts.push(extraNote.trim());
    parts.push('Please reply if you are available to donate. Thank you.');
    return parts.join(' ');
  };

  const enrichedDonors = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return donors
      .map((d) => {
        const distanceKm = haversineKm(origin.lat, origin.lng, d.lat, d.lng);
        const days = daysSince(d.lastDonationDate);
        const eligible = days === null || days >= 56;
        const phoneDigits = d.whatsappOptIn ? sanitizePhoneDigits(d.whatsappDigits || '') : '';
        const hasPhone = phoneDigits.length >= 8;
        return { ...d, distanceKm, daysSinceLast: days, eligible, phoneDigits, hasPhone };
      })
      .filter((d) => {
        if (term) {
          const hay = `${d.displayName} ${d.city} ${d.bloodGroup}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        if (bloodFilter !== 'ALL') {
          if (matchMode === 'exact') {
            if (d.bloodGroup !== bloodFilter) return false;
          } else {
            if (!COMPATIBLE_DONORS[bloodFilter].includes(d.bloodGroup)) return false;
          }
        }
        if (verifiedOnly && !d.phoneVerified) return false;
        if (contactableOnly && !d.hasPhone) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'distance') return a.distanceKm - b.distanceKm;
        if (sortBy === 'donations') return b.totalDonations - a.totalDonations;
        return a.displayName.localeCompare(b.displayName);
      });
  }, [donors, origin.lat, origin.lng, searchTerm, bloodFilter, matchMode, verifiedOnly, contactableOnly, sortBy]);

  const contactableCount = useMemo(
    () =>
      donors.filter((d) => d.whatsappOptIn && sanitizePhoneDigits(d.whatsappDigits || '').length >= 8).length,
    [donors]
  );
  const verifiedCount = useMemo(() => donors.filter((d) => d.phoneVerified).length, [donors]);

  const manualDigits = sanitizePhoneDigits(manualPhone);
  const manualMessage = buildPersonalizedMessage(manualName.trim(), neededGroup);
  const manualWaUrl = buildWhatsAppUrl(manualDigits, manualMessage);
  const manualTelUrl = buildTelUrl(manualDigits);
  const manualSmsUrl = buildSmsUrl(manualDigits, manualMessage);

  const loadFromRequest = (req: BloodRequest) => {
    setNeededGroup(req.bloodGroup);
    setTargetHospital(req.hospitalName);
    setUnitsNeeded(req.unitsNeeded);
    setUrgency(req.urgency);
    setBloodFilter(req.bloodGroup);
    setMatchMode('compatible');
    if (req.contactDigits) setCallbackPhone(req.contactDigits);
    if (req.notes) setExtraNote(req.notes);
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-8">
      {/* Page Title */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Contact Donors
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Reach consented, available blood donors directly via phone call, WhatsApp, or SMS using a personalized emergency coordination message.
          </p>
        </div>
        <button
          onClick={onNavigateMap}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <MapPin className="w-4 h-4 text-red-700" />
          View on Live Map
        </button>
      </div>

      {/* Compact Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Available Donors</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">{donors.length}</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Direct Contact Enabled</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1">{contactableCount}</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">OTP Verified</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">{verifiedCount}</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Showing Matches</p>
          <p className="font-mono text-2xl font-semibold text-red-700 tabular-nums mt-1">{enrichedDonors.length}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sidebar: Message Composer + Quick Direct Contact */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Outreach Message Details
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Every WhatsApp and SMS button below automatically includes these details.
              </p>
            </div>

            {requests.filter((r) => r.status === 'open' || r.status === 'matched').length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Auto-fill from Active Request
                </label>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const found = requests.find((r) => r.id === e.target.value);
                    if (found) loadFromRequest(found);
                  }}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg"
                >
                  <option value="">Choose an open blood request...</option>
                  {requests
                    .filter((r) => r.status === 'open' || r.status === 'matched')
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.bloodGroup} · {r.unitsNeeded}u · {r.hospitalName}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Blood Needed</label>
                <select
                  value={neededGroup}
                  onChange={(e) => setNeededGroup(e.target.value as BloodGroup)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Units</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={unitsNeeded}
                  onChange={(e) => setUnitsNeeded(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as 'critical' | 'urgent' | 'standard')}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="critical">Critical (Immediate)</option>
                <option value="urgent">Urgent (Within 24h)</option>
                <option value="standard">Standard (Scheduled)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hospital Name</label>
              <input
                list="contact-hospitals-list"
                type="text"
                value={targetHospital}
                onChange={(e) => setTargetHospital(e.target.value)}
                placeholder="e.g. City General Hospital"
                maxLength={160}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <datalist id="contact-hospitals-list">
                {hospitals.map((h) => (
                  <option key={h.id} value={h.name} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Your Callback Phone (optional)
              </label>
              <input
                type="tel"
                value={callbackPhone}
                onChange={(e) => setCallbackPhone(e.target.value)}
                placeholder="e.g. 919876543210"
                maxLength={20}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Additional Note (optional)
              </label>
              <textarea
                rows={2}
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                maxLength={260}
                placeholder="Ward number, contact person, preferred timing..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Direct Contact Any Phone Number */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-red-700" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Contact Any Number Directly
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              Have a referred donor number? Enter it below to call, text, or message them on WhatsApp immediately.
            </p>
            <div className="space-y-3">
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Donor name (optional)"
                maxLength={80}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="tel"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="Country code + number (e.g. 919876543210)"
                maxLength={20}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {manualWaUrl ? (
                <a
                  href={manualWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-2 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp
                </a>
              ) : (
                <span className="inline-flex items-center justify-center gap-1.5 px-2 py-2 bg-slate-100 text-slate-400 text-xs font-medium rounded-lg">
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp
                </span>
              )}

              {manualTelUrl ? (
                <a
                  href={manualTelUrl}
                  className="inline-flex items-center justify-center gap-1.5 px-2 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  Call
                </a>
              ) : (
                <span className="inline-flex items-center justify-center gap-1.5 px-2 py-2 bg-slate-100 text-slate-400 text-xs font-medium rounded-lg">
                  <Phone className="w-3.5 h-3.5" />
                  Call
                </span>
              )}

              {manualSmsUrl ? (
                <a
                  href={manualSmsUrl}
                  className="inline-flex items-center justify-center gap-1.5 px-2 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-900 text-xs font-semibold rounded-lg transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  SMS
                </a>
              ) : (
                <span className="inline-flex items-center justify-center gap-1.5 px-2 py-2 bg-slate-100 text-slate-400 text-xs font-medium rounded-lg">
                  <MessageSquare className="w-3.5 h-3.5" />
                  SMS
                </span>
              )}
            </div>
          </div>
        </aside>

        {/* Right: Searchable Donor Contact Directory */}
        <section className="lg:col-span-8 space-y-4">
          {/* Filter Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search donors by name, city, or blood group..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                />
              </div>

              <select
                value={bloodFilter}
                onChange={(e) => setBloodFilter(e.target.value as 'ALL' | BloodGroup)}
                aria-label="Filter by blood group"
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
              >
                <option value="ALL">All Blood Groups</option>
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'distance' | 'donations' | 'name')}
                aria-label="Sort donors"
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="distance">Sort: Nearest</option>
                <option value="donations">Sort: Most Donations</option>
                <option value="name">Sort: Name</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-700 pt-1">
              <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Filters:
              </span>

              {bloodFilter !== 'ALL' && (
                <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
                  <button
                    type="button"
                    onClick={() => setMatchMode('compatible')}
                    className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                      matchMode === 'compatible' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Compatible
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchMode('exact')}
                    className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                      matchMode === 'exact' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Exact Only
                  </button>
                </div>
              )}

              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={contactableOnly}
                  onChange={(e) => setContactableOnly(e.target.checked)}
                  className="accent-red-700"
                />
                Phone / WhatsApp opted in
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifiedOnly}
                  onChange={(e) => setVerifiedOnly(e.target.checked)}
                  className="accent-red-700"
                />
                OTP verified only
              </label>
            </div>
          </div>

          {/* Donor List */}
          {!user ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <ShieldCheck className="w-9 h-9 mx-auto text-slate-400 mb-3" />
              <h3 className="font-display text-lg font-bold text-slate-900 mb-1.5">
                Sign in to contact available donors
              </h3>
              <p className="text-sm text-slate-600 max-w-md mx-auto mb-5">
                Donor contact details are visible only to authenticated PulseLink requestors to protect donor privacy.
              </p>
              <button
                onClick={onOpenAuthPrompt}
                className="px-5 py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : enrichedDonors.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-600">
              <p className="font-medium text-slate-900 mb-1">No matching donors found</p>
              <p className="text-slate-500">
                {donors.length === 0
                  ? 'No donors have published their live availability yet. Ask donors to publish from the Live Map, or use the direct number tool on the left.'
                  : 'Try relaxing your blood group, OTP, or contact filters.'}
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
              {enrichedDonors.map((d) => {
                const msg = buildPersonalizedMessage(d.displayName, d.bloodGroup);
                const waUrl = buildWhatsAppUrl(d.phoneDigits, msg);
                const telUrl = buildTelUrl(d.phoneDigits);
                const smsUrl = buildSmsUrl(d.phoneDigits, msg);

                return (
                  <article key={d.id} className="p-5 sm:p-6 hover:bg-slate-50/60 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <h3 className="font-display text-lg font-bold text-slate-900">
                            {d.displayName}
                          </h3>
                          <span className="font-mono text-sm font-bold text-red-700">
                            {d.bloodGroup}
                          </span>
                          {d.phoneVerified && (
                            <span className="text-xs font-medium text-emerald-700">
                              OTP Verified
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                          <span>{d.city || 'Nearby area'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{d.distanceKm} km away</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{d.totalDonations} donations</span>
                          <span aria-hidden="true">·</span>
                          <span>{d.eligible ? 'Eligible window' : 'Recent donation'}</span>
                        </p>

                        <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                          <span className="font-mono text-slate-700 tabular-nums">
                            {d.hasPhone ? formatPhoneDisplay(d.phoneDigits) : 'Phone number not shared'}
                          </span>
                          {d.hasPhone && (
                            <button
                              type="button"
                              onClick={() => handleCopy(`phone-${d.id}`, `+${d.phoneDigits}`)}
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
                            >
                              {copiedKey === `phone-${d.id}` ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  Copy number
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {waUrl ? (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400 px-2">Contact private</span>
                        )}

                        {telUrl && (
                          <a
                            href={telUrl}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Call
                          </a>
                        )}

                        {smsUrl && (
                          <a
                            href={smsUrl}
                            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            SMS
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => handleCopy(`msg-${d.id}`, msg)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {copiedKey === `msg-${d.id}` ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy message
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <p className="text-xs text-slate-500 leading-relaxed">
            Communication privacy note: Only donors who explicitly opted in to share their number appear with direct Phone, SMS, and WhatsApp links. Please be respectful when coordinating emergency requests.
          </p>
        </section>
      </div>
    </div>
  );
}
