import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  multiFactor,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { writeAuditLog, writeSecurityEvent } from '../lib/firestoreApi';
import {
  isBootstrapSuperAdminEmail,
  CUSTOMER_PERMISSIONS,
  DEFAULT_ADMIN_PERMISSIONS,
  SUPER_ADMIN_PERMISSIONS,
  type AdminInvite,
  type PermissionKey,
  type PermissionMap,
  type RoleAssignment,
  type UserProfile,
  type UserRole,
} from '../types/lifora';

interface AuthContextValue {
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  roleAssignment: RoleAssignment | null;
  role: UserRole;
  permissions: PermissionMap;
  loading: boolean;
  authError: string | null;
  mfaEnrolledCount: number;
  serverVerifiedRole: UserRole | null;
  isCustomer: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  hasPermission: (key: PermissionKey) => boolean;
  signInWithGoogle: () => Promise<UserRole | null>;
  signInWithPassword: (identifier: string, password: string) => Promise<UserRole | null>;
  signUpWithPassword: (params: {
    displayName: string;
    email: string;
    password: string;
    username?: string;
  }) => Promise<UserRole | null>;
  clearAuthError: () => void;
  signOut: () => Promise<void>;
  sendResetPassword: (email: string) => Promise<void>;
  getIdToken: () => Promise<string | null>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [roleAssignment, setRoleAssignment] = useState<RoleAssignment | null>(null);
  const [serverVerifiedRole, setServerVerifiedRole] = useState<UserRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const inFlightBootstrapRef = useRef<Map<string, Promise<UserRole>>>(new Map());

  const resolveAndBootstrapUser = (user: User): Promise<UserRole> => {
    const existingPromise = inFlightBootstrapRef.current.get(user.uid);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async (): Promise<UserRole> => {
      const email = (user.email || '').toLowerCase();
      const isBootstrap = user.emailVerified && isBootstrapSuperAdminEmail(email);

    const roleRef = doc(db, 'role_assignments', user.uid);
    const userRef = doc(db, 'users', user.uid);

    let roleSnap = await getDoc(roleRef);
    let resolvedRole: UserRole = isBootstrap ? 'super_admin' : 'customer';
    let resolvedPermissions: PermissionMap = isBootstrap
      ? { ...SUPER_ADMIN_PERMISSIONS }
      : { ...CUSTOMER_PERMISSIONS };

    if (!roleSnap.exists()) {
      // Check if an Admin/SuperAdmin invite exists for this verified email
      let claimedInvite: AdminInvite | null = null;
      if (user.emailVerified && email) {
        try {
          const invQ = query(
            collection(db, 'admin_invites'),
            where('email', '==', email),
            where('status', '==', 'pending')
          );
          const invSnap = await getDocs(invQ);
          if (!invSnap.empty) {
            claimedInvite = invSnap.docs[0].data() as AdminInvite;
          }
        } catch {
          claimedInvite = null;
        }
      }

      if (isBootstrap) {
        resolvedRole = 'super_admin';
        resolvedPermissions = { ...SUPER_ADMIN_PERMISSIONS };
      } else if (claimedInvite) {
        resolvedRole = claimedInvite.role;
        resolvedPermissions =
          claimedInvite.role === 'super_admin'
            ? { ...SUPER_ADMIN_PERMISSIONS }
            : claimedInvite.role === 'admin'
              ? { ...DEFAULT_ADMIN_PERMISSIONS, ...(claimedInvite.permissions || {}) }
              : { ...CUSTOMER_PERMISSIONS };
      } else {
        resolvedRole = 'customer';
        resolvedPermissions = { ...CUSTOMER_PERMISSIONS };
      }

      try {
        await setDoc(roleRef, {
          uid: user.uid,
          email,
          role: resolvedRole,
          status: 'active',
          permissions: resolvedPermissions,
          assignedBy: claimedInvite ? claimedInvite.createdBy : user.uid,
          reason: isBootstrap
            ? 'Bootstrap Super Admin initialization'
            : claimedInvite
              ? `Claimed invite ${claimedInvite.inviteId}`
              : 'Customer self-registration',
          ...(claimedInvite ? { inviteId: claimedInvite.inviteId } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (claimedInvite) {
          await updateDoc(doc(db, 'admin_invites', claimedInvite.inviteId), {
            status: 'claimed',
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        const checkSnap = await getDoc(roleRef).catch(() => null);
        if (checkSnap && checkSnap.exists()) {
          const existingData = checkSnap.data() as RoleAssignment;
          resolvedRole = isBootstrap ? 'super_admin' : existingData.role;
          resolvedPermissions = existingData.permissions || CUSTOMER_PERMISSIONS;
        } else {
          handleFirestoreError(err, OperationType.CREATE, `role_assignments/${user.uid}`);
        }
      }
      roleSnap = await getDoc(roleRef);
    } else {
        const existingData = roleSnap.data() as RoleAssignment;
        const isStaleAssignment =
          !isBootstrap &&
          (email === 'jeetendrakulkarniai@gmail.com' ||
            existingData.reason === 'Bootstrap Super Admin initialization');

        if (isStaleAssignment) {
          resolvedRole = 'customer';
          resolvedPermissions = { ...CUSTOMER_PERMISSIONS };
          if (existingData.role !== 'customer' || existingData.reason === 'Bootstrap Super Admin initialization') {
            await updateDoc(roleRef, {
              role: 'customer',
              status: 'active',
              permissions: { ...CUSTOMER_PERMISSIONS },
              assignedBy: user.uid,
              reason: 'Standard customer account',
              updatedAt: serverTimestamp(),
            }).catch(() => null);
          }
        } else {
          resolvedRole = isBootstrap ? 'super_admin' : existingData.role;
          resolvedPermissions = existingData.permissions || CUSTOMER_PERMISSIONS;
          if (isBootstrap && existingData.role !== 'super_admin') {
            await updateDoc(roleRef, {
              role: 'super_admin',
              status: 'active',
              permissions: { ...SUPER_ADMIN_PERMISSIONS },
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

    // Ensure users/{uid} document exists
    const isBuiltInTestAccount = email === 'testuser@lifora-care.in';
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      try {
        await setDoc(userRef, {
          uid: user.uid,
          email,
          username: isBuiltInTestAccount ? 'testuser' : email.split('@')[0],
          displayName:
            user.displayName || (isBuiltInTestAccount ? 'Test User' : email.split('@')[0] || 'LIFORA User'),
          phone: user.phoneNumber || '',
          role: resolvedRole,
          status: 'active',
          accessType: 'standard',
          mfaEnabled: multiFactor(user).enrolledFactors.length > 0,
          preferredLanguage: 'en',
          isTestUser: isBuiltInTestAccount,
          lastLoginAt: new Date().toISOString(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        const checkUserSnap = await getDoc(userRef).catch(() => null);
        if (!checkUserSnap || !checkUserSnap.exists()) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
        }
      }
    } else {
      const existingUser = userSnap.data() as UserProfile;
      if (
        existingUser.status === 'suspended' ||
        existingUser.status === 'inactive' ||
        existingUser.status === 'deleted'
      ) {
        await firebaseSignOut(auth);
        throw new Error('This account has been disabled by an administrator. Contact LIFORA support.');
      }
      const shouldDowngradeUserDoc =
        !isBootstrap && resolvedRole === 'customer' && existingUser.role !== 'customer';
      await updateDoc(userRef, {
        ...(shouldDowngradeUserDoc ? { role: 'customer' } : {}),
        ...(isBuiltInTestAccount && !existingUser.username ? { username: 'testuser', isTestUser: true } : {}),
        lastLoginAt: new Date().toISOString(),
        mfaEnabled: multiFactor(user).enrolledFactors.length > 0,
        updatedAt: serverTimestamp(),
      }).catch(() => null);
    }

    // Verify trusted role with Express backend
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
      });
      if (resp.ok) {
        const data = (await resp.json()) as { role: UserRole };
        setServerVerifiedRole(data.role);
        resolvedRole = data.role;
      }
    } catch {
      // Offline or fallback to Firestore-verified role
    }

      await writeSecurityEvent({
        eventType: 'LOGIN_SUCCESS',
        severity: 'info',
        detail: `Authenticated session for ${email} resolved as role ${resolvedRole}`,
      });

      return resolvedRole;
    })().finally(() => {
      inFlightBootstrapRef.current.delete(user.uid);
    });

    inFlightBootstrapRef.current.set(user.uid, promise);
    return promise;
  };

  useEffect(() => {
    let unsubUser: (() => void) | null = null;
    let unsubRole: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubUser) { unsubUser(); unsubUser = null; }
      if (unsubRole) { unsubRole(); unsubRole = null; }

      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        setRoleAssignment(null);
        setServerVerifiedRole(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setAuthError(null);
      try {
        await resolveAndBootstrapUser(user);

        unsubUser = onSnapshot(
          doc(db, 'users', user.uid),
          (snap) => {
            if (snap.exists()) {
              const prof = snap.data() as UserProfile;
              if (
                prof.status === 'suspended' ||
                prof.status === 'inactive' ||
                prof.status === 'deleted'
              ) {
                setUserProfile(null);
                setAuthError('Your account has been disabled by an administrator.');
                void firebaseSignOut(auth);
                return;
              }
              setUserProfile(prof);
            }
          },
          (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`)
        );

        unsubRole = onSnapshot(
          doc(db, 'role_assignments', user.uid),
          (snap) => {
            if (snap.exists()) setRoleAssignment(snap.data() as RoleAssignment);
          },
          (err) => handleFirestoreError(err, OperationType.GET, `role_assignments/${user.uid}`)
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Authentication initialization failed');
      } finally {
        setLoading(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubUser) unsubUser();
      if (unsubRole) unsubRole();
    };
  }, []);

  const isBootstrap =
    Boolean(firebaseUser?.emailVerified) &&
    isBootstrapSuperAdminEmail(firebaseUser?.email);

  const normalizedEmail = (firebaseUser?.email || '').toLowerCase();
  const isStaleAssignment =
    !isBootstrap &&
    (normalizedEmail === 'jeetendrakulkarniai@gmail.com' ||
      roleAssignment?.reason === 'Bootstrap Super Admin initialization');

  const effectiveRole: UserRole = isBootstrap
    ? 'super_admin'
    : isStaleAssignment
      ? 'customer'
      : roleAssignment?.status === 'active'
        ? roleAssignment.role
        : serverVerifiedRole || 'customer';

  const effectivePermissions: PermissionMap =
    effectiveRole === 'super_admin'
      ? SUPER_ADMIN_PERMISSIONS
      : effectiveRole === 'admin'
        ? {
            ...DEFAULT_ADMIN_PERMISSIONS,
            ...(roleAssignment?.permissions || {}),
            adminManagement: false,
            systemSettings: false,
          }
        : CUSTOMER_PERMISSIONS;

  const signInWithGoogle = async (): Promise<UserRole | null> => {
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      const r = await resolveAndBootstrapUser(cred.user);
      return r;
    } catch (err: any) {
      const code = err?.code || '';
      console.warn('Google sign-in failed:', code || err);
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError(
          'Google Sign-In was cancelled or could not be completed. Please try again, or sign in with your Username / Email ID and Password.'
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthError(
          'Your browser blocked the sign-in window. Please allow pop-ups for this site and try again, or use Username / Email ID and Password.'
        );
      } else if (code === 'auth/unauthorized-domain' || code === 'auth/operation-not-allowed') {
        setAuthError(
          'Google Sign-In is currently unavailable here. Please sign in using your Username / Email ID and Password, or contact contact@lifora-care.in.'
        );
      } else if (code === 'auth/network-request-failed') {
        setAuthError('Network error while connecting to Google. Please check your connection and try again.');
      } else if (code === 'auth/account-exists-with-different-credential') {
        setAuthError('An account with this email already exists. Please sign in using your Username / Email ID and Password.');
      } else if (err instanceof Error && err.message.includes('disabled by an administrator')) {
        setAuthError(err.message);
      } else {
        setAuthError(
          'Unable to complete Google Sign-In right now. Please try again or use your Username / Email ID and Password.'
        );
      }
      return null;
    }
  };

  const resolveLoginEmail = (rawIdentifier: string): string => {
    const clean = rawIdentifier.trim().toLowerCase();
    if (!clean) return '';
    if (clean.includes('@')) return clean;
    if (clean === 'testuser') return 'testuser@lifora-care.in';
    return `${clean}@lifora-care.in`;
  };

  const formatPasswordAuthError = (err: any): string => {
    const code = err?.code || '';
    console.warn('Password auth error:', code || err);
    if (code === 'auth/operation-not-allowed') {
      return 'Email sign-in is temporarily unavailable. Please try Continue with Google or contact contact@lifora-care.in.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Invalid username/email or password. Please check your details and try again.';
    }
    if (code === 'auth/invalid-email') {
      return 'Please enter a valid email address or username.';
    }
    if (code === 'auth/user-disabled') {
      return 'This account has been disabled. Please contact contact@lifora-care.in for assistance.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many failed login attempts. Please wait a few minutes and try again.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'An account with this email already exists. Try signing in instead.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 6 characters long.';
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error while signing in. Please check your internet connection and try again.';
    }
    if (err instanceof Error && err.message.includes('disabled by an administrator')) {
      return err.message;
    }
    return 'Unable to sign in right now. Please verify your details and try again.';
  };

  const signInWithPassword = async (
    identifier: string,
    password: string
  ): Promise<UserRole | null> => {
    setAuthError(null);
    const loginEmail = resolveLoginEmail(identifier);
    if (!loginEmail || !password) {
      setAuthError('Please enter both username/email and password.');
      return null;
    }
    const isBuiltInTestCreds =
      (identifier.trim().toLowerCase() === 'testuser' || loginEmail === 'testuser@lifora-care.in') &&
      password === 'liforatest@123';

    try {
      const cred = await signInWithEmailAndPassword(auth, loginEmail, password);
      const r = await resolveAndBootstrapUser(cred.user);
      return r;
    } catch (err: any) {
      const code = err?.code || '';
      // Auto-provision the default testuser / liforatest@123 account on first login if not yet in Firebase Auth
      if (
        isBuiltInTestCreds &&
        (code === 'auth/user-not-found' || code === 'auth/invalid-credential')
      ) {
        try {
          const created = await createUserWithEmailAndPassword(
            auth,
            'testuser@lifora-care.in',
            'liforatest@123'
          );
          await updateProfile(created.user, { displayName: 'Test User' }).catch(() => null);
          const r = await resolveAndBootstrapUser(created.user);
          return r;
        } catch (createErr: any) {
          // auth/email-already-in-use means account exists (so earlier failure was real) or disabled
          if (createErr?.code === 'auth/operation-not-allowed') {
            setAuthError(formatPasswordAuthError(createErr));
          } else {
            setAuthError(formatPasswordAuthError(err));
          }
          return null;
        }
      }
      setAuthError(formatPasswordAuthError(err));
      return null;
    }
  };

  const signUpWithPassword = async (params: {
    displayName: string;
    email: string;
    password: string;
    username?: string;
  }): Promise<UserRole | null> => {
    setAuthError(null);
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.displayName.trim();
    if (!cleanEmail || !params.password || !cleanName) {
      setAuthError('Please provide your full name, email address, and password.');
      return null;
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => null);
      const r = await resolveAndBootstrapUser(cred.user);
      if (params.username?.trim()) {
        await updateDoc(doc(db, 'users', cred.user.uid), {
          username: params.username.trim().toLowerCase().slice(0, 64),
          displayName: cleanName.slice(0, 120),
          updatedAt: serverTimestamp(),
        }).catch(() => null);
      }
      return r;
    } catch (err: any) {
      setAuthError(formatPasswordAuthError(err));
      return null;
    }
  };

  const clearAuthError = () => setAuthError(null);

  const signOut = async () => {
    if (firebaseUser) {
      await writeAuditLog({
        actorRole: effectiveRole,
        action: 'USER_SIGNED_OUT',
        category: 'securityManagement',
        resourceId: firebaseUser.uid,
      }).catch(() => null);
    }
    await firebaseSignOut(auth);
  };

  const sendResetPassword = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email.trim());
      await writeAuditLog({
        actorRole: effectiveRole,
        action: 'PASSWORD_RESET_EMAIL_SENT',
        category: 'userManagement',
        resourceId: email,
        reason: 'Secure Firebase password reset workflow triggered',
      });
    } catch (err: any) {
      throw new Error(formatPasswordAuthError(err));
    }
  };

  const getIdToken = async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  };

  const refreshSession = async () => {
    if (auth.currentUser) {
      await resolveAndBootstrapUser(auth.currentUser);
    }
  };

  const hasPermission = (key: PermissionKey): boolean => {
    if (effectiveRole === 'super_admin') return true;
    if (effectiveRole === 'customer') return false;
    return effectivePermissions[key] === true;
  };

  const mfaEnrolledCount = firebaseUser ? multiFactor(firebaseUser).enrolledFactors.length : 0;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        userProfile,
        roleAssignment,
        role: effectiveRole,
        permissions: effectivePermissions,
        loading,
        authError,
        mfaEnrolledCount,
        serverVerifiedRole,
        isCustomer: effectiveRole === 'customer',
        isAdmin: effectiveRole === 'admin' || effectiveRole === 'super_admin',
        isSuperAdmin: effectiveRole === 'super_admin',
        hasPermission,
        signInWithGoogle,
        signInWithPassword,
        signUpWithPassword,
        clearAuthError,
        signOut,
        sendResetPassword,
        getIdToken,
        refreshSession,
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
