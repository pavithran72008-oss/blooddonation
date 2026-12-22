import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  ADMIN_EMAIL,
  OperationType,
  handleFirestoreError,
  testFirestoreConnection,
} from '../lib/firebase';
import { BloodGroup, UserProfile } from '../types';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isAdmin: boolean;
  signingIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfileFields: (patch: {
    displayName?: string;
    bloodGroup?: BloodGroup;
    phone?: string;
    phoneVerified?: boolean;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadUserProfile = useCallback(async (firebaseUser: User) => {
    const userPath = `users/${firebaseUser.uid}`;
    let adminFlag =
      firebaseUser.emailVerified && firebaseUser.email === ADMIN_EMAIL;

    if (!adminFlag) {
      try {
        const adminDoc = await getDoc(doc(db, 'admins', firebaseUser.uid));
        adminFlag = adminDoc.exists();
      } catch {
        adminFlag = false;
      }
    }
    setIsAdmin(adminFlag);

    try {
      const ref = doc(db, 'users', firebaseUser.uid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data() as UserProfile;
        setProfile({ ...data, uid: firebaseUser.uid });
      } else if (firebaseUser.emailVerified && firebaseUser.email) {
        const initialName = (firebaseUser.displayName || firebaseUser.email.split('@')[0] || 'Donor').slice(0, 120);
        const newDoc = {
          uid: firebaseUser.uid,
          email: firebaseUser.email.slice(0, 200),
          displayName: initialName,
          phone: '',
          phoneVerified: false,
          bloodGroup: 'O+' as BloodGroup,
          role: 'donor' as const,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(ref, newDoc);
        setProfile({
          uid: firebaseUser.uid,
          email: newDoc.email,
          displayName: newDoc.displayName,
          phone: '',
          phoneVerified: false,
          bloodGroup: 'O+',
          role: adminFlag ? 'admin' : 'donor',
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, userPath);
    }
  }, []);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          await loadUserProfile(firebaseUser);
        } catch (err) {
          console.error('Failed to load profile:', err);
        }
      } else {
        setProfile(null);
        setIsAdmin(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserProfile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign-in could not be completed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
    setProfile(null);
    setIsAdmin(false);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadUserProfile(auth.currentUser);
    }
  }, [loadUserProfile]);

  const updateProfileFields = useCallback(
    async (patch: {
      displayName?: string;
      bloodGroup?: BloodGroup;
      phone?: string;
      phoneVerified?: boolean;
    }) => {
      if (!auth.currentUser) return;
      const uid = auth.currentUser.uid;
      const ref = doc(db, 'users', uid);
      const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (patch.displayName !== undefined) sanitized.displayName = patch.displayName.trim().slice(0, 120);
      if (patch.bloodGroup !== undefined) sanitized.bloodGroup = patch.bloodGroup;
      if (patch.phone !== undefined) sanitized.phone = patch.phone.trim().slice(0, 24);
      if (patch.phoneVerified !== undefined) sanitized.phoneVerified = Boolean(patch.phoneVerified);
      try {
        await updateDoc(ref, sanitized);
        setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        isAdmin,
        signingIn,
        authError,
        signInWithGoogle,
        signOut,
        refreshProfile,
        updateProfileFields,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
