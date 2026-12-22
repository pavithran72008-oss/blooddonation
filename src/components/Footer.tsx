import React from 'react';
import { AppRoute } from '../types';

interface FooterProps {
  onNavigate: (route: AppRoute) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  return (
    <footer className="bg-white border-t border-slate-200 mt-auto">
      <div className="max-w-7xl mx-auto px-6 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div>
          <p className="font-display text-lg font-bold text-slate-900">PulseLink</p>
          <p className="text-xs text-slate-500 mt-1">
            Official Blood Donation & Real-Time Hospital Coordination Platform. Free interactive maps powered by OpenStreetMap & Leaflet.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
          <button onClick={() => onNavigate('map')} className="hover:text-slate-900 cursor-pointer">Live Map</button>
          <button onClick={() => onNavigate('match')} className="hover:text-slate-900 cursor-pointer">AI Match</button>
          <button onClick={() => onNavigate('contact')} className="hover:text-slate-900 cursor-pointer">Contact</button>
          <button onClick={() => onNavigate('donate')} className="hover:text-slate-900 cursor-pointer">Donate</button>
          <button onClick={() => onNavigate('analytics')} className="hover:text-slate-900 cursor-pointer">Analytics</button>
          <button onClick={() => onNavigate('admin')} className="hover:text-slate-900 cursor-pointer">Admin</button>
        </div>
      </div>
      <div className="border-t border-slate-100">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>© {new Date().getFullYear()} PulseLink Network. For life-threatening emergencies, call local emergency services immediately.</span>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-slate-600 underline"
          >
            © OpenStreetMap contributors
          </a>
        </div>
      </div>
    </footer>
  );
}
