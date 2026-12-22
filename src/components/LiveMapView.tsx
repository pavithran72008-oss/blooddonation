import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  useMap,
  useMapsLibrary,
  useAdvancedMarkerRef,
  Pin,
} from '@vis.gl/react-google-maps';
import {
  LocateFixed,
  Navigation,
  MessageCircle,
  CalendarPlus,
  Building2,
  Droplet,
  AlertCircle,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import {
  BLOOD_GROUPS,
  BloodGroup,
  BloodRequest,
  DonorListing,
  LatLngLiteral,
  NearbyHospital,
} from '../types';
import { buildWhatsAppUrl, haversineKm, sanitizePhoneDigits } from '../lib/blood';
import { db, OperationType, handleFirestoreError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';

interface LiveMapViewProps {
  donors: DonorListing[];
  requests: BloodRequest[];
  hospitals: NearbyHospital[];
  userLocation: LatLngLiteral | null;
  onUserLocationChange: (loc: LatLngLiteral) => void;
  onHospitalsChange: (items: NearbyHospital[]) => void;
  onBookAtHospital: (hospital: NearbyHospital) => void;
  onOpenAuthPrompt: () => void;
  onDonorSaved: () => void;
}

const DEFAULT_FALLBACK_CENTER: LatLngLiteral = { lat: 13.0827, lng: 80.2707 }; // Initial neutral map center before GPS permission

function isQuotaError(err: unknown): boolean {
  const s = String(err instanceof Error ? err.message : err);
  return (
    s.includes('429') ||
    s.includes('RESOURCE_EXHAUSTED') ||
    s.includes('OVER_QUERY_LIMIT') ||
    s.includes('QuotaExceeded')
  );
}

interface RouteOverlayProps {
  origin: LatLngLiteral | null;
  destination: LatLngLiteral | null;
  onSummary: (summary: { distanceKm: number; durationMin: number } | null) => void;
  onRouteError: (msg: string | null) => void;
}

interface MapPolylineLike {
  setOptions: (opts: { strokeColor: string; strokeWeight: number; strokeOpacity: number }) => void;
  setMap: (map: unknown) => void;
  getMap: () => unknown;
}

interface ComputedRouteLike {
  createPolylines: () => MapPolylineLike[];
  viewport?: unknown;
  distanceMeters?: number;
  durationMillis?: number;
}

interface RoutesLibLike {
  Route: {
    computeRoutes: (req: {
      origin: LatLngLiteral;
      destination: LatLngLiteral;
      travelMode: 'DRIVING';
      fields: string[];
    }) => Promise<{ routes?: ComputedRouteLike[] }>;
  };
}

interface PlaceLike {
  id?: string;
  displayName?: string;
  formattedAddress?: string;
  businessStatus?: string;
  googleMapsURI?: string;
  location?: { lat: () => number; lng: () => number } | null;
}

interface PlacesLibLike {
  SearchNearbyRankPreference: { DISTANCE: unknown };
  Place: {
    searchNearby: (req: Record<string, unknown>) => Promise<{ places?: PlaceLike[] }>;
  };
}

function RouteOverlay({ origin, destination, onSummary, onRouteError }: RouteOverlayProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes') as unknown as RoutesLibLike | null;
  const polylinesRef = useRef<MapPolylineLike[]>([]);
  const lastKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: Promise<{ routes?: ComputedRouteLike[] }> } | null>(null);
  const onSummaryRef = useRef(onSummary);
  const onRouteErrorRef = useRef(onRouteError);
  const originRef = useRef(origin);
  const destRef = useRef(destination);

  useEffect(() => {
    onSummaryRef.current = onSummary;
    onRouteErrorRef.current = onRouteError;
    originRef.current = origin;
    destRef.current = destination;
  });

  const originKey = origin ? `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}` : '';
  const destKey = destination ? `${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}` : '';

  useEffect(() => {
    if (!originKey || !destKey) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastKeyRef.current = null;
      inFlightRef.current = null;
      onSummaryRef.current(null);
      onRouteErrorRef.current(null);
      return;
    }

    if (!map || !routesLib || !originRef.current || !destRef.current) return;

    const requestKey = `${originKey}->${destKey}`;
    if (lastKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: Promise<{ routes?: ComputedRouteLike[] }>;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      onRouteErrorRef.current(null);

      activePromise = routesLib.Route.computeRoutes({
        origin: originRef.current,
        destination: destRef.current,
        travelMode: 'DRIVING',
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      });
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastKeyRef.current = requestKey;
        if (!routes || routes.length === 0) {
          onSummaryRef.current(null);
          onRouteErrorRef.current('No driving route returned for this destination.');
          return;
        }
        const primary = routes[0];
        const lines = primary.createPolylines();
        lines.forEach((polyline: MapPolylineLike) => {
          polyline.setOptions({ strokeColor: '#b91c1c', strokeWeight: 5, strokeOpacity: 0.9 });
          polyline.setMap(map);
        });
        polylinesRef.current = lines;
        if (primary.viewport) {
          map.fitBounds(primary.viewport as Parameters<typeof map.fitBounds>[0], 64);
        }
        onSummaryRef.current({
          distanceKm: Math.round(((primary.distanceMeters ?? 0) / 1000) * 10) / 10,
          durationMin: Math.max(1, Math.round((primary.durationMillis ?? 0) / 60000)),
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastKeyRef.current = requestKey;
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onSummaryRef.current(null);
        onRouteErrorRef.current('Unable to calculate driving route right now.');
        console.error('Route computation error:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originKey, destKey]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

interface HospitalScannerProps {
  center: LatLngLiteral | null;
  radiusMeters: number;
  scanNonce: number;
  onHospitals: (items: NearbyHospital[]) => void;
  onLoading: (v: boolean) => void;
  onError: (msg: string | null) => void;
}

function HospitalScanner({
  center,
  radiusMeters,
  scanNonce,
  onHospitals,
  onLoading,
  onError,
}: HospitalScannerProps) {
  const map = useMap();
  const placesLib = useMapsLibrary('places') as unknown as PlacesLibLike | null;
  const lastScanKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: Promise<{ places?: PlaceLike[] }> } | null>(null);
  const centerRef = useRef(center);
  const onHospitalsRef = useRef(onHospitals);
  const onLoadingRef = useRef(onLoading);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    centerRef.current = center;
    onHospitalsRef.current = onHospitals;
    onLoadingRef.current = onLoading;
    onErrorRef.current = onError;
  });

  const centerKey = center ? `${center.lat.toFixed(3)},${center.lng.toFixed(3)}` : '';

  useEffect(() => {
    if (!placesLib || !centerKey || !centerRef.current) return;
    const clampedRadius = Math.min(Math.max(radiusMeters, 1000), 50000);
    const requestKey = `${centerKey}:${clampedRadius}:${scanNonce}`;
    if (lastScanKeyRef.current === requestKey) return;

    let cancelled = false;
    let activePromise: Promise<{ places?: PlaceLike[] }>;
    const currentCenter = centerRef.current;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      onLoadingRef.current(true);
      onErrorRef.current(null);
      activePromise = placesLib.Place.searchNearby({
        fields: ['displayName', 'location', 'formattedAddress', 'businessStatus', 'googleMapsURI'],
        locationRestriction: {
          center: currentCenter,
          radius: clampedRadius,
        },
        includedPrimaryTypes: ['hospital'],
        maxResultCount: 15,
        rankPreference: placesLib.SearchNearbyRankPreference.DISTANCE,
        language: 'en',
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
      });
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ places }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastScanKeyRef.current = requestKey;
        onLoadingRef.current(false);

        const mapped: NearbyHospital[] = (places || [])
          .filter((p): p is PlaceLike & { location: { lat: () => number; lng: () => number } } => p.location != null)
          .map((p, idx) => {
            const loc = {
              lat: p.location.lat(),
              lng: p.location.lng(),
            };
            return {
              id: p.id || `hospital-${idx}-${loc.lat.toFixed(4)}`,
              name: p.displayName || 'Hospital',
              address: p.formattedAddress || 'Address unavailable',
              location: loc,
              distanceKm: haversineKm(currentCenter.lat, currentCenter.lng, loc.lat, loc.lng),
              businessStatus: p.businessStatus || undefined,
              googleMapsUri: p.googleMapsURI || undefined,
            };
          })
          .sort((a, b) => a.distanceKm - b.distanceKm);

        onHospitalsRef.current(mapped);
        if (map && mapped.length > 0) {
          map.panTo(currentCenter);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastScanKeyRef.current = requestKey;
        onLoadingRef.current(false);
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onErrorRef.current('Unable to fetch nearby hospitals from Google Maps right now.');
        console.error('Nearby hospital search failed:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [placesLib, map, centerKey, radiusMeters, scanNonce]);

  return null;
}

function SelectedMarkerInfo({
  position,
  title,
  subtitle,
  meta,
  actions,
  onClose,
}: {
  position: LatLngLiteral;
  title: string;
  subtitle?: string;
  meta?: string;
  actions?: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <InfoWindow position={position} maxWidth={290} onCloseClick={onClose}>
      <div className="p-1 text-slate-900">
        <p className="font-display text-sm font-bold leading-snug mb-1">{title}</p>
        {subtitle && <p className="text-xs text-slate-600 mb-1">{subtitle}</p>}
        {meta && <p className="text-xs font-mono text-slate-700 mb-2">{meta}</p>}
        {actions && <div className="flex flex-wrap items-center gap-2 pt-1">{actions}</div>}
      </div>
    </InfoWindow>
  );
}

function UserLocationPin({ position }: { position: LatLngLiteral }) {
  const [markerRef] = useAdvancedMarkerRef();
  return (
    <AdvancedMarker ref={markerRef} position={position} title="Your live location" zIndex={30}>
      <div className="w-5 h-5 rounded-full bg-blue-600 border-3 border-white shadow-md" />
    </AdvancedMarker>
  );
}

export function LiveMapView({
  donors,
  requests,
  hospitals,
  userLocation,
  onUserLocationChange,
  onHospitalsChange,
  onBookAtHospital,
  onOpenAuthPrompt,
  onDonorSaved,
}: LiveMapViewProps) {
  const { user, profile } = useAuth();
  const [tracking, setTracking] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [radiusMeters, setRadiusMeters] = useState(10000);
  const [scanNonce, setScanNonce] = useState(0);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [layerFilter, setLayerFilter] = useState<'all' | 'hospitals' | 'donors' | 'requests'>('all');
  const [bloodFilter, setBloodFilter] = useState<'ALL' | BloodGroup>('ALL');

  const [selectedEntity, setSelectedEntity] = useState<
    | { kind: 'hospital'; item: NearbyHospital }
    | { kind: 'donor'; item: DonorListing }
    | { kind: 'request'; item: BloodRequest }
    | null
  >(null);

  const [routeDestination, setRouteDestination] = useState<LatLngLiteral | null>(null);
  const [routeLabel, setRouteLabel] = useState<string | null>(null);
  const [routeSummary, setRouteSummary] = useState<{ distanceKm: number; durationMin: number } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Donor live sharing form
  const [shareOpen, setShareOpen] = useState(false);
  const [donorCity, setDonorCity] = useState('');
  const [donorBlood, setDonorBlood] = useState<BloodGroup>(profile?.bloodGroup || 'O+');
  const [donorAvailable, setDonorAvailable] = useState(true);
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [whatsappPhone, setWhatsappPhone] = useState(profile?.phone || '');
  const [savingDonor, setSavingDonor] = useState(false);
  const [donorSaveMessage, setDonorSaveMessage] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTracking(false);
  }, []);

  const startLiveTracking = useCallback(() => {
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported in this browser.');
      return;
    }
    setTracking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onUserLocationChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setScanNonce((n) => n + 1);
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission denied. Allow GPS access in your browser to scan hospitals around you.'
            : 'Unable to determine GPS position right now.'
        );
        setTracking(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
    );

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        onUserLocationChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        // Keep last valid location on transient watch errors
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
    );
  }, [onUserLocationChange]);

  useEffect(() => {
    // Request initial position automatically on first visit to Live Map
    if (!userLocation && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          onUserLocationChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          setTracking(true);
        },
        () => {
          // Wait for manual user trigger if browser blocks passive geolocation
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
      );
    }
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [onUserLocationChange, userLocation]);

  const effectiveCenter = userLocation || DEFAULT_FALLBACK_CENTER;

  const filteredDonors = useMemo(
    () =>
      donors.filter((d) => (bloodFilter === 'ALL' ? true : d.bloodGroup === bloodFilter)),
    [donors, bloodFilter]
  );

  const filteredRequests = useMemo(
    () =>
      requests.filter(
        (r) =>
          (r.status === 'open' || r.status === 'matched') &&
          (bloodFilter === 'ALL' ? true : r.bloodGroup === bloodFilter)
      ),
    [requests, bloodFilter]
  );

  const handleSaveDonorLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuthPrompt();
      return;
    }
    if (!userLocation) {
      setDonorSaveMessage('Enable Live GPS first so your coordinates can be saved.');
      return;
    }
    setSavingDonor(true);
    setDonorSaveMessage(null);
    const digits = sanitizePhoneDigits(whatsappPhone);
    try {
      await setDoc(doc(db, 'donors', user.uid), {
        ownerId: user.uid,
        displayName: (profile?.displayName || user.displayName || 'PulseLink Donor').slice(0, 120),
        bloodGroup: donorBlood,
        available: donorAvailable,
        city: donorCity.trim().slice(0, 100) || 'Nearby area',
        lat: userLocation.lat,
        lng: userLocation.lng,
        lastDonationDate: '',
        totalDonations: 0,
        phoneVerified: Boolean(profile?.phoneVerified),
        whatsappOptIn: whatsappOptIn && digits.length >= 8,
        whatsappDigits: whatsappOptIn ? digits : '',
        updatedAt: serverTimestamp(),
      });
      setDonorSaveMessage('Your live donor listing has been updated.');
      onDonorSaved();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `donors/${user.uid}`);
    } finally {
      setSavingDonor(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-10">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Live Hospital & Donor Map
          </h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Real-time Google Maps view of hospitals near your GPS location, opted-in blood donors, and open emergency requests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {tracking ? (
            <button
              onClick={stopTracking}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" aria-hidden="true" />
              Live GPS Active
            </button>
          ) : (
            <button
              onClick={startLiveTracking}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LocateFixed className="w-4 h-4" />
              Track My Location
            </button>
          )}

          <button
            onClick={() => setScanNonce((n) => n + 1)}
            disabled={scanLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${scanLoading ? 'animate-spin' : ''}`} />
            Rescan Hospitals
          </button>

          <button
            onClick={() => setShareOpen((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Droplet className="w-4 h-4 text-red-700" />
            {shareOpen ? 'Close Donor Form' : 'Publish My Location'}
          </button>
        </div>
      </div>

      {gpsError && (
        <div className="mb-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2.5 text-sm text-amber-900">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{gpsError}</span>
        </div>
      )}

      {scanError && (
        <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2.5 text-sm text-red-900">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{scanError}</span>
        </div>
      )}

      {shareOpen && (
        <form
          onSubmit={handleSaveDonorLocation}
          className="mb-6 bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-6 gap-4 items-end"
        >
          <div className="md:col-span-6 flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Publish Live Donor Availability
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Saves your current GPS coordinates so hospitals and AI donor matching can locate you. You can disable availability anytime.
              </p>
            </div>
            {userLocation && (
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                {userLocation.lat.toFixed(4)}, {userLocation.lng.toFixed(4)}
              </span>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
            <select
              value={donorBlood}
              onChange={(e) => setDonorBlood(e.target.value as BloodGroup)}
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Area / City</label>
            <input
              type="text"
              value={donorCity}
              onChange={(e) => setDonorCity(e.target.value)}
              placeholder="e.g. Adyar, Central"
              maxLength={100}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              WhatsApp Number (with country code)
            </label>
            <input
              type="tel"
              value={whatsappPhone}
              onChange={(e) => setWhatsappPhone(e.target.value)}
              placeholder="e.g. 919876543210"
              maxLength={20}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex flex-col gap-1.5 text-xs text-slate-700 pb-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={donorAvailable}
                onChange={(e) => setDonorAvailable(e.target.checked)}
                className="accent-red-700"
              />
              Available now
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappOptIn}
                onChange={(e) => setWhatsappOptIn(e.target.checked)}
                className="accent-red-700"
              />
              Allow WhatsApp contact
            </label>
          </div>

          <div>
            <button
              type="submit"
              disabled={savingDonor}
              className="w-full px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {savingDonor ? 'Saving...' : user ? 'Save Listing' : 'Sign In & Save'}
            </button>
          </div>

          {donorSaveMessage && (
            <p className="md:col-span-6 text-xs font-medium text-emerald-700">{donorSaveMessage}</p>
          )}
        </form>
      )}

      {/* Filter Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl px-4 py-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['all', 'hospitals', 'donors', 'requests'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setLayerFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer capitalize whitespace-nowrap shrink-0 ${
                layerFilter === tab
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'all' ? 'All Markers' : tab}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <label htmlFor="map-radius" className="text-slate-600 font-medium">
              Search radius
            </label>
            <select
              id="map-radius"
              value={radiusMeters}
              onChange={(e) => setRadiusMeters(Number(e.target.value))}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md font-mono text-xs"
            >
              <option value={3000}>3 km</option>
              <option value={5000}>5 km</option>
              <option value={10000}>10 km</option>
              <option value={25000}>25 km</option>
              <option value={50000}>50 km</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="map-blood" className="text-slate-600 font-medium">
              Blood group
            </label>
            <select
              id="map-blood"
              value={bloodFilter}
              onChange={(e) => setBloodFilter(e.target.value as 'ALL' | BloodGroup)}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md font-mono text-xs"
            >
              <option value="ALL">All groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Main Map + Results Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 h-[520px] lg:h-[620px]">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={effectiveCenter}
            defaultZoom={12}
            gestureHandling="greedy"
            disableDefaultUI={false}
            mapTypeControl={false}
            streetViewControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <HospitalScanner
              center={effectiveCenter}
              radiusMeters={radiusMeters}
              scanNonce={scanNonce}
              onHospitals={onHospitalsChange}
              onLoading={setScanLoading}
              onError={setScanError}
            />

            <RouteOverlay
              origin={userLocation || effectiveCenter}
              destination={routeDestination}
              onSummary={setRouteSummary}
              onRouteError={setRouteError}
            />

            {userLocation && <UserLocationPin position={userLocation} />}

            {(layerFilter === 'all' || layerFilter === 'hospitals') &&
              hospitals.map((h) => (
                <AdvancedMarker
                  key={h.id}
                  position={h.location}
                  title={h.name}
                  onClick={() => setSelectedEntity({ kind: 'hospital', item: h })}
                >
                  <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#ffffff" scale={0.95} />
                </AdvancedMarker>
              ))}

            {(layerFilter === 'all' || layerFilter === 'donors') &&
              filteredDonors.map((d) => (
                <AdvancedMarker
                  key={d.id}
                  position={{ lat: d.lat, lng: d.lng }}
                  title={`${d.displayName} (${d.bloodGroup})`}
                  onClick={() => setSelectedEntity({ kind: 'donor', item: d })}
                >
                  <Pin background="#15803d" borderColor="#ffffff" glyphColor="#ffffff" scale={0.9} />
                </AdvancedMarker>
              ))}

            {(layerFilter === 'all' || layerFilter === 'requests') &&
              filteredRequests.map((r) => (
                <AdvancedMarker
                  key={r.id}
                  position={{ lat: r.lat, lng: r.lng }}
                  title={`Urgent ${r.bloodGroup} — ${r.hospitalName}`}
                  onClick={() => setSelectedEntity({ kind: 'request', item: r })}
                >
                  <Pin background="#b91c1c" borderColor="#ffffff" glyphColor="#ffffff" scale={1.05} />
                </AdvancedMarker>
              ))}

            {selectedEntity?.kind === 'hospital' && (
              <SelectedMarkerInfo
                position={selectedEntity.item.location}
                title={selectedEntity.item.name}
                subtitle={selectedEntity.item.address}
                meta={`${selectedEntity.item.distanceKm} km away`}
                onClose={() => setSelectedEntity(null)}
                actions={
                  <>
                    <button
                      onClick={() => {
                        setRouteDestination(selectedEntity.item.location);
                        setRouteLabel(selectedEntity.item.name);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 text-white text-xs font-medium rounded cursor-pointer"
                    >
                      <Navigation className="w-3 h-3" />
                      Route
                    </button>
                    <button
                      onClick={() => onBookAtHospital(selectedEntity.item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-700 text-white text-xs font-medium rounded cursor-pointer"
                    >
                      <CalendarPlus className="w-3 h-3" />
                      Book
                    </button>
                    {selectedEntity.item.googleMapsUri && (
                      <a
                        href={selectedEntity.item.googleMapsUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 underline"
                      >
                        Maps <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </>
                }
              />
            )}

            {selectedEntity?.kind === 'donor' && (
              <SelectedMarkerInfo
                position={{ lat: selectedEntity.item.lat, lng: selectedEntity.item.lng }}
                title={selectedEntity.item.displayName}
                subtitle={`${selectedEntity.item.city} · ${selectedEntity.item.phoneVerified ? 'OTP Verified' : 'Unverified'}`}
                meta={`Blood Group ${selectedEntity.item.bloodGroup} · ${selectedEntity.item.totalDonations} donations`}
                onClose={() => setSelectedEntity(null)}
                actions={
                  <>
                    <button
                      onClick={() => {
                        setRouteDestination({ lat: selectedEntity.item.lat, lng: selectedEntity.item.lng });
                        setRouteLabel(selectedEntity.item.displayName);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 text-white text-xs font-medium rounded cursor-pointer"
                    >
                      <Navigation className="w-3 h-3" />
                      Route
                    </button>
                    {selectedEntity.item.whatsappOptIn && selectedEntity.item.whatsappDigits && (
                      <a
                        href={
                          buildWhatsAppUrl(
                            selectedEntity.item.whatsappDigits,
                            `Hello ${selectedEntity.item.displayName}, reaching out via PulseLink regarding an urgent ${selectedEntity.item.bloodGroup} blood donation need. Are you available to assist?`
                          ) || '#'
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white text-xs font-medium rounded"
                      >
                        <MessageCircle className="w-3 h-3" />
                        WhatsApp
                      </a>
                    )}
                  </>
                }
              />
            )}

            {selectedEntity?.kind === 'request' && (
              <SelectedMarkerInfo
                position={{ lat: selectedEntity.item.lat, lng: selectedEntity.item.lng }}
                title={`${selectedEntity.item.bloodGroup} Request · ${selectedEntity.item.urgency}`}
                subtitle={selectedEntity.item.hospitalName}
                meta={`${selectedEntity.item.unitsNeeded} unit(s) needed · Patient: ${selectedEntity.item.patientName}`}
                onClose={() => setSelectedEntity(null)}
                actions={
                  <>
                    <button
                      onClick={() => {
                        setRouteDestination({ lat: selectedEntity.item.lat, lng: selectedEntity.item.lng });
                        setRouteLabel(selectedEntity.item.hospitalName);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 text-white text-xs font-medium rounded cursor-pointer"
                    >
                      <Navigation className="w-3 h-3" />
                      Route
                    </button>
                    {selectedEntity.item.contactDigits && (
                      <a
                        href={
                          buildWhatsAppUrl(
                            selectedEntity.item.contactDigits,
                            `Hello, I saw your ${selectedEntity.item.bloodGroup} blood request on PulseLink for ${selectedEntity.item.hospitalName} and would like to help.`
                          ) || '#'
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white text-xs font-medium rounded"
                      >
                        <MessageCircle className="w-3 h-3" />
                        WhatsApp
                      </a>
                    )}
                  </>
                }
              />
            )}
          </GoogleMap>

          {/* Compact Route Summary Overlay */}
          {(routeSummary || routeError) && (
            <div className="absolute bottom-4 left-4 right-4 sm:right-auto sm:min-w-[280px] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-4 py-3 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-500">Driving route to {routeLabel || 'Destination'}</p>
                  {routeSummary ? (
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                      {routeSummary.distanceKm} km · {routeSummary.durationMin} min ETA
                    </p>
                  ) : (
                    <p className="text-xs text-red-700 mt-0.5">{routeError}</p>
                  )}
                </div>
                <button
                  onClick={() => {
                    setRouteDestination(null);
                    setRouteLabel(null);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Legend Strip */}
          <div className="absolute top-3 left-3 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-3 py-1.5 flex items-center gap-4 text-[11px] font-medium text-slate-700 shadow-sm">
            <span>Blue: You</span>
            <span>Slate: Hospitals ({hospitals.length})</span>
            <span>Green: Donors ({filteredDonors.length})</span>
            <span>Red: Requests ({filteredRequests.length})</span>
          </div>
        </div>

        {/* Side List Panel */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col h-[520px] lg:h-[620px] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Nearby Hospitals ({hospitals.length})
            </h2>
            <span className="text-xs text-slate-500">
              {scanLoading ? 'Scanning...' : userLocation ? 'GPS Locked' : 'Default Area'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {hospitals.length === 0 && !scanLoading && (
              <div className="p-6 text-center text-sm text-slate-500">
                <Building2 className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                <p>No hospitals loaded yet. Click Track My Location or Rescan Hospitals to query Google Maps.</p>
              </div>
            )}

            {hospitals.map((h) => (
              <div key={h.id} className="p-4 hover:bg-slate-50 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <button
                    onClick={() => setSelectedEntity({ kind: 'hospital', item: h })}
                    className="text-left font-medium text-sm text-slate-900 hover:text-red-700 cursor-pointer"
                  >
                    {h.name}
                  </button>
                  <span className="font-mono text-xs text-slate-600 tabular-nums shrink-0">
                    {h.distanceKm} km
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{h.address}</p>
                <div className="mt-2.5 flex items-center gap-3 text-xs font-medium">
                  <button
                    onClick={() => {
                      setRouteDestination(h.location);
                      setRouteLabel(h.name);
                      setSelectedEntity({ kind: 'hospital', item: h });
                    }}
                    className="inline-flex items-center gap-1 text-slate-800 hover:text-slate-950 cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    Directions
                  </button>
                  <button
                    onClick={() => onBookAtHospital(h)}
                    className="inline-flex items-center gap-1 text-red-700 hover:text-red-800 cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    Book Slot
                  </button>
                  {h.googleMapsUri && (
                    <a
                      href={h.googleMapsUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 ml-auto"
                    >
                      Google Maps
                    </a>
                  )}
                </div>
              </div>
            ))}

            {filteredDonors.length > 0 && (
              <>
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-700">
                  Available Donors ({filteredDonors.length})
                </div>
                {filteredDonors.map((d) => {
                  const dist = haversineKm(effectiveCenter.lat, effectiveCenter.lng, d.lat, d.lng);
                  const waUrl =
                    d.whatsappOptIn && d.whatsappDigits
                      ? buildWhatsAppUrl(
                          d.whatsappDigits,
                          `Hello ${d.displayName}, reaching out via PulseLink for a ${d.bloodGroup} blood donation coordination.`
                        )
                      : null;
                  return (
                    <div key={d.id} className="p-4 hover:bg-slate-50 transition-colors">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          onClick={() => setSelectedEntity({ kind: 'donor', item: d })}
                          className="text-left text-sm font-medium text-slate-900 hover:text-red-700 cursor-pointer"
                        >
                          {d.displayName}
                        </button>
                        <span className="font-mono text-xs font-semibold text-red-700">
                          {d.bloodGroup}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {d.city} · {dist} km away · {d.phoneVerified ? 'OTP Verified' : 'Pending OTP'}
                      </p>
                      <div className="mt-2 flex items-center gap-3 text-xs font-medium">
                        {waUrl && (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp
                          </a>
                        )}
                        <button
                          onClick={() => {
                            setRouteDestination({ lat: d.lat, lng: d.lng });
                            setRouteLabel(d.displayName);
                          }}
                          className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          Route
                        </button>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
