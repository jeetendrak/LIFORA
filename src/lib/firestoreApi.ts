import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  DEFAULT_FORCED_VISIBILITY,
  DEFAULT_FORM_POLICIES,
  DEFAULT_VISIBILITY_SETTINGS,
  type AdminForcedVisibility,
  type AuditLogEntry,
  type CardFooterConfig,
  type CardRecord,
  type CardTemplate,
  type FormPoliciesConfig,
  type MedicalFile,
  type MedicalFileCategory,
  type MedicalFolder,
  type MedicalFolderCategory,
  type OrderRecord,
  type PatientProfile,
  type PatientVisibilitySettings,
  type ProductItem,
  type PublicProfileDoc,
  type SecurityEventEntry,
  type SupportTicket,
  type UserProfile,
  type UserRole,
} from '../types/lifora';

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function makeSlug(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'LF-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function makeCardSerial(): string {
  const num = Math.floor(100000 + Math.random() * 899999);
  return `LFR-2026-${num}`;
}

export async function writeAuditLog(params: {
  actorRole: UserRole;
  action: string;
  category: string;
  resourceId: string;
  previousValue?: string;
  updatedValue?: string;
  reason?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const id = makeId('audit');
  const entry: Omit<AuditLogEntry, 'createdAt'> & { createdAt: unknown } = {
    id,
    actorId: user.uid,
    actorEmail: user.email || '',
    actorRole: params.actorRole,
    action: params.action.slice(0, 100),
    category: params.category.slice(0, 64),
    resourceId: params.resourceId.slice(0, 128),
    previousValue: (params.previousValue || '').slice(0, 2000),
    updatedValue: (params.updatedValue || '').slice(0, 2000),
    reason: (params.reason || '').slice(0, 300),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'audit_logs', id), entry);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${id}`);
  }
}

export async function writeSecurityEvent(params: {
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  detail: string;
  actorIdOverride?: string;
  actorEmailOverride?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const id = makeId('sec');
  const entry: Omit<SecurityEventEntry, 'createdAt'> & { createdAt: unknown } = {
    id,
    actorId: params.actorIdOverride || user.uid,
    actorEmail: params.actorEmailOverride || user.email || '',
    eventType: params.eventType.slice(0, 80),
    severity: params.severity,
    detail: params.detail.slice(0, 500),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'security_events', id), entry);
  } catch (error) {
    console.warn('Security event log skipped:', error);
  }
}

function resolveFieldVisible(
  key: keyof PatientVisibilitySettings,
  vis: PatientVisibilitySettings,
  forced: AdminForcedVisibility,
  publicMandatoryFields: FormPoliciesConfig['publicMandatoryFields'] = DEFAULT_FORM_POLICIES.publicMandatoryFields
): boolean {
  const f = forced[key] || 'auto';
  if (f === 'force_on') return true;
  if (f === 'force_off') return false;
  if (key === 'showAllergies' && publicMandatoryFields.allergies) return true;
  if (key === 'showEmergencyContacts' && publicMandatoryFields.emergencyContacts) return true;
  return vis[key] !== false;
}

export async function syncPublicProfileProjection(
  patient: PatientProfile,
  publicMandatoryFields: FormPoliciesConfig['publicMandatoryFields'] = DEFAULT_FORM_POLICIES.publicMandatoryFields
): Promise<void> {
  const vis = { ...DEFAULT_VISIBILITY_SETTINGS, ...(patient.visibilitySettings || {}) };
  const forced = { ...DEFAULT_FORCED_VISIBILITY, ...(patient.adminForcedVisibility || {}) };
  const activeStatuses = ['active', 'delivered', 'dispatched', 'printed', 'pending_production'];
  const isActive =
    patient.publicVisible === true && activeStatuses.includes(patient.cardStatus);

  const revokedReason =
    patient.cardStatus === 'blocked'
      ? 'This LIFORA card credential has been blocked due to loss or security revocation.'
      : patient.cardStatus === 'deactivated'
        ? 'This LIFORA Health ID has been deactivated by an administrator.'
        : patient.cardStatus === 'pending_payment'
          ? 'This LIFORA Health ID card is awaiting payment verification and activation.'
          : !patient.publicVisible
            ? 'Public emergency access is currently turned off by the patient or administrator.'
            : '';

  const projection: PublicProfileDoc = isActive
    ? {
        slug: patient.publicSlug,
        patientId: patient.id,
        ownerId: patient.ownerId,
        isActive: true,
        revokedReason: '',
        fullName: patient.fullName,
        dateOfBirth: resolveFieldVisible('showDateOfBirth', vis, forced, publicMandatoryFields)
          ? patient.dateOfBirth || ''
          : '',
        gender: resolveFieldVisible('showGender', vis, forced, publicMandatoryFields)
          ? patient.gender && patient.gender !== 'Prefer not to say'
            ? patient.gender
            : ''
          : '',
        bloodGroup: patient.bloodGroup,
        cardSerial: patient.cardSerial,
        photoUrl: resolveFieldVisible('showPhoto', vis, forced, publicMandatoryFields)
          ? patient.photoUrl || ''
          : '',
        allergies: resolveFieldVisible('showAllergies', vis, forced, publicMandatoryFields)
          ? patient.allergies || ''
          : '',
        conditions: resolveFieldVisible('showConditions', vis, forced, publicMandatoryFields)
          ? patient.conditions || ''
          : '',
        medications: resolveFieldVisible('showMedications', vis, forced, publicMandatoryFields)
          ? patient.medications || ''
          : '',
        medicalNotes: resolveFieldVisible('showMedicalNotes', vis, forced, publicMandatoryFields)
          ? patient.medicalNotes || ''
          : '',
        organDonor: resolveFieldVisible('showOrganDonor', vis, forced, publicMandatoryFields)
          ? Boolean(patient.organDonor)
          : false,
        emergencyContacts: resolveFieldVisible('showEmergencyContacts', vis, forced, publicMandatoryFields)
          ? patient.emergencyContacts || []
          : [],
        doctorName: resolveFieldVisible('showDoctor', vis, forced, publicMandatoryFields)
          ? patient.doctorName || ''
          : '',
        doctorPhone: resolveFieldVisible('showDoctor', vis, forced, publicMandatoryFields)
          ? patient.doctorPhone || ''
          : '',
        hospitalName: resolveFieldVisible('showHospital', vis, forced, publicMandatoryFields)
          ? patient.hospitalName || ''
          : '',
        hospitalPhone: resolveFieldVisible('showHospital', vis, forced, publicMandatoryFields)
          ? patient.hospitalPhone || ''
          : '',
        ambulanceNumber: resolveFieldVisible('showAmbulance', vis, forced, publicMandatoryFields)
          ? patient.ambulanceNumber || ''
          : '',
        address: resolveFieldVisible('showAddress', vis, forced, publicMandatoryFields)
          ? patient.address || ''
          : '',
        updatedAt: serverTimestamp(),
      }
    : {
        slug: patient.publicSlug,
        patientId: patient.id,
        ownerId: patient.ownerId,
        isActive: false,
        revokedReason,
        fullName: '',
        dateOfBirth: '',
        gender: '',
        bloodGroup: '',
        cardSerial: patient.cardSerial,
        photoUrl: '',
        allergies: '',
        conditions: '',
        medications: '',
        medicalNotes: '',
        organDonor: false,
        emergencyContacts: [],
        doctorName: '',
        doctorPhone: '',
        hospitalName: '',
        hospitalPhone: '',
        ambulanceNumber: '',
        address: '',
        updatedAt: serverTimestamp(),
      };

  try {
    await setDoc(doc(db, 'public_profiles', patient.publicSlug), projection);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `public_profiles/${patient.publicSlug}`);
  }
}

export async function upsertPatientProfile(
  patient: Omit<PatientProfile, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  actorRole: UserRole,
  auditReason?: string,
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields']
): Promise<PatientProfile> {
  const path = `patients/${patient.id}`;
  try {
    if (isNew) {
      const payload = {
        ...patient,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'patients', patient.id), payload);
    } else {
      await updateDoc(doc(db, 'patients', patient.id), {
        ...patient,
        updatedAt: serverTimestamp(),
      });
    }
    await syncPublicProfileProjection(patient, publicMandatoryFields);
    await writeAuditLog({
      actorRole,
      action: isNew ? 'PATIENT_CREATED' : 'PATIENT_UPDATED',
      category: 'patientManagement',
      resourceId: patient.id,
      updatedValue: `${patient.fullName} (${patient.cardSerial}) · public:${patient.publicVisible}`,
      reason: auditReason || (isNew ? 'Initial profile setup' : 'Profile modification'),
    });
    return patient;
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function updateCustomerPatientFields(
  patient: PatientProfile,
  updates: Partial<PatientProfile>,
  actorRole: UserRole = 'customer',
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields']
): Promise<void> {
  const path = `patients/${patient.id}`;
  const allowedUpdates = {
    fullName: updates.fullName ?? patient.fullName,
    dateOfBirth: updates.dateOfBirth ?? patient.dateOfBirth ?? '',
    gender: updates.gender ?? patient.gender ?? '',
    bloodGroup: updates.bloodGroup ?? patient.bloodGroup,
    photoUrl: updates.photoUrl ?? patient.photoUrl ?? '',
    allergies: updates.allergies ?? patient.allergies ?? '',
    conditions: updates.conditions ?? patient.conditions ?? '',
    medications: updates.medications ?? patient.medications ?? '',
    medicalNotes: updates.medicalNotes ?? patient.medicalNotes ?? '',
    organDonor: updates.organDonor ?? Boolean(patient.organDonor),
    emergencyContacts: (updates.emergencyContacts ?? patient.emergencyContacts ?? []).slice(0, 5),
    doctorName: updates.doctorName ?? patient.doctorName ?? '',
    doctorPhone: updates.doctorPhone ?? patient.doctorPhone ?? '',
    hospitalName: updates.hospitalName ?? patient.hospitalName ?? '',
    hospitalPhone: updates.hospitalPhone ?? patient.hospitalPhone ?? '',
    ambulanceNumber: updates.ambulanceNumber ?? patient.ambulanceNumber ?? '',
    address: updates.address ?? patient.address ?? '',
    publicVisible: updates.publicVisible ?? patient.publicVisible,
    visibilitySettings: updates.visibilitySettings ?? patient.visibilitySettings ?? DEFAULT_VISIBILITY_SETTINGS,
    templateId: updates.templateId ?? patient.templateId ?? 'tpl_clinical_emerald',
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'patients', patient.id), allowedUpdates);
    await syncPublicProfileProjection({ ...patient, ...allowedUpdates }, publicMandatoryFields);
    await writeAuditLog({
      actorRole,
      action: 'CUSTOMER_PROFILE_UPDATED',
      category: 'patientManagement',
      resourceId: patient.id,
      updatedValue: `publicVisible:${allowedUpdates.publicVisible}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createOrderAndCard(params: {
  order: Omit<OrderRecord, 'createdAt' | 'updatedAt'>;
  patient: PatientProfile;
  origin: string;
}): Promise<void> {
  const { order, patient, origin } = params;
  try {
    await setDoc(doc(db, 'orders', order.id), {
      ...order,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const cardId = makeId('card');
    const cardRecord: Omit<CardRecord, 'createdAt' | 'updatedAt'> & {
      createdAt: unknown;
      updatedAt: unknown;
    } = {
      id: cardId,
      patientId: patient.id,
      ownerId: patient.ownerId,
      serialNumber: patient.cardSerial,
      publicSlug: patient.publicSlug,
      publicUrl: `${origin}/p/${patient.publicSlug}`,
      nfcUrl: `${origin}/nfc/${patient.cardSerial}`,
      templateId: patient.templateId || 'tpl_clinical_emerald',
      productionStatus: 'pending',
      trackingNumber: '',
      replacementReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'cards', cardId), cardRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orders/${order.id}`);
  }
}

export async function deleteCustomerPendingOrder(params: {
  order: OrderRecord;
  pendingCardsForPatient: CardRecord[];
  remainingOrdersForPatient: OrderRecord[];
  actorRole: UserRole;
}): Promise<void> {
  const { order, pendingCardsForPatient, remainingOrdersForPatient, actorRole } = params;
  if (order.status !== 'pending' && order.status !== 'rejected') {
    throw new Error('Only pending or rejected orders can be removed.');
  }
  try {
    await deleteDoc(doc(db, 'orders', order.id));

    const remainingActiveOrPending = remainingOrdersForPatient.filter(
      (o) => o.id !== order.id && (o.status === 'approved' || o.status === 'pending')
    );
    const excessCount = pendingCardsForPatient.length - remainingActiveOrPending.length;
    if (excessCount > 0) {
      const toRemove = pendingCardsForPatient.slice(0, excessCount);
      await Promise.all(
        toRemove.map((c) => deleteDoc(doc(db, 'cards', c.id)).catch(() => null))
      );
    }

    await writeAuditLog({
      actorRole,
      action: 'CUSTOMER_PENDING_ORDER_DELETED',
      category: 'paymentManagement',
      resourceId: order.id,
      previousValue: `${order.productName} (${order.currency} ${order.amount})`,
      reason: 'Customer removed pending plan order item',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orders/${order.id}`);
  }
}

export async function adminReviewOrder(params: {
  order: OrderRecord;
  newStatus: 'approved' | 'rejected' | 'refunded';
  actorUid: string;
  actorRole: UserRole;
  reason: string;
}): Promise<void> {
  const { order, newStatus, actorUid, actorRole, reason } = params;
  try {
    await updateDoc(doc(db, 'orders', order.id), {
      status: newStatus,
      reviewedBy: actorUid,
      reviewReason: reason.slice(0, 300),
      updatedAt: serverTimestamp(),
    });

    if (newStatus === 'approved') {
      const pRef = doc(db, 'patients', order.patientId);
      const pSnap = await getDoc(pRef);
      if (pSnap.exists()) {
        const pData = pSnap.data() as PatientProfile;
        await updateDoc(pRef, {
          cardStatus: 'pending_production',
          updatedAt: serverTimestamp(),
        });
        await syncPublicProfileProjection({ ...pData, cardStatus: 'pending_production' });
      }
    }

    await writeAuditLog({
      actorRole,
      action: `PAYMENT_${newStatus.toUpperCase()}`,
      category: 'paymentManagement',
      resourceId: order.id,
      previousValue: order.status,
      updatedValue: newStatus,
      reason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function adminUpdateCardProduction(params: {
  card: CardRecord;
  patient: PatientProfile;
  productionStatus: CardRecord['productionStatus'];
  trackingNumber?: string;
  replacementReason?: string;
  actorRole: UserRole;
}): Promise<void> {
  const { card, patient, productionStatus, trackingNumber, replacementReason, actorRole } = params;
  try {
    await updateDoc(doc(db, 'cards', card.id), {
      productionStatus,
      trackingNumber: trackingNumber ?? card.trackingNumber ?? '',
      replacementReason: replacementReason ?? card.replacementReason ?? '',
      updatedAt: serverTimestamp(),
    });

    const mappedPatientStatus =
      productionStatus === 'pending'
        ? 'pending_production'
        : productionStatus === 'delivered'
          ? 'active'
          : productionStatus;

    await updateDoc(doc(db, 'patients', patient.id), {
      cardStatus: mappedPatientStatus,
      updatedAt: serverTimestamp(),
    });
    await syncPublicProfileProjection({ ...patient, cardStatus: mappedPatientStatus });

    await writeAuditLog({
      actorRole,
      action: `CARD_STATUS_${productionStatus.toUpperCase()}`,
      category: 'cardProduction',
      resourceId: card.id,
      previousValue: card.productionStatus,
      updatedValue: productionStatus,
      reason: replacementReason || trackingNumber || 'Production workflow update',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cards/${card.id}`);
  }
}

export async function adminReplaceLostCard(params: {
  oldCard: CardRecord;
  patient: PatientProfile;
  reason: string;
  origin: string;
  actorRole: UserRole;
}): Promise<CardRecord> {
  const { oldCard, patient, reason, origin, actorRole } = params;
  const newSerial = makeCardSerial();
  const newSlug = makeSlug();
  const newCardId = makeId('card');
  try {
    await updateDoc(doc(db, 'cards', oldCard.id), {
      productionStatus: 'blocked',
      replacementReason: reason.slice(0, 300),
      updatedAt: serverTimestamp(),
    });

    // Deactivate old slug public profile
    await setDoc(doc(db, 'public_profiles', oldCard.publicSlug), {
      slug: oldCard.publicSlug,
      patientId: patient.id,
      ownerId: patient.ownerId,
      isActive: false,
      revokedReason: `Credential revoked & replaced (${reason})`,
      updatedAt: serverTimestamp(),
    });

    const newCard: CardRecord = {
      id: newCardId,
      patientId: patient.id,
      ownerId: patient.ownerId,
      serialNumber: newSerial,
      publicSlug: newSlug,
      publicUrl: `${origin}/p/${newSlug}`,
      nfcUrl: `${origin}/nfc/${newSerial}`,
      templateId: patient.templateId || 'tpl_clinical_emerald',
      productionStatus: 'pending',
      trackingNumber: '',
      replacementReason: reason,
    };

    await setDoc(doc(db, 'cards', newCardId), {
      ...newCard,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const updatedPatient: PatientProfile = {
      ...patient,
      cardSerial: newSerial,
      publicSlug: newSlug,
      cardStatus: 'pending_production',
    };
    await updateDoc(doc(db, 'patients', patient.id), {
      cardSerial: newSerial,
      publicSlug: newSlug,
      cardStatus: 'pending_production',
      updatedAt: serverTimestamp(),
    });
    await syncPublicProfileProjection(updatedPatient);

    await writeAuditLog({
      actorRole,
      action: 'CARD_REPLACED_AND_OLD_REVOKED',
      category: 'cardManagement',
      resourceId: patient.id,
      previousValue: `${oldCard.serialNumber} (${oldCard.publicSlug})`,
      updatedValue: `${newSerial} (${newSlug})`,
      reason,
    });
    return newCard;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cards/${oldCard.id}`);
  }
}

export async function saveOperationalSetting(
  settingId: string,
  payload: Record<string, any>,
  actorRole: UserRole
): Promise<void> {
  try {
    await setDoc(doc(db, 'app_settings', settingId), {
      id: settingId,
      scope: 'operational',
      payload,
      updatedBy: auth.currentUser?.uid || 'admin',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: `SETTING_UPDATED_${settingId.toUpperCase()}`,
      category: 'websiteManagement',
      resourceId: settingId,
      updatedValue: JSON.stringify(payload).slice(0, 1500),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `app_settings/${settingId}`);
  }
}

export async function saveSystemSetting(
  settingId: string,
  payload: Record<string, any>,
  actorRole: UserRole
): Promise<void> {
  try {
    await setDoc(doc(db, 'app_settings', settingId), {
      id: settingId,
      scope: 'system',
      payload,
      updatedBy: auth.currentUser?.uid || 'super_admin',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: `SYSTEM_SETTING_UPDATED_${settingId.toUpperCase()}`,
      category: 'systemSettings',
      resourceId: settingId,
      updatedValue: JSON.stringify(payload).slice(0, 1500),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `app_settings/${settingId}`);
  }
}

export async function saveProduct(product: ProductItem, actorRole: UserRole): Promise<void> {
  try {
    await setDoc(doc(db, 'products', product.id), {
      ...product,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'PRODUCT_SAVED',
      category: 'productManagement',
      resourceId: product.id,
      updatedValue: `${product.name} (${product.currency} ${product.price})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${product.id}`);
  }
}

export async function saveCardTemplate(template: CardTemplate, actorRole: UserRole): Promise<void> {
  try {
    await setDoc(doc(db, 'card_templates', template.id), {
      ...template,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'CARD_TEMPLATE_SAVED',
      category: 'cardProduction',
      resourceId: template.id,
      updatedValue: `${template.name} (${template.accentColor})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `card_templates/${template.id}`);
  }
}

export async function createSupportTicket(ticket: Omit<SupportTicket, 'createdAt' | 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'support_tickets', ticket.id), {
      ...ticket,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `support_tickets/${ticket.id}`);
  }
}

export async function updateSupportTicket(
  ticket: SupportTicket,
  status: SupportTicket['status'],
  adminNotes: string,
  actorRole: UserRole
): Promise<void> {
  try {
    await updateDoc(doc(db, 'support_tickets', ticket.id), {
      status,
      adminNotes: adminNotes.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: `SUPPORT_TICKET_${status.toUpperCase()}`,
      category: 'support',
      resourceId: ticket.id,
      previousValue: ticket.status,
      updatedValue: status,
      reason: adminNotes,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `support_tickets/${ticket.id}`);
  }
}

export async function updateCustomerUserByAdmin(params: {
  user: UserProfile;
  updates: Partial<UserProfile>;
  actorRole: UserRole;
  reason: string;
}): Promise<void> {
  const { user, updates, actorRole, reason } = params;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      displayName: updates.displayName ?? user.displayName,
      phone: updates.phone ?? user.phone ?? '',
      status: updates.status ?? user.status,
      accessType: updates.accessType ?? user.accessType,
      trialEndsAt: updates.trialEndsAt ?? user.trialEndsAt ?? '',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'USER_UPDATED_BY_ADMIN',
      category: 'userManagement',
      resourceId: user.uid,
      previousValue: `${user.status}:${user.accessType}`,
      updatedValue: `${updates.status ?? user.status}:${updates.accessType ?? user.accessType}`,
      reason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
  }
}

export async function deleteUserByRetentionPolicy(
  uid: string,
  actorRole: UserRole,
  reason: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid));
    await writeAuditLog({
      actorRole,
      action: 'USER_DELETED_RETENTION_POLICY',
      category: 'userManagement',
      resourceId: uid,
      reason,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

export async function fetchPublicProfileBySerial(serial: string): Promise<PublicProfileDoc | null> {
  const cleanSerial = serial.trim();
  if (!cleanSerial) return null;

  // 1. Direct unauthenticated Firestore query on active public_profiles (limit 1)
  try {
    const q = query(
      collection(db, 'public_profiles'),
      where('cardSerial', '==', cleanSerial),
      where('isActive', '==', true),
      limit(1)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs[0].data() as PublicProfileDoc;
    }
  } catch {
    // Fallback to backend REST lookup
  }

  // 2. Backend REST lookup (no authentication required)
  try {
    const resp = await fetch(`/api/public/serial/${encodeURIComponent(cleanSerial)}`);
    if (resp.ok) {
      return (await resp.json()) as PublicProfileDoc;
    }
  } catch {
    // Ignore network fallback failure
  }

  return null;
}

export async function createMedicalFolder(params: {
  ownerId: string;
  patientId: string;
  name: string;
  category: MedicalFolderCategory;
  actorRole: UserRole;
}): Promise<MedicalFolder> {
  const id = makeId('fld');
  const folder: MedicalFolder = {
    id,
    ownerId: params.ownerId,
    patientId: params.patientId,
    name: params.name.trim().slice(0, 80),
    category: params.category,
  };
  try {
    await setDoc(doc(db, 'medical_folders', id), {
      ...folder,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole: params.actorRole,
      action: 'MEDICAL_FOLDER_CREATED',
      category: 'patientManagement',
      resourceId: params.patientId,
      updatedValue: `${folder.name} (${folder.category})`,
    });
    return folder;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `medical_folders/${id}`);
  }
}

export async function updateMedicalFolder(params: {
  folder: MedicalFolder;
  name: string;
  category: MedicalFolderCategory;
  actorRole: UserRole;
}): Promise<void> {
  const { folder, name, category, actorRole } = params;
  const cleanName = name.trim().slice(0, 80);
  try {
    await updateDoc(doc(db, 'medical_folders', folder.id), {
      name: cleanName,
      category,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'MEDICAL_FOLDER_UPDATED',
      category: 'patientManagement',
      resourceId: folder.patientId,
      previousValue: folder.name,
      updatedValue: cleanName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `medical_folders/${folder.id}`);
  }
}

export async function deleteMedicalFolder(params: {
  folder: MedicalFolder;
  filesInFolder: MedicalFile[];
  actorRole: UserRole;
}): Promise<void> {
  const { folder, filesInFolder, actorRole } = params;
  try {
    // Move any files inside this folder back to root before removing the folder
    for (const file of filesInFolder) {
      await updateDoc(doc(db, 'medical_files', file.id), {
        folderId: 'root',
        updatedAt: serverTimestamp(),
      });
    }
    await deleteDoc(doc(db, 'medical_folders', folder.id));
    await writeAuditLog({
      actorRole,
      action: 'MEDICAL_FOLDER_DELETED',
      category: 'patientManagement',
      resourceId: folder.patientId,
      previousValue: folder.name,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `medical_folders/${folder.id}`);
  }
}

export async function createMedicalFileRecord(
  file: Omit<MedicalFile, 'createdAt' | 'updatedAt'>,
  actorRole: UserRole
): Promise<MedicalFile> {
  const sanitized: Omit<MedicalFile, 'createdAt' | 'updatedAt'> = {
    id: file.id,
    ownerId: file.ownerId,
    patientId: file.patientId,
    folderId: file.folderId || 'root',
    fileName: file.fileName.trim().slice(0, 180),
    mimeType: file.mimeType.slice(0, 100),
    fileSize: file.fileSize,
    category: file.category,
    recordDate: (file.recordDate || '').slice(0, 20),
    notes: (file.notes || '').slice(0, 500),
    storagePath: file.storagePath.slice(0, 300),
    downloadUrl: (file.downloadUrl || '').slice(0, 1000),
    storageBackend: file.storageBackend,
  };
  try {
    await setDoc(doc(db, 'medical_files', sanitized.id), {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole,
      action: 'MEDICAL_FILE_UPLOADED',
      category: 'patientManagement',
      resourceId: sanitized.patientId,
      updatedValue: `${sanitized.fileName} (${sanitized.category}, ${sanitized.fileSize} bytes)`,
    });
    return sanitized;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `medical_files/${sanitized.id}`);
  }
}

export async function updateMedicalFileRecord(params: {
  file: MedicalFile;
  updates: {
    folderId?: string;
    fileName?: string;
    category?: MedicalFileCategory;
    recordDate?: string;
    notes?: string;
  };
  actorRole: UserRole;
}): Promise<void> {
  const { file, updates, actorRole } = params;
  const payload = {
    folderId: updates.folderId ?? file.folderId ?? 'root',
    fileName: (updates.fileName ?? file.fileName).trim().slice(0, 180),
    category: updates.category ?? file.category,
    recordDate: (updates.recordDate ?? file.recordDate ?? '').slice(0, 20),
    notes: (updates.notes ?? file.notes ?? '').slice(0, 500),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'medical_files', file.id), payload);
    await writeAuditLog({
      actorRole,
      action: 'MEDICAL_FILE_UPDATED',
      category: 'patientManagement',
      resourceId: file.patientId,
      previousValue: `${file.fileName} (folder:${file.folderId})`,
      updatedValue: `${payload.fileName} (folder:${payload.folderId})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `medical_files/${file.id}`);
  }
}

export async function deleteMedicalFileRecord(
  file: MedicalFile,
  actorRole: UserRole
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'medical_files', file.id));
    await writeAuditLog({
      actorRole,
      action: 'MEDICAL_FILE_DELETED',
      category: 'patientManagement',
      resourceId: file.patientId,
      previousValue: `${file.fileName} (${file.fileSize} bytes)`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `medical_files/${file.id}`);
  }
}

