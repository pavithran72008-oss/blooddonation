import React, { useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  CalendarCheck,
  ShieldCheck,
  QrCode,
  Phone,
  CheckCircle2,
  AlertCircle,
  Plus,
} from 'lucide-react';
import {
  Appointment,
  BLOOD_GROUPS,
  BloodGroup,
  DonationRecord,
  NearbyHospital,
} from '../types';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { QrCard } from './QrCard';

interface DonateViewProps {
  hospitals: NearbyHospital[];
  appointments: Appointment[];
  donations: DonationRecord[];
  preselectedHospital: NearbyHospital | null;
  onRefreshData: () => void;
  onOpenAuthPrompt: () => void;
}

const TIME_SLOTS = [
  '09:00 AM',
  '10:30 AM',
  '12:00 PM',
  '02:00 PM',
  '03:30 PM',
  '05:00 PM',
];

export function DonateView({
  hospitals,
  appointments,
  donations,
  preselectedHospital,
  onRefreshData,
  onOpenAuthPrompt,
}: DonateViewProps) {
  const { user, profile, updateProfileFields } = useAuth();
  const [activeTab, setActiveTab] = useState<'book' | 'otp' | 'records'>('book');

  // Appointment form
  const [hospitalName, setHospitalName] = useState(preselectedHospital?.name || hospitals[0]?.name || '');
  const [hospitalAddress, setHospitalAddress] = useState(preselectedHospital?.address || hospitals[0]?.address || '');
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>(profile?.bloodGroup || 'O+');
  const [scheduledDate, setScheduledDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [timeSlot, setTimeSlot] = useState(TIME_SLOTS[1]);
  const [bookingNotes, setBookingNotes] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingMsg, setBookingMsg] = useState<string | null>(null);

  // OTP state
  const [phoneInput, setPhoneInput] = useState(profile?.phone || '');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpStatus, setOtpStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Log donation state
  const [donHospital, setDonHospital] = useState(preselectedHospital?.name || hospitals[0]?.name || '');
  const [donVolume, setDonVolume] = useState(450);
  const [donDate, setDonDate] = useState(new Date().toISOString().slice(0, 10));
  const [donBusy, setDonBusy] = useState(false);
  const [donMsg, setDonMsg] = useState<string | null>(null);

  // QR Verifier state
  const [verifyInput, setVerifyInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<{
    valid: boolean;
    reason?: string;
    record?: { kind: string; code: string; bloodGroup: string; label: string; issuedDate: string };
  } | null>(null);
  const [verifying, setVerifying] = useState(false);

  const handleBookAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthPrompt();
      return;
    }
    if (!hospitalName.trim()) {
      setBookingMsg('Select or enter a hospital name.');
      return;
    }
    setBookingBusy(true);
    setBookingMsg(null);
    const chosen = hospitals.find((h) => h.name === hospitalName);
    try {
      await addDoc(collection(db, 'appointments'), {
        donorId: user.uid,
        donorName: (profile?.displayName || user.displayName || 'PulseLink Donor').slice(0, 120),
        bloodGroup,
        hospitalName: hospitalName.trim().slice(0, 180),
        hospitalAddress: (chosen?.address || hospitalAddress).trim().slice(0, 260),
        placeId: chosen?.id?.slice(0, 160) || '',
        lat: chosen?.location.lat ?? 13.0827,
        lng: chosen?.location.lng ?? 80.2707,
        scheduledDate,
        timeSlot,
        status: 'scheduled',
        notes: bookingNotes.trim().slice(0, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setBookingNotes('');
      setBookingMsg('Appointment scheduled successfully.');
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'appointments');
    } finally {
      setBookingBusy(false);
    }
  };

  const handleCancelAppointment = async (id: string) => {
    try {
      await updateDoc(doc(db, 'appointments', id), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `appointments/${id}`);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthPrompt();
      return;
    }
    setOtpBusy(true);
    setOtpStatus(null);
    setPreviewCode(null);
    try {
      const res = await fetch('/api/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOtpStatus({ type: 'err', text: data?.error || 'Could not send OTP.' });
        return;
      }
      setOtpSent(true);
      if (data.deliveryMode === 'preview' && data.previewCode) {
        setPreviewCode(data.previewCode);
      }
      setOtpStatus({
        type: 'ok',
        text:
          data.deliveryMode === 'sms'
            ? 'Verification code dispatched by SMS. Valid for 5 minutes.'
            : 'Code generated in preview mode (no external SMS gateway configured). Valid for 5 minutes.',
      });
    } catch {
      setOtpStatus({ type: 'err', text: 'Network error while requesting verification code.' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthPrompt();
      return;
    }
    setOtpBusy(true);
    setOtpStatus(null);
    try {
      const res = await fetch('/api/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneInput, code: otpCode }),
      });
      const data = await res.json();
      if (!res.ok || !data.verified) {
        setOtpStatus({ type: 'err', text: data?.error || 'Verification failed.' });
        return;
      }
      await updateProfileFields({ phone: data.phoneDigits, phoneVerified: true });
      setOtpStatus({
        type: 'ok',
        text: `Mobile number verified (+${data.phoneDigits}). Receipt: ${data.verifiedToken}`,
      });
      setOtpSent(false);
      setOtpCode('');
      setPreviewCode(null);
    } catch {
      setOtpStatus({ type: 'err', text: 'Unable to verify OTP right now.' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleLogDonation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthPrompt();
      return;
    }
    if (!donHospital.trim()) {
      setDonMsg('Enter the hospital or blood bank name.');
      return;
    }
    setDonBusy(true);
    setDonMsg(null);
    const certCode = `PL-${Date.now().toString(36).toUpperCase()}-${user.uid.slice(0, 4).toUpperCase()}`;
    try {
      await addDoc(collection(db, 'donations'), {
        donorId: user.uid,
        donorName: (profile?.displayName || user.displayName || 'PulseLink Donor').slice(0, 120),
        bloodGroup: profile?.bloodGroup || bloodGroup,
        volumeMl: Math.max(100, Math.min(1000, Number(donVolume) || 450)),
        hospitalName: donHospital.trim().slice(0, 180),
        donationDate: donDate,
        certificateCode: certCode,
        verified: false,
        createdAt: serverTimestamp(),
      });
      setDonMsg('Donation record submitted. An administrator can verify and certify it.');
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'donations');
    } finally {
      setDonBusy(false);
    }
  };

  const handleVerifyQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch('/api/qr/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: verifyInput }),
      });
      const data = await res.json();
      setVerifyResult(data);
    } catch {
      setVerifyResult({ valid: false, reason: 'Unable to reach verification server.' });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-10">
      <div className="mb-8">
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
          Donor Services & Verification
        </h1>
        <p className="text-sm text-slate-600 mt-1.5">
          Schedule donation appointments, verify your mobile number via OTP, maintain donation history, and inspect signed QR certificates.
        </p>
      </div>

      {/* Segmented Navigation Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-8">
        <button
          onClick={() => setActiveTab('book')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'book' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <CalendarCheck className="w-4 h-4" />
          Appointments
        </button>
        <button
          onClick={() => setActiveTab('otp')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'otp' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Phone className="w-4 h-4" />
          OTP Verification
        </button>
        <button
          onClick={() => setActiveTab('records')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'records' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <QrCode className="w-4 h-4" />
          History & QR Pass
        </button>
      </div>

      {activeTab === 'book' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form
            onSubmit={handleBookAppointment}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <h2 className="font-display text-lg font-bold text-slate-900">
              Schedule Donation Appointment
            </h2>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hospital / Blood Bank</label>
              <input
                list="booking-hospitals"
                required
                value={hospitalName}
                onChange={(e) => {
                  setHospitalName(e.target.value);
                  const found = hospitals.find((h) => h.name === e.target.value);
                  if (found) setHospitalAddress(found.address);
                }}
                placeholder="Choose a hospital from Live Map or type"
                maxLength={180}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <datalist id="booking-hospitals">
                {hospitals.map((h) => (
                  <option key={h.id} value={h.name} />
                ))}
              </datalist>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                <select
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Time Slot</label>
              <div className="grid grid-cols-3 gap-2">
                {TIME_SLOTS.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setTimeSlot(slot)}
                    className={`px-2 py-2 text-xs font-mono rounded-lg border transition-colors cursor-pointer ${
                      timeSlot === slot
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
              <textarea
                rows={2}
                value={bookingNotes}
                onChange={(e) => setBookingNotes(e.target.value)}
                maxLength={400}
                placeholder="Whole blood or platelets preference, fasting status..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={bookingBusy}
              className="w-full py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              {bookingBusy ? 'Scheduling...' : user ? 'Confirm Appointment' : 'Sign In & Schedule'}
            </button>

            {bookingMsg && (
              <p className="text-xs font-medium text-emerald-700">{bookingMsg}</p>
            )}
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Your Scheduled Appointments ({appointments.length})
              </h2>
            </div>

            {!user ? (
              <div className="p-8 text-center text-sm text-slate-500">
                <p className="mb-3">Sign in to view and manage your donation appointments.</p>
                <button
                  onClick={onOpenAuthPrompt}
                  className="px-4 py-2 bg-red-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            ) : appointments.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No appointments scheduled yet. Pick a nearby hospital to book your next donation visit.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {appointments.map((apt) => (
                  <div key={apt.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="font-display text-sm font-bold text-slate-900">
                        {apt.hospitalName}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                        {apt.scheduledDate} · {apt.timeSlot} · Group {apt.bloodGroup}
                      </p>
                      <p className="text-xs text-slate-600 mt-1 capitalize">Status: {apt.status}</p>
                    </div>
                    {apt.status === 'scheduled' && (
                      <button
                        onClick={() => handleCancelAppointment(apt.id)}
                        className="text-xs font-medium text-red-700 hover:underline cursor-pointer shrink-0"
                      >
                        Cancel Slot
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'otp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Mobile Number OTP Verification
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Verified numbers receive higher priority in emergency donor matching and display a verified badge on your QR pass.
              </p>
            </div>

            {profile?.phoneVerified && (
              <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2 text-sm text-emerald-900">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Verified mobile on file: +{profile.phone}</span>
              </div>
            )}

            <form onSubmit={handleSendOtp} className="space-y-3">
              <label className="block text-xs font-medium text-slate-700">
                Mobile Number (include country code)
              </label>
              <div className="flex gap-2">
                <input
                  type="tel"
                  required
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="e.g. 919876543210"
                  maxLength={20}
                  className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={otpBusy}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {otpSent ? 'Resend Code' : 'Send OTP'}
                </button>
              </div>
            </form>

            {previewCode && (
              <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                Preview verification code (SMS gateway not configured):{' '}
                <span className="font-mono font-bold text-sm tracking-widest ml-1">{previewCode}</span>
              </div>
            )}

            {otpSent && (
              <form onSubmit={handleVerifyOtp} className="space-y-3 pt-2 border-t border-slate-100">
                <label className="block text-xs font-medium text-slate-700">
                  Enter 6-digit verification code
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-40 px-3 py-2 text-center text-base font-mono tracking-[0.3em] border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={otpBusy || otpCode.length !== 6}
                    className="px-5 py-2 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Verify Number
                  </button>
                </div>
              </form>
            )}

            {otpStatus && (
              <div
                className={`px-4 py-3 rounded-lg border text-sm flex items-start gap-2 ${
                  otpStatus.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                {otpStatus.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{otpStatus.text}</span>
              </div>
            )}
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              How OTP Verification Works
            </h3>
            <ul className="space-y-3 text-sm text-slate-600">
              <li>1. A cryptographically random 6-digit code is generated on the PulseLink server.</li>
              <li>2. Only the HMAC-SHA256 hash is kept in memory with a 5-minute expiry and 5-attempt lockout.</li>
              <li>3. Verification uses constant-time comparison and records your verified state on your private profile.</li>
              <li>4. Configure <span className="font-mono text-xs text-slate-800">SMS_WEBHOOK_URL</span> in server secrets to dispatch live SMS messages in production.</li>
            </ul>
          </div>
        </div>
      )}

      {activeTab === 'records' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-6">
              {user && profile ? (
                <QrCard
                  kind="donor"
                  code={`PL-DONOR-${user.uid.slice(0, 8).toUpperCase()}`}
                  subjectId={user.uid}
                  bloodGroup={profile.bloodGroup}
                  label={profile.displayName}
                  issuedDate={new Date().toISOString().slice(0, 10)}
                />
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
                  <p className="mb-3">Sign in to generate your signed PulseLink Donor Identity QR Pass.</p>
                  <button
                    onClick={onOpenAuthPrompt}
                    className="px-4 py-2 bg-red-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
                  >
                    Sign In
                  </button>
                </div>
              )}

              {/* Log New Donation Record */}
              <form
                onSubmit={handleLogDonation}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-red-700" />
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Record Past Donation
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Hospital / Center</label>
                    <input
                      type="text"
                      required
                      value={donHospital}
                      onChange={(e) => setDonHospital(e.target.value)}
                      placeholder="Hospital or blood bank name"
                      maxLength={180}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                    <input
                      type="date"
                      required
                      value={donDate}
                      onChange={(e) => setDonDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Volume (mL)</label>
                    <input
                      type="number"
                      min={100}
                      max={1000}
                      value={donVolume}
                      onChange={(e) => setDonVolume(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={donBusy}
                      className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {donBusy ? 'Saving...' : 'Save Record'}
                    </button>
                  </div>
                </div>
                {donMsg && <p className="text-xs font-medium text-emerald-700">{donMsg}</p>}
              </form>
            </div>

            {/* Right: QR Certificate Verifier */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-slate-900" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  Verify QR Identity or Certificate
                </h2>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Hospital staff can paste a certificate code (e.g. PL-DONOR-...) or the scanned JSON payload from any PulseLink QR code to verify its cryptographic HMAC signature.
              </p>
              <form onSubmit={handleVerifyQr} className="space-y-3">
                <textarea
                  rows={4}
                  value={verifyInput}
                  onChange={(e) => setVerifyInput(e.target.value)}
                  placeholder='Paste scanned QR JSON payload or certificate code...'
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={verifying || !verifyInput.trim()}
                  className="w-full py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {verifying ? 'Verifying Signature...' : 'Verify Authenticity'}
                </button>
              </form>

              {verifyResult && (
                <div
                  className={`p-4 rounded-lg border text-sm ${
                    verifyResult.valid
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {verifyResult.valid && verifyResult.record ? (
                    <div className="space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        Authentic PulseLink {verifyResult.record.kind === 'donor' ? 'Donor ID' : 'Certificate'}
                      </p>
                      <p className="text-xs">Holder: {verifyResult.record.label}</p>
                      <p className="text-xs font-mono">
                        {verifyResult.record.code} · Blood Group {verifyResult.record.bloodGroup} · {verifyResult.record.issuedDate}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs font-medium">{verifyResult.reason || 'Verification failed.'}</p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Donation History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Donation History ({donations.length})
              </h2>
            </div>

            {donations.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No donation records recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-6 py-3">Date</th>
                      <th className="px-6 py-3">Hospital</th>
                      <th className="px-6 py-3">Group</th>
                      <th className="px-6 py-3 text-right">Volume</th>
                      <th className="px-6 py-3">Certificate Code</th>
                      <th className="px-6 py-3">Verification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {donations.map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50">
                        <td className="px-6 py-3.5 font-mono text-xs text-slate-700 tabular-nums">{d.donationDate}</td>
                        <td className="px-6 py-3.5 text-slate-900 font-medium">{d.hospitalName}</td>
                        <td className="px-6 py-3.5 font-mono font-semibold text-red-700">{d.bloodGroup}</td>
                        <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-700">{d.volumeMl} mL</td>
                        <td className="px-6 py-3.5 font-mono text-xs text-slate-600">{d.certificateCode}</td>
                        <td className="px-6 py-3.5 text-xs font-medium">
                          {d.verified ? (
                            <span className="text-emerald-700">Verified</span>
                          ) : (
                            <span className="text-amber-700">Pending admin review</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
