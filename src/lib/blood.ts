import { BloodGroup, BloodStockItem, StockStatus } from '../types';

export const COMPATIBLE_DONORS: Record<BloodGroup, BloodGroup[]> = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
};

export function bloodGroupToDocId(bg: BloodGroup): string {
  return bg.replace('+', '_POS').replace('-', '_NEG');
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

export function sanitizePhoneDigits(input: string): string {
  return input.replace(/\D/g, '').slice(0, 15);
}

export function buildWhatsAppUrl(phoneDigits: string, message: string): string | null {
  const clean = sanitizePhoneDigits(phoneDigits);
  if (clean.length < 8) return null;
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

export function buildTelUrl(phoneDigits: string): string | null {
  const clean = sanitizePhoneDigits(phoneDigits);
  if (clean.length < 8) return null;
  return `tel:+${clean}`;
}

export function buildSmsUrl(phoneDigits: string, message: string): string | null {
  const clean = sanitizePhoneDigits(phoneDigits);
  if (clean.length < 8) return null;
  return `sms:+${clean}?body=${encodeURIComponent(message)}`;
}

export function formatPhoneDisplay(phoneDigits: string): string {
  const clean = sanitizePhoneDigits(phoneDigits);
  if (!clean) return 'Not shared';
  return `+${clean}`;
}

export function computeStockStatus(available: number, target: number): StockStatus {
  const ratio = target > 0 ? available / target : 0;
  if (ratio < 0.35) return 'critical';
  if (ratio < 0.7) return 'low';
  return 'sufficient';
}

export function daysSince(dateStr?: string): number | null {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
}

export const INITIAL_STOCK_BASELINE: Array<Omit<BloodStockItem, 'id' | 'updatedAt'>> = [
  { bloodGroup: 'O+', unitsAvailable: 142, unitsReserved: 28, unitsTarget: 180, dailyDemand: 24, status: 'sufficient' },
  { bloodGroup: 'O-', unitsAvailable: 26, unitsReserved: 12, unitsTarget: 90, dailyDemand: 14, status: 'critical' },
  { bloodGroup: 'A+', unitsAvailable: 118, unitsReserved: 20, unitsTarget: 150, dailyDemand: 19, status: 'sufficient' },
  { bloodGroup: 'A-', unitsAvailable: 38, unitsReserved: 9, unitsTarget: 65, dailyDemand: 8, status: 'low' },
  { bloodGroup: 'B+', unitsAvailable: 104, unitsReserved: 18, unitsTarget: 140, dailyDemand: 17, status: 'sufficient' },
  { bloodGroup: 'B-', unitsAvailable: 29, unitsReserved: 7, unitsTarget: 60, dailyDemand: 7, status: 'low' },
  { bloodGroup: 'AB+', unitsAvailable: 54, unitsReserved: 8, unitsTarget: 70, dailyDemand: 6, status: 'sufficient' },
  { bloodGroup: 'AB-', unitsAvailable: 14, unitsReserved: 5, unitsTarget: 45, dailyDemand: 5, status: 'critical' },
];
