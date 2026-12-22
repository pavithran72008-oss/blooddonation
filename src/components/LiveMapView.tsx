import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  LocateFixed,
  Navigation,
  MessageCircle,
  Phone,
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
import {
  buildTelUrl,
  buildWhatsAppUrl,
  haversineKm,
  sanitizePhoneDigits,
} from '../lib/blood';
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

const DEFAULT_FALLBACK_CENTER: LatLngLiteral = { lat: 13.0827, lng: 80.2707 };

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function createPinIcon(color: string, size = 16, border = 3): L.DivIcon {
  return L.divIcon({
    className: 'pulselink-map-pin',
    html: `<span style="display:block;width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:${border}px solid #ffffff;box-shadow:0 1px 4px rgba(15,23,42,0.35);"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

const USER_ICON = createPinIcon('#2563eb', 18, 3);
const HOSPITAL_ICON = createPinIcon('#0f172a', 15, 2.5);
const DONOR_ICON = createPinIcon('#15803d', 15, 2.5);
const REQUEST_ICON = createPinIcon('#b91c1c', 17, 2.5);

function makePopupTextNode(
  title: string,
  lines: string[],
  linkUrl?: string,
  linkLabel?: string
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '190px';
  wrap.style.fontFamily = 'DM Sans, system-ui, sans-serif';

  const heading = document.createElement('div');
  heading.textContent = title;
  heading.style.fontWeight = '700';
  heading.style.fontSize = '13px';
  heading.style.color = '#0f172a';
  heading.style.marginBottom = '4px';
  wrap.appendChild(heading);

  lines.forEach((line) => {
    if (!line) return;
    const p = document.createElement('div');
    p.textContent = line;
    p.style.fontSize = '11px';
    p.style.color = '#475569';
    p.style.marginBottom = '2px';
    wrap.appendChild(p);
  });

  if (linkUrl && (linkUrl.startsWith('https://') || linkUrl.startsWith('tel:'))) {
    const a = document.createElement('a');
    a.href = linkUrl;
    if (linkUrl.startsWith('https://')) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.textContent = linkLabel || 'Open link';
    a.style.display = 'inline-block';
    a.style.marginTop = '6px';
    a.style.fontSize = '11px';
    a.style.fontWeight = '600';
    a.style.color = '#b91c1c';
    a.style.textDecoration = 'underline';
    wrap.appendChild(a);
  }

  return wrap;
}

function googleMapsDirectionsUrl(dest: LatLngLiteral): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${dest.lat},${dest.lng}`
  )}`;
}

async function fetchNearbyHospitalsOsm(
  center: LatLngLiteral,
  radiusMeters: number
): Promise<NearbyHospital[]> {
  const clamped = Math.min(Math.max(radiusMeters, 1000), 25000);
  const query = `[out:json][timeout:18];(node["amenity"="hospital"](around:${clamped},${center.lat},${center.lng});way["amenity"="hospital"](around:${clamped},${center.lat},${center.lng});relation["amenity"="hospital"](around:${clamped},${center.lat},${center.lng}););out center 25;`;

  let lastError: Error | null = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 16000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = new Error(`Overpass returned HTTP ${res.status}`);
        continue;
      }
      const data = (await res.json()) as {
        elements?: Array<{
          id: number;
          type: string;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };

      const seenNames = new Set<string>();
      const results: NearbyHospital[] = [];

      for (const el of data.elements || []) {
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        if (typeof lat !== 'number' || typeof lng !== 'number') continue;
        const name = (el.tags?.name || el.tags?.['name:en'] || 'Hospital').trim();
        const dedupeKey = `${name.toLowerCase()}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
        if (seenNames.has(dedupeKey)) continue;
        seenNames.add(dedupeKey);

        const addrParts = [
          el.tags?.['addr:housenumber'],
          el.tags?.['addr:street'],
          el.tags?.['addr:suburb'] || el.tags?.['addr:neighbourhood'],
          el.tags?.['addr:city'],
        ].filter(Boolean);
        const address = addrParts.join(', ') || el.tags?.['addr:full'] || 'OpenStreetMap location';

        results.push({
          id: `osm-${el.type}-${el.id}`,
          name,
          address,
          location: { lat, lng },
          distanceKm: haversineKm(center.lat, center.lng, lat, lng),
          googleMapsUri: googleMapsDirectionsUrl({ lat, lng }),
        });
      }

      return results.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 20);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Network error');
    }
  }

  throw lastError || new Error('Unable to reach OpenStreetMap hospital directory.');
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
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [layerFilter, setLayerFilter] = useState<'all' | 'hospitals' | 'donors' | 'requests'>('all');
  const [bloodFilter, setBloodFilter] = useState<'ALL' | BloodGroup>('ALL');

  const [routeLabel, setRouteLabel] = useState<string | null>(null);
  const [routeSummary, setRouteSummary] = useState<{ distanceKm: number; durationMin: number } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  // Donor live sharing form
  const [shareOpen, setShareOpen] = useState(false);
  const [donorCity, setDonorCity] = useState('');
  const [donorBlood, setDonorBlood] = useState<BloodGroup>(profile?.bloodGroup || 'O+');
  const [donorAvailable, setDonorAvailable] = useState(true);
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [whatsappPhone, setWhatsappPhone] = useState(profile?.phone || '');
  const [savingDonor, setSavingDonor] = useState(false);
  const [donorSaveMessage, setDonorSaveMessage] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastScanKeyRef = useRef<string | null>(null);

  const effectiveCenter = userLocation || DEFAULT_FALLBACK_CENTER;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [effectiveCenter.lat, effectiveCenter.lng],
      zoom: 12,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
      routeLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-center map when user location updates
  useEffect(() => {
    if (mapRef.current && userLocation) {
      mapRef.current.panTo([userLocation.lat, userLocation.lng]);
    }
  }, [userLocation]);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTracking(false);
  }, []);

  const runHospitalScan = useCallback(
    async (center: LatLngLiteral, radius: number, force = false) => {
      const key = `${center.lat.toFixed(3)},${center.lng.toFixed(3)}:${radius}`;
      if (!force && lastScanKeyRef.current === key) return;
      lastScanKeyRef.current = key;
      setScanLoading(true);
      setScanError(null);
      try {
        const items = await fetchNearbyHospitalsOsm(center, radius);
        onHospitalsChange(items);
      } catch (err) {
        console.error('OSM hospital scan error:', err);
        setScanError('OpenStreetMap hospital server is busy right now. Please click Rescan Hospitals in a moment.');
      } finally {
        setScanLoading(false);
      }
    },
    [onHospitalsChange]
  );

  const startLiveTracking = useCallback(() => {
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported in this browser.');
      return;
    }
    setTracking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        onUserLocationChange(loc);
        mapRef.current?.setView([loc.lat, loc.lng], 13);
        void runHospitalScan(loc, radiusMeters, true);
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
        // Keep last valid position on transient watch errors
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
    );
  }, [onUserLocationChange, radiusMeters, runHospitalScan]);

  // Initial geolocation + hospital scan on mount
  useEffect(() => {
    if (!userLocation && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          onUserLocationChange(loc);
          setTracking(true);
          mapRef.current?.setView([loc.lat, loc.lng], 13);
          void runHospitalScan(loc, radiusMeters);
        },
        () => {
          void runHospitalScan(DEFAULT_FALLBACK_CENTER, radiusMeters);
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
      );
    } else {
      void runHospitalScan(effectiveCenter, radiusMeters);
    }

    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-scan when radius changes
  useEffect(() => {
    void runHospitalScan(effectiveCenter, radiusMeters);
  }, [radiusMeters, effectiveCenter, runHospitalScan]);

  const filteredDonors = useMemo(
    () => donors.filter((d) => (bloodFilter === 'ALL' ? true : d.bloodGroup === bloodFilter)),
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

  // Sync markers to Leaflet layer
  useEffect(() => {
    const group = markersLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (userLocation) {
      const marker = L.marker([userLocation.lat, userLocation.lng], { icon: USER_ICON, zIndexOffset: 500 });
      marker.bindPopup(
        makePopupTextNode('Your Live Location', [
          `${userLocation.lat.toFixed(5)}, ${userLocation.lng.toFixed(5)}`,
        ])
      );
      marker.addTo(group);
    }

    if (layerFilter === 'all' || layerFilter === 'hospitals') {
      hospitals.forEach((h) => {
        const marker = L.marker([h.location.lat, h.location.lng], { icon: HOSPITAL_ICON });
        marker.bindPopup(
          makePopupTextNode(
            h.name,
            [h.address, `${h.distanceKm} km away`],
            googleMapsDirectionsUrl(h.location),
            'Navigate in Google Maps'
          )
        );
        marker.addTo(group);
      });
    }

    if (layerFilter === 'all' || layerFilter === 'donors') {
      filteredDonors.forEach((d) => {
        const dist = haversineKm(effectiveCenter.lat, effectiveCenter.lng, d.lat, d.lng);
        const waUrl =
          d.whatsappOptIn && d.whatsappDigits
            ? buildWhatsAppUrl(
                d.whatsappDigits,
                `Hello ${d.displayName}, reaching out via PulseLink regarding an urgent ${d.bloodGroup} blood need.`
              ) || undefined
            : undefined;
        const marker = L.marker([d.lat, d.lng], { icon: DONOR_ICON });
        marker.bindPopup(
          makePopupTextNode(
            `${d.displayName} (${d.bloodGroup})`,
            [
              `${d.city || 'Nearby'} · ${dist} km away`,
              `${d.totalDonations} donations · ${d.phoneVerified ? 'OTP Verified' : 'Unverified'}`,
            ],
            waUrl,
            'Message on WhatsApp'
          )
        );
        marker.addTo(group);
      });
    }

    if (layerFilter === 'all' || layerFilter === 'requests') {
      filteredRequests.forEach((r) => {
        const waUrl = r.contactDigits
          ? buildWhatsAppUrl(
              r.contactDigits,
              `Hello, I saw your ${r.bloodGroup} blood request on PulseLink for ${r.hospitalName}.`
            ) || undefined
          : undefined;
        const marker = L.marker([r.lat, r.lng], { icon: REQUEST_ICON, zIndexOffset: 200 });
        marker.bindPopup(
          makePopupTextNode(
            `${r.bloodGroup} Request · ${r.urgency}`,
            [r.hospitalName, `${r.unitsNeeded} unit(s) · Patient: ${r.patientName}`],
            waUrl,
            'WhatsApp Coordinator'
          )
        );
        marker.addTo(group);
      });
    }
  }, [userLocation, hospitals, filteredDonors, filteredRequests, layerFilter, effectiveCenter]);

  const clearRoute = useCallback(() => {
    if (routeLayerRef.current && mapRef.current) {
      mapRef.current.removeLayer(routeLayerRef.current);
      routeLayerRef.current = null;
    }
    setRouteLabel(null);
    setRouteSummary(null);
    setRouteError(null);
  }, []);

  const drawRouteTo = useCallback(
    async (destination: LatLngLiteral, label: string) => {
      const map = mapRef.current;
      if (!map) return;
      clearRoute();
      setRouteLabel(label);
      setRouteLoading(true);
      const origin = userLocation || effectiveCenter;

      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
        const res = await fetch(url);
        if (!res.ok) throw new Error('Route service unavailable');
        const data = (await res.json()) as {
          routes?: Array<{
            distance: number;
            duration: number;
            geometry: { coordinates: Array<[number, number]> };
          }>;
        };
        const primary = data.routes?.[0];
        if (!primary) throw new Error('No driving route found');

        const latLngs: Array<[number, number]> = primary.geometry.coordinates.map(([lng, lat]) => [
          lat,
          lng,
        ]);
        const line = L.polyline(latLngs, {
          color: '#b91c1c',
          weight: 5,
          opacity: 0.9,
        }).addTo(map);
        routeLayerRef.current = line;
        map.fitBounds(line.getBounds(), { padding: [48, 48] });

        setRouteSummary({
          distanceKm: Math.round((primary.distance / 1000) * 10) / 10,
          durationMin: Math.max(1, Math.round(primary.duration / 60)),
        });
      } catch (err) {
        console.error('OSRM route error:', err);
        setRouteError('Unable to calculate route right now. Use Google Maps link for navigation.');
      } finally {
        setRouteLoading(false);
      }
    },
    [clearRoute, effectiveCenter, userLocation]
  );

  const focusPoint = (point: LatLngLiteral) => {
    mapRef.current?.setView([point.lat, point.lng], 15, { animate: true });
  };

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
            Free real-time OpenStreetMap locator showing hospitals near your GPS position, opted-in blood donors, and open requests with driving routes.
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
            onClick={() => void runHospitalScan(effectiveCenter, radiusMeters, true)}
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
                Saves your current GPS coordinates so requestors and AI donor matching can locate you. Disable availability anytime.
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
              Phone / WhatsApp Number (with country code)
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
              Allow Phone / WhatsApp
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
              <option value={20000}>20 km</option>
              <option value={25000}>25 km</option>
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
          <div ref={mapContainerRef} className="w-full h-full z-0" />

          {/* Compact Route Summary Overlay */}
          {(routeSummary || routeError || routeLoading) && (
            <div className="absolute bottom-4 left-4 right-4 sm:right-auto sm:min-w-[280px] z-[400] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-4 py-3 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Driving route to {routeLabel || 'Destination'}
                  </p>
                  {routeLoading ? (
                    <p className="text-xs text-slate-700 mt-0.5">Calculating route...</p>
                  ) : routeSummary ? (
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                      {routeSummary.distanceKm} km · {routeSummary.durationMin} min ETA
                    </p>
                  ) : (
                    <p className="text-xs text-red-700 mt-0.5">{routeError}</p>
                  )}
                </div>
                <button
                  onClick={clearRoute}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* Legend Strip */}
          <div className="absolute top-3 left-14 z-[400] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-3 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-700 shadow-sm">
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
                <p>No hospitals loaded yet. Click Track My Location or Rescan Hospitals to search OpenStreetMap.</p>
              </div>
            )}

            {hospitals.map((h) => (
              <div key={h.id} className="p-4 hover:bg-slate-50 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <button
                    onClick={() => focusPoint(h.location)}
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
                    onClick={() => void drawRouteTo(h.location, h.name)}
                    className="inline-flex items-center gap-1 text-slate-800 hover:text-slate-950 cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    Route
                  </button>
                  <button
                    onClick={() => onBookAtHospital(h)}
                    className="inline-flex items-center gap-1 text-red-700 hover:text-red-800 cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    Book Slot
                  </button>
                  <a
                    href={googleMapsDirectionsUrl(h.location)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 ml-auto"
                  >
                    Directions
                    <ExternalLink className="w-3 h-3" />
                  </a>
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
                  const telUrl =
                    d.whatsappOptIn && d.whatsappDigits ? buildTelUrl(d.whatsappDigits) : null;
                  return (
                    <div key={d.id} className="p-4 hover:bg-slate-50 transition-colors">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          onClick={() => focusPoint({ lat: d.lat, lng: d.lng })}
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
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs font-medium">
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
                        {telUrl && (
                          <a
                            href={telUrl}
                            className="inline-flex items-center gap-1 text-slate-800 hover:text-slate-950"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Call
                          </a>
                        )}
                        <button
                          onClick={() => void drawRouteTo({ lat: d.lat, lng: d.lng }, d.displayName)}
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
