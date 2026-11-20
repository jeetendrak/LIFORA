# LIFORA RBAC Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Trusted Role Isolation**: A customer can only create a `users/{uid}` profile with `role: 'customer'`, `status: 'active'`, `accessType: 'standard'` and can NEVER write to `role_assignments/{uid}` to elevate themselves to `admin` or `super_admin`.
2. **No Self-Promotion**: An `admin` can manage operational resources and customer accounts, but CANNOT modify their own `role_assignments/{uid}` role, CANNOT grant `super_admin` to anyone, and CANNOT modify `system`-scoped `app_settings`.
3. **Immutable Audit Trail**: `audit_logs` and `security_events` are strictly append-only (`allow update, delete: if false`). Even `super_admin` cannot erase or mutate historical audit records.
4. **PII Isolation & Query Enforcement**: `patients/{patientId}` and `users/{userId}` never allow blanket `list` reads by non-admins; `list` queries on `patients`, `orders`, `cards`, and `support_tickets` enforce `resource.data.ownerId == request.auth.uid` (or `userId == request.auth.uid`) for customers.
5. **Payment & Order Integrity**: Customers can create orders ONLY with `status: 'pending'` and `paymentMethod` in `['razorpay', 'google_pay', 'upi_id']`. Only `admin` or `super_admin` can approve (`approved`, `completed`, `done`, `verified`), reject, refund, or issue `complimentary`/`trial` orders.
6. **Verified Identity & Temporal Integrity**: All administrative writes require `request.auth.token.email_verified == true` (`isVerified()`). Customer self-writes require `isCustomerAuth()` (`email_verified == true` or `sign_in_provider == 'password'`) and enforce `createdAt == request.time` on creation and `updatedAt == request.time` on updates.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Customer Self-Escalation on User Create**: Customer creates `/users/{uid}` with `role: 'super_admin'`. -> `PERMISSION_DENIED`.
2. **Customer Self-Escalation on Role Assignment**: Customer writes `/role_assignments/{uid}` with `role: 'admin'`. -> `PERMISSION_DENIED`.
3. **Customer Shadow Update on User Doc**: Customer updates `/users/{uid}` injecting `{ role: 'admin' }` or `{ accessType: 'complimentary' }`. -> `PERMISSION_DENIED`.
4. **Admin Self-Promotion to Super Admin**: Admin updates `/role_assignments/{adminUid}` setting `role: 'super_admin'`. -> `PERMISSION_DENIED`.
5. **Admin Creating Super Admin Invite**: Admin creates `/admin_invites/inv1` with `role: 'super_admin'`. -> `PERMISSION_DENIED`.
6. **Customer Reading Another Patient's Private Record**: Customer A performs `get` on `/patients/patientB`. -> `PERMISSION_DENIED`.
7. **Customer Blanket Listing All Patients**: Customer runs `list` on `/patients` without `ownerId == auth.uid`. -> `PERMISSION_DENIED`.
8. **Customer Approving Own Payment**: Customer creates or updates `/orders/ord1` with `status: 'approved'`. -> `PERMISSION_DENIED`.
9. **Super Admin Deleting Audit History**: Super Admin attempts `delete` on `/audit_logs/log1`. -> `PERMISSION_DENIED`.
10. **Super Admin Editing Past Audit Log**: Super Admin attempts `update` on `/audit_logs/log1` to alter `action`. -> `PERMISSION_DENIED`.
11. **Admin Mutating System-Level Settings**: Admin attempts `update` on `/app_settings/global` (`scope: 'system'`). -> `PERMISSION_DENIED`.
12. **Unverified Email Write / Resource ID Poisoning**: Unverified email token or 500-char invalid ID writes to `/patients/{badId}`. -> `PERMISSION_DENIED`.
