/**
 * LIFORA RBAC Firestore Security Rules Test Suite Specification
 * Verifies all "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 */

export interface AdversarialTestCase {
  id: number;
  name: string;
  actorRole: 'customer' | 'admin' | 'super_admin' | 'unverified';
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Customer self-escalation to super_admin on user creation',
    actorRole: 'customer',
    operation: 'create',
    path: 'users/cust-1',
    payload: { uid: 'cust-1', role: 'super_admin', status: 'active', accessType: 'standard' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Customer writing role_assignments document',
    actorRole: 'customer',
    operation: 'create',
    path: 'role_assignments/cust-1',
    payload: { uid: 'cust-1', role: 'admin', status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Customer shadow update injecting complimentary accessType',
    actorRole: 'customer',
    operation: 'update',
    path: 'users/cust-1',
    payload: { accessType: 'complimentary' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Admin self-promoting to super_admin',
    actorRole: 'admin',
    operation: 'update',
    path: 'role_assignments/admin-1',
    payload: { role: 'super_admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Admin creating super_admin invite',
    actorRole: 'admin',
    operation: 'create',
    path: 'admin_invites/inv-99',
    payload: { inviteId: 'inv-99', email: 'rogue@example.com', role: 'super_admin', status: 'pending' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Customer reading another patient private record',
    actorRole: 'customer',
    operation: 'get',
    path: 'patients/patient-other',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Customer blanket listing patients collection',
    actorRole: 'customer',
    operation: 'list',
    path: 'patients',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Customer self-approving pending order',
    actorRole: 'customer',
    operation: 'update',
    path: 'orders/ord-1',
    payload: { status: 'approved' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Super Admin attempting to delete audit log',
    actorRole: 'super_admin',
    operation: 'delete',
    path: 'audit_logs/log-1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Super Admin attempting to alter historical audit log',
    actorRole: 'super_admin',
    operation: 'update',
    path: 'audit_logs/log-1',
    payload: { action: 'NO_OP' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Admin modifying system-scoped global settings',
    actorRole: 'admin',
    operation: 'update',
    path: 'app_settings/global',
    payload: { scope: 'system', payload: { maintenanceMode: true } },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unverified non-password user or poisoned document ID write',
    actorRole: 'unverified',
    operation: 'create',
    path: `patients/${'x'.repeat(200)}`,
    payload: { id: 'x'.repeat(200), fullName: 'Poison' },
    expected: 'PERMISSION_DENIED',
  },
];
