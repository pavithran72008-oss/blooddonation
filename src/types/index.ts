export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export type UserRole = 'donor' | 'admin';
export type UrgencyLevel = 'critical' | 'urgent' | 'standard';
export type RequestStatus = 'open' | 'matched' | 'fulfilled' | 'cancelled';
export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';
export type StockStatus = 'sufficient' | 'low' | 'critical';

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface NearbyHospital {
  id: string;
  name: string;
  address: string;
  location: LatLngLiteral;
  distanceKm: number;
  businessStatus?: string;
  googleMapsUri?: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  phoneVerified: boolean;
  bloodGroup: BloodGroup;
  role: UserRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DonorListing {
  id: string;
  ownerId: string;
  displayName: string;
  bloodGroup: BloodGroup;
  available: boolean;
  city: string;
  lat: number;
  lng: number;
  lastDonationDate?: string;
  totalDonations: number;
  phoneVerified: boolean;
  whatsappOptIn: boolean;
  whatsappDigits?: string;
  updatedAt?: unknown;
}

export interface BloodRequest {
  id: string;
  requesterId: string;
  patientName: string;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  urgency: UrgencyLevel;
  hospitalName: string;
  hospitalAddress?: string;
  lat: number;
  lng: number;
  contactDigits?: string;
  notes?: string;
  status: RequestStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Appointment {
  id: string;
  donorId: string;
  donorName: string;
  bloodGroup: BloodGroup;
  hospitalName: string;
  hospitalAddress?: string;
  placeId?: string;
  lat?: number;
  lng?: number;
  scheduledDate: string;
  timeSlot: string;
  status: AppointmentStatus;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DonationRecord {
  id: string;
  donorId: string;
  donorName: string;
  bloodGroup: BloodGroup;
  volumeMl: number;
  hospitalName: string;
  donationDate: string;
  certificateCode: string;
  qrSignature?: string;
  verified: boolean;
  createdAt?: unknown;
}

export interface BloodStockItem {
  id: string;
  bloodGroup: BloodGroup;
  unitsAvailable: number;
  unitsReserved: number;
  unitsTarget: number;
  dailyDemand: number;
  status: StockStatus;
  updatedAt?: unknown;
}

export interface AiMatchedDonor {
  id: string;
  displayName: string;
  bloodGroup: BloodGroup;
  city: string;
  distanceKm: number;
  compatible: boolean;
  exactMatch: boolean;
  daysSinceLastDonation: number | null;
  eligibleWindow: boolean;
  totalDonations: number;
  phoneVerified: boolean;
  whatsappOptIn: boolean;
  whatsappDigits?: string;
  matchScore: number;
  priorityTier: string;
  rationale: string;
  recommendedAction: string;
}

export interface AiMatchResponse {
  targetBloodGroup: BloodGroup;
  compatibleGroups: BloodGroup[];
  summaryNote: string;
  matches: AiMatchedDonor[];
}

export type AppRoute = 'home' | 'map' | 'match' | 'contact' | 'donate' | 'analytics' | 'admin';
