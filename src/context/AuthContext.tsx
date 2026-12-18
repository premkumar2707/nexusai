import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase.ts';
import { syncUserProfile } from '../lib/firestore-service.ts';
import {
  fetchCurrentServerProfile,
  launchDemoRoleSession,
  loginWithEmailPassword,
} from '../lib/api-client.ts';
import {
  clearInMemorySessionToken,
  isServerSessionActive,
  setInMemorySessionToken,
} from '../lib/session-token.ts';
import type { UserProfile, UserRole } from '../types/examnexus.ts';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  isDemoSession: boolean;
  activePortal: UserRole;
  allowedPortals: UserRole[];
  setActivePortal: (portal: UserRole) => void;
  signInWithGoogle: () => Promise<void>;
  signInWithDemoRole: (role: UserRole) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isDemoSession, setIsDemoSession] = useState(false);
  const [activePortal, setActivePortalState] = useState<UserRole>('student');

  const loadProfile = async (user: User) => {
    const synced = await syncUserProfile({
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email?.split('@')[0] || 'User',
    });
    setProfile(synced);
    setActivePortalState(synced.role);
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        clearInMemorySessionToken();
        setIsDemoSession(false);
        try {
          setAuthError(null);
          await loadProfile(user);
        } catch (err) {
          setAuthError(
            err instanceof Error ? err.message : 'Unable to synchronize user profile.'
          );
        }
      } else if (!isServerSessionActive()) {
        setProfile(null);
        setActivePortalState('student');
        setIsDemoSession(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const allowedPortals = useMemo<UserRole[]>(() => {
    if (!profile) return ['student'];
    if (profile.role === 'admin') return ['admin', 'faculty', 'student'];
    if (profile.role === 'faculty') return ['faculty', 'student'];
    return ['student'];
  }, [profile]);

  const setActivePortal = (portal: UserRole) => {
    if (allowedPortals.includes(portal)) {
      setActivePortalState(portal);
    }
  };

  const signInWithGoogle = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      clearInMemorySessionToken();
      setIsDemoSession(false);
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const signInWithDemoRole = async (role: UserRole) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const { token, profile: demoProfile } = await launchDemoRoleSession(role);
      setInMemorySessionToken(token);
      setIsDemoSession(true);
      setProfile(demoProfile);
      setActivePortalState(demoProfile.role);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setSigningIn(false);
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const { token, profile: verifiedProfile } = await loginWithEmailPassword({
        email,
        password,
      });
      setInMemorySessionToken(token);
      setIsDemoSession(true);
      setProfile(verifiedProfile);
      setActivePortalState(verifiedProfile.role);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid email or password.');
    } finally {
      setSigningIn(false);
    }
  };

  const logout = async () => {
    clearInMemorySessionToken();
    setIsDemoSession(false);
    if (firebaseUser) {
      await signOut(auth);
    }
    setProfile(null);
    setActivePortalState('student');
  };

  const refreshProfile = async () => {
    if (isServerSessionActive()) {
      const updated = await fetchCurrentServerProfile();
      setProfile(updated);
      return;
    }
    if (firebaseUser) {
      await loadProfile(firebaseUser);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authReady,
        signingIn,
        authError,
        isDemoSession,
        activePortal,
        allowedPortals,
        setActivePortal,
        signInWithGoogle,
        signInWithDemoRole,
        signInWithEmail,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
