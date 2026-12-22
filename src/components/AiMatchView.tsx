import React, { useState } from 'react';
import { addDoc, collection, serverTimestamp, doc, updateDoc } from 'firebase/firestore';
import { Sparkles, MessageCircle, Plus, AlertCircle, CheckCircle2, MapPin } from 'lucide-react';
import {
  AiMatchResponse,
  BLOOD_GROUPS,
  BloodGroup,
  BloodRequest,
  DonorListing,
  LatLngLiteral,
  NearbyHospital,
  UrgencyLevel,
} from '../types';
import { COMPATIBLE_DONORS, buildWhatsAppUrl, sanitizePhoneDigits } from '../lib/blood';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';

interface AiMatchViewProps {
  donors: DonorListing[];
  requests: BloodRequest[];
  hospitals: NearbyHospital[];
  userLocation: LatLngLiteral | null;
  onRefreshData: () => void;
  onOpenAuthPrompt: () => void;
}

export function AiMatchView({
  donors,
  requests,
  hospitals,
  userLocation,
  onRefreshData,
  onOpenAuthPrompt,
}: AiMatchViewProps) {
  const { user, profile } = useAuth();
  const [selectedRequestId, setSelectedRequestId] = useState<string>(requests[0]?.id || '');
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [matchResult, setMatchResult] = useState<AiMatchResponse | null>(null);

  // Quick request creation form
  const [showNewForm, setShowNewForm] = useState(false);
  const [patientName, setPatientName] = useState('');
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>('O-');
  const [unitsNeeded, setUnitsNeeded] = useState(2);
  const [urgency, setUrgency] = useState<UrgencyLevel>('critical');
  const [hospitalName, setHospitalName] = useState(hospitals[0]?.name || '');
  const [hospitalAddress, setHospitalAddress] = useState(hospitals[0]?.address || '');
  const [contactPhone, setContactPhone] = useState(profile?.phone || '');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<string | null>(null);

  const selectedRequest =
    requests.find((r) => r.id === selectedRequestId) || requests[0] || null;

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthPrompt();
      return;
    }
    if (!patientName.trim() || !hospitalName.trim()) {
      setFormMsg('Patient name and hospital name are required.');
      return;
    }
    setSubmitting(true);
    setFormMsg(null);
    const chosenHospital = hospitals.find((h) => h.name === hospitalName);
    const lat = chosenHospital?.location.lat ?? userLocation?.lat ?? 13.0827;
    const lng = chosenHospital?.location.lng ?? userLocation?.lng ?? 80.2707;
    try {
      const ref = await addDoc(collection(db, 'bloodRequests'), {
        requesterId: user.uid,
        patientName: patientName.trim().slice(0, 120),
        bloodGroup,
        unitsNeeded: Math.max(1, Math.min(20, Number(unitsNeeded) || 1)),
        urgency,
        hospitalName: hospitalName.trim().slice(0, 180),
        hospitalAddress: (chosenHospital?.address || hospitalAddress).trim().slice(0, 260),
        lat,
        lng,
        contactDigits: sanitizePhoneDigits(contactPhone),
        notes: notes.trim().slice(0, 500),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedRequestId(ref.id);
      setShowNewForm(false);
      setPatientName('');
      setNotes('');
      setFormMsg('Blood request posted.');
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'bloodRequests');
    } finally {
      setSubmitting(false);
    }
  };

  const runAiMatch = async (target: BloodRequest) => {
    setSelectedRequestId(target.id);
    setMatching(true);
    setMatchError(null);
    setMatchResult(null);

    try {
      const res = await fetch('/api/ai/match-donors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request: {
            bloodGroup: target.bloodGroup,
            unitsNeeded: target.unitsNeeded,
            urgency: target.urgency,
            hospitalName: target.hospitalName,
            lat: target.lat,
            lng: target.lng,
            notes: target.notes || '',
          },
          donors: donors.map((d) => ({
            id: d.id,
            displayName: d.displayName,
            bloodGroup: d.bloodGroup,
            city: d.city,
            lat: d.lat,
            lng: d.lng,
            lastDonationDate: d.lastDonationDate || '',
            totalDonations: d.totalDonations,
            phoneVerified: d.phoneVerified,
            whatsappOptIn: d.whatsappOptIn,
            whatsappDigits: d.whatsappDigits || '',
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setMatchError(data?.error || 'AI donor matching failed.');
        return;
      }
      setMatchResult(data as AiMatchResponse);
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : 'Unable to reach AI matching server.');
    } finally {
      setMatching(false);
    }
  };

  const handleMarkMatched = async (request: BloodRequest) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'bloodRequests', request.id), {
        status: 'matched',
        updatedAt: serverTimestamp(),
      });
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `bloodRequests/${request.id}`);
    }
  };

  const activeRequests = requests.filter((r) => r.status === 'open' || r.status === 'matched');

  return (
    <div className="max-w-7xl mx-auto px-6 py-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            AI Donor Matching
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Deterministic ABO/Rh clinical compatibility paired with server-side AI ranking by distance, 56-day eligibility window, OTP verification, and urgency.
          </p>
        </div>
        <button
          onClick={() => {
            if (!user) {
              onOpenAuthPrompt();
              return;
            }
            setShowNewForm((v) => !v);
          }}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Post Blood Request
        </button>
      </div>

      {showNewForm && (
        <form
          onSubmit={handleCreateRequest}
          className="mb-8 bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-6 gap-4"
        >
          <div className="md:col-span-6 pb-2 border-b border-slate-100">
            <h2 className="font-display text-base font-bold text-slate-900">
              Create Emergency Blood Request
            </h2>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Patient Name</label>
            <input
              type="text"
              required
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              maxLength={120}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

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
            <label className="block text-xs font-medium text-slate-700 mb-1">Units</label>
            <input
              type="number"
              min={1}
              max={20}
              value={unitsNeeded}
              onChange={(e) => setUnitsNeeded(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as UrgencyLevel)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="critical">Critical (Immediate)</option>
              <option value="urgent">Urgent (Within 24h)</option>
              <option value="standard">Standard (Scheduled)</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">Hospital Name</label>
            <input
              list="nearby-hospitals-list"
              required
              value={hospitalName}
              onChange={(e) => setHospitalName(e.target.value)}
              placeholder="Select from nearby hospitals or type name"
              maxLength={180}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <datalist id="nearby-hospitals-list">
              {hospitals.map((h) => (
                <option key={h.id} value={h.name} />
              ))}
            </datalist>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Coordinator WhatsApp Number
            </label>
            <input
              type="tel"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="e.g. 919876543210"
              maxLength={20}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ward, platelet/whole blood note, arrival window"
              maxLength={500}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="md:col-span-2 flex items-end justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Posting...' : 'Publish Request'}
            </button>
          </div>

          {formMsg && (
            <p className="md:col-span-6 text-xs text-red-700 font-medium">{formMsg}</p>
          )}
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Open Requests Queue */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900">
              Active Requests ({activeRequests.length})
            </h2>
            <span className="text-xs text-slate-500">{donors.length} donors online</span>
          </div>

          {activeRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              <p className="mb-3">No open blood requests yet.</p>
              <button
                onClick={() => (user ? setShowNewForm(true) : onOpenAuthPrompt())}
                className="text-red-700 font-semibold hover:underline cursor-pointer"
              >
                Post the first request
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeRequests.map((req) => {
                const isSelected = selectedRequest?.id === req.id;
                const urgencyLabel =
                  req.urgency === 'critical'
                    ? 'Critical'
                    : req.urgency === 'urgent'
                    ? 'Urgent'
                    : 'Standard';
                const urgencyClass =
                  req.urgency === 'critical'
                    ? 'text-red-700 font-semibold'
                    : req.urgency === 'urgent'
                    ? 'text-amber-700 font-medium'
                    : 'text-slate-600';
                return (
                  <div
                    key={req.id}
                    className={`p-5 transition-colors ${isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-display text-base font-bold text-slate-900">
                          {req.bloodGroup} · {req.unitsNeeded} unit{req.unitsNeeded === 1 ? '' : 's'}
                        </p>
                        <p className="text-sm text-slate-700 mt-0.5">{req.hospitalName}</p>
                      </div>
                      <span className={`text-xs ${urgencyClass}`}>{urgencyLabel}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5">
                      Patient: {req.patientName} · Status: {req.status} · Accepts {COMPATIBLE_DONORS[req.bloodGroup].join(', ')}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <button
                        onClick={() => runAiMatch(req)}
                        disabled={matching}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {matching && isSelected ? 'Matching...' : 'Match Suitable Donors'}
                      </button>
                      {req.contactDigits && (
                        <a
                          href={
                            buildWhatsAppUrl(
                              req.contactDigits,
                              `PulseLink dispatch update regarding the ${req.bloodGroup} request at ${req.hospitalName}.`
                            ) || '#'
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp Desk
                        </a>
                      )}
                      {user?.uid === req.requesterId && req.status === 'open' && (
                        <button
                          onClick={() => handleMarkMatched(req)}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900 ml-auto cursor-pointer"
                        >
                          Mark Matched
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: AI Matching Results */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900">
              Ranked Compatible Donors
            </h2>
            {matchResult && (
              <span className="font-mono text-xs text-slate-500">
                Target {matchResult.targetBloodGroup}
              </span>
            )}
          </div>

          <div className="p-6">
            {!user && donors.length === 0 && (
              <div className="text-center py-10 text-sm text-slate-600">
                <p className="mb-3">Sign in to view consented donors and run AI clinical matching.</p>
                <button
                  onClick={onOpenAuthPrompt}
                  className="px-4 py-2 bg-red-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            )}

            {matchError && (
              <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-sm text-red-900">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{matchError}</span>
              </div>
            )}

            {matching && (
              <div className="py-12 text-center text-sm text-slate-600">
                Evaluating ABO/Rh compatibility, distance, and eligibility window...
              </div>
            )}

            {!matching && !matchResult && !matchError && (user || donors.length > 0) && (
              <div className="py-12 text-center text-sm text-slate-500">
                <p>Select a request on the left and click Match Suitable Donors to generate a ranked shortlist.</p>
                {selectedRequest && (
                  <p className="mt-2 text-xs text-slate-400">
                    Compatible donor blood groups for {selectedRequest.bloodGroup}: {COMPATIBLE_DONORS[selectedRequest.bloodGroup].join(', ')}
                  </p>
                )}
              </div>
            )}

            {!matching && matchResult && (
              <div>
                <div className="mb-6 pb-4 border-b border-slate-100">
                  <p className="text-xs font-medium text-emerald-700 flex items-center gap-1.5 mb-1">
                    <CheckCircle2 className="w-4 h-4" />
                    Compatible blood groups: {matchResult.compatibleGroups.join(', ')}
                  </p>
                  <p className="text-sm text-slate-700 leading-relaxed">{matchResult.summaryNote}</p>
                </div>

                {matchResult.matches.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">
                    No compatible available donors are currently published. Ask donors to publish their live location from the Live Map.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {matchResult.matches.map((m, idx) => {
                      const waUrl =
                        m.whatsappOptIn && m.whatsappDigits
                          ? buildWhatsAppUrl(
                              m.whatsappDigits,
                              `Hello ${m.displayName}, PulseLink identified you as a compatible ${m.bloodGroup} match for an urgent request at ${selectedRequest?.hospitalName || 'a nearby hospital'} (${m.distanceKm} km away). Are you available to donate?`
                            )
                          : null;
                      return (
                        <div key={m.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <span className="font-mono text-xs text-slate-400 tabular-nums">
                                0{idx + 1}.
                              </span>
                              <span className="font-display font-bold text-slate-900">
                                {m.displayName}
                              </span>
                              <span className="font-mono text-xs font-semibold text-red-700">
                                {m.bloodGroup}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span className="text-xs font-medium text-slate-700">
                                {m.priorityTier}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                {m.city || 'Nearby'} ({m.distanceKm} km)
                              </span>
                              <span>·</span>
                              <span>{m.eligibleWindow ? 'Eligible window' : 'Recent donation'}</span>
                              <span>·</span>
                              <span>{m.phoneVerified ? 'OTP verified' : 'Unverified mobile'}</span>
                            </p>
                            <p className="text-sm text-slate-700 pt-1">{m.rationale}</p>
                            <p className="text-xs text-slate-500">Next step: {m.recommendedAction}</p>
                          </div>

                          <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
                            <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                              {m.matchScore}%
                            </span>
                            {waUrl ? (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                WhatsApp
                              </a>
                            ) : (
                              <span className="text-xs text-slate-400">No WhatsApp</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
