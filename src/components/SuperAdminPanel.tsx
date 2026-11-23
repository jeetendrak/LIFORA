import React, { useEffect, useState } from 'react';
import {
  Activity,
  Database,
  HardDriveDownload,
  HeartPulse,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  UserCog,
  Wrench,
} from 'lucide-react';
import { collection, doc, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { multiFactor } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
import { makeId, saveOperationalSetting, saveSystemSetting, writeAuditLog } from '../lib/firestoreApi';
import { triggerFileDownload } from '../lib/cardGenerator';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  isBootstrapSuperAdminEmail,
  CUSTOMER_PERMISSIONS,
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_CARD_EDIT_POLICY,
  FORM_MANDATORY_FIELD_LABELS,
  PERMISSION_METADATA,
  SUPER_ADMIN_PERMISSIONS,
  type AdminInvite,
  type FormPoliciesConfig,
  type GlobalSystemConfig,
  type PermissionKey,
  type PermissionMap,
  type RoleAssignment,
  type SecurityEventEntry,
  type UserRole,
} from '../types/lifora';
import { AdminDashboard, type AdminSharedData, type ExtraTabItem } from './AdminDashboard';
import { CardEditPolicyPanel } from './CardEditPolicyPanel';
import { SearchFilterBar } from './SearchFilterBar';

interface SuperAdminPanelProps {
  onNavigate: (path: string) => void;
  initialTab?: string;
}

const SUPER_ADMIN_TABS: ExtraTabItem[] = [
  { id: 'admin-management', label: 'Administrator Management', group: 'Access & Governance', icon: <UserCog className="w-4 h-4" /> },
  { id: 'super-admin-management', label: 'Super Admin Management', group: 'Access & Governance', icon: <ShieldCheck className="w-4 h-4" /> },
  { id: 'role-management', label: 'Role & Permission Matrix', group: 'Access & Governance', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'global-settings', label: 'Global System Settings', group: 'System & Security', icon: <Sliders className="w-4 h-4" /> },
  { id: 'security-management', label: 'Security & MFA', group: 'System & Security', icon: <ShieldAlert className="w-4 h-4" /> },
  { id: 'audit-logs', label: 'Immutable Audit Logs', group: 'System & Security', icon: <Activity className="w-4 h-4" /> },
  { id: 'backup-recovery', label: 'Backup & Recovery', group: 'Platform Infrastructure', icon: <HardDriveDownload className="w-4 h-4" /> },
  { id: 'system-health', label: 'System Health', group: 'Platform Infrastructure', icon: <HeartPulse className="w-4 h-4" /> },
  { id: 'maintenance-mode', label: 'Maintenance Mode', group: 'Platform Infrastructure', icon: <Wrench className="w-4 h-4" /> },
];

export function SuperAdminPanel({ onNavigate, initialTab = 'overview' }: SuperAdminPanelProps) {
  const { firebaseUser, role, getIdToken, sendResetPassword, mfaEnrolledCount } = useAuth();
  const { globalConfig, formPolicies } = useSettings();
  const [roleAssignments, setRoleAssignments] = useState<RoleAssignment[]>([]);
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventEntry[]>([]);
  const [globalDraft, setGlobalDraft] = useState<GlobalSystemConfig>(globalConfig);
  const [formPolicyDraft, setFormPolicyDraft] = useState<FormPoliciesConfig>(() => ({
    ...formPolicies,
    cardEditPolicy: {
      allowUserCardEditing: formPolicies.cardEditPolicy?.allowUserCardEditing !== false,
      editableElements: {
        ...DEFAULT_CARD_EDIT_POLICY.editableElements,
        ...(formPolicies.cardEditPolicy?.editableElements || {}),
      },
    },
  }));
  const [savingCardEditPolicy, setSavingCardEditPolicy] = useState(false);
  const [selectedAdminUid, setSelectedAdminUid] = useState<string>('');
  const [tabRequest, setTabRequest] = useState<{ id: string; seq: number } | null>(null);
  const [healthStatus, setHealthStatus] = useState<{ firestore: boolean; backend: string }>({
    firestore: true,
    backend: 'Checking...',
  });
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create Admin / Super Admin invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'super_admin'>('admin');

  // Search & filter state across Super Admin tables
  const [adminSearch, setAdminSearch] = useState('');
  const [adminStatusFilter, setAdminStatusFilter] = useState('all');
  const [rbacUserSearch, setRbacUserSearch] = useState('');
  const [rbacPermSearch, setRbacPermSearch] = useState('');
  const [secSearch, setSecSearch] = useState('');
  const [secSeverityFilter, setSecSeverityFilter] = useState('all');
  const [superAuditSearch, setSuperAuditSearch] = useState('');
  const [superAuditRoleFilter, setSuperAuditRoleFilter] = useState('all');
  const [superAuditCategoryFilter, setSuperAuditCategoryFilter] = useState('all');

  useEffect(() => {
    setGlobalDraft(globalConfig);
  }, [globalConfig]);

  useEffect(() => {
    setFormPolicyDraft({
      ...formPolicies,
      cardEditPolicy: {
        allowUserCardEditing: formPolicies.cardEditPolicy?.allowUserCardEditing !== false,
        editableElements: {
          ...DEFAULT_CARD_EDIT_POLICY.editableElements,
          ...(formPolicies.cardEditPolicy?.editableElements || {}),
        },
      },
    });
  }, [formPolicies]);

  useEffect(() => {
    if (!firebaseUser) return;
    const unsubRoles = onSnapshot(
      collection(db, 'role_assignments'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as RoleAssignment);
        setRoleAssignments(list);
        const firstAdmin = list.find((r) => r.role === 'admin' || r.role === 'super_admin');
        if (firstAdmin && !selectedAdminUid) setSelectedAdminUid(firstAdmin.uid);

        // Ensure stale bootstrap accounts (e.g. jeetendrakulkarniai@gmail.com) are normalized to customer
        list
          .filter(
            (r) =>
              !isBootstrapSuperAdminEmail(r.email) &&
              (r.email?.toLowerCase() === 'jeetendrakulkarniai@gmail.com' ||
                r.reason === 'Bootstrap Super Admin initialization') &&
              (r.role !== 'customer' || r.reason === 'Bootstrap Super Admin initialization')
          )
          .forEach((stale) => {
            updateDoc(doc(db, 'role_assignments', stale.uid), {
              role: 'customer',
              status: 'active',
              permissions: { ...CUSTOMER_PERMISSIONS },
              assignedBy: firebaseUser.uid,
              reason: 'Standard customer account',
              updatedAt: serverTimestamp(),
            }).catch(() => null);
            updateDoc(doc(db, 'users', stale.uid), {
              role: 'customer',
              status: 'active',
              updatedAt: serverTimestamp(),
            }).catch(() => null);
          });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'role_assignments')
    );

    const unsubInvites = onSnapshot(
      collection(db, 'admin_invites'),
      (snap) => setInvites(snap.docs.map((d) => d.data() as AdminInvite)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'admin_invites')
    );

    const unsubSec = onSnapshot(
      query(collection(db, 'security_events'), orderBy('createdAt', 'desc')),
      (snap) => setSecurityEvents(snap.docs.map((d) => d.data() as SecurityEventEntry)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'security_events')
    );

    return () => {
      unsubRoles();
      unsubInvites();
      unsubSec();
    };
  }, [firebaseUser]);

  const checkHealth = async () => {
    const fsOk = await testConnection();
    try {
      const resp = await fetch('/api/health');
      const data = await resp.json();
      setHealthStatus({ firestore: fsOk, backend: `${data.status} (${data.projectId})` });
    } catch {
      setHealthStatus({ firestore: fsOk, backend: 'Offline' });
    }
  };

  useEffect(() => {
    checkHealth();
  }, []);

  const flash = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleCreateAdminInvite = async (e: React.FormEvent, forcedRole?: 'admin' | 'super_admin') => {
    e.preventDefault();
    if (!firebaseUser || !inviteEmail.trim()) return;
    const targetRole = forcedRole || inviteRole;
    const inviteId = makeId('inv');
    const perms: PermissionMap =
      targetRole === 'super_admin' ? { ...SUPER_ADMIN_PERMISSIONS } : { ...DEFAULT_ADMIN_PERMISSIONS };

    await setDoc(doc(db, 'admin_invites', inviteId), {
      inviteId,
      email: inviteEmail.trim().toLowerCase(),
      displayName: inviteName.trim() || inviteEmail.split('@')[0],
      role: targetRole,
      permissions: perms,
      status: 'pending',
      createdBy: firebaseUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog({
      actorRole: 'super_admin',
      action: targetRole === 'super_admin' ? 'SUPER_ADMIN_INVITED' : 'ADMIN_INVITED',
      category: 'adminManagement',
      resourceId: inviteId,
      updatedValue: `${inviteEmail.trim().toLowerCase()} (${targetRole})`,
    });

    setInviteEmail('');
    setInviteName('');
    flash(`Created ${targetRole} invite for ${inviteEmail.trim().toLowerCase()}.`);
  };

  const handleUpdateRoleAssignment = async (
    target: RoleAssignment,
    nextRole: UserRole,
    nextStatus: 'active' | 'inactive' | 'suspended',
    nextPermissions: PermissionMap,
    reason: string
  ) => {
    if (isBootstrapSuperAdminEmail(target.email) && nextRole !== 'super_admin') {
      flash('Bootstrap Super Admin cannot be demoted.');
      return;
    }

    const token = await getIdToken();
    const resp = await fetch('/api/admin/roles/update', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        targetUid: target.uid,
        targetEmail: target.email,
        role: nextRole,
        status: nextStatus,
        permissions: nextPermissions,
        reason,
      }),
    });

    if (!resp.ok) {
      // Fallback direct Super Admin Firestore write (still strictly verified by Firestore rules)
      await updateDoc(doc(db, 'role_assignments', target.uid), {
        role: nextRole,
        status: nextStatus,
        permissions: nextPermissions,
        assignedBy: firebaseUser?.uid || 'super_admin',
        reason,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole: 'super_admin',
        action: 'ROLE_PERMISSION_UPDATED',
        category: 'adminManagement',
        resourceId: target.uid,
        previousValue: `${target.role}:${target.status}`,
        updatedValue: `${nextRole}:${nextStatus}`,
        reason,
      });
    }
    flash(`Updated RBAC assignment for ${target.email}.`);
  };

  const renderSuperAdminTab = (tabId: string, shared: AdminSharedData) => {
    const adminsOnly = roleAssignments.filter((r) => r.role === 'admin');
    const superAdminsOnly = roleAssignments.filter((r) => r.role === 'super_admin');
    const activeRoleList = tabId === 'super-admin-management' ? superAdminsOnly : adminsOnly;

    const adminQuery = adminSearch.trim().toLowerCase();
    const filteredAdmins = activeRoleList.filter((adm) => {
      if (adminStatusFilter !== 'all' && adm.status !== adminStatusFilter) return false;
      if (!adminQuery) return true;
      return (
        adm.email.toLowerCase().includes(adminQuery) ||
        adm.uid.toLowerCase().includes(adminQuery) ||
        (adm.reason || '').toLowerCase().includes(adminQuery)
      );
    });
    const filteredInvites = invites.filter((inv) => {
      if (!adminQuery) return true;
      return (
        inv.email.toLowerCase().includes(adminQuery) ||
        inv.role.toLowerCase().includes(adminQuery) ||
        inv.status.toLowerCase().includes(adminQuery)
      );
    });

    const rbacQuery = rbacUserSearch.trim().toLowerCase();
    const filteredRbacUsers = roleAssignments.filter(
      (r) =>
        !rbacQuery ||
        r.email.toLowerCase().includes(rbacQuery) ||
        r.role.toLowerCase().includes(rbacQuery) ||
        r.uid.toLowerCase().includes(rbacQuery)
    );
    const selectedTarget =
      filteredRbacUsers.find((r) => r.uid === selectedAdminUid) ||
      roleAssignments.find((r) => r.uid === selectedAdminUid) ||
      filteredRbacUsers[0] ||
      adminsOnly[0] ||
      roleAssignments[0];

    const permQuery = rbacPermSearch.trim().toLowerCase();
    const filteredPermissions = PERMISSION_METADATA.filter(
      (p) =>
        !permQuery ||
        p.label.toLowerCase().includes(permQuery) ||
        p.description.toLowerCase().includes(permQuery) ||
        p.key.toLowerCase().includes(permQuery)
    );

    const secQuery = secSearch.trim().toLowerCase();
    const filteredSecurityEvents = securityEvents.filter((ev) => {
      if (secSeverityFilter !== 'all' && (ev.severity || '').toLowerCase() !== secSeverityFilter) {
        return false;
      }
      if (!secQuery) return true;
      return (
        ev.eventType.toLowerCase().includes(secQuery) ||
        (ev.actorEmail || '').toLowerCase().includes(secQuery) ||
        ev.actorId.toLowerCase().includes(secQuery) ||
        (ev.detail || '').toLowerCase().includes(secQuery)
      );
    });

    const auditCategories = Array.from(
      new Set(shared.auditLogs.map((l) => l.category || 'general'))
    ).sort();
    const auditQuery = superAuditSearch.trim().toLowerCase();
    const filteredAuditLogs = shared.auditLogs.filter((log) => {
      if (superAuditRoleFilter !== 'all' && log.actorRole !== superAuditRoleFilter) return false;
      if (superAuditCategoryFilter !== 'all' && (log.category || 'general') !== superAuditCategoryFilter) {
        return false;
      }
      if (!auditQuery) return true;
      return (
        log.action.toLowerCase().includes(auditQuery) ||
        (log.category || '').toLowerCase().includes(auditQuery) ||
        (log.actorEmail || '').toLowerCase().includes(auditQuery) ||
        log.actorId.toLowerCase().includes(auditQuery) ||
        log.resourceId.toLowerCase().includes(auditQuery) ||
        (log.previousValue || '').toLowerCase().includes(auditQuery) ||
        (log.updatedValue || '').toLowerCase().includes(auditQuery) ||
        (log.reason || '').toLowerCase().includes(auditQuery)
      );
    });

    return (
      <div className="space-y-6">
        {feedback && (
          <div className="bg-sky-50 border border-sky-200 text-sky-900 px-4 py-3 rounded-xl text-xs font-medium">
            {feedback}
          </div>
        )}

        {(tabId === 'admin-management' || tabId === 'super-admin-management') && (
          <div className="space-y-6">
            <form
              onSubmit={(e) =>
                handleCreateAdminInvite(
                  e,
                  tabId === 'super-admin-management' ? 'super_admin' : 'admin'
                )
              }
              className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-end gap-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
                <input
                  required
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Administrator Name"
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Google Account Email</label>
                <input
                  required
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="admin@lifora-care.in"
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              {tabId === 'admin-management' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Role</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'admin' | 'super_admin')}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    <option value="admin">Admin</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                </div>
              )}
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                {tabId === 'super-admin-management' ? 'Create Super Admin' : 'Create Administrator'}
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 overflow-x-auto">
              <h2 className="text-sm font-bold text-slate-900">
                {tabId === 'super-admin-management'
                  ? `Super Administrators (${superAdminsOnly.length})`
                  : `Operational Administrators (${adminsOnly.length})`}
              </h2>

              <SearchFilterBar
                searchValue={adminSearch}
                onSearchChange={setAdminSearch}
                searchPlaceholder="Search email, UID, or reason..."
                filters={[
                  {
                    id: 'admin-status',
                    label: 'Status',
                    value: adminStatusFilter,
                    onChange: setAdminStatusFilter,
                    options: [
                      { value: 'all', label: 'All Statuses' },
                      { value: 'active', label: 'Active' },
                      { value: 'suspended', label: 'Suspended' },
                      { value: 'inactive', label: 'Inactive' },
                    ],
                  },
                ]}
                totalCount={activeRoleList.length}
                filteredCount={filteredAdmins.length}
                itemLabel="accounts"
              />

              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAdmins.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        No matching administrator accounts found.
                      </td>
                    </tr>
                  ) : (
                    filteredAdmins.map((adm) => {
                      const canViewPublic =
                        adm.role === 'super_admin' ||
                        Boolean(
                          adm.permissions?.publicProfileManagement ||
                            adm.permissions?.patientManagement
                        );
                      return (
                      <tr key={adm.uid}>
                        <td className="py-2.5 pr-3 font-mono">{adm.email}</td>
                        <td className="py-2.5 pr-3 font-mono">{adm.role}</td>
                        <td className="py-2.5 pr-3">
                          <span className="font-mono capitalize mr-2">{adm.status}</span>
                          {adm.role === 'admin' && (
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                canViewPublic
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {canViewPublic ? 'Public View: ON' : 'Public View: Restricted'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAdminUid(adm.uid);
                              setTabRequest({ id: 'role-management', seq: Date.now() });
                            }}
                            className="px-2.5 py-1 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 font-semibold"
                          >
                            Configure Access
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateRoleAssignment(
                                adm,
                                adm.role,
                                adm.status === 'active' ? 'suspended' : 'active',
                                adm.permissions,
                                'Super Admin toggled admin status'
                              )
                            }
                            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 font-medium"
                          >
                            {adm.status === 'active' ? 'Suspend' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateRoleAssignment(
                                adm,
                                'customer',
                                'active',
                                { ...CUSTOMER_PERMISSIONS },
                                'Role revoked to customer'
                              )
                            }
                            className="px-2 py-1 rounded bg-red-50 text-red-700 hover:bg-red-100 font-medium"
                          >
                            Revoke Admin Role
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              sendResetPassword(adm.email).then(() => flash(`Reset email sent to ${adm.email}`))
                            }
                            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 font-medium"
                          >
                            Reset Access
                          </button>
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>

              {filteredInvites.length > 0 && (
                <div className="mt-6 pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-bold text-slate-700 mb-2">
                    Pending &amp; Claimed Role Invites ({filteredInvites.length})
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {filteredInvites.map((inv) => (
                      <div key={inv.inviteId} className="flex items-center justify-between py-1">
                        <span className="font-mono">{inv.email} · {inv.role}</span>
                        <span className="font-mono text-slate-500 capitalize">{inv.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* /super-admin/role-management */}
        {tabId === 'role-management' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Role &amp; 15-Category Permission Management</h2>
                <p className="text-xs text-slate-500">
                  Configure granular module permissions per administrator. Standard Admins cannot promote themselves or modify Super Admin roles.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={rbacUserSearch}
                  onChange={(e) => setRbacUserSearch(e.target.value)}
                  placeholder="Find user by email or role..."
                  className="border border-slate-300 rounded-lg px-3 py-2 text-xs w-52"
                />
                <select
                  value={selectedTarget?.uid || ''}
                  onChange={(e) => setSelectedAdminUid(e.target.value)}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white max-w-xs"
                >
                  {filteredRbacUsers.map((r) => (
                    <option key={r.uid} value={r.uid}>
                      {r.email} ({r.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedTarget && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 border-y border-slate-100 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-700 mr-2">Assigned Role:</span>
                    {(['customer', 'admin', 'super_admin'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          const nextPerms =
                            r === 'super_admin'
                              ? { ...SUPER_ADMIN_PERMISSIONS }
                              : r === 'admin'
                                ? { ...DEFAULT_ADMIN_PERMISSIONS }
                                : { ...CUSTOMER_PERMISSIONS };
                          handleUpdateRoleAssignment(
                            selectedTarget,
                            r,
                            selectedTarget.status,
                            nextPerms,
                            `Changed role to ${r}`
                          );
                        }}
                        className={`px-3 py-1.5 rounded-lg font-mono font-semibold ${
                          selectedTarget.role === r
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={rbacPermSearch}
                    onChange={(e) => setRbacPermSearch(e.target.value)}
                    placeholder="Filter permissions..."
                    className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs w-52"
                  />
                </div>

                {selectedTarget.role === 'admin' && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">Quick Access Presets for {selectedTarget.email}</p>
                      <p className="text-slate-500">
                        Granting Public Profile Management or Patient Management lets this Admin open any user&apos;s public profile page without blocks.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateRoleAssignment(
                            selectedTarget,
                            'admin',
                            selectedTarget.status,
                            { ...DEFAULT_ADMIN_PERMISSIONS },
                            'Applied Full Operational Admin Preset'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800"
                      >
                        Full Operational Access
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateRoleAssignment(
                            selectedTarget,
                            'admin',
                            selectedTarget.status,
                            {
                              ...CUSTOMER_PERMISSIONS,
                              publicProfileManagement: true,
                              patientManagement: true,
                              support: true,
                            },
                            'Applied Support & Public Profiles Preset'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 font-semibold hover:bg-blue-100"
                      >
                        Public Profiles + Support
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateRoleAssignment(
                            selectedTarget,
                            'admin',
                            selectedTarget.status,
                            { ...CUSTOMER_PERMISSIONS },
                            'Cleared all module permissions'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 font-semibold hover:bg-red-100"
                      >
                        Restrict All
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {filteredPermissions.map((perm) => {
                    const enabled =
                      selectedTarget.role === 'super_admin'
                        ? true
                        : Boolean(selectedTarget.permissions?.[perm.key]);
                    return (
                      <label
                        key={perm.key}
                        className="border border-slate-200 rounded-lg p-3.5 flex items-start gap-3 text-xs cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          disabled={selectedTarget.role === 'super_admin'}
                          checked={enabled}
                          onChange={(e) => {
                            const updatedPerms: PermissionMap = {
                              ...DEFAULT_ADMIN_PERMISSIONS,
                              ...(selectedTarget.permissions || {}),
                              [perm.key as PermissionKey]: e.target.checked,
                            };
                            handleUpdateRoleAssignment(
                              selectedTarget,
                              selectedTarget.role,
                              selectedTarget.status,
                              updatedPerms,
                              `Toggled ${perm.key}=${e.target.checked}`
                            );
                          }}
                          className="mt-0.5"
                        />
                        <div>
                          <p className="font-semibold text-slate-900">{perm.label}</p>
                          <p className="mt-0.5 text-slate-500">{perm.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {(tabId === 'global-settings' || tabId === 'maintenance-mode') && (
          <div className="space-y-6 max-w-4xl">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await saveSystemSetting('global', globalDraft, role);
                flash('Global system configuration saved.');
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
            >
              <h2 className="text-sm font-bold text-slate-900">
                {tabId === 'maintenance-mode' ? 'Application Maintenance Mode' : 'Global System Configuration'}
              </h2>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={globalDraft.maintenanceMode}
                  onChange={(e) => setGlobalDraft({ ...globalDraft, maintenanceMode: e.target.checked })}
                />
                Enable Application Maintenance Mode Banner
              </label>

              <div className="text-xs">
                <label className="block font-medium text-slate-700 mb-1">Maintenance Notice Message</label>
                <input
                  type="text"
                  value={globalDraft.maintenanceMessage}
                  onChange={(e) => setGlobalDraft({ ...globalDraft, maintenanceMessage: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={globalDraft.allowNewRegistrations}
                    onChange={(e) => setGlobalDraft({ ...globalDraft, allowNewRegistrations: e.target.checked })}
                  />
                  Allow New Customer Registrations
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={globalDraft.offlinePaymentsEnabled}
                    onChange={(e) => setGlobalDraft({ ...globalDraft, offlinePaymentsEnabled: e.target.checked })}
                  />
                  Enable UPI ID / Direct Payment Verification
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={globalDraft.enabledModules.nfcTap}
                    onChange={(e) =>
                      setGlobalDraft({
                        ...globalDraft,
                        enabledModules: { ...globalDraft.enabledModules, nfcTap: e.target.checked },
                      })
                    }
                  />
                  Module: NFC Tap Profiles
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={globalDraft.enabledModules.multilingualPublic}
                    onChange={(e) =>
                      setGlobalDraft({
                        ...globalDraft,
                        enabledModules: { ...globalDraft.enabledModules, multilingualPublic: e.target.checked },
                      })
                    }
                  />
                  Module: Multilingual Public View
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={globalDraft.enabledModules.cardProductionStudio}
                    onChange={(e) =>
                      setGlobalDraft({
                        ...globalDraft,
                        enabledModules: { ...globalDraft.enabledModules, cardProductionStudio: e.target.checked },
                      })
                    }
                  />
                  Module: Card Production Studio
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={globalDraft.enabledModules.replacementRequests}
                    onChange={(e) =>
                      setGlobalDraft({
                        ...globalDraft,
                        enabledModules: { ...globalDraft.enabledModules, replacementRequests: e.target.checked },
                      })
                    }
                  />
                  Module: Replacement Card Requests
                </label>
              </div>

              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg">
                Save Global Configuration
              </button>
            </form>

            {tabId === 'global-settings' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await saveOperationalSetting('form_policies', formPolicyDraft, role);
                  flash('Mandatory & non-mandatory patient field rules updated globally.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Mandatory vs Non-Mandatory Patient Profile Fields
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Select or unselect any fields customers must complete when creating or saving a patient profile. All fields remain visible in the profile form.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = FORM_MANDATORY_FIELD_LABELS.reduce(
                          (acc, item) => ({ ...acc, [item.key]: true }),
                          { ...formPolicyDraft.mandatoryFields }
                        );
                        setFormPolicyDraft((prev) => ({
                          ...prev,
                          mandatoryFields: allSelected,
                        }));
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const allUnselected = FORM_MANDATORY_FIELD_LABELS.reduce(
                          (acc, item) => ({ ...acc, [item.key]: false }),
                          { ...formPolicyDraft.mandatoryFields }
                        );
                        setFormPolicyDraft((prev) => ({
                          ...prev,
                          mandatoryFields: allUnselected,
                        }));
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md"
                    >
                      Unselect All
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                  {FORM_MANDATORY_FIELD_LABELS.map((item) => {
                    const checked = Boolean(formPolicyDraft.mandatoryFields[item.key]);
                    return (
                      <label
                        key={item.key}
                        className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer ${
                          checked
                            ? 'bg-indigo-50/40 border-[#354BFF]/40 text-slate-900 font-medium'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setFormPolicyDraft((prev) => ({
                              ...prev,
                              mandatoryFields: {
                                ...prev.mandatoryFields,
                                [item.key]: e.target.checked,
                              },
                            }))
                          }
                          className="accent-[#354BFF]"
                        />
                        <span>{item.label}</span>
                      </label>
                    );
                  })}
                </div>

                <div className="border-t border-slate-100 pt-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-slate-800">
                      Public Emergency Card Mandatory Locks (Cannot be hidden by customer)
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setFormPolicyDraft((prev) => ({
                            ...prev,
                            publicMandatoryFields: {
                              bloodGroup: true,
                              allergies: true,
                              emergencyContacts: true,
                            },
                          }))
                        }
                        className="text-[11px] font-semibold text-[#354BFF] hover:underline"
                      >
                        Select All Locks
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() =>
                          setFormPolicyDraft((prev) => ({
                            ...prev,
                            publicMandatoryFields: {
                              bloodGroup: false,
                              allergies: false,
                              emergencyContacts: false,
                            },
                          }))
                        }
                        className="text-[11px] font-semibold text-slate-600 hover:underline"
                      >
                        Unselect All Locks
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800">
                      <input
                        type="checkbox"
                        checked={Boolean(formPolicyDraft.publicMandatoryFields.bloodGroup)}
                        onChange={(e) =>
                          setFormPolicyDraft((prev) => ({
                            ...prev,
                            publicMandatoryFields: {
                              ...prev.publicMandatoryFields,
                              bloodGroup: e.target.checked,
                            },
                          }))
                        }
                      />
                      Lock Blood Group Visible on Public Profile
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800">
                      <input
                        type="checkbox"
                        checked={formPolicyDraft.publicMandatoryFields.allergies}
                        onChange={(e) =>
                          setFormPolicyDraft((prev) => ({
                            ...prev,
                            publicMandatoryFields: {
                              ...prev.publicMandatoryFields,
                              allergies: e.target.checked,
                            },
                          }))
                        }
                      />
                      Lock Allergies Visible on Public Profile
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800">
                      <input
                        type="checkbox"
                        checked={formPolicyDraft.publicMandatoryFields.emergencyContacts}
                        onChange={(e) =>
                          setFormPolicyDraft((prev) => ({
                            ...prev,
                            publicMandatoryFields: {
                              ...prev.publicMandatoryFields,
                              emergencyContacts: e.target.checked,
                            },
                          }))
                        }
                      />
                      Lock Emergency Contacts Visible on Public Profile
                    </label>
                  </div>
                </div>

                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] rounded-lg"
                >
                  Save Mandatory Field Policies
                </button>
              </form>
            )}
            {tabId === 'global-settings' && (
              <CardEditPolicyPanel
                policy={formPolicyDraft.cardEditPolicy || DEFAULT_CARD_EDIT_POLICY}
                saving={savingCardEditPolicy}
                onChange={(nextPolicy) =>
                  setFormPolicyDraft((prev) => ({ ...prev, cardEditPolicy: nextPolicy }))
                }
                onSave={async () => {
                  setSavingCardEditPolicy(true);
                  try {
                    await saveOperationalSetting('form_policies', formPolicyDraft, role);
                    flash('User card editing permissions updated globally.');
                  } finally {
                    setSavingCardEditPolicy(false);
                  }
                }}
              />
            )}
          </div>
        )}

        {tabId === 'security-management' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-sm font-bold text-slate-900">Administrator Security &amp; MFA Policy</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="border border-slate-200 rounded-lg p-4">
                  <p className="text-slate-500">Current Session MFA Factors</p>
                  <p className="mt-1 text-lg font-bold font-mono">
                    {mfaEnrolledCount} Enrolled
                  </p>
                </div>
                <div className="border border-slate-200 rounded-lg p-4">
                  <p className="text-slate-500">Require MFA for Admins</p>
                  <label className="mt-1.5 inline-flex items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={globalDraft.requireMfaForAdmins}
                      onChange={async (e) => {
                        const updated = { ...globalDraft, requireMfaForAdmins: e.target.checked };
                        setGlobalDraft(updated);
                        await saveSystemSetting('global', updated, role);
                        flash('Updated MFA policy.');
                      }}
                    />
                    Enforce Admin MFA
                  </label>
                </div>
                <div className="border border-slate-200 rounded-lg p-4">
                  <p className="text-slate-500">Audit Retention Window (Days)</p>
                  <input
                    type="number"
                    value={globalDraft.auditRetentionDays}
                    onChange={(e) =>
                      setGlobalDraft({ ...globalDraft, auditRetentionDays: Number(e.target.value) || 365 })
                    }
                    onBlur={() => saveSystemSetting('global', globalDraft, role)}
                    className="mt-1 w-28 border border-slate-300 rounded px-2 py-1 font-mono"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Firebase Multi-Factor Authentication (TOTP/SMS) uses `multiFactor(auth.currentUser)` when enabled in Firebase Identity Platform console ({auth.currentUser?.email}).
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">
                Security Events &amp; Access History ({securityEvents.length})
              </h3>
              <SearchFilterBar
                searchValue={secSearch}
                onSearchChange={setSecSearch}
                searchPlaceholder="Search event type, actor email, or detail..."
                filters={[
                  {
                    id: 'sec-severity',
                    label: 'Severity',
                    value: secSeverityFilter,
                    onChange: setSecSeverityFilter,
                    options: [
                      { value: 'all', label: 'All Severities' },
                      { value: 'low', label: 'Low' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'high', label: 'High' },
                      { value: 'critical', label: 'Critical' },
                    ],
                  },
                ]}
                totalCount={securityEvents.length}
                filteredCount={filteredSecurityEvents.length}
                itemLabel="events"
              />
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Event Type</th>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">Actor</th>
                      <th className="py-2">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSecurityEvents.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          No matching security events found.
                        </td>
                      </tr>
                    ) : (
                      filteredSecurityEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="py-2.5 pr-3 font-mono font-semibold">{ev.eventType}</td>
                          <td className="py-2.5 pr-3 font-mono">{ev.severity}</td>
                          <td className="py-2.5 pr-3">{ev.actorEmail || ev.actorId}</td>
                          <td className="py-2.5 text-slate-600">{ev.detail}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tabId === 'audit-logs' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Immutable System Audit Trail</h2>
                <p className="text-xs text-slate-500">
                  Append-only ledger. Update and delete operations are blocked by Firestore Security Rules for all roles including Super Admin.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">{shared.auditLogs.length} records</span>
            </div>

            <SearchFilterBar
              searchValue={superAuditSearch}
              onSearchChange={setSuperAuditSearch}
              searchPlaceholder="Search action, actor, resource ID, or details..."
              filters={[
                {
                  id: 'super-audit-role',
                  label: 'Role',
                  value: superAuditRoleFilter,
                  onChange: setSuperAuditRoleFilter,
                  options: [
                    { value: 'all', label: 'All Roles' },
                    { value: 'super_admin', label: 'Super Admin' },
                    { value: 'admin', label: 'Admin' },
                    { value: 'customer', label: 'Customer' },
                  ],
                },
                {
                  id: 'super-audit-cat',
                  label: 'Category',
                  value: superAuditCategoryFilter,
                  onChange: setSuperAuditCategoryFilter,
                  options: [
                    { value: 'all', label: 'All Categories' },
                    ...auditCategories.map((c) => ({ value: c, label: c })),
                  ],
                },
              ]}
              totalCount={shared.auditLogs.length}
              filteredCount={filteredAuditLogs.length}
              itemLabel="audit logs"
            />

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Actor</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Resource</th>
                    <th className="py-2">Previous -&gt; Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No matching audit log entries found.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 pr-3 font-mono font-semibold">{log.action}</td>
                        <td className="py-2.5 pr-3 font-mono">{log.category || 'general'}</td>
                        <td className="py-2.5 pr-3">{log.actorEmail || log.actorId}</td>
                        <td className="py-2.5 pr-3 font-mono">{log.actorRole}</td>
                        <td className="py-2.5 pr-3 font-mono">{log.resourceId}</td>
                        <td className="py-2.5 text-slate-600">
                          {log.previousValue ? `${log.previousValue} -> ` : ''}{log.updatedValue || log.reason || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tabId === 'backup-recovery' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-2xl">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-700" />
              Backup &amp; Recovery Export
            </h2>
            <p className="text-xs text-slate-600">
              Export a complete encrypted-in-transit JSON snapshot of users, RBAC role assignments, patients, orders, cards, and immutable audit history.
            </p>
            <button
              type="button"
              onClick={async () => {
                const snapshot = {
                  exportedAt: new Date().toISOString(),
                  exportedBy: firebaseUser?.email,
                  roleAssignments,
                  ...shared,
                };
                triggerFileDownload(
                  new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }),
                  `lifora-backup-${Date.now()}.json`
                );
                await writeAuditLog({
                  actorRole: 'super_admin',
                  action: 'SYSTEM_BACKUP_EXPORTED',
                  category: 'systemSettings',
                  resourceId: 'full-snapshot',
                });
                flash('Full system snapshot exported.');
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg"
            >
              Download Full System Snapshot (JSON)
            </button>
          </div>
        )}

        {tabId === 'system-health' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">System Health &amp; Enforcement Status</h2>
              <button
                type="button"
                onClick={checkHealth}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Re-check
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="border border-slate-200 rounded-lg p-4">
                <p className="text-slate-500">Firestore Database Connection</p>
                <p className="mt-1 font-mono font-bold text-emerald-700">
                  {healthStatus.firestore ? 'Connected' : 'Offline'}
                </p>
              </div>
              <div className="border border-slate-200 rounded-lg p-4">
                <p className="text-slate-500">Backend RBAC API Server</p>
                <p className="mt-1 font-mono font-bold text-slate-900">{healthStatus.backend}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <AdminDashboard
      onNavigate={onNavigate}
      workspaceMode="super_admin"
      initialTab={initialTab}
      requestedTab={tabRequest}
      extraTabs={SUPER_ADMIN_TABS}
      renderExtraTab={renderSuperAdminTab}
    />
  );
}
