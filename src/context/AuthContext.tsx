import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  multiFactor,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithPopup,
  signOut as firebaseSignOut,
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
import firebaseConfig from '../../firebase-applet-config.json';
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
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      try {
        await setDoc(userRef, {
          uid: user.uid,
          email,
          displayName: user.displayName || email.split('@')[0] || 'LIFORA User',
          phone: user.phoneNumber || '',
          role: resolvedRole,
          status: 'active',
          accessType: 'standard',
          mfaEnabled: multiFactor(user).enrolledFactors.length > 0,
          preferredLanguage: 'en',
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
      const shouldDowngradeUserDoc =
        !isBootstrap && resolvedRole === 'customer' && existingUser.role !== 'customer';
      await updateDoc(userRef, {
        ...(shouldDowngradeUserDoc ? { role: 'customer' } : {}),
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
            if (snap.exists()) setUserProfile(snap.data() as UserProfile);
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
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError(
          `Google Sign-In popup was closed before completing login. If Google showed "Error 403: org_internal", update the OAuth Consent Screen in GCP project "${firebaseConfig.projectId}" from Internal to External and add your domain under Firebase Authorized Domains.`
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Your browser blocked the Google Sign-In popup. Please allow popups for this site and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        const host = window.location.hostname;
        setAuthError(
          `This domain (${host}) is not listed under Authorized Domains in Firebase Authentication Settings for project "${firebaseConfig.projectId}". Open Firebase Console → Authentication → Settings → Authorized domains, click "Add domain", and enter: ${host}`
        );
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed');
      }
      return null;
    }
  };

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
    await sendPasswordResetEmail(auth, email);
    await writeAuditLog({
      actorRole: effectiveRole,
      action: 'PASSWORD_RESET_EMAIL_SENT',
      category: 'userManagement',
      resourceId: email,
      reason: 'Secure Firebase password reset workflow triggered',
    });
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
