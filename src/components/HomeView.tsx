import React from 'react';
import { ArrowRight, MapPin, ShieldCheck, BarChart3, QrCode, CalendarCheck } from 'lucide-react';
import { AppRoute, BloodStockItem } from '../types';
import { INITIAL_STOCK_BASELINE } from '../lib/blood';

interface HomeViewProps {
  stockItems: BloodStockItem[];
  activeDonorCount: number;
  openRequestCount: number;
  nearbyHospitalCount: number;
  onNavigate: (route: AppRoute) => void;
}

const HERO_IMG = '/src/assets/images/pulselink_hero_center_1797955337618.jpg';
const LAB_IMG = '/src/assets/images/pulselink_blood_lab_1797955341492.jpg';
const DONOR_IMG = '/src/assets/images/pulselink_community_donor_1797955340916.jpg';

export function HomeView({
  stockItems,
  activeDonorCount,
  openRequestCount,
  nearbyHospitalCount,
  onNavigate,
}: HomeViewProps) {
  const effectiveStock = stockItems.length > 0 ? stockItems : INITIAL_STOCK_BASELINE;
  const totalUnits = effectiveStock.reduce((acc, s) => acc + s.unitsAvailable, 0);
  const criticalCount = effectiveStock.filter((s) => s.status === 'critical').length;

  return (
    <div className="bg-slate-50">
      {/* Split Hero Section */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-14 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-medium text-red-700 mb-4">
                Official Blood Coordination Network
              </p>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] text-balance mb-6">
                Connect hospitals and verified donors in minutes.
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl mb-8">
                PulseLink maps accredited hospitals around your live location, pairs urgent requests with compatible donors using clinical matching, and verifies every donation with a signed QR certificate.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  onClick={() => onNavigate('map')}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Find Nearby Hospitals
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => onNavigate('donate')}
                  className="inline-flex items-center gap-2 px-5 py-3 bg-white hover:bg-slate-50 text-slate-900 border border-slate-300 text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Book Donation Slot
                </button>
              </div>
              <p className="mt-6 text-xs text-slate-500">
                Live GPS mapping · Mobile OTP verification · Direct WhatsApp coordination
              </p>
            </div>

            <div className="lg:col-span-6 min-h-[280px] lg:min-h-[420px]">
              <div className="relative h-full w-full rounded-xl overflow-hidden bg-slate-200 border border-slate-200">
                <img
                  src={HERO_IMG}
                  alt="Modern PulseLink blood donation center with natural daylight and nurse preparing sterile equipment"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Full-width 4-Column Live KPI Strip */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200">
            <div className="py-7 pr-6">
              <p className="text-xs font-medium text-slate-500 mb-1">Units Available</p>
              <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums">{totalUnits}</p>
              <p className="text-xs text-slate-600 mt-1">
                {criticalCount > 0 ? `${criticalCount} groups critically low` : 'All groups nominal'}
              </p>
            </div>
            <div className="py-7 px-6">
              <p className="text-xs font-medium text-slate-500 mb-1">Active Donors</p>
              <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums">{activeDonorCount}</p>
              <p className="text-xs text-slate-600 mt-1">Opted in for live matching</p>
            </div>
            <div className="py-7 pr-6 lg:px-6">
              <p className="text-xs font-medium text-slate-500 mb-1">Open Requests</p>
              <p className="font-mono text-3xl font-semibold text-red-700 tabular-nums">{openRequestCount}</p>
              <p className="text-xs text-slate-600 mt-1">Hospital blood dispatches</p>
            </div>
            <div className="py-7 pl-6">
              <p className="text-xs font-medium text-slate-500 mb-1">Nearby Hospitals</p>
              <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums">
                {nearbyHospitalCount > 0 ? nearbyHospitalCount : 'GPS'}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                {nearbyHospitalCount > 0 ? 'Mapped around your location' : 'Open Live Map to scan'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Live Blood Stock Snapshot Strip */}
      <section className="max-w-7xl mx-auto px-6 py-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Current Blood Availability
            </h2>
            <p className="text-sm text-slate-600 mt-2">
              {stockItems.length > 0
                ? 'Synced directly with PulseLink regional inventory records.'
                : 'Reference regional baseline shown. Administrators can initialize live Firestore inventory from the Admin console.'}
            </p>
          </div>
          <button
            onClick={() => onNavigate('analytics')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-700 hover:text-red-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            View stock analytics
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 border border-slate-200 rounded-xl overflow-hidden bg-white divide-x divide-y lg:divide-y-0 divide-slate-200">
          {effectiveStock.map((item) => {
            const pct = Math.min(100, Math.round((item.unitsAvailable / Math.max(1, item.unitsTarget)) * 100));
            const statusText =
              item.status === 'critical'
                ? 'Critical'
                : item.status === 'low'
                ? 'Low'
                : 'Sufficient';
            const statusColor =
              item.status === 'critical'
                ? 'text-red-700'
                : item.status === 'low'
                ? 'text-amber-700'
                : 'text-emerald-700';
            const barColor =
              item.status === 'critical'
                ? 'bg-red-700'
                : item.status === 'low'
                ? 'bg-amber-600'
                : 'bg-emerald-600';
            return (
              <div key={item.bloodGroup} className="p-5 flex flex-col justify-between">
                <div className="flex items-baseline justify-between mb-3">
                  <span className="font-display text-lg font-bold text-slate-900">{item.bloodGroup}</span>
                  <span className={`text-xs font-medium ${statusColor}`}>{statusText}</span>
                </div>
                <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mb-2">
                  {item.unitsAvailable}
                </p>
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mb-1.5">
                  <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                </div>
                <p className="text-[11px] text-slate-500 tabular-nums">Target {item.unitsTarget} u</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Capabilities Asymmetric Editorial Layout */}
      <section className="max-w-7xl mx-auto px-6 pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="aspect-[16/9] bg-slate-100 overflow-hidden">
              <img
                src={LAB_IMG}
                alt="Accredited blood bank laboratory with organized blood storage units"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-8 flex-1 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-2">01. Real-Time Mapping & Clinical Matching</p>
                <h3 className="font-display text-2xl font-bold text-slate-900 mb-3">
                  Locate nearby hospitals and compatible donors on a live map
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                  Grant browser GPS access to detect nearby hospitals around your current position on an interactive OpenStreetMap locator, calculate driving routes with ETA, and run server-side ABO/Rh AI donor ranking with direct phone and WhatsApp outreach.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap gap-6 text-sm font-medium">
                <button
                  onClick={() => onNavigate('map')}
                  className="inline-flex items-center gap-2 text-red-700 hover:text-red-800 cursor-pointer"
                >
                  <MapPin className="w-4 h-4" />
                  Open Live Map
                </button>
                <button
                  onClick={() => onNavigate('match')}
                  className="inline-flex items-center gap-2 text-slate-800 hover:text-slate-950 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Run AI Donor Match
                </button>
                <button
                  onClick={() => onNavigate('contact')}
                  className="inline-flex items-center gap-2 text-emerald-700 hover:text-emerald-800 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  Contact Donors
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
              <img
                src={DONOR_IMG}
                alt="Healthy blood donor resting comfortably in a bright modern lounge"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-8 flex-1 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-2">02. Appointments, OTP & Signed QR Identity</p>
                <h3 className="font-display text-2xl font-bold text-slate-900 mb-3">
                  Schedule visits and verify donor credentials securely
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Verify your mobile number via one-time passcode, book donation appointments at nearby hospitals, track your donation history, and display cryptographically signed QR certificates for instant verification.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap gap-6 text-sm font-medium">
                <button
                  onClick={() => onNavigate('donate')}
                  className="inline-flex items-center gap-2 text-red-700 hover:text-red-800 cursor-pointer"
                >
                  <CalendarCheck className="w-4 h-4" />
                  Schedule & Verify
                </button>
                <button
                  onClick={() => onNavigate('donate')}
                  className="inline-flex items-center gap-2 text-slate-800 hover:text-slate-950 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  QR Identity Pass
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Clean 3-column numbered service row */}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-8 pt-10 border-t border-slate-200">
          <div>
            <p className="font-mono text-xs text-slate-500 mb-2">03. Mobile Verification</p>
            <h4 className="font-display text-lg font-semibold text-slate-900 mb-1.5">
              Server-hashed OTP checks
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed">
              Every mobile number is checked with rate-limited 6-digit codes stored as HMAC hashes with automatic expiration.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-slate-500 mb-2">04. Stock Forecasting</p>
            <h4 className="font-display text-lg font-semibold text-slate-900 mb-1.5">
              Blood availability analytics
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed">
              Track reserve buffers, daily hospital demand, and shortage warnings across all eight ABO/Rh blood groups.
            </p>
            <button
              onClick={() => onNavigate('analytics')}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-red-700 hover:text-red-800 cursor-pointer"
            >
              <BarChart3 className="w-4 h-4" />
              Open Analytics
            </button>
          </div>
          <div>
            <p className="font-mono text-xs text-slate-500 mb-2">05. Protected Governance</p>
            <h4 className="font-display text-lg font-semibold text-slate-900 mb-1.5">
              Role-gated admin console
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed">
              Verified administrators manage users, approve donation certificates, fulfill emergency requests, and update inventory.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
