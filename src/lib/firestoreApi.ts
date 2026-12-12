import {
  GoogleAuthProvider,
  deleteUser,
  reauthenticateWithPopup,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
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
  DEFAULT_CARD_VISIBILITY_SETTINGS,
  DEFAULT_FORCED_VISIBILITY,
  DEFAULT_FORM_POLICIES,
  DEFAULT_VISIBILITY_SETTINGS,
  TRIAL_DURATION_DAYS,
  getDefaultTemplateIdForCategory,
  isBootstrapSuperAdminEmail,
  isPaidOrderStatus,
  isPatientTrialExpired,
  isTrialProductOrOrder,
  parseExpiryMs,
  type AdminForcedVisibility,
  type AuditLogEntry,
  type CardRecord,
  type CardTemplate,
  type FormPoliciesConfig,
  type FulfillmentStage,
  type HealthInsurancePolicy,
  type MedicalFile,
  type MedicalFileCategory,
  type MedicalFolder,
  type MedicalFolderCategory,
  type OrderRecord,
  type OrderStatus,
  type PatientProfile,
  type PatientVisibilitySettings,
  type PlanActivationNotification,
  type ProductItem,
  type ProfileCategory,
  type PublicProfileDoc,
  type PublicVaultFileSummary,
  type PublicVaultFolderSummary,
  type RoleAssignment,
  type SecurityEventEntry,
  type SupportTicket,
  type SupportTicketMessage,
  type UserProfile,
  type UserRole,
} from '../types/lifora';

function buildPlanActivationNotification(params: {
  planId: string;
  planName: string;
  actionType: PlanActivationNotification['actionType'];
  activatedAt?: string;
}): PlanActivationNotification {
  return {
    id: makeId('pnotif'),
    planId: (params.planId || 'plan').slice(0, 64),
    planName: (params.planName || 'LIFORA Health ID Plan').slice(0, 120),
    actionType: params.actionType,
    activatedAt: (params.activatedAt || new Date().toISOString()).slice(0, 40),
    dismissed: false,
  };
}

export async function dismissUserPlanNotification(uid: string): Promise<void> {
  if (!uid) return;
  try {
    await updateDoc(doc(db, 'users', uid), {
      'planNotification.dismissed': true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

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
  if (key === 'showBloodGroup' && publicMandatoryFields.bloodGroup) return true;
  if (key === 'showAllergies' && publicMandatoryFields.allergies) return true;
  if (key === 'showEmergencyContacts' && publicMandatoryFields.emergencyContacts) return true;
  return vis[key] !== false;
}

export function maskAadhaarNumber(raw?: string): string {
  const clean = String(raw || '').replace(/[\s-]+/g, '').trim();
  if (!clean) return '';
  const last4 = clean.slice(-4);
  if (clean.length === 12) {
    return `XXXX-XXXX-${last4}`;
  }
  const maskCount = Math.max(4, clean.length - 4);
  return `${'X'.repeat(maskCount)}${last4}`;
}

export function maskPanNumber(raw?: string): string {
  const clean = String(raw || '').replace(/\s+/g, '').toUpperCase().trim();
  if (!clean) return '';
  const last5 = clean.slice(-5);
  const maskCount = Math.max(5, clean.length - 5);
  return `${'X'.repeat(maskCount)}${last5}`;
}

async function loadPublicVaultProjection(patient: PatientProfile): Promise<{
  publicVaultFolders: PublicVaultFolderSummary[];
  publicVaultFiles: PublicVaultFileSummary[];
  publicVaultFileIds: string[];
}> {
  if (!patient.publicVaultEnabled) {
    return { publicVaultFolders: [], publicVaultFiles: [], publicVaultFileIds: [] };
  }
  const selectedIds = new Set((patient.publicVaultFolderIds || []).filter(Boolean));
  if (selectedIds.size === 0) {
    return { publicVaultFolders: [], publicVaultFiles: [], publicVaultFileIds: [] };
  }

  const isOwner = auth.currentUser?.uid === patient.ownerId;
  try {
    const [fldSnap, fileSnap] = await Promise.all([
      getDocs(
        isOwner
          ? query(collection(db, 'medical_folders'), where('ownerId', '==', patient.ownerId))
          : query(collection(db, 'medical_folders'), where('patientId', '==', patient.id))
      ),
      getDocs(
        isOwner
          ? query(collection(db, 'medical_files'), where('ownerId', '==', patient.ownerId))
          : query(collection(db, 'medical_files'), where('patientId', '==', patient.id))
      ),
    ]);

    const publicVaultFolders: PublicVaultFolderSummary[] = [];
    if (selectedIds.has('root')) {
      publicVaultFolders.push({
        id: 'root',
        name: 'Unfiled Records',
        category: 'general',
      });
    }
    for (const d of fldSnap.docs) {
      const f = d.data() as MedicalFolder;
      if (f.patientId === patient.id && selectedIds.has(f.id)) {
        publicVaultFolders.push({
          id: f.id,
          name: f.name,
          category: f.category,
        });
      }
    }

    const publicVaultFiles: PublicVaultFileSummary[] = [];
    for (const d of fileSnap.docs) {
      const file = d.data() as MedicalFile;
      const effectiveFolderId = file.folderId || 'root';
      if (file.patientId === patient.id && selectedIds.has(effectiveFolderId)) {
        publicVaultFiles.push({
          id: file.id,
          folderId: effectiveFolderId,
          fileName: file.fileName,
          mimeType: file.mimeType,
          category: file.category,
          recordDate: file.recordDate || '',
          downloadUrl: file.downloadUrl || '',
          storageBackend: file.storageBackend || 'server_vault',
        });
      }
    }

    const boundedFiles = publicVaultFiles.slice(0, 120);
    return {
      publicVaultFolders: publicVaultFolders.slice(0, 40),
      publicVaultFiles: boundedFiles,
      publicVaultFileIds: boundedFiles.map((f) => f.id),
    };
  } catch {
    return { publicVaultFolders: [], publicVaultFiles: [], publicVaultFileIds: [] };
  }
}

export async function syncPublicProfileProjection(
  patient: PatientProfile,
  publicMandatoryFields: FormPoliciesConfig['publicMandatoryFields'] = DEFAULT_FORM_POLICIES.publicMandatoryFields
): Promise<void> {
  const vis = { ...DEFAULT_VISIBILITY_SETTINGS, ...(patient.visibilitySettings || {}) };
  const forced = { ...DEFAULT_FORCED_VISIBILITY, ...(patient.adminForcedVisibility || {}) };
  const activeStatuses = ['active', 'delivered', 'dispatched', 'printed', 'pending_production'];
  const trialExpired = isPatientTrialExpired(patient);
  const isActive =
    patient.publicVisible === true &&
    (activeStatuses.includes(patient.cardStatus) || patient.adminApprovedActive === true) &&
    !trialExpired;

  const revokedReason =
    patient.cardStatus === 'blocked'
      ? 'This LIFORA card credential has been blocked due to loss or security revocation.'
      : patient.cardStatus === 'deactivated'
        ? 'This LIFORA Health ID has been deactivated by an administrator.'
        : trialExpired
          ? 'Your 3-day LIFORA trial plan has expired. Purchase or renew a plan to reactivate your card and public link.'
          : patient.cardStatus === 'pending_payment' && !patient.adminApprovedActive
            ? 'This LIFORA Health ID card has no active plan or is awaiting payment verification.'
            : !patient.publicVisible
              ? 'This LIFORA Health ID card has been disabled by the owner. No information is accessible on QR scan or NFC tap.'
              : '';

  const canShowInsurance = resolveFieldVisible(
    'showHealthInsurance',
    vis,
    forced,
    publicMandatoryFields
  );
  const publicInsurances: HealthInsurancePolicy[] =
    isActive && canShowInsurance && patient.hasHealthInsurance && Array.isArray(patient.healthInsurances)
      ? patient.healthInsurances
          .filter((p) => p && p.showOnPublicProfile !== false && (p.insuranceCompany || p.policyNumber))
          .slice(0, 10)
          .map((p) => ({
            id: p.id,
            insuranceCompany: p.insuranceCompany || '',
            memberId: p.memberId || '',
            policyNumber: p.policyNumber || '',
            expiryDate: p.expiryDate || '',
            agentContactNumber: p.agentContactNumber || '',
            renewalReminderEnabled: Boolean(p.renewalReminderEnabled),
            reminderDaysBefore: p.reminderDaysBefore ?? 30,
            showOnPublicProfile: true,
          }))
      : [];

  const vaultProjection = isActive
    ? await loadPublicVaultProjection(patient)
    : { publicVaultFolders: [], publicVaultFiles: [], publicVaultFileIds: [] };

  const category: ProfileCategory = patient.profileCategory || 'adult';
  const isHumanMedicalCategory = category === 'adult' || category === 'kid';

  const projection: PublicProfileDoc = isActive
    ? {
        slug: patient.publicSlug,
        patientId: patient.id,
        ownerId: patient.ownerId,
        isActive: true,
        revokedReason: '',
        profileCategory: category,
        fullName: (patient.fullName || '').slice(0, 120),
        dateOfBirth: patient.dateOfBirth || '',
        gender: patient.gender || '',
        bloodGroup: (patient.bloodGroup || '').slice(0, 16),
        cardSerial: patient.cardSerial,
        mobileNumber:
          category === 'pet' || category === 'helmet'
            ? (patient.mobileNumber || '').slice(0, 30)
            : '',
        emailAddress:
          (category === 'pet' || category === 'helmet') && patient.emailAddress
            ? patient.emailAddress.slice(0, 254)
            : '',
        photoUrl: resolveFieldVisible('showPhoto', vis, forced, publicMandatoryFields)
          ? (patient.photoUrl || '').slice(0, 200000)
          : '',
        allergies: resolveFieldVisible('showAllergies', vis, forced, publicMandatoryFields)
          ? (patient.allergies || '').slice(0, 1000)
          : '',
        conditions: resolveFieldVisible('showConditions', vis, forced, publicMandatoryFields)
          ? (patient.conditions || '').slice(0, 1000)
          : '',
        medications: resolveFieldVisible('showMedications', vis, forced, publicMandatoryFields)
          ? (patient.medications || '').slice(0, 1000)
          : '',
        medicalNotes: resolveFieldVisible('showMedicalNotes', vis, forced, publicMandatoryFields)
          ? (patient.medicalNotes || '').slice(0, 1500)
          : '',
        organDonor:
          isHumanMedicalCategory && resolveFieldVisible('showOrganDonor', vis, forced, publicMandatoryFields)
            ? Boolean(patient.organDonor)
            : false,
        emergencyContacts: resolveFieldVisible('showEmergencyContacts', vis, forced, publicMandatoryFields)
          ? (patient.emergencyContacts || []).slice(0, 5)
          : [],
        doctorName: isHumanMedicalCategory && resolveFieldVisible('showDoctor', vis, forced, publicMandatoryFields)
          ? (patient.doctorName || '').slice(0, 120)
          : '',
        doctorPhone: isHumanMedicalCategory && resolveFieldVisible('showDoctor', vis, forced, publicMandatoryFields)
          ? (patient.doctorPhone || '').slice(0, 30)
          : '',
        hospitalName: isHumanMedicalCategory && resolveFieldVisible('showHospital', vis, forced, publicMandatoryFields)
          ? (patient.hospitalName || '').slice(0, 120)
          : '',
        hospitalPhone: isHumanMedicalCategory && resolveFieldVisible('showHospital', vis, forced, publicMandatoryFields)
          ? (patient.hospitalPhone || '').slice(0, 30)
          : '',
        ambulanceNumber: isHumanMedicalCategory && resolveFieldVisible('showAmbulance', vis, forced, publicMandatoryFields)
          ? (patient.ambulanceNumber || '').slice(0, 30)
          : '',
        address: resolveFieldVisible('showAddress', vis, forced, publicMandatoryFields)
          ? (patient.address || '').slice(0, 300)
          : '',
        city: resolveFieldVisible('showAddress', vis, forced, publicMandatoryFields) ? (patient.city || '').slice(0, 100) : '',
        state: resolveFieldVisible('showAddress', vis, forced, publicMandatoryFields) ? (patient.state || '').slice(0, 100) : '',
        pinCode: resolveFieldVisible('showAddress', vis, forced, publicMandatoryFields) ? (patient.pinCode || '').slice(0, 20) : '',
        guardianName: category === 'kid' ? (patient.guardianName || '').slice(0, 120) : '',
        guardianRelation: category === 'kid' ? (patient.guardianRelation || '').slice(0, 60) : '',
        guardianPhone: category === 'kid' ? (patient.guardianPhone || '').slice(0, 30) : '',
        guardianAltPhone: (patient.guardianAltPhone || '').slice(0, 30),
        schoolName: category === 'kid' ? (patient.schoolName || '').slice(0, 160) : '',
        petType: category === 'pet' ? (patient.petType || '').slice(0, 40) : '',
        petBreed: category === 'pet' ? (patient.petBreed || '').slice(0, 80) : '',
        petColor: category === 'pet' ? (patient.petColor || '').slice(0, 60) : '',
        petMicrochipOrId: category === 'pet' ? (patient.petMicrochipOrId || '').slice(0, 120) : '',
        vaccinationDetails: category === 'pet' ? (patient.vaccinationDetails || '').slice(0, 500) : '',
        vetName: category === 'pet' ? (patient.vetName || '').slice(0, 120) : '',
        vetPhone: category === 'pet' ? (patient.vetPhone || '').slice(0, 30) : '',
        ownerName: category === 'pet' ? (patient.ownerName || '').slice(0, 120) : '',
        helmetType: category === 'helmet' ? (patient.helmetType || '').slice(0, 80) : '',
        helmetBrand: category === 'helmet' ? (patient.helmetBrand || '').slice(0, 80) : '',
        helmetColor: category === 'helmet' ? (patient.helmetColor || '').slice(0, 60) : '',
        helmetSerialNumber: category === 'helmet' ? (patient.helmetSerialNumber || '').slice(0, 100) : '',
        emergencyInstructions: category === 'helmet' ? (patient.emergencyInstructions || '').slice(0, 1000) : '',
        ...(patient.customCategoryFields ? { customCategoryFields: patient.customCategoryFields } : {}),
        maskedAadhaar:
          isHumanMedicalCategory && resolveFieldVisible('showAadhaar', vis, forced, publicMandatoryFields)
            ? maskAadhaarNumber(patient.aadhaarNumber)
            : '',
        maskedPan:
          isHumanMedicalCategory && resolveFieldVisible('showPan', vis, forced, publicMandatoryFields)
            ? maskPanNumber(patient.panNumber)
            : '',
        publicAadhaarDoc:
          isHumanMedicalCategory &&
          resolveFieldVisible('showAadhaarDoc', vis, forced, publicMandatoryFields) &&
          patient.aadhaarDoc?.fileId
            ? {
                fileId: patient.aadhaarDoc.fileId,
                fileName: patient.aadhaarDoc.fileName,
                mimeType: patient.aadhaarDoc.mimeType,
                downloadUrl: patient.aadhaarDoc.downloadUrl || '',
                storageBackend: patient.aadhaarDoc.storageBackend,
              }
            : null,
        publicPanDoc:
          isHumanMedicalCategory &&
          resolveFieldVisible('showPanDoc', vis, forced, publicMandatoryFields) &&
          patient.panDoc?.fileId
            ? {
                fileId: patient.panDoc.fileId,
                fileName: patient.panDoc.fileName,
                mimeType: patient.panDoc.mimeType,
                downloadUrl: patient.panDoc.downloadUrl || '',
                storageBackend: patient.panDoc.storageBackend,
              }
            : null,
        healthInsurances: isHumanMedicalCategory ? publicInsurances : [],
        publicVaultEnabled:
          isHumanMedicalCategory &&
          Boolean(patient.publicVaultEnabled && vaultProjection.publicVaultFolders.length > 0),
        publicVaultFolders: isHumanMedicalCategory ? vaultProjection.publicVaultFolders : [],
        publicVaultFiles: isHumanMedicalCategory ? vaultProjection.publicVaultFiles : [],
        publicVaultFileIds: isHumanMedicalCategory ? vaultProjection.publicVaultFileIds : [],
        expiresAt: patient.planType === 'trial' ? (patient.planExpiresAt || '').slice(0, 40) : '',
        updatedAt: serverTimestamp(),
      }
    : {
        slug: patient.publicSlug,
        patientId: patient.id,
        ownerId: patient.ownerId,
        isActive: false,
        revokedReason: revokedReason.slice(0, 300),
        profileCategory: category,
        fullName: '',
        dateOfBirth: '',
        gender: '',
        bloodGroup: '',
        cardSerial: patient.cardSerial,
        mobileNumber: '',
        emailAddress: '',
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
        city: '',
        state: '',
        pinCode: '',
        guardianName: '',
        guardianRelation: '',
        guardianPhone: '',
        guardianAltPhone: '',
        schoolName: '',
        petType: '',
        petBreed: '',
        petColor: '',
        petMicrochipOrId: '',
        vaccinationDetails: '',
        vetName: '',
        vetPhone: '',
        ownerName: '',
        helmetType: '',
        helmetBrand: '',
        helmetColor: '',
        helmetSerialNumber: '',
        emergencyInstructions: '',
        maskedAadhaar: '',
        maskedPan: '',
        publicAadhaarDoc: null,
        publicPanDoc: null,
        healthInsurances: [],
        publicVaultEnabled: false,
        publicVaultFolders: [],
        publicVaultFiles: [],
        publicVaultFileIds: [],
        expiresAt: patient.planType === 'trial' ? patient.planExpiresAt || '' : '',
        updatedAt: serverTimestamp(),
      };

  // Store only the deliberately public emergency-profile projection. Firestore does not
  // support field-level read rules, so every field in this document is publicly readable.
  const safeProjection: PublicProfileDoc = projection.isActive
    ? {
        slug: projection.slug,
        patientId: projection.patientId,
        ownerId: projection.ownerId,
        isActive: true,
        revokedReason: '',
        profileCategory: projection.profileCategory,
        fullName: projection.fullName || '',
        cardSerial: projection.cardSerial || '',
        photoUrl: resolveFieldVisible('showPhoto', vis, forced, publicMandatoryFields)
          ? (projection.photoUrl || '')
          : '',
        bloodGroup: projection.bloodGroup || '',
        allergies: projection.allergies || '',
        conditions: projection.conditions || '',
        medications: projection.medications || '',
        emergencyInstructions: category === 'helmet' ? (projection.emergencyInstructions || '') : '',
        emergencyContacts: vis.showEmergencyContacts === true && forced.showEmergencyContacts !== 'force_off'
          ? (patient.emergencyContacts || []).slice(0, 5).map((contact) => ({
              name: String(contact.name || '').slice(0, 120),
              relation: String(contact.relation || '').slice(0, 60),
              phone: String(contact.phone || '').slice(0, 30),
            }))
          : [],
        petType: category === 'pet' ? (projection.petType || '') : '',
        petBreed: category === 'pet' ? (projection.petBreed || '') : '',
        petColor: category === 'pet' ? (projection.petColor || '') : '',
        vaccinationDetails: category === 'pet' ? (projection.vaccinationDetails || '') : '',
        helmetType: category === 'helmet' ? (projection.helmetType || '') : '',
        helmetBrand: category === 'helmet' ? (projection.helmetBrand || '') : '',
        helmetColor: category === 'helmet' ? (projection.helmetColor || '') : '',
        expiresAt: projection.expiresAt || '',
        updatedAt: serverTimestamp(),
      }
    : {
        slug: projection.slug,
        patientId: projection.patientId,
        ownerId: projection.ownerId,
        isActive: false,
        revokedReason: projection.revokedReason || '',
        profileCategory: projection.profileCategory,
        cardSerial: projection.cardSerial || '',
        expiresAt: projection.expiresAt || '',
        updatedAt: serverTimestamp(),
      };

  try {
    await setDoc(doc(db, 'public_profiles', patient.publicSlug), safeProjection);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `public_profiles/${patient.publicSlug}`);
  }
}

export async function syncVaultToPublicProfile(
  patient: PatientProfile,
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields']
): Promise<void> {
  if (!patient.publicVaultEnabled) return;
  await syncPublicProfileProjection(patient, publicMandatoryFields);
}

export async function upsertPatientProfile(
  patient: Omit<PatientProfile, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  actorRole: UserRole,
  auditReason?: string,
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields']
): Promise<PatientProfile> {
  const path = `patients/${patient.id}`;
  const sanitized: Omit<PatientProfile, 'createdAt' | 'updatedAt'> = {
    ...patient,
    fullName: (patient.fullName || 'New Profile').slice(0, 120),
    bloodGroup: (patient.bloodGroup || '').slice(0, 16),
    mobileNumber: (patient.mobileNumber || '').slice(0, 30),
    emailAddress: (patient.emailAddress || '').slice(0, 254),
    photoUrl: (patient.photoUrl || '').slice(0, 200000),
    allergies: (patient.allergies || '').slice(0, 1000),
    conditions: (patient.conditions || '').slice(0, 1000),
    medications: (patient.medications || '').slice(0, 1000),
    medicalNotes: (patient.medicalNotes || '').slice(0, 1500),
    emergencyInstructions: (patient.emergencyInstructions || '').slice(0, 1000),
    vaccinationDetails: (patient.vaccinationDetails || '').slice(0, 500),
    address: (patient.address || '').slice(0, 300),
    emergencyContacts: (patient.emergencyContacts || []).slice(0, 5),
    healthInsurances: (patient.healthInsurances || []).slice(0, 10),
    publicVaultFolderIds: (patient.publicVaultFolderIds || []).slice(0, 40),
    guardianName: (patient.guardianName || '').slice(0, 120),
    guardianPhone: (patient.guardianPhone || '').slice(0, 30),
    guardianAltPhone: (patient.guardianAltPhone || '').slice(0, 30),
    ownerName: (patient.ownerName || '').slice(0, 120),
    city: (patient.city || '').slice(0, 100),
    state: (patient.state || '').slice(0, 100),
    pinCode: (patient.pinCode || '').slice(0, 20),
  };
  try {
    if (isNew) {
      const payload = {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'patients', sanitized.id), payload);
    } else {
      await updateDoc(doc(db, 'patients', sanitized.id), {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    }
    await syncPublicProfileProjection(sanitized, publicMandatoryFields);
    await writeAuditLog({
      actorRole,
      action: isNew ? 'PATIENT_CREATED' : 'PATIENT_UPDATED',
      category: 'patientManagement',
      resourceId: sanitized.id,
      updatedValue: `${sanitized.fullName} (${sanitized.cardSerial}) · public:${sanitized.publicVisible}`,
      reason: auditReason || (isNew ? 'Initial profile setup' : 'Profile modification'),
    }).catch((auditErr) => {
      console.warn('Non-fatal audit log write skipped on patient upsert:', auditErr);
    });
    return sanitized;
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
  const category = updates.profileCategory ?? patient.profileCategory ?? 'adult';
  const allowedUpdates = {
    profileCategory: category,
    fullName: (updates.fullName ?? patient.fullName ?? '').slice(0, 120),
    dateOfBirth: (updates.dateOfBirth ?? patient.dateOfBirth ?? '').slice(0, 20),
    gender: (updates.gender ?? patient.gender ?? '').slice(0, 30),
    bloodGroup: (updates.bloodGroup ?? patient.bloodGroup ?? '').slice(0, 16),
    mobileNumber: (updates.mobileNumber ?? patient.mobileNumber ?? '').slice(0, 30),
    emailAddress: (updates.emailAddress ?? patient.emailAddress ?? '').slice(0, 254),
    photoUrl: (updates.photoUrl ?? patient.photoUrl ?? '').slice(0, 200000),
    allergies: (updates.allergies ?? patient.allergies ?? '').slice(0, 1000),
    conditions: (updates.conditions ?? patient.conditions ?? '').slice(0, 1000),
    medications: (updates.medications ?? patient.medications ?? '').slice(0, 1000),
    medicalNotes: (updates.medicalNotes ?? patient.medicalNotes ?? '').slice(0, 1500),
    organDonor: updates.organDonor ?? Boolean(patient.organDonor),
    emergencyContacts: (updates.emergencyContacts ?? patient.emergencyContacts ?? []).slice(0, 5),
    doctorName: (updates.doctorName ?? patient.doctorName ?? '').slice(0, 120),
    doctorPhone: (updates.doctorPhone ?? patient.doctorPhone ?? '').slice(0, 30),
    hospitalName: (updates.hospitalName ?? patient.hospitalName ?? '').slice(0, 120),
    hospitalPhone: (updates.hospitalPhone ?? patient.hospitalPhone ?? '').slice(0, 30),
    ambulanceNumber: (updates.ambulanceNumber ?? patient.ambulanceNumber ?? '').slice(0, 30),
    address: (updates.address ?? patient.address ?? '').slice(0, 300),
    city: (updates.city ?? patient.city ?? '').slice(0, 100),
    state: (updates.state ?? patient.state ?? '').slice(0, 100),
    pinCode: (updates.pinCode ?? patient.pinCode ?? '').slice(0, 20),
    guardianName: (updates.guardianName ?? patient.guardianName ?? '').slice(0, 120),
    guardianRelation: (updates.guardianRelation ?? patient.guardianRelation ?? '').slice(0, 60),
    guardianPhone: (updates.guardianPhone ?? patient.guardianPhone ?? '').slice(0, 30),
    guardianAltPhone: (updates.guardianAltPhone ?? patient.guardianAltPhone ?? '').slice(0, 30),
    schoolName: (updates.schoolName ?? patient.schoolName ?? '').slice(0, 160),
    petType: (updates.petType ?? patient.petType ?? '').slice(0, 40),
    petBreed: (updates.petBreed ?? patient.petBreed ?? '').slice(0, 80),
    petColor: (updates.petColor ?? patient.petColor ?? '').slice(0, 60),
    petMicrochipOrId: (updates.petMicrochipOrId ?? patient.petMicrochipOrId ?? '').slice(0, 120),
    vaccinationDetails: (updates.vaccinationDetails ?? patient.vaccinationDetails ?? '').slice(0, 500),
    vetName: (updates.vetName ?? patient.vetName ?? '').slice(0, 120),
    vetPhone: (updates.vetPhone ?? patient.vetPhone ?? '').slice(0, 30),
    ownerName: (updates.ownerName ?? patient.ownerName ?? '').slice(0, 120),
    helmetType: (updates.helmetType ?? patient.helmetType ?? '').slice(0, 80),
    helmetBrand: (updates.helmetBrand ?? patient.helmetBrand ?? '').slice(0, 80),
    helmetColor: (updates.helmetColor ?? patient.helmetColor ?? '').slice(0, 60),
    helmetSerialNumber: (updates.helmetSerialNumber ?? patient.helmetSerialNumber ?? '').slice(0, 100),
    emergencyInstructions: (updates.emergencyInstructions ?? patient.emergencyInstructions ?? '').slice(0, 1000),
    ...(updates.customCategoryFields !== undefined || patient.customCategoryFields !== undefined
      ? { customCategoryFields: updates.customCategoryFields ?? patient.customCategoryFields ?? {} }
      : {}),
    aadhaarNumber: (updates.aadhaarNumber ?? patient.aadhaarNumber ?? '').trim().slice(0, 20),
    panNumber: (updates.panNumber ?? patient.panNumber ?? '').trim().toUpperCase().slice(0, 20),
    aadhaarDoc: updates.aadhaarDoc !== undefined ? updates.aadhaarDoc : (patient.aadhaarDoc ?? null),
    panDoc: updates.panDoc !== undefined ? updates.panDoc : (patient.panDoc ?? null),
    hasHealthInsurance: updates.hasHealthInsurance ?? Boolean(patient.hasHealthInsurance),
    healthInsurances: (updates.healthInsurances ?? patient.healthInsurances ?? []).slice(0, 10),
    publicVaultEnabled: updates.publicVaultEnabled ?? Boolean(patient.publicVaultEnabled),
    publicVaultFolderIds: (updates.publicVaultFolderIds ?? patient.publicVaultFolderIds ?? []).slice(0, 40),
    publicVisible: updates.publicVisible ?? patient.publicVisible,
    visibilitySettings: updates.visibilitySettings ?? patient.visibilitySettings ?? DEFAULT_VISIBILITY_SETTINGS,
    ...(updates.cardVisibilitySettings !== undefined || patient.cardVisibilitySettings !== undefined
      ? {
          cardVisibilitySettings:
            updates.cardVisibilitySettings ?? patient.cardVisibilitySettings ?? DEFAULT_CARD_VISIBILITY_SETTINGS,
        }
      : {}),
    ...(updates.cardCustomData !== undefined || patient.cardCustomData !== undefined
      ? { cardCustomData: updates.cardCustomData ?? patient.cardCustomData ?? {} }
      : {}),
    templateId: (updates.templateId ?? patient.templateId ?? getDefaultTemplateIdForCategory(category)).slice(0, 64),
    approvalRequested: updates.approvalRequested ?? Boolean(patient.approvalRequested),
    approvalRequestedAt: updates.approvalRequestedAt ?? patient.approvalRequestedAt ?? '',
    userCardApproved: updates.userCardApproved ?? Boolean(patient.userCardApproved),
    userCardApprovedAt: updates.userCardApprovedAt ?? patient.userCardApprovedAt ?? '',
    userCardApprovedTemplateId:
      updates.userCardApprovedTemplateId ?? patient.userCardApprovedTemplateId ?? '',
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
    }).catch((auditErr) => {
      console.warn('Non-fatal audit log write skipped on customer update:', auditErr);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function upsertOrderForPatientCheckout(params: {
  order: Omit<OrderRecord, 'createdAt' | 'updatedAt'>;
  patient: PatientProfile;
  origin: string;
}): Promise<{ orderId: string; reused: boolean }> {
  const { order, patient, origin } = params;
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'orders'), where('userId', '==', order.userId))
    );
    const openOrderDoc = existingSnap.docs.find((d) => {
      const data = d.data() as OrderRecord;
      return (
        data.patientId === patient.id &&
        (data.status === 'pending' || data.status === 'payment_failed')
      );
    });

    if (openOrderDoc) {
      await updateDoc(doc(db, 'orders', openOrderDoc.id), {
        profileCategory: order.profileCategory ?? patient.profileCategory ?? 'adult',
        productId: order.productId,
        productName: order.productName,
        productType: order.productType || '',
        productPrice: Number(order.productPrice ?? order.amount) || 0,
        taxAmount: Number(order.taxAmount ?? 0) || 0,
        amount: Number(order.amount) || 0,
        currency: order.currency || 'INR',
        paymentMethod: order.paymentMethod,
        upiId: order.upiId || '',
        ...(order.upiRequestStatus ? { upiRequestStatus: order.upiRequestStatus } : {}),
        transactionRef: order.transactionRef || '',
        status: 'pending',
        fulfillmentStage: order.fulfillmentStage || 'pending_payment',
        gatewayOrderId: order.gatewayOrderId || '',
        gatewayPaymentId: order.gatewayPaymentId || '',
        gatewayVerified: Boolean(order.gatewayVerified),
        updatedAt: serverTimestamp(),
      });
      return { orderId: openOrderDoc.id, reused: true };
    }

    await setDoc(doc(db, 'orders', order.id), {
      ...order,
      profileCategory: order.profileCategory ?? patient.profileCategory ?? 'adult',
      productPrice: Number(order.productPrice ?? order.amount) || 0,
      taxAmount: Number(order.taxAmount ?? 0) || 0,
      fulfillmentStage: order.fulfillmentStage || 'pending_payment',
      gatewayVerified: Boolean(order.gatewayVerified),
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
      templateId:
        patient.templateId || getDefaultTemplateIdForCategory(patient.profileCategory),
      productionStatus: 'pending',
      trackingNumber: '',
      replacementReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'cards', cardId), cardRecord);
    return { orderId: order.id, reused: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${order.id}`);
  }
}

export async function updateCustomerOrderPaymentResult(params: {
  orderId: string;
  status: 'pending' | 'payment_failed' | 'cancelled';
  fulfillmentStage: FulfillmentStage;
  paymentMethod?: OrderRecord['paymentMethod'];
  transactionRef?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  gatewayVerified?: boolean;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', params.orderId), {
      status: params.status,
      fulfillmentStage: params.fulfillmentStage,
      ...(params.paymentMethod ? { paymentMethod: params.paymentMethod } : {}),
      ...(params.transactionRef !== undefined
        ? { transactionRef: params.transactionRef.slice(0, 120) }
        : {}),
      ...(params.gatewayOrderId !== undefined
        ? { gatewayOrderId: params.gatewayOrderId.slice(0, 120) }
        : {}),
      ...(params.gatewayPaymentId !== undefined
        ? { gatewayPaymentId: params.gatewayPaymentId.slice(0, 120) }
        : {}),
      ...(params.gatewayVerified !== undefined
        ? { gatewayVerified: params.gatewayVerified }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${params.orderId}`);
  }
}

export async function createOrderAndCard(params: {
  order: Omit<OrderRecord, 'createdAt' | 'updatedAt'>;
  patient: PatientProfile;
  origin: string;
}): Promise<void> {
  await upsertOrderForPatientCheckout(params);
}

export async function deleteCustomerPendingOrder(params: {
  order: OrderRecord;
  pendingCardsForPatient: CardRecord[];
  remainingOrdersForPatient: OrderRecord[];
  actorRole: UserRole;
}): Promise<void> {
  const { order, pendingCardsForPatient, remainingOrdersForPatient, actorRole } = params;
  if (
    order.status !== 'pending' &&
    order.status !== 'rejected' &&
    order.status !== 'payment_failed' &&
    order.status !== 'cancelled'
  ) {
    throw new Error('Only pending, failed, cancelled, or rejected orders can be removed.');
  }
  try {
    await deleteDoc(doc(db, 'orders', order.id));

    const remainingActiveOrPending = remainingOrdersForPatient.filter(
      (o) => o.id !== order.id && (isPaidOrderStatus(o.status) || o.status === 'pending')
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
  newStatus: Exclude<OrderStatus, 'pending'>;
  actorUid: string;
  actorRole: UserRole;
  reason: string;
}): Promise<void> {
  const { order, newStatus, actorUid, actorRole, reason } = params;
  const nextFulfillmentStage: FulfillmentStage = isPaidOrderStatus(newStatus)
    ? 'approved'
    : newStatus === 'rejected'
      ? 'rejected'
      : newStatus === 'cancelled'
        ? 'cancelled'
        : newStatus === 'payment_failed'
          ? 'payment_failed'
          : order.fulfillmentStage || 'pending_approval';
  try {
    await updateDoc(doc(db, 'orders', order.id), {
      status: newStatus,
      fulfillmentStage: nextFulfillmentStage,
      reviewedBy: actorUid,
      reviewReason: reason.slice(0, 300),
      updatedAt: serverTimestamp(),
    });

    if (isPaidOrderStatus(newStatus)) {
      const isTrial = isTrialProductOrOrder(order.productName, order.productId, order.paymentMethod);
      const planType: PatientProfile['planType'] = isTrial ? 'trial' : 'paid';
      const planExpiresAt = isTrial
        ? new Date(Date.now() + TRIAL_DURATION_DAYS * 86400_000).toISOString()
        : '';

      const pRef = doc(db, 'patients', order.patientId);
      const pSnap = await getDoc(pRef);
      if (pSnap.exists()) {
        const pData = pSnap.data() as PatientProfile;
        const nextCardStatus: PatientProfile['cardStatus'] =
          pData.cardStatus === 'pending_payment' || !pData.cardStatus
            ? 'active'
            : pData.cardStatus;
        const nextPlanName = (order.productName || (isTrial ? 'LIFORA 3-Day Trial Plan' : 'LIFORA Health ID Plan')).slice(0, 120);
        const nextPlanId = (order.productId || (isTrial ? 'prod_trial_3day' : 'paid_plan')).slice(0, 64);
        await updateDoc(pRef, {
          cardStatus: nextCardStatus,
          publicVisible: true,
          adminApprovedActive: true,
          approvalRequested: false,
          planType,
          planExpiresAt,
          activePlanId: nextPlanId,
          activePlanName: nextPlanName,
          updatedAt: serverTimestamp(),
        });
        await syncPublicProfileProjection({
          ...pData,
          cardStatus: nextCardStatus,
          publicVisible: true,
          adminApprovedActive: true,
          approvalRequested: false,
          planType,
          planExpiresAt,
          activePlanId: nextPlanId,
          activePlanName: nextPlanName,
        });
      }

      if (order.userId) {
        const planLabel = (order.productName || (isTrial ? 'LIFORA 3-Day Trial Plan' : 'LIFORA Health ID Plan')).slice(0, 120);
        const planId = (order.productId || (isTrial ? 'prod_trial_3day' : 'paid_plan')).slice(0, 64);
        await updateDoc(doc(db, 'users', order.userId), {
          status: 'active',
          accessType: isTrial ? 'trial' : 'standard',
          trialEndsAt: planExpiresAt,
          activePlanId: planId,
          activePlanName: planLabel,
          planNotification: buildPlanActivationNotification({
            planId,
            planName: planLabel,
            actionType: 'activated',
          }),
          updatedAt: serverTimestamp(),
        }).catch(() => null);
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

export async function adminApprovePatientCardDirectly(params: {
  patient: PatientProfile;
  actorUid: string;
  actorRole: UserRole;
  reason?: string;
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields'];
}): Promise<void> {
  const { patient, actorUid, actorRole, reason, publicMandatoryFields } = params;
  const nowIso = new Date().toISOString();
  const nextPlanType: PatientProfile['planType'] = patient.planType || 'complimentary';
  try {
    const resolvedPlanName = (
      patient.activePlanName ||
      (nextPlanType === 'trial'
        ? 'LIFORA 3-Day Trial Plan'
        : nextPlanType === 'paid'
          ? 'Active Paid Plan'
          : 'Complimentary Access')
    ).slice(0, 120);
    const resolvedPlanId = (patient.activePlanId || nextPlanType).slice(0, 64);

    await updateDoc(doc(db, 'patients', patient.id), {
      cardStatus: 'active',
      publicVisible: true,
      adminApprovedActive: true,
      approvalRequested: false,
      userCardApproved: true,
      userCardApprovedAt: patient.userCardApprovedAt || nowIso,
      userCardApprovedTemplateId:
        patient.userCardApprovedTemplateId || patient.templateId || 'tpl_lifora_signature',
      planType: nextPlanType,
      activePlanId: resolvedPlanId,
      activePlanName: resolvedPlanName,
      updatedAt: serverTimestamp(),
    });
    await syncPublicProfileProjection(
      {
        ...patient,
        cardStatus: 'active',
        publicVisible: true,
        adminApprovedActive: true,
        approvalRequested: false,
        planType: nextPlanType,
        activePlanId: resolvedPlanId,
        activePlanName: resolvedPlanName,
      },
      publicMandatoryFields
    );
    if (patient.ownerId) {
      await updateDoc(doc(db, 'users', patient.ownerId), {
        status: 'active',
        ...(nextPlanType === 'complimentary' ? { accessType: 'complimentary' } : {}),
        activePlanId: resolvedPlanId,
        activePlanName: resolvedPlanName,
        planNotification: buildPlanActivationNotification({
          planId: resolvedPlanId,
          planName: resolvedPlanName,
          actionType: 'activated',
          activatedAt: nowIso,
        }),
        updatedAt: serverTimestamp(),
      }).catch(() => null);
    }
    await writeAuditLog({
      actorRole,
      action: 'ADMIN_DIRECT_CARD_ACTIVATED',
      category: 'cardManagement',
      resourceId: patient.id,
      previousValue: patient.cardStatus,
      updatedValue: 'active (without payment)',
      reason: reason || `Activated directly by ${actorUid}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `patients/${patient.id}`);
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
      templateId: patient.templateId || 'tpl_lifora_signature',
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
    const cleanPayload: Record<string, unknown> = {
      id: product.id,
      name: product.name,
      price: Number(product.price) || 0,
      currency: product.currency || 'INR',
      cardType: product.cardType,
      active: product.active !== false,
      showOnShop: product.showOnShop !== false,
      isDefault: Boolean(product.isDefault),
      legacyOnly: Boolean(product.legacyOnly),
      updatedAt: serverTimestamp(),
    };
    if (product.tagline?.trim()) cleanPayload.tagline = product.tagline.trim();
    if (product.description?.trim()) cleanPayload.description = product.description.trim();
    if (product.category) cleanPayload.category = product.category;
    if (Array.isArray(product.compatibleProfileCategories) && product.compatibleProfileCategories.length > 0) {
      cleanPayload.compatibleProfileCategories = product.compatibleProfileCategories.slice(0, 10);
    }
    if (product.fulfillmentType) cleanPayload.fulfillmentType = product.fulfillmentType;
    if (product.imageUrl?.trim()) cleanPayload.imageUrl = product.imageUrl.trim();
    if (product.backImageUrl?.trim()) cleanPayload.backImageUrl = product.backImageUrl.trim();
    if (product.badgeText?.trim()) cleanPayload.badgeText = product.badgeText.trim();
    if (Array.isArray(product.features)) {
      cleanPayload.features = product.features
        .map((f) => String(f).trim())
        .filter(Boolean)
        .slice(0, 10);
    }
    if (typeof product.sortOrder === 'number' && !Number.isNaN(product.sortOrder)) {
      cleanPayload.sortOrder = product.sortOrder;
    }

    await setDoc(doc(db, 'products', product.id), cleanPayload);
    await writeAuditLog({
      actorRole,
      action: 'PRODUCT_SAVED',
      category: 'productManagement',
      resourceId: product.id,
      updatedValue: `${product.name} (${product.currency} ${product.price}) · shop=${cleanPayload.showOnShop ? 'shown' : 'hidden'} · active=${cleanPayload.active ? 'enabled' : 'disabled'} · default=${cleanPayload.isDefault ? 'yes' : 'no'}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `products/${product.id}`);
  }
}

export async function deleteProduct(productId: string, actorRole: UserRole): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', productId));
    await writeAuditLog({
      actorRole,
      action: 'PRODUCT_DELETED',
      category: 'productManagement',
      resourceId: productId,
      updatedValue: 'deleted',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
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

export async function deleteCardTemplate(templateId: string, actorRole: UserRole): Promise<void> {
  if (templateId === 'tpl_lifora_signature') {
    throw new Error('The core Signature Emergency Card template cannot be deleted.');
  }
  try {
    await deleteDoc(doc(db, 'card_templates', templateId));
    await writeAuditLog({
      actorRole,
      action: 'CARD_TEMPLATE_DELETED',
      category: 'cardProduction',
      resourceId: templateId,
      updatedValue: 'deleted',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `card_templates/${templateId}`);
  }
}

function timestampToIso(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
}

export function isTicketClosedStatus(status: SupportTicket['status']): boolean {
  return status === 'resolved' || status === 'closed';
}

export function getTicketThreadMessages(ticket: SupportTicket): SupportTicketMessage[] {
  if (Array.isArray(ticket.messages) && ticket.messages.length > 0) {
    return ticket.messages;
  }
  const initialCreatedAt = timestampToIso(ticket.createdAt);
  const thread: SupportTicketMessage[] = [
    {
      id: `${ticket.id}_init`,
      senderId: ticket.userId,
      senderName: ticket.userName || ticket.userEmail || 'Customer',
      senderEmail: ticket.userEmail,
      senderRole: 'customer',
      text: ticket.message,
      createdAt: initialCreatedAt,
    },
  ];
  if (ticket.adminNotes && ticket.adminNotes.trim()) {
    thread.push({
      id: `${ticket.id}_admin_note`,
      senderId: 'admin',
      senderName: ticket.resolvedBy || 'LIFORA Support',
      senderRole: 'admin',
      text: ticket.adminNotes.trim(),
      createdAt: ticket.closedAt || timestampToIso(ticket.updatedAt),
    });
  }
  return thread;
}

export function getLatestTicketMessage(ticket: SupportTicket): SupportTicketMessage | undefined {
  const thread = getTicketThreadMessages(ticket);
  return thread.length > 0 ? thread[thread.length - 1] : undefined;
}

export function getTicketLastActivityMs(ticket: SupportTicket): number {
  const latestMsg = getLatestTicketMessage(ticket);
  const candidates = [latestMsg?.createdAt, ticket.closedAt, ticket.updatedAt, ticket.createdAt];
  for (const val of candidates) {
    if (!val) continue;
    if (typeof val === 'string') {
      const ms = Date.parse(val);
      if (!Number.isNaN(ms)) return ms;
    } else if (
      typeof val === 'object' &&
      'toDate' in val &&
      typeof (val as { toDate: () => Date }).toDate === 'function'
    ) {
      try {
        const ms = (val as { toDate: () => Date }).toDate().getTime();
        if (!Number.isNaN(ms)) return ms;
      } catch {
        // ignore invalid timestamp
      }
    }
  }
  return 0;
}

export async function createSupportTicket(
  ticket: Omit<SupportTicket, 'createdAt' | 'updatedAt' | 'messages'>
): Promise<void> {
  const nowIso = new Date().toISOString();
  const initialMessage: SupportTicketMessage = {
    id: makeId('msg'),
    senderId: ticket.userId,
    senderName: (ticket.userName || ticket.userEmail || 'Customer').slice(0, 120),
    senderEmail: ticket.userEmail?.slice(0, 254),
    senderRole: 'customer',
    text: ticket.message.slice(0, 1500),
    createdAt: nowIso,
  };
  try {
    await setDoc(doc(db, 'support_tickets', ticket.id), {
      ...ticket,
      messages: [initialMessage],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `support_tickets/${ticket.id}`);
  }
}

export async function replyToSupportTicket(params: {
  ticket: SupportTicket;
  text: string;
  senderName: string;
  senderEmail?: string;
  senderRole: UserRole;
}): Promise<void> {
  const { ticket, text, senderName, senderEmail, senderRole } = params;
  const trimmed = text.trim().slice(0, 1500);
  if (!trimmed) {
    throw new Error('Reply message cannot be empty.');
  }
  if (isTicketClosedStatus(ticket.status)) {
    throw new Error('This support ticket is already resolved and closed.');
  }
  const existingThread = getTicketThreadMessages(ticket);
  if (existingThread.length >= 100) {
    throw new Error('Conversation limit reached for this ticket. Please open a new support request.');
  }

  const newEntry: SupportTicketMessage = {
    id: makeId('msg'),
    senderId: auth.currentUser?.uid || (senderRole === 'customer' ? ticket.userId : 'admin'),
    senderName: (senderName || (senderRole === 'customer' ? 'Customer' : 'LIFORA Support')).slice(0, 120),
    ...(senderEmail ? { senderEmail: senderEmail.slice(0, 254) } : {}),
    senderRole,
    text: trimmed,
    createdAt: new Date().toISOString(),
  };

  const nextMessages = [...existingThread, newEntry];

  try {
    if (senderRole === 'admin' || senderRole === 'super_admin') {
      const nextStatus: SupportTicket['status'] =
        ticket.status === 'open' ? 'in_progress' : ticket.status;
      await updateDoc(doc(db, 'support_tickets', ticket.id), {
        messages: nextMessages,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole: senderRole,
        action: 'SUPPORT_TICKET_REPLIED',
        category: 'support',
        resourceId: ticket.id,
        previousValue: ticket.status,
        updatedValue: nextStatus,
        reason: trimmed.slice(0, 280),
      });
    } else {
      await updateDoc(doc(db, 'support_tickets', ticket.id), {
        messages: nextMessages,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `support_tickets/${ticket.id}`);
  }
}

export async function resolveAndCloseSupportTicket(params: {
  ticket: SupportTicket;
  actorRole: UserRole;
  actorName: string;
  actorEmail?: string;
  closingNote?: string;
}): Promise<void> {
  const { ticket, actorRole, actorName, actorEmail, closingNote } = params;
  const nowIso = new Date().toISOString();
  const roleLabel = actorRole === 'super_admin' ? 'Super Admin' : 'Admin';
  const noteText =
    closingNote?.trim().slice(0, 1000) ||
    `Marked resolved and closed by ${actorName || roleLabel}.`;

  try {
    if (ticket.status === 'resolved') {
      // Legacy resolved ticket -> lock as closed without modifying messages
      await updateDoc(doc(db, 'support_tickets', ticket.id), {
        status: 'closed',
        closedAt: ticket.closedAt || nowIso,
        resolvedBy: ticket.resolvedBy || (actorName || roleLabel).slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingThread = getTicketThreadMessages(ticket);
      const closingMessage: SupportTicketMessage = {
        id: makeId('msg'),
        senderId: auth.currentUser?.uid || 'admin',
        senderName: (actorName || `LIFORA ${roleLabel}`).slice(0, 120),
        ...(actorEmail ? { senderEmail: actorEmail.slice(0, 254) } : {}),
        senderRole: actorRole,
        text: noteText,
        createdAt: nowIso,
      };
      const nextMessages =
        existingThread.length < 100 ? [...existingThread, closingMessage] : existingThread;

      await updateDoc(doc(db, 'support_tickets', ticket.id), {
        status: 'closed',
        adminNotes: noteText,
        messages: nextMessages,
        closedAt: nowIso,
        resolvedBy: (actorName || roleLabel).slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      actorRole,
      action: 'SUPPORT_TICKET_CLOSED',
      category: 'support',
      resourceId: ticket.id,
      previousValue: ticket.status,
      updatedValue: 'closed',
      reason: noteText.slice(0, 280),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `support_tickets/${ticket.id}`);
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
      ...(updates.activePlanId !== undefined
        ? { activePlanId: (updates.activePlanId || '').slice(0, 64) }
        : {}),
      ...(updates.activePlanName !== undefined
        ? { activePlanName: (updates.activePlanName || '').slice(0, 120) }
        : {}),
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

export interface AdminPlanAssignmentTarget {
  mode: 'complimentary' | 'trial' | 'product' | 'standard';
  product?: ProductItem;
}

function buildPlanUpdateForPatient(params: {
  pat: PatientProfile;
  selection: AdminPlanAssignmentTarget;
  trialEndsAt: string;
  nowIso: string;
}): {
  firestoreUpdate: Record<string, unknown>;
  nextPatient: PatientProfile;
  planLabel: string;
} {
  const { pat, selection, trialEndsAt, nowIso } = params;
  const isTrialSelection =
    selection.mode === 'trial' ||
    (selection.mode === 'product' &&
      Boolean(selection.product) &&
      isTrialProductOrOrder(selection.product?.name, selection.product?.id));

  if (selection.mode === 'standard') {
    const nextStatus: PatientProfile['cardStatus'] =
      pat.cardStatus === 'blocked' || pat.cardStatus === 'replaced'
        ? pat.cardStatus
        : 'pending_payment';
    const { planType: _removedPlanType, ...restPat } = pat;
    const nextPatient: PatientProfile = {
      ...restPat,
      cardStatus: nextStatus,
      publicVisible: false,
      adminApprovedActive: false,
      approvalRequested: false,
      userCardApproved: false,
      planExpiresAt: '',
      activePlanId: '',
      activePlanName: '',
    };
    return {
      firestoreUpdate: {
        cardStatus: nextStatus,
        publicVisible: false,
        adminApprovedActive: false,
        approvalRequested: false,
        userCardApproved: false,
        planType: deleteField(),
        planExpiresAt: '',
        activePlanId: '',
        activePlanName: '',
        updatedAt: serverTimestamp(),
      },
      nextPatient,
      planLabel: 'Standard / Unpaid',
    };
  }

  const nextStatus: PatientProfile['cardStatus'] =
    pat.cardStatus === 'pending_payment' || pat.cardStatus === 'deactivated' || !pat.cardStatus
      ? 'active'
      : pat.cardStatus;

  if (isTrialSelection) {
    const planId = (selection.product?.id || 'prod_trial_3day').slice(0, 64);
    const planName = (selection.product?.name || 'LIFORA 3-Day Trial Plan').slice(0, 120);
    const nextPatient: PatientProfile = {
      ...pat,
      cardStatus: nextStatus,
      publicVisible: true,
      adminApprovedActive: false,
      approvalRequested: false,
      planType: 'trial',
      planExpiresAt: trialEndsAt,
      activePlanId: planId,
      activePlanName: planName,
    };
    return {
      firestoreUpdate: {
        cardStatus: nextStatus,
        publicVisible: true,
        adminApprovedActive: false,
        approvalRequested: false,
        planType: 'trial',
        planExpiresAt: trialEndsAt,
        activePlanId: planId,
        activePlanName: planName,
        updatedAt: serverTimestamp(),
      },
      nextPatient,
      planLabel: planName,
    };
  }

  if (selection.mode === 'complimentary') {
    const planId = 'complimentary';
    const planName = 'Complimentary Access';
    const nextPatient: PatientProfile = {
      ...pat,
      cardStatus: nextStatus,
      publicVisible: true,
      adminApprovedActive: true,
      approvalRequested: false,
      planType: 'complimentary',
      planExpiresAt: '',
      activePlanId: planId,
      activePlanName: planName,
      userCardApproved: true,
      userCardApprovedAt: pat.userCardApprovedAt || nowIso,
      userCardApprovedTemplateId:
        pat.userCardApprovedTemplateId || pat.templateId || 'tpl_lifora_signature',
    };
    return {
      firestoreUpdate: {
        cardStatus: nextStatus,
        publicVisible: true,
        adminApprovedActive: true,
        approvalRequested: false,
        planType: 'complimentary',
        planExpiresAt: '',
        activePlanId: planId,
        activePlanName: planName,
        userCardApproved: true,
        userCardApprovedAt: nextPatient.userCardApprovedAt,
        userCardApprovedTemplateId: nextPatient.userCardApprovedTemplateId,
        updatedAt: serverTimestamp(),
      },
      nextPatient,
      planLabel: planName,
    };
  }

  // Specific active Product / Paid Plan
  const planId = (selection.product?.id || 'paid_plan').slice(0, 64);
  const planName = (selection.product?.name || 'Active Paid Plan').slice(0, 120);
  const nextPatient: PatientProfile = {
    ...pat,
    cardStatus: nextStatus,
    publicVisible: true,
    adminApprovedActive: true,
    approvalRequested: false,
    planType: 'paid',
    planExpiresAt: '',
    activePlanId: planId,
    activePlanName: planName,
    userCardApproved: true,
    userCardApprovedAt: pat.userCardApprovedAt || nowIso,
    userCardApprovedTemplateId:
      pat.userCardApprovedTemplateId || pat.templateId || 'tpl_lifora_signature',
  };
  return {
    firestoreUpdate: {
      cardStatus: nextStatus,
      publicVisible: true,
      adminApprovedActive: true,
      approvalRequested: false,
      planType: 'paid',
      planExpiresAt: '',
      activePlanId: planId,
      activePlanName: planName,
      userCardApproved: true,
      userCardApprovedAt: nextPatient.userCardApprovedAt,
      userCardApprovedTemplateId: nextPatient.userCardApprovedTemplateId,
      updatedAt: serverTimestamp(),
    },
    nextPatient,
    planLabel: planName,
  };
}

export async function adminAssignCustomerPlan(params: {
  targetUser: UserProfile;
  selection: AdminPlanAssignmentTarget;
  ownedPatients: PatientProfile[];
  actorRole: UserRole;
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields'];
}): Promise<{ planLabel: string; trialEndsAt: string }> {
  const { targetUser, selection, ownedPatients, actorRole, publicMandatoryFields } = params;
  const isTrialSelection =
    selection.mode === 'trial' ||
    (selection.mode === 'product' &&
      Boolean(selection.product) &&
      isTrialProductOrOrder(selection.product?.name, selection.product?.id));

  const nowIso = new Date().toISOString();
  const trialEndsAt = isTrialSelection
    ? new Date(Date.now() + TRIAL_DURATION_DAYS * 86400_000).toISOString()
    : '';

  let nextAccessType: UserProfile['accessType'] = 'standard';
  let nextStatus: UserProfile['status'] = targetUser.status;
  let activePlanId = '';
  let activePlanName = '';
  let planLabel = 'Standard / Unpaid';

  if (selection.mode === 'complimentary') {
    nextStatus = 'active';
    nextAccessType = 'complimentary';
    activePlanId = 'complimentary';
    activePlanName = 'Complimentary Access';
    planLabel = activePlanName;
  } else if (isTrialSelection) {
    nextStatus = 'active';
    nextAccessType = 'trial';
    activePlanId = (selection.product?.id || 'prod_trial_3day').slice(0, 64);
    activePlanName = (selection.product?.name || 'LIFORA 3-Day Trial Plan').slice(0, 120);
    planLabel = activePlanName;
  } else if (selection.mode === 'product' && selection.product) {
    nextStatus = 'active';
    nextAccessType = 'standard';
    activePlanId = selection.product.id.slice(0, 64);
    activePlanName = selection.product.name.slice(0, 120);
    planLabel = activePlanName;
  }

  try {
    const planNotification =
      selection.mode === 'standard'
        ? null
        : buildPlanActivationNotification({
            planId: activePlanId || selection.mode,
            planName: planLabel,
            actionType:
              isTrialSelection && targetUser.accessType === 'trial'
                ? 'renewed'
                : targetUser.activePlanName
                  ? 'changed'
                  : 'activated',
            activatedAt: nowIso,
          });

    await updateDoc(doc(db, 'users', targetUser.uid), {
      status: nextStatus,
      accessType: nextAccessType,
      trialEndsAt,
      activePlanId,
      activePlanName,
      planNotification,
      updatedAt: serverTimestamp(),
    });

    for (const pat of ownedPatients) {
      const { firestoreUpdate, nextPatient } = buildPlanUpdateForPatient({
        pat,
        selection,
        trialEndsAt,
        nowIso,
      });
      await updateDoc(doc(db, 'patients', pat.id), firestoreUpdate);
      await syncPublicProfileProjection(nextPatient, publicMandatoryFields);
    }

    await writeAuditLog({
      actorRole,
      action: 'CUSTOMER_PLAN_CHANGED_BY_ADMIN',
      category: 'userManagement',
      resourceId: targetUser.uid,
      previousValue: `${targetUser.accessType}${targetUser.activePlanName ? ` (${targetUser.activePlanName})` : ''}`,
      updatedValue: `${nextAccessType}${activePlanName ? ` (${activePlanName})` : ''} · ${ownedPatients.length} patient(s)`,
      reason: `Admin/SuperAdmin changed customer plan to ${planLabel}`,
    });

    return { planLabel, trialEndsAt };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function adminAssignPatientPlan(params: {
  patient: PatientProfile;
  owner?: UserProfile | null;
  selection: AdminPlanAssignmentTarget;
  actorRole: UserRole;
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields'];
}): Promise<{ planLabel: string; trialEndsAt: string }> {
  const { patient, owner, selection, actorRole, publicMandatoryFields } = params;
  const isTrialSelection =
    selection.mode === 'trial' ||
    (selection.mode === 'product' &&
      Boolean(selection.product) &&
      isTrialProductOrOrder(selection.product?.name, selection.product?.id));

  const nowIso = new Date().toISOString();
  const trialEndsAt = isTrialSelection
    ? new Date(Date.now() + TRIAL_DURATION_DAYS * 86400_000).toISOString()
    : '';

  const { firestoreUpdate, nextPatient, planLabel } = buildPlanUpdateForPatient({
    pat: patient,
    selection,
    trialEndsAt,
    nowIso,
  });

  try {
    await updateDoc(doc(db, 'patients', patient.id), firestoreUpdate);
    await syncPublicProfileProjection(nextPatient, publicMandatoryFields);

    const targetOwnerUid = owner?.uid || patient.ownerId;
    if (targetOwnerUid) {
      if (selection.mode !== 'standard') {
        const nextAccessType: UserProfile['accessType'] =
          selection.mode === 'complimentary'
            ? 'complimentary'
            : isTrialSelection
              ? 'trial'
              : 'standard';
        const activePlanId =
          selection.mode === 'complimentary'
            ? 'complimentary'
            : (selection.product?.id || (isTrialSelection ? 'prod_trial_3day' : '')).slice(0, 64);
        const activePlanName = planLabel.slice(0, 120);
        await updateDoc(doc(db, 'users', targetOwnerUid), {
          status: 'active',
          accessType: nextAccessType,
          trialEndsAt: isTrialSelection ? trialEndsAt : '',
          activePlanId,
          activePlanName,
          planNotification: buildPlanActivationNotification({
            planId: activePlanId || selection.mode,
            planName: activePlanName,
            actionType:
              isTrialSelection && patient.planType === 'trial'
                ? 'renewed'
                : patient.activePlanName
                  ? 'changed'
                  : 'activated',
            activatedAt: nowIso,
          }),
          updatedAt: serverTimestamp(),
        }).catch(() => null);
      } else {
        await updateDoc(doc(db, 'users', targetOwnerUid), {
          planNotification: null,
          updatedAt: serverTimestamp(),
        }).catch(() => null);
      }
    }

    await writeAuditLog({
      actorRole,
      action: 'PATIENT_PLAN_CHANGED_BY_ADMIN',
      category: 'patientManagement',
      resourceId: patient.id,
      previousValue: `${patient.planType || 'unpaid'}${patient.activePlanName ? ` (${patient.activePlanName})` : ''}`,
      updatedValue: planLabel,
      reason: `Admin/SuperAdmin updated patient plan for ${patient.fullName} to ${planLabel}`,
    });

    return { planLabel, trialEndsAt };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `patients/${patient.id}`);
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
      const docData = snap.docs[0].data() as PublicProfileDoc;
      const expMs = parseExpiryMs(docData.expiresAt);
      if (expMs !== null && Date.now() >= expMs) {
        return {
          ...docData,
          isActive: false,
          revokedReason:
            'Your 3-day LIFORA trial plan has expired. Purchase or renew a plan to reactivate your card and public link.',
        };
      }
      return docData;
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

export interface AdminPublicViewResult {
  patient: PatientProfile;
  projection: PublicProfileDoc;
  publicIsActive: boolean;
  publicInactiveReason: string;
}

export async function fetchPatientForAdminPublicView(params: {
  slug?: string;
  serial?: string;
  canReadVaultDocs?: boolean;
}): Promise<AdminPublicViewResult | null> {
  const cleanSlug = (params.slug || '').trim();
  const cleanSerial = (params.serial || '').trim();
  if (!cleanSlug && !cleanSerial) return null;

  let patient: PatientProfile | null = null;

  if (cleanSlug) {
    // 1. Check public_profiles/{slug} to get patientId directly if available
    const pubSnap = await getDoc(doc(db, 'public_profiles', cleanSlug)).catch(() => null);
    const pubPatientId = pubSnap && pubSnap.exists() ? (pubSnap.data() as PublicProfileDoc).patientId : '';
    if (pubPatientId) {
      const pSnap = await getDoc(doc(db, 'patients', pubPatientId)).catch(() => null);
      if (pSnap && pSnap.exists()) {
        patient = pSnap.data() as PatientProfile;
      }
    }
    if (!patient) {
      const q = query(collection(db, 'patients'), where('publicSlug', '==', cleanSlug), limit(1));
      const snap = await getDocs(q).catch(() => null);
      if (snap && !snap.empty) {
        patient = snap.docs[0].data() as PatientProfile;
      }
    }
  } else if (cleanSerial) {
    const q = query(collection(db, 'patients'), where('cardSerial', '==', cleanSerial), limit(1));
    const snap = await getDocs(q).catch(() => null);
    if (snap && !snap.empty) {
      patient = snap.docs[0].data() as PatientProfile;
    }
  }

  if (!patient) return null;

  const activeStatuses = ['active', 'delivered', 'dispatched', 'printed', 'pending_production'];
  const trialExpired = isPatientTrialExpired(patient);
  const publicIsActive =
    patient.publicVisible === true &&
    (activeStatuses.includes(patient.cardStatus) || patient.adminApprovedActive === true) &&
    !trialExpired;

  const publicInactiveReason =
    patient.cardStatus === 'blocked'
      ? 'This LIFORA card credential has been blocked due to loss or security revocation.'
      : patient.cardStatus === 'deactivated'
        ? 'This LIFORA Health ID has been deactivated by an administrator.'
        : trialExpired
          ? 'This user’s 3-day LIFORA trial plan has expired.'
          : patient.cardStatus === 'pending_payment' && !patient.adminApprovedActive
            ? 'This LIFORA Health ID card has no active plan or is awaiting payment verification.'
            : !patient.publicVisible
              ? 'Public emergency access is currently turned OFF for this profile.'
              : '';

  let vaultFolders: PublicVaultFolderSummary[] = [];
  let vaultFiles: PublicVaultFileSummary[] = [];
  if (params.canReadVaultDocs) {
    try {
      const [fSnap, fileSnap] = await Promise.all([
        getDocs(query(collection(db, 'medical_folders'), where('patientId', '==', patient.id))),
        getDocs(query(collection(db, 'medical_files'), where('patientId', '==', patient.id))),
      ]);
      vaultFolders = fSnap.docs
        .map((d) => d.data() as MedicalFolder)
        .map((f) => ({ id: f.id, name: f.name, category: f.category }));
      vaultFiles = fileSnap.docs
        .map((d) => d.data() as MedicalFile)
        .map((f) => ({
          id: f.id,
          folderId: f.folderId || 'root',
          fileName: f.fileName,
          mimeType: f.mimeType,
          fileSize: f.fileSize,
          category: f.category,
          recordDate: f.recordDate || '',
          downloadUrl: f.downloadUrl || '',
          storageBackend: f.storageBackend,
        }));
      if (vaultFiles.some((f) => !f.folderId || f.folderId === 'root') && !vaultFolders.some((fl) => fl.id === 'root')) {
        vaultFolders.unshift({ id: 'root', name: 'General Medical Records', category: 'general' });
      }
    } catch {
      // Optional vault hydration fallback
    }
  }

  const projection: PublicProfileDoc = {
    slug: patient.publicSlug,
    patientId: patient.id,
    ownerId: patient.ownerId,
    isActive: true,
    revokedReason: publicInactiveReason,
    profileCategory: patient.profileCategory || 'adult',
    fullName: patient.fullName,
    dateOfBirth: patient.dateOfBirth || '',
    gender: patient.gender && patient.gender !== 'Prefer not to say' ? patient.gender : '',
    bloodGroup: patient.bloodGroup || '',
    cardSerial: patient.cardSerial,
    mobileNumber: patient.mobileNumber || '',
    emailAddress: patient.emailAddress || '',
    photoUrl: patient.photoUrl || '',
    allergies: patient.allergies || '',
    conditions: patient.conditions || '',
    medications: patient.medications || '',
    medicalNotes: patient.medicalNotes || '',
    organDonor: Boolean(patient.organDonor),
    emergencyContacts: patient.emergencyContacts || [],
    doctorName: patient.doctorName || '',
    doctorPhone: patient.doctorPhone || '',
    hospitalName: patient.hospitalName || '',
    hospitalPhone: patient.hospitalPhone || '',
    ambulanceNumber: patient.ambulanceNumber || '',
    address: patient.address || '',
    city: patient.city || '',
    state: patient.state || '',
    pinCode: patient.pinCode || '',
    guardianName: patient.guardianName || '',
    guardianRelation: patient.guardianRelation || '',
    guardianPhone: patient.guardianPhone || '',
    guardianAltPhone: patient.guardianAltPhone || '',
    schoolName: patient.schoolName || '',
    petType: patient.petType || '',
    petBreed: patient.petBreed || '',
    petColor: patient.petColor || '',
    petMicrochipOrId: patient.petMicrochipOrId || '',
    vaccinationDetails: patient.vaccinationDetails || '',
    vetName: patient.vetName || '',
    vetPhone: patient.vetPhone || '',
    ownerName: patient.ownerName || '',
    helmetType: patient.helmetType || '',
    helmetBrand: patient.helmetBrand || '',
    helmetColor: patient.helmetColor || '',
    helmetSerialNumber: patient.helmetSerialNumber || '',
    emergencyInstructions: patient.emergencyInstructions || '',
    ...(patient.customCategoryFields ? { customCategoryFields: patient.customCategoryFields } : {}),
    maskedAadhaar: maskAadhaarNumber(patient.aadhaarNumber),
    maskedPan: maskPanNumber(patient.panNumber),
    publicAadhaarDoc: patient.aadhaarDoc?.fileId
      ? {
          fileId: patient.aadhaarDoc.fileId,
          fileName: patient.aadhaarDoc.fileName,
          mimeType: patient.aadhaarDoc.mimeType,
          downloadUrl: patient.aadhaarDoc.downloadUrl || '',
          storageBackend: patient.aadhaarDoc.storageBackend,
        }
      : null,
    publicPanDoc: patient.panDoc?.fileId
      ? {
          fileId: patient.panDoc.fileId,
          fileName: patient.panDoc.fileName,
          mimeType: patient.panDoc.mimeType,
          downloadUrl: patient.panDoc.downloadUrl || '',
          storageBackend: patient.panDoc.storageBackend,
        }
      : null,
    healthInsurances: Array.isArray(patient.healthInsurances) ? patient.healthInsurances : [],
    publicVaultEnabled: vaultFolders.length > 0 && vaultFiles.length > 0,
    publicVaultFolders: vaultFolders,
    publicVaultFiles: vaultFiles,
    publicVaultFileIds: vaultFiles.map((f) => f.id),
    expiresAt: patient.planType === 'trial' ? patient.planExpiresAt || '' : '',
  };

  return {
    patient,
    projection,
    publicIsActive,
    publicInactiveReason,
  };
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

export async function toggleCustomerCardDisabled(params: {
  patient: PatientProfile;
  disable: boolean;
  actorRole: UserRole;
  reason?: string;
  publicMandatoryFields?: FormPoliciesConfig['publicMandatoryFields'];
}): Promise<void> {
  const { patient, disable, actorRole, reason, publicMandatoryFields } = params;
  const path = `patients/${patient.id}`;
  const nextVisible = !disable;
  try {
    await updateDoc(doc(db, 'patients', patient.id), {
      publicVisible: nextVisible,
      updatedAt: serverTimestamp(),
    });
    await syncPublicProfileProjection(
      { ...patient, publicVisible: nextVisible },
      publicMandatoryFields
    );
    await writeAuditLog({
      actorRole,
      action: disable ? 'CARD_DISABLED_BY_USER' : 'CARD_ENABLED_BY_USER',
      category: 'cardManagement',
      resourceId: patient.id,
      previousValue: `publicVisible:${patient.publicVisible}`,
      updatedValue: `publicVisible:${nextVisible}`,
      reason: reason || (disable ? 'Owner disabled card QR/NFC access' : 'Owner re-enabled card QR/NFC access'),
    }).catch((auditErr) => {
      console.warn('Non-fatal audit log write skipped on card toggle:', auditErr);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePatientProfilePermanently(params: {
  patient: PatientProfile;
  actorRole: UserRole;
  getIdToken: () => Promise<string | null>;
}): Promise<void> {
  const { patient, actorRole, getIdToken } = params;
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to delete a patient profile.');
  }

  const isOwner = patient.ownerId === currentUser.uid;
  const token = await getIdToken().catch(() => null);

  try {
    const [fileSnap, folderSnap, cardSnap, orderSnap, ticketSnap] = await Promise.all([
      getDocs(
        isOwner
          ? query(collection(db, 'medical_files'), where('ownerId', '==', patient.ownerId))
          : query(collection(db, 'medical_files'), where('patientId', '==', patient.id))
      ).catch(() => null),
      getDocs(
        isOwner
          ? query(collection(db, 'medical_folders'), where('ownerId', '==', patient.ownerId))
          : query(collection(db, 'medical_folders'), where('patientId', '==', patient.id))
      ).catch(() => null),
      getDocs(
        isOwner
          ? query(collection(db, 'cards'), where('ownerId', '==', patient.ownerId))
          : query(collection(db, 'cards'), where('patientId', '==', patient.id))
      ).catch(() => null),
      getDocs(
        isOwner
          ? query(collection(db, 'orders'), where('userId', '==', patient.ownerId))
          : query(collection(db, 'orders'), where('patientId', '==', patient.id))
      ).catch(() => null),
      getDocs(
        isOwner
          ? query(collection(db, 'support_tickets'), where('userId', '==', patient.ownerId))
          : query(collection(db, 'support_tickets'), where('patientId', '==', patient.id))
      ).catch(() => null),
    ]);

    if (fileSnap) {
      for (const d of fileSnap.docs) {
        const fileData = d.data() as MedicalFile;
        if (fileData.patientId !== patient.id) continue;
        if (token && fileData.storageBackend === 'server_vault') {
          await fetch(`/api/vault/file/${encodeURIComponent(fileData.id)}`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ownerId: patient.ownerId, patientId: patient.id }),
          }).catch(() => null);
        }
        await deleteDoc(d.ref).catch(() => null);
      }
    }

    if (folderSnap) {
      for (const d of folderSnap.docs) {
        if ((d.data() as MedicalFolder).patientId !== patient.id) continue;
        await deleteDoc(d.ref).catch(() => null);
      }
    }

    if (cardSnap) {
      for (const d of cardSnap.docs) {
        if ((d.data() as CardRecord).patientId !== patient.id) continue;
        await deleteDoc(d.ref).catch(() => null);
      }
    }

    if (orderSnap) {
      for (const d of orderSnap.docs) {
        if ((d.data() as OrderRecord).patientId !== patient.id) continue;
        await deleteDoc(d.ref).catch(() => null);
      }
    }

    if (ticketSnap) {
      for (const d of ticketSnap.docs) {
        if ((d.data() as SupportTicket).patientId !== patient.id) continue;
        await deleteDoc(d.ref).catch(() => null);
      }
    }

    if (patient.publicSlug) {
      await deleteDoc(doc(db, 'public_profiles', patient.publicSlug)).catch(() => null);
    }

    await deleteDoc(doc(db, 'patients', patient.id));

    await writeAuditLog({
      actorRole,
      action: 'PATIENT_PROFILE_DELETED',
      category: 'patientManagement',
      resourceId: patient.id,
      previousValue: `${patient.fullName} (${patient.cardSerial} · ${patient.publicSlug})`,
      reason: 'Specific patient profile permanently deleted',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `patients/${patient.id}`);
  }
}

export async function deleteCustomerAccountPermanently(params: {
  role: UserRole;
  getIdToken: () => Promise<string | null>;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to permanently delete your account.');
  }
  const uid = currentUser.uid;
  const userSnap = await getDoc(doc(db, 'users', uid)).catch(() => null);
  const userData = userSnap?.data() as UserProfile | undefined;
  if (userData?.isTestUser || (currentUser.email || '').toLowerCase() === 'testuser@lifora-care.in') {
    throw new Error('The test account can only be disabled by an Admin or Super Admin.');
  }
  const { role, getIdToken } = params;

  const [
    patientSnap,
    orderSnap,
    cardSnap,
    ticketSnap,
    folderSnap,
    fileSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'patients'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'orders'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'cards'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'support_tickets'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'medical_folders'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'medical_files'), where('ownerId', '==', uid))),
  ]);

  const token = await getIdToken().catch(() => null);

  for (const d of fileSnap.docs) {
    const fileData = d.data() as MedicalFile;
    if (token && fileData.storageBackend === 'server_vault') {
      await fetch(`/api/vault/file/${encodeURIComponent(fileData.id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ownerId: uid, patientId: fileData.patientId }),
      }).catch(() => null);
    }
    await deleteDoc(d.ref);
  }

  for (const d of folderSnap.docs) {
    await deleteDoc(d.ref);
  }

  for (const d of patientSnap.docs) {
    const pat = d.data() as PatientProfile;
    if (pat.publicSlug) {
      await deleteDoc(doc(db, 'public_profiles', pat.publicSlug)).catch(() => null);
    }
  }

  for (const d of cardSnap.docs) {
    await deleteDoc(d.ref);
  }

  for (const d of orderSnap.docs) {
    await deleteDoc(d.ref);
  }

  for (const d of ticketSnap.docs) {
    await deleteDoc(d.ref);
  }

  for (const d of patientSnap.docs) {
    await deleteDoc(d.ref);
  }

  await writeAuditLog({
    actorRole: role,
    action: 'ACCOUNT_PERMANENTLY_DELETED',
    category: 'userManagement',
    resourceId: uid,
    updatedValue: currentUser.email || uid,
    reason: 'User confirmed permanent self-service account deletion',
  });

  await deleteDoc(doc(db, 'users', uid)).catch(() => null);
  await deleteDoc(doc(db, 'role_assignments', uid)).catch(() => null);

  try {
    await deleteUser(currentUser);
  } catch (err: any) {
    if (err?.code === 'auth/requires-recent-login') {
      const provider = new GoogleAuthProvider();
      await reauthenticateWithPopup(currentUser, provider);
      await deleteUser(currentUser);
    } else {
      throw err;
    }
  }
}

async function deleteDocRefsInChunks(
  refs: Array<ReturnType<typeof doc>>
): Promise<number> {
  let deleted = 0;
  const chunkSize = 20;
  for (let i = 0; i < refs.length; i += chunkSize) {
    const slice = refs.slice(i, i + chunkSize);
    const results = await Promise.all(
      slice.map((r) =>
        deleteDoc(r)
          .then(() => true)
          .catch(() => false)
      )
    );
    deleted += results.filter(Boolean).length;
  }
  return deleted;
}

export interface PortalResetSummary {
  patientsDeleted: number;
  publicProfilesDeleted: number;
  ordersDeleted: number;
  cardsDeleted: number;
  ticketsDeleted: number;
  foldersDeleted: number;
  filesDeleted: number;
  vaultChunksDeleted: number;
  usersDeleted: number;
  roleAssignmentsDeleted: number;
  invitesDeleted: number;
  preservedAdmins: string[];
}

export async function resetUserDataBySuperAdmin(params: {
  targetUser: UserProfile;
  deleteUserAccount: boolean;
  actorRole: UserRole;
  getIdToken: () => Promise<string | null>;
}): Promise<PortalResetSummary> {
  const { targetUser, deleteUserAccount, actorRole, getIdToken } = params;
  const uid = targetUser.uid;
  const currentUid = auth.currentUser?.uid || '';
  const isProtectedAdmin =
    isBootstrapSuperAdminEmail(targetUser.email) || uid === currentUid;

  if (deleteUserAccount && isProtectedAdmin) {
    throw new Error(
      'Cannot delete the default bootstrap Super Admin or your currently signed-in account.'
    );
  }

  const token = await getIdToken().catch(() => null);

  const [
    patientSnap,
    pubSnap,
    orderSnap,
    cardSnap,
    ticketSnap,
    folderSnap,
    fileSnap,
    blobSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'patients'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'public_profiles'), where('ownerId', '==', uid))).catch(() => null),
    getDocs(query(collection(db, 'orders'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'cards'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'support_tickets'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'medical_folders'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'medical_files'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'vault_blobs'), where('ownerId', '==', uid))).catch(() => null),
  ]);

  if (token) {
    await fetch('/api/super-admin/vault/purge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ mode: 'user', ownerId: uid }),
    }).catch(() => null);
  }

  const publicProfileRefs = new Map<string, ReturnType<typeof doc>>();
  for (const d of patientSnap.docs) {
    const p = d.data() as PatientProfile;
    if (p.publicSlug) {
      publicProfileRefs.set(p.publicSlug, doc(db, 'public_profiles', p.publicSlug));
    }
  }
  if (pubSnap) {
    for (const d of pubSnap.docs) {
      publicProfileRefs.set(d.id, d.ref);
    }
  }

  const [
    filesDeleted,
    foldersDeleted,
    vaultChunksDeleted,
    publicProfilesDeleted,
    cardsDeleted,
    ordersDeleted,
    ticketsDeleted,
    patientsDeleted,
  ] = await Promise.all([
    deleteDocRefsInChunks(fileSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(folderSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(blobSnap ? blobSnap.docs.map((d) => d.ref) : []),
    deleteDocRefsInChunks(Array.from(publicProfileRefs.values())),
    deleteDocRefsInChunks(cardSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(orderSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(ticketSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(patientSnap.docs.map((d) => d.ref)),
  ]);

  let usersDeleted = 0;
  let roleAssignmentsDeleted = 0;

  if (deleteUserAccount && !isProtectedAdmin) {
    const delUserOk = await deleteDoc(doc(db, 'users', uid))
      .then(() => true)
      .catch(() => false);
    const delRoleOk = await deleteDoc(doc(db, 'role_assignments', uid))
      .then(() => true)
      .catch(() => false);
    if (delUserOk) usersDeleted = 1;
    if (delRoleOk) roleAssignmentsDeleted = 1;
  } else {
    await updateDoc(doc(db, 'users', uid), {
      status: 'active',
      accessType: 'standard',
      trialEndsAt: '',
      activePlanId: '',
      activePlanName: '',
      planNotification: null,
      updatedAt: serverTimestamp(),
    }).catch(() => null);
  }

  await writeAuditLog({
    actorRole,
    action: deleteUserAccount ? 'PORTAL_USER_PURGED_BY_SUPER_ADMIN' : 'PORTAL_USER_DATA_RESET',
    category: 'systemSettings',
    resourceId: uid,
    previousValue: targetUser.email,
    updatedValue: `${patientsDeleted} patients, ${ordersDeleted} orders, ${cardsDeleted} cards, ${filesDeleted} files`,
    reason: deleteUserAccount
      ? `Super Admin reset and deleted user ${targetUser.email}`
      : `Super Admin reset all portal data for ${targetUser.email}`,
  });

  return {
    patientsDeleted,
    publicProfilesDeleted,
    ordersDeleted,
    cardsDeleted,
    ticketsDeleted,
    foldersDeleted,
    filesDeleted,
    vaultChunksDeleted,
    usersDeleted,
    roleAssignmentsDeleted,
    invitesDeleted: 0,
    preservedAdmins: [],
  };
}

export async function resetEntirePortalBySuperAdmin(params: {
  preserveNonBootstrapAdmins: boolean;
  actorRole: UserRole;
  getIdToken: () => Promise<string | null>;
}): Promise<PortalResetSummary> {
  const { preserveNonBootstrapAdmins, actorRole, getIdToken } = params;
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required to reset the portal.');
  }

  const [
    usersSnap,
    rolesSnap,
    invitesSnap,
    patientsSnap,
    pubSnap,
    ordersSnap,
    cardsSnap,
    ticketsSnap,
    foldersSnap,
    filesSnap,
    blobsSnap,
  ] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'role_assignments')),
    getDocs(collection(db, 'admin_invites')),
    getDocs(collection(db, 'patients')),
    getDocs(collection(db, 'public_profiles')),
    getDocs(collection(db, 'orders')),
    getDocs(collection(db, 'cards')),
    getDocs(collection(db, 'support_tickets')),
    getDocs(collection(db, 'medical_folders')),
    getDocs(collection(db, 'medical_files')),
    getDocs(collection(db, 'vault_blobs')).catch(() => null),
  ]);

  const preservedUids = new Set<string>([currentUser.uid]);
  const preservedEmails = new Set<string>();
  if (currentUser.email) {
    preservedEmails.add(currentUser.email.toLowerCase());
  }

  for (const d of rolesSnap.docs) {
    const r = d.data() as RoleAssignment;
    const emailLower = (r.email || '').toLowerCase();
    const isBoot = isBootstrapSuperAdminEmail(emailLower);
    const isAdminOrSuper = r.role === 'admin' || r.role === 'super_admin';
    if (isBoot || (preserveNonBootstrapAdmins && isAdminOrSuper && r.status === 'active')) {
      preservedUids.add(r.uid || d.id);
      if (emailLower) preservedEmails.add(emailLower);
    }
  }

  for (const d of usersSnap.docs) {
    const u = d.data() as UserProfile;
    const emailLower = (u.email || '').toLowerCase();
    const isBoot = isBootstrapSuperAdminEmail(emailLower);
    const isAdminOrSuper = u.role === 'admin' || u.role === 'super_admin';
    if (isBoot || (preserveNonBootstrapAdmins && isAdminOrSuper && u.status === 'active')) {
      preservedUids.add(u.uid || d.id);
      if (emailLower) preservedEmails.add(emailLower);
    }
  }

  const token = await getIdToken().catch(() => null);
  if (token) {
    await fetch('/api/super-admin/vault/purge', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'portal',
        preserveOwnerIds: Array.from(preservedUids),
      }),
    }).catch(() => null);
  }

  const [
    filesDeleted,
    foldersDeleted,
    vaultChunksDeleted,
    publicProfilesDeleted,
    cardsDeleted,
    ordersDeleted,
    ticketsDeleted,
    patientsDeleted,
  ] = await Promise.all([
    deleteDocRefsInChunks(filesSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(foldersSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(blobsSnap ? blobsSnap.docs.map((d) => d.ref) : []),
    deleteDocRefsInChunks(pubSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(cardsSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(ordersSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(ticketsSnap.docs.map((d) => d.ref)),
    deleteDocRefsInChunks(patientsSnap.docs.map((d) => d.ref)),
  ]);

  const invitesToDelete = invitesSnap.docs
    .filter((d) => {
      const inv = d.data() as { role?: string };
      if (!preserveNonBootstrapAdmins) return true;
      return inv.role === 'customer' || inv.role !== 'super_admin';
    })
    .map((d) => d.ref);

  const usersToDelete = usersSnap.docs
    .filter((d) => {
      const u = d.data() as UserProfile;
      const emailLower = (u.email || '').toLowerCase();
      return !preservedUids.has(u.uid || d.id) && !isBootstrapSuperAdminEmail(emailLower);
    })
    .map((d) => d.ref);

  const rolesToDelete = rolesSnap.docs
    .filter((d) => {
      const r = d.data() as RoleAssignment;
      const emailLower = (r.email || '').toLowerCase();
      return !preservedUids.has(r.uid || d.id) && !isBootstrapSuperAdminEmail(emailLower);
    })
    .map((d) => d.ref);

  const [invitesDeleted, usersDeleted, roleAssignmentsDeleted] = await Promise.all([
    deleteDocRefsInChunks(invitesToDelete),
    deleteDocRefsInChunks(usersToDelete),
    deleteDocRefsInChunks(rolesToDelete),
  ]);

  const preservedAdmins = Array.from(preservedEmails);

  await writeAuditLog({
    actorRole,
    action: 'PORTAL_FULL_RESET_BY_SUPER_ADMIN',
    category: 'systemSettings',
    resourceId: 'entire-portal',
    updatedValue: `${usersDeleted} users, ${patientsDeleted} patients, ${ordersDeleted} orders, ${cardsDeleted} cards deleted`,
    reason: `Preserved admins/super admins: ${preservedAdmins.join(', ') || 'bootstrap super admin'}`,
  });

  return {
    patientsDeleted,
    publicProfilesDeleted,
    ordersDeleted,
    cardsDeleted,
    ticketsDeleted,
    foldersDeleted,
    filesDeleted,
    vaultChunksDeleted,
    usersDeleted,
    roleAssignmentsDeleted,
    invitesDeleted,
    preservedAdmins,
  };
}



