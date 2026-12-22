import React, { useEffect, useState, useCallback } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { X, ShieldCheck } from 'lucide-react';
import {
  AppRoute,
  Appointment,
  BloodRequest,
  BloodStockItem,
  DonationRecord,
  DonorListing,
  LatLngLiteral,
  NearbyHospital,
} from './types';
import { db, OperationType, handleFirestoreError } from './lib/firebase';
import { useAuth } from './context/AuthContext';
import { Header } from './components/Header';
import { HomeView } from './components/HomeView';
import { LiveMapView } from './components/LiveMapView';
import { AiMatchView } from './components/AiMatchView';
import { ContactDonorsView } from './components/ContactDonorsView';
import { DonateView } from './components/DonateView';
import { AnalyticsView } from './components/AnalyticsView';
import { AdminView } from './components/AdminView';
import { Footer } from './components/Footer';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

export default function App() {
  const { user, authReady, signingIn, authError, signInWithGoogle } = useAuth();
  const [route, setRoute] = useState<AppRoute>('home');
  const [quotaWarning, setQuotaWarning] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);

  // Shared live state
  const [userLocation, setUserLocation] = useState<LatLngLiteral | null>(null);
  const [hospitals, setHospitals] = useState<NearbyHospital[]>([]);
  const [preselectedHospital, setPreselectedHospital] = useState<NearbyHospital | null>(null);

  // Firestore collections
  const [stockItems, setStockItems] = useState<BloodStockItem[]>([]);
  const [donors, setDonors] = useState<DonorListing[]>([]);
  const [requests, setRequests] = useState<BloodRequest[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [donations, setDonations] = useState<DonationRecord[]>([]);

  // Listen for Google Maps Demo Key quota exceeded events
  useEffect(() => {
    const handler = () => setQuotaWarning(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  // Load public non-PII blood stock inventory
  const loadStock = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'bloodStock'), where('unitsTarget', '>=', 1), limit(20))
      );
      setStockItems(
        snap.docs.map((d) => ({ ...(d.data() as BloodStockItem), id: d.id }))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'bloodStock');
    }
  }, []);

  // Load authenticated scoped collections
  const loadAuthenticatedData = useCallback(async () => {
    if (!authReady || !user) {
      setDonors([]);
      setRequests([]);
      setAppointments([]);
      setDonations([]);
      return;
    }

    try {
      const [donorsSnap, reqSnap, aptSnap, donHistSnap] = await Promise.all([
        getDocs(query(collection(db, 'donors'), where('available', '==', true), limit(50))),
        getDocs(
          query(collection(db, 'bloodRequests'), where('status', 'in', ['open', 'matched']), limit(50))
        ),
        getDocs(query(collection(db, 'appointments'), where('donorId', '==', user.uid), limit(50))),
        getDocs(query(collection(db, 'donations'), where('donorId', '==', user.uid), limit(50))),
      ]);

      setDonors(donorsSnap.docs.map((d) => ({ ...(d.data() as DonorListing), id: d.id })));
      setRequests(reqSnap.docs.map((d) => ({ ...(d.data() as BloodRequest), id: d.id })));
      setAppointments(aptSnap.docs.map((d) => ({ ...(d.data() as Appointment), id: d.id })));
      setDonations(donHistSnap.docs.map((d) => ({ ...(d.data() as DonationRecord), id: d.id })));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'authenticated-collections');
    }
  }, [authReady, user]);

  useEffect(() => {
    void loadStock();
  }, [loadStock]);

  useEffect(() => {
    void loadAuthenticatedData();
  }, [loadAuthenticatedData]);

  const refreshAll = useCallback(() => {
    void loadStock();
    void loadAuthenticatedData();
  }, [loadStock, loadAuthenticatedData]);

  const handleBookAtHospital = (hospital: NearbyHospital) => {
    setPreselectedHospital(hospital);
    setRoute('donate');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['places', 'marker', 'routes', 'geometry']}
      language="en"
    >
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        {quotaWarning && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        <Header
          activeRoute={route}
          onNavigate={setRoute}
          onOpenAuthPrompt={() => setShowAuthModal(true)}
        />

        <main className="flex-1">
          {route === 'home' && (
            <HomeView
              stockItems={stockItems}
              activeDonorCount={donors.length}
              openRequestCount={requests.length}
              nearbyHospitalCount={hospitals.length}
              onNavigate={setRoute}
            />
          )}

          {route === 'map' && (
            <LiveMapView
              donors={donors}
              requests={requests}
              hospitals={hospitals}
              userLocation={userLocation}
              onUserLocationChange={setUserLocation}
              onHospitalsChange={setHospitals}
              onBookAtHospital={handleBookAtHospital}
              onOpenAuthPrompt={() => setShowAuthModal(true)}
              onDonorSaved={refreshAll}
            />
          )}

          {route === 'match' && (
            <AiMatchView
              donors={donors}
              requests={requests}
              hospitals={hospitals}
              userLocation={userLocation}
              onRefreshData={refreshAll}
              onOpenAuthPrompt={() => setShowAuthModal(true)}
            />
          )}

          {route === 'contact' && (
            <ContactDonorsView
              donors={donors}
              requests={requests}
              hospitals={hospitals}
              userLocation={userLocation}
              onOpenAuthPrompt={() => setShowAuthModal(true)}
              onNavigateMap={() => {
                setRoute('map');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {route === 'donate' && (
            <DonateView
              hospitals={hospitals}
              appointments={appointments}
              donations={donations}
              preselectedHospital={preselectedHospital}
              onRefreshData={refreshAll}
              onOpenAuthPrompt={() => setShowAuthModal(true)}
            />
          )}

          {route === 'analytics' && <AnalyticsView stockItems={stockItems} />}

          {route === 'admin' && (
            <AdminView
              stockItems={stockItems}
              requests={requests}
              donors={donors}
              userLocation={userLocation}
              onRefreshData={refreshAll}
              onOpenAuthPrompt={() => setShowAuthModal(true)}
            />
          )}
        </main>

        <Footer onNavigate={setRoute} />

        {/* User-triggered Google Sign-In Modal */}
        {showAuthModal && !user && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg relative">
              <button
                onClick={() => setShowAuthModal(false)}
                className="absolute top-4 right-4 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close sign in dialog"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="w-10 h-10 rounded-lg bg-red-50 text-red-700 flex items-center justify-center mb-4">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900 mb-2">
                Sign in to PulseLink
              </h2>
              <p className="text-sm text-slate-600 mb-6">
                Sign in with your verified Google account to publish your live donor location, post blood requests, verify your mobile number via OTP, schedule appointments, and access your QR identity pass.
              </p>
              {authError && (
                <p className="mb-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {authError}
                </p>
              )}
              <button
                onClick={async () => {
                  await signInWithGoogle();
                  setShowAuthModal(false);
                }}
                disabled={signingIn}
                className="w-full py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {signingIn ? 'Signing in...' : 'Continue with Google'}
              </button>
            </div>
          </div>
        )}
      </div>
    </APIProvider>
  );
}
