import React, { useState, useEffect, useCallback } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { Shield, CheckCircle2, Database, Users, Droplet, CalendarCheck } from 'lucide-react';
import {
  Appointment,
  BloodRequest,
  BloodStockItem,
  DonationRecord,
  DonorListing,
  LatLngLiteral,
  RequestStatus,
  UserProfile,
} from '../types';
import {
  INITIAL_STOCK_BASELINE,
  bloodGroupToDocId,
  computeStockStatus,
} from '../lib/blood';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';

interface AdminViewProps {
  stockItems: BloodStockItem[];
  requests: BloodRequest[];
  donors: DonorListing[];
  userLocation: LatLngLiteral | null;
  onRefreshData: () => void;
  onOpenAuthPrompt: () => void;
}

export function AdminView({
  stockItems,
  requests,
  donors,
  userLocation,
  onRefreshData,
  onOpenAuthPrompt,
}: AdminViewProps) {
  const { user, isAdmin } = useAuth();
  const [adminTab, setAdminTab] = useState<'requests' | 'stock' | 'users' | 'records'>('requests');
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [allAppointments, setAllAppointments] = useState<Appointment[]>([]);
  const [allDonations, setAllDonations] = useState<DonationRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAdminCollections = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const [usersSnap, aptSnap, donSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(50))),
        getDocs(query(collection(db, 'appointments'), limit(50))),
        getDocs(query(collection(db, 'donations'), limit(50))),
      ]);
      setUsersList(usersSnap.docs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id })));
      setAllAppointments(aptSnap.docs.map((d) => ({ ...(d.data() as Appointment), id: d.id })));
      setAllDonations(donSnap.docs.map((d) => ({ ...(d.data() as DonationRecord), id: d.id })));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'admin-collections');
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void loadAdminCollections();
    }
  }, [isAdmin, loadAdminCollections]);

  const handleInitStock = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const batch = writeBatch(db);
      INITIAL_STOCK_BASELINE.forEach((item) => {
        const ref = doc(db, 'bloodStock', bloodGroupToDocId(item.bloodGroup));
        batch.set(ref, { ...item, updatedAt: serverTimestamp() });
      });
      await batch.commit();
      setNotice('Initialized 8 blood stock records in Firestore.');
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'bloodStock');
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustStock = async (item: BloodStockItem, delta: number) => {
    const nextUnits = Math.max(0, item.unitsAvailable + delta);
    const nextStatus = computeStockStatus(nextUnits, item.unitsTarget);
    try {
      await updateDoc(doc(db, 'bloodStock', item.id), {
        unitsAvailable: nextUnits,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `bloodStock/${item.id}`);
    }
  };

  const handleRequestStatus = async (req: BloodRequest, status: RequestStatus) => {
    try {
      await updateDoc(doc(db, 'bloodRequests', req.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `bloodRequests/${req.id}`);
    }
  };

  const handleVerifyDonation = async (record: DonationRecord) => {
    try {
      await updateDoc(doc(db, 'donations', record.id), {
        verified: true,
      });
      await loadAdminCollections();
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `donations/${record.id}`);
    }
  };

  const handleCompleteAppointment = async (apt: Appointment) => {
    try {
      await updateDoc(doc(db, 'appointments', apt.id), {
        status: 'completed',
        updatedAt: serverTimestamp(),
      });
      await loadAdminCollections();
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `appointments/${apt.id}`);
    }
  };

  const handleAddSampleDonors = async () => {
    setBusy(true);
    setNotice(null);
    const base = userLocation || { lat: 13.0827, lng: 80.2707 };
    const samples = [
      { id: 'sample_donor_1', name: 'Ananya Krishnan', bg: 'O-', city: 'Central District', dLat: 0.014, dLng: 0.012, total: 6, phone: '919840100001' },
      { id: 'sample_donor_2', name: 'Karthik Rajan', bg: 'A+', city: 'South Zone', dLat: -0.018, dLng: 0.015, total: 4, phone: '919840100002' },
      { id: 'sample_donor_3', name: 'Meera Nair', bg: 'O+', city: 'East Sector', dLat: 0.011, dLng: -0.021, total: 9, phone: '919840100003' },
      { id: 'sample_donor_4', name: 'Siddharth Verma', bg: 'B+', city: 'North Avenue', dLat: 0.025, dLng: -0.008, total: 2, phone: '919840100004' },
      { id: 'sample_donor_5', name: 'Priya Subramanian', bg: 'AB-', city: 'West Corridor', dLat: -0.012, dLng: -0.019, total: 5, phone: '919840100005' },
    ];
    try {
      for (const s of samples) {
        await setDoc(doc(db, 'donors', s.id), {
          ownerId: user!.uid,
          displayName: s.name,
          bloodGroup: s.bg,
          available: true,
          city: s.city,
          lat: base.lat + s.dLat,
          lng: base.lng + s.dLng,
          lastDonationDate: '2026-08-10',
          totalDonations: s.total,
          phoneVerified: true,
          whatsappOptIn: true,
          whatsappDigits: s.phone,
          updatedAt: serverTimestamp(),
        });
      }
      setNotice('Added 5 sample donor listings near the active map center for testing.');
      onRefreshData();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'donors');
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-20 text-center">
        <Shield className="w-10 h-10 mx-auto text-slate-400 mb-4" />
        <h1 className="font-display text-2xl font-bold text-slate-900 mb-2">
          Administrator Console
        </h1>
        <p className="text-sm text-slate-600 mb-6">
          Sign in with a verified PulseLink administrator account to manage users, requests, appointments, blood stock, and donation certificates.
        </p>
        <button
          onClick={onOpenAuthPrompt}
          className="px-5 py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-20 text-center">
        <Shield className="w-10 h-10 mx-auto text-amber-600 mb-4" />
        <h1 className="font-display text-2xl font-bold text-slate-900 mb-2">
          Administrator Access Required
        </h1>
        <p className="text-sm text-slate-600">
          Your signed-in account ({user.email}) is registered as a standard donor. Contact the PulseLink network administrator if you require elevated privileges.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Admin Operations Console
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage regional blood requests, users, donation verification, appointments, and live inventory.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {stockItems.length === 0 && (
            <button
              onClick={handleInitStock}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Database className="w-3.5 h-3.5" />
              Initialize Blood Stock
            </button>
          )}
          <button
            onClick={handleAddSampleDonors}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Droplet className="w-3.5 h-3.5" />
            Add Test Donors Near Map
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Segmented Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
        {(
          [
            { id: 'requests', label: `Requests (${requests.length})` },
            { id: 'stock', label: `Stock (${stockItems.length})` },
            { id: 'users', label: `Users (${usersList.length})` },
            { id: 'records', label: `Verify & Appointments (${allDonations.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setAdminTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              adminTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {adminTab === 'requests' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3">Patient</th>
                  <th className="px-5 py-3">Group</th>
                  <th className="px-5 py-3 text-right">Units</th>
                  <th className="px-5 py-3">Hospital</th>
                  <th className="px-5 py-3">Urgency</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                      No blood requests submitted yet.
                    </td>
                  </tr>
                ) : (
                  requests.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-medium text-slate-900">{r.patientName}</td>
                      <td className="px-5 py-3 font-mono font-semibold text-red-700">{r.bloodGroup}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">{r.unitsNeeded}</td>
                      <td className="px-5 py-3 text-slate-700">{r.hospitalName}</td>
                      <td className="px-5 py-3 capitalize text-xs">{r.urgency}</td>
                      <td className="px-5 py-3 capitalize text-xs font-medium">{r.status}</td>
                      <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                        {r.status !== 'matched' && r.status !== 'fulfilled' && (
                          <button
                            onClick={() => handleRequestStatus(r, 'matched')}
                            className="text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                          >
                            Match
                          </button>
                        )}
                        {r.status !== 'fulfilled' && (
                          <button
                            onClick={() => handleRequestStatus(r, 'fulfilled')}
                            className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                          >
                            Fulfill
                          </button>
                        )}
                        {r.status !== 'cancelled' && r.status !== 'fulfilled' && (
                          <button
                            onClick={() => handleRequestStatus(r, 'cancelled')}
                            className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adminTab === 'stock' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {stockItems.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">Firestore blood stock inventory has not been initialized yet.</p>
              <button
                onClick={handleInitStock}
                disabled={busy}
                className="px-4 py-2 bg-red-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Initialize 8 Blood Groups
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-5 py-3">Blood Group</th>
                    <th className="px-5 py-3 text-right">Available</th>
                    <th className="px-5 py-3 text-right">Target</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Adjust</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockItems.map((s) => (
                    <tr key={s.id}>
                      <td className="px-5 py-3 font-mono font-bold text-slate-900">{s.bloodGroup}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">{s.unitsAvailable}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-500">{s.unitsTarget}</td>
                      <td className="px-5 py-3 capitalize text-xs font-medium">{s.status}</td>
                      <td className="px-5 py-3 text-right space-x-2">
                        <button
                          onClick={() => handleAdjustStock(s, -5)}
                          className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          -5
                        </button>
                        <button
                          onClick={() => handleAdjustStock(s, -1)}
                          className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          -1
                        </button>
                        <button
                          onClick={() => handleAdjustStock(s, 1)}
                          className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          +1
                        </button>
                        <button
                          onClick={() => handleAdjustStock(s, 5)}
                          className="px-2.5 py-1 text-xs font-mono bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                        >
                          +5
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {adminTab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center gap-2 text-sm font-semibold text-slate-800">
            <Users className="w-4 h-4" />
            Registered Users ({usersList.length}) · Active Map Donors ({donors.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Email</th>
                  <th className="px-5 py-3">Blood Group</th>
                  <th className="px-5 py-3">Mobile OTP</th>
                  <th className="px-5 py-3">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usersList.map((u) => (
                  <tr key={u.uid}>
                    <td className="px-5 py-3 font-medium text-slate-900">{u.displayName}</td>
                    <td className="px-5 py-3 text-slate-600 text-xs">{u.email}</td>
                    <td className="px-5 py-3 font-mono font-semibold text-red-700">{u.bloodGroup}</td>
                    <td className="px-5 py-3 text-xs">{u.phoneVerified ? 'Verified' : 'Unverified'}</td>
                    <td className="px-5 py-3 text-xs capitalize">{u.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adminTab === 'records' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-bold text-slate-900">
              Donation Records ({allDonations.length})
            </div>
            <div className="divide-y divide-slate-100">
              {allDonations.length === 0 ? (
                <p className="p-6 text-sm text-slate-500 text-center">No donation records submitted.</p>
              ) : (
                allDonations.map((d) => (
                  <div key={d.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {d.donorName} · <span className="font-mono text-red-700">{d.bloodGroup}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {d.hospitalName} · {d.donationDate} · {d.certificateCode}
                      </p>
                    </div>
                    {d.verified ? (
                      <span className="text-xs font-medium text-emerald-700">Verified</span>
                    ) : (
                      <button
                        onClick={() => handleVerifyDonation(d)}
                        className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded cursor-pointer"
                      >
                        Approve
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarCheck className="w-4 h-4" />
              Appointments ({allAppointments.length})
            </div>
            <div className="divide-y divide-slate-100">
              {allAppointments.length === 0 ? (
                <p className="p-6 text-sm text-slate-500 text-center">No scheduled appointments.</p>
              ) : (
                allAppointments.map((a) => (
                  <div key={a.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {a.donorName} · {a.hospitalName}
                      </p>
                      <p className="text-xs text-slate-500 font-mono">
                        {a.scheduledDate} · {a.timeSlot} · {a.status}
                      </p>
                    </div>
                    {a.status === 'scheduled' && (
                      <button
                        onClick={() => handleCompleteAppointment(a)}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded cursor-pointer"
                      >
                        Complete
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
