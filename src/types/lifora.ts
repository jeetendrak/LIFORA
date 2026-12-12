export type UserRole = 'customer' | 'admin' | 'super_admin';

export type AccountStatus = 'active' | 'inactive' | 'suspended' | 'deleted';

export type AccessType = 'standard' | 'complimentary' | 'trial';

export type ProfileCategory = 'adult' | 'kid' | 'pet' | 'helmet';

export const PROFILE_CATEGORY_OPTIONS: {
  id: ProfileCategory;
  label: string;
  shortLabel: string;
  productTitle: string;
  defaultTemplateId: string;
  description: string;
}[] = [
  {
    id: 'adult',
    label: 'Adult Health ID',
    shortLabel: 'Adult',
    productTitle: 'LIFORA Smart Health ID',
    defaultTemplateId: 'tpl_lifora_signature',
    description: 'Comprehensive medical profile, allergies, ICE contacts, doctor & hospital info, optional IDs & Medical Vault.',
  },
  {
    id: 'kid',
    label: 'Kid Health ID',
    shortLabel: 'Kid',
    productTitle: 'LIFORA Kids Health ID',
    defaultTemplateId: 'tpl_lifora_kids',
    description: 'Child profile with parent/guardian primary & alternate contact, allergies, school/notes & medical vault.',
  },
  {
    id: 'pet',
    label: 'Pet Tag Profile',
    shortLabel: 'Pet',
    productTitle: 'LIFORA Pet Tag',
    defaultTemplateId: 'tpl_lifora_pet',
    description: 'Dog, cat or bird recovery & medical profile with breed, microchip, vaccination & veterinarian details.',
  },
  {
    id: 'helmet',
    label: 'Helmet Sticker / Tag',
    shortLabel: 'Helmet',
    productTitle: 'LIFORA Helmet Sticker / Tag',
    defaultTemplateId: 'tpl_lifora_helmet',
    description: 'High-contrast rider safety sticker with emergency contact, blood group, allergies & helmet info.',
  },
];

export function getDefaultTemplateIdForCategory(category?: ProfileCategory | null): string {
  switch (category) {
    case 'kid':
      return 'tpl_lifora_kids';
    case 'pet':
      return 'tpl_lifora_pet';
    case 'helmet':
      return 'tpl_lifora_helmet';
    case 'adult':
    default:
      return 'tpl_lifora_signature';
  }
}

export function getProfileCategoryLabel(category?: ProfileCategory | null): string {
  switch (category) {
    case 'kid':
      return 'Kid';
    case 'pet':
      return 'Pet';
    case 'helmet':
      return 'Helmet Sticker / Tag';
    case 'adult':
      return 'Adult';
    default:
      return 'Adult';
  }
}

export type PermissionKey =
  | 'userManagement'
  | 'patientManagement'
  | 'paymentManagement'
  | 'cardManagement'
  | 'cardProduction'
  | 'publicProfileManagement'
  | 'productManagement'
  | 'websiteManagement'
  | 'brandingManagement'
  | 'translationManagement'
  | 'reports'
  | 'support'
  | 'systemSettings'
  | 'securityManagement'
  | 'adminManagement';

export type PermissionMap = Record<PermissionKey, boolean>;

export const BOOTSTRAP_SUPER_ADMIN_EMAILS = [
  'jeetendrakulkarni05@gmail.com',
] as const;

export function isBootstrapSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return (BOOTSTRAP_SUPER_ADMIN_EMAILS as readonly string[]).includes(email.toLowerCase());
}

export const PERMISSION_METADATA: {
  key: PermissionKey;
  label: string;
  description: string;
  tier: 'operational' | 'system';
}[] = [
  { key: 'userManagement', label: 'User Management', description: 'View, create, edit, activate, suspend, and manage customer accounts and access.', tier: 'operational' },
  { key: 'patientManagement', label: 'Patient Management', description: 'View and edit patient medical profiles, contacts, doctors, hospitals, and photos.', tier: 'operational' },
  { key: 'paymentManagement', label: 'Payment Management', description: 'Approve or reject orders, verify offline payments, manage refunds and trial/complimentary grants.', tier: 'operational' },
  { key: 'cardManagement', label: 'Card Management', description: 'Manage card serials, assignments, lost card replacements, and credential revocation.', tier: 'operational' },
  { key: 'cardProduction', label: 'Card Production', description: 'Access unwatermarked artwork, print-ready PDFs, QR PNG/SVG exports, card footer, and dispatch workflow.', tier: 'operational' },
  { key: 'publicProfileManagement', label: 'Public Profile Management', description: 'View any public profile page (even inactive or expired), control visibility policies, mandatory fields, and active status.', tier: 'operational' },
  { key: 'productManagement', label: 'Product Management', description: 'Configure LIFORA card products, plans, and pricing.', tier: 'operational' },
  { key: 'websiteManagement', label: 'Website Management', description: 'Edit website hero copy, FAQs, Terms, Privacy Policy, and support contact info.', tier: 'operational' },
  { key: 'brandingManagement', label: 'Branding Management', description: 'Manage LIFORA logo, primary/secondary colors, and card templates.', tier: 'operational' },
  { key: 'translationManagement', label: 'Translation Management', description: 'Configure supported languages and multilingual interface strings.', tier: 'operational' },
  { key: 'reports', label: 'Reports', description: 'View operational analytics and export CSV/PDF administrative reports.', tier: 'operational' },
  { key: 'support', label: 'Support', description: 'Review customer support tickets and card replacement requests.', tier: 'operational' },
  { key: 'systemSettings', label: 'System Settings', description: 'Control global application modules, maintenance mode, and system configuration.', tier: 'system' },
  { key: 'securityManagement', label: 'Security Management', description: 'Audit security events, failed logins, MFA policies, and retention settings.', tier: 'system' },
  { key: 'adminManagement', label: 'Admin Management', description: 'Create, suspend, revoke, and configure Admin and Super Admin accounts.', tier: 'system' },
];

export const CUSTOMER_PERMISSIONS: PermissionMap = {
  userManagement: false,
  patientManagement: false,
  paymentManagement: false,
  cardManagement: false,
  cardProduction: false,
  publicProfileManagement: false,
  productManagement: false,
  websiteManagement: false,
  brandingManagement: false,
  translationManagement: false,
  reports: false,
  support: false,
  systemSettings: false,
  securityManagement: false,
  adminManagement: false,
};

export const DEFAULT_ADMIN_PERMISSIONS: PermissionMap = {
  userManagement: true,
  patientManagement: true,
  paymentManagement: true,
  cardManagement: true,
  cardProduction: true,
  publicProfileManagement: true,
  productManagement: true,
  websiteManagement: true,
  brandingManagement: true,
  translationManagement: true,
  reports: true,
  support: true,
  systemSettings: false,
  securityManagement: false,
  adminManagement: false,
};

export const SUPER_ADMIN_PERMISSIONS: PermissionMap = {
  userManagement: true,
  patientManagement: true,
  paymentManagement: true,
  cardManagement: true,
  cardProduction: true,
  publicProfileManagement: true,
  productManagement: true,
  websiteManagement: true,
  brandingManagement: true,
  translationManagement: true,
  reports: true,
  support: true,
  systemSettings: true,
  securityManagement: true,
  adminManagement: true,
};

export interface PlanActivationNotification {
  id: string;
  planId: string;
  planName: string;
  actionType: 'activated' | 'renewed' | 'changed';
  activatedAt: string;
  dismissed?: boolean;
}

export interface UserProfile {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  phone?: string;
  role: UserRole;
  status: AccountStatus;
  accessType: AccessType;
  trialEndsAt?: string;
  activePlanId?: string;
  activePlanName?: string;
  planNotification?: PlanActivationNotification | null;
  mfaEnabled?: boolean;
  preferredLanguage?: string;
  isTestUser?: boolean;
  lastLoginAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RoleAssignment {
  uid: string;
  email: string;
  role: UserRole;
  status: 'active' | 'inactive' | 'suspended';
  permissions: PermissionMap;
  assignedBy: string;
  reason?: string;
  inviteId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminInvite {
  inviteId: string;
  email: string;
  displayName: string;
  role: UserRole;
  permissions: PermissionMap;
  status: 'pending' | 'claimed' | 'revoked';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmergencyContact {
  name: string;
  relation: string;
  phone: string;
}

export type CardStatus =
  | 'pending_payment'
  | 'pending_production'
  | 'printed'
  | 'dispatched'
  | 'delivered'
  | 'active'
  | 'blocked'
  | 'replaced'
  | 'deactivated';

export interface IdentityDocMeta {
  fileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  downloadUrl?: string;
  storageBackend: 'firebase_storage' | 'server_vault';
  uploadedAt: string;
}

export interface HealthInsurancePolicy {
  id: string;
  insuranceCompany: string;
  memberId?: string;
  policyNumber: string;
  expiryDate: string;
  agentContactNumber?: string;
  renewalReminderEnabled?: boolean;
  reminderDaysBefore?: number;
  showOnPublicProfile?: boolean;
}

export interface PublicVaultFolderSummary {
  id: string;
  name: string;
  category: MedicalFolderCategory;
}

export interface PublicVaultFileSummary {
  id: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  category: MedicalFileCategory;
  recordDate?: string;
  downloadUrl?: string;
  storageBackend?: 'firebase_storage' | 'server_vault';
}

export interface PublicIdentityDocSummary {
  fileId: string;
  fileName: string;
  mimeType: string;
  downloadUrl?: string;
  storageBackend: 'firebase_storage' | 'server_vault';
}

export interface PatientVisibilitySettings {
  showPhoto: boolean;
  showDateOfBirth: boolean;
  showGender: boolean;
  showBloodGroup: boolean;
  showAddress: boolean;
  showAllergies: boolean;
  showConditions: boolean;
  showMedications: boolean;
  showMedicalNotes: boolean;
  showOrganDonor: boolean;
  showEmergencyContacts: boolean;
  showDoctor: boolean;
  showHospital: boolean;
  showAmbulance: boolean;
  showAadhaar: boolean;
  showAadhaarDoc: boolean;
  showPan: boolean;
  showPanDoc: boolean;
  showHealthInsurance: boolean;
}

export type ForcedFieldPolicy = 'auto' | 'force_on' | 'force_off';

export type AdminForcedVisibility = Record<keyof PatientVisibilitySettings, ForcedFieldPolicy>;

export const DEFAULT_VISIBILITY_SETTINGS: PatientVisibilitySettings = {
  showPhoto: true,
  showDateOfBirth: true,
  showGender: true,
  showBloodGroup: true,
  showAddress: true,
  showAllergies: true,
  showConditions: true,
  showMedications: true,
  showMedicalNotes: true,
  showOrganDonor: true,
  showEmergencyContacts: false,
  showDoctor: true,
  showHospital: true,
  showAmbulance: true,
  showAadhaar: false,
  showAadhaarDoc: false,
  showPan: false,
  showPanDoc: false,
  showHealthInsurance: true,
};

export const DEFAULT_FORCED_VISIBILITY: AdminForcedVisibility = {
  showPhoto: 'auto',
  showDateOfBirth: 'auto',
  showGender: 'auto',
  showBloodGroup: 'auto',
  showAddress: 'auto',
  showAllergies: 'auto',
  showConditions: 'auto',
  showMedications: 'auto',
  showMedicalNotes: 'auto',
  showOrganDonor: 'auto',
  showEmergencyContacts: 'auto',
  showDoctor: 'auto',
  showHospital: 'auto',
  showAmbulance: 'auto',
  showAadhaar: 'auto',
  showAadhaarDoc: 'auto',
  showPan: 'auto',
  showPanDoc: 'auto',
  showHealthInsurance: 'auto',
};

export const VISIBILITY_FIELD_LABELS: Record<keyof PatientVisibilitySettings, string> = {
  showPhoto: 'Photo',
  showDateOfBirth: 'Date Of Birth',
  showGender: 'Gender',
  showBloodGroup: 'Blood Group',
  showAddress: 'Address',
  showAllergies: 'Allergies',
  showConditions: 'Medical Conditions',
  showMedications: 'Current Medications',
  showMedicalNotes: 'Medical Notes',
  showOrganDonor: 'Organ Donor',
  showEmergencyContacts: 'Emergency Contacts',
  showDoctor: 'Primary Doctor',
  showHospital: 'Preferred Hospital',
  showAmbulance: 'Ambulance Service',
  showAadhaar: 'Aadhaar Number (Last 4 Digits)',
  showAadhaarDoc: 'Uploaded Aadhaar Card Image',
  showPan: 'PAN Number (Last 5 Digits)',
  showPanDoc: 'Uploaded PAN Card Image',
  showHealthInsurance: 'Health / Medical Insurance Policies',
};

export interface CardVisibilitySettings {
  showPhoto: boolean;
  showFullName: boolean;
  showBloodGroup: boolean;
  showAllergies: boolean;
  showSerial: boolean;
  showOrganDonor: boolean;
  showEmergencyContacts: boolean;
  showQrCode: boolean;
  showDateOfBirth: boolean;
  showGender: boolean;
  showConditions: boolean;
  showMedications: boolean;
  showDoctor: boolean;
  showHospital: boolean;
  showAmbulance: boolean;
  showMedicalNotes: boolean;
  showAddress: boolean;
}

export const DEFAULT_CARD_VISIBILITY_SETTINGS: CardVisibilitySettings = {
  showPhoto: true,
  showFullName: true,
  showBloodGroup: true,
  showAllergies: true,
  showSerial: true,
  showOrganDonor: true,
  showEmergencyContacts: true,
  showQrCode: true,
  showDateOfBirth: true,
  showGender: true,
  showConditions: true,
  showMedications: true,
  showDoctor: true,
  showHospital: true,
  showAmbulance: true,
  showMedicalNotes: true,
  showAddress: true,
};

export const CARD_VISIBILITY_FIELD_LABELS: {
  key: keyof CardVisibilitySettings;
  label: string;
  side: 'Front & Back' | 'Front' | 'Back';
}[] = [
  { key: 'showPhoto', label: 'Photo', side: 'Front' },
  { key: 'showFullName', label: 'Cardholder Full Name', side: 'Front & Back' },
  { key: 'showBloodGroup', label: 'Blood Group', side: 'Front & Back' },
  { key: 'showAllergies', label: 'Allergies', side: 'Front & Back' },
  { key: 'showSerial', label: 'Card Serial / ID Number', side: 'Front & Back' },
  { key: 'showOrganDonor', label: 'Organ Donor Status', side: 'Front & Back' },
  { key: 'showEmergencyContacts', label: 'Emergency Contacts', side: 'Front & Back' },
  { key: 'showQrCode', label: 'QR Code & Scan Badge', side: 'Front' },
  { key: 'showDateOfBirth', label: 'Date Of Birth', side: 'Back' },
  { key: 'showGender', label: 'Gender', side: 'Back' },
  { key: 'showConditions', label: 'Medical Conditions', side: 'Back' },
  { key: 'showMedications', label: 'Current Medications', side: 'Back' },
  { key: 'showDoctor', label: 'Primary Doctor', side: 'Back' },
  { key: 'showHospital', label: 'Preferred Hospital', side: 'Back' },
  { key: 'showAmbulance', label: 'Ambulance Service', side: 'Back' },
  { key: 'showMedicalNotes', label: 'Medical Notes', side: 'Back' },
  { key: 'showAddress', label: 'Address / City', side: 'Back' },
];

export interface PatientCardCustomData {
  fullName?: string;
  bloodGroup?: string;
  allergies?: string;
  organDonor?: boolean;
  dateOfBirth?: string;
  gender?: string;
  conditions?: string;
  medications?: string;
  emergencyName?: string;
  emergencyRelation?: string;
  emergencyPhone?: string;
  secondaryEmergencyName?: string;
  secondaryEmergencyPhone?: string;
  doctorName?: string;
  doctorPhone?: string;
  hospitalName?: string;
  ambulanceNumber?: string;
  medicalNotes?: string;
  address?: string;
  sashLine1?: string;
  sashLine2?: string;
  scanLine1?: string;
  scanLine2?: string;
  tapOrScanText?: string;
  backHeaderTitle?: string;
  accentColor?: string;
  secondaryColor?: string;
  fieldOffsets?: TemplateFieldOffsets;
}

export interface PatientProfile {
  id: string;
  ownerId: string;
  publicSlug: string;
  cardSerial: string;
  profileCategory?: ProfileCategory;
  fullName: string;
  dateOfBirth?: string;
  gender?: string;
  bloodGroup: string;
  mobileNumber?: string;
  emailAddress?: string;
  photoUrl?: string;
  allergies?: string;
  conditions?: string;
  medications?: string;
  medicalNotes?: string;
  organDonor?: boolean;
  emergencyContacts?: EmergencyContact[];
  doctorName?: string;
  doctorPhone?: string;
  hospitalName?: string;
  hospitalPhone?: string;
  ambulanceNumber?: string;
  address?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  // Kid specific
  guardianName?: string;
  guardianRelation?: string;
  guardianPhone?: string;
  guardianAltPhone?: string;
  schoolName?: string;
  // Pet specific
  petType?: string;
  petBreed?: string;
  petColor?: string;
  petMicrochipOrId?: string;
  vaccinationDetails?: string;
  vetName?: string;
  vetPhone?: string;
  ownerName?: string;
  // Helmet specific
  helmetType?: string;
  helmetBrand?: string;
  helmetColor?: string;
  helmetSerialNumber?: string;
  emergencyInstructions?: string;
  customCategoryFields?: Record<string, string>;
  aadhaarNumber?: string;
  panNumber?: string;
  aadhaarDoc?: IdentityDocMeta | null;
  panDoc?: IdentityDocMeta | null;
  hasHealthInsurance?: boolean;
  healthInsurances?: HealthInsurancePolicy[];
  publicVaultEnabled?: boolean;
  publicVaultFolderIds?: string[];
  publicVisible: boolean;
  cardStatus: CardStatus;
  templateId?: string;
  visibilitySettings?: PatientVisibilitySettings;
  cardVisibilitySettings?: CardVisibilitySettings;
  cardCustomData?: PatientCardCustomData;
  adminForcedVisibility?: AdminForcedVisibility;
  planType?: 'paid' | 'trial' | 'complimentary';
  planExpiresAt?: string;
  activePlanId?: string;
  activePlanName?: string;
  approvalRequested?: boolean;
  approvalRequestedAt?: string;
  adminApprovedActive?: boolean;
  userCardApproved?: boolean;
  userCardApprovedAt?: string;
  userCardApprovedTemplateId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublicProfileDoc {
  slug: string;
  patientId: string;
  ownerId: string;
  isActive: boolean;
  revokedReason?: string;
  profileCategory?: ProfileCategory;
  fullName?: string;
  dateOfBirth?: string;
  gender?: string;
  bloodGroup?: string;
  cardSerial?: string;
  mobileNumber?: string;
  emailAddress?: string;
  photoUrl?: string;
  allergies?: string;
  conditions?: string;
  medications?: string;
  medicalNotes?: string;
  organDonor?: boolean;
  emergencyContacts?: EmergencyContact[];
  doctorName?: string;
  doctorPhone?: string;
  hospitalName?: string;
  hospitalPhone?: string;
  ambulanceNumber?: string;
  address?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  guardianName?: string;
  guardianRelation?: string;
  guardianPhone?: string;
  guardianAltPhone?: string;
  schoolName?: string;
  petType?: string;
  petBreed?: string;
  petColor?: string;
  petMicrochipOrId?: string;
  vaccinationDetails?: string;
  vetName?: string;
  vetPhone?: string;
  ownerName?: string;
  helmetType?: string;
  helmetBrand?: string;
  helmetColor?: string;
  helmetSerialNumber?: string;
  emergencyInstructions?: string;
  customCategoryFields?: Record<string, string>;
  maskedAadhaar?: string;
  maskedPan?: string;
  publicAadhaarDoc?: PublicIdentityDocSummary | null;
  publicPanDoc?: PublicIdentityDocSummary | null;
  healthInsurances?: HealthInsurancePolicy[];
  publicVaultEnabled?: boolean;
  publicVaultFolders?: PublicVaultFolderSummary[];
  publicVaultFiles?: PublicVaultFileSummary[];
  publicVaultFileIds?: string[];
  expiresAt?: string;
  updatedAt?: unknown;
}

export const PAID_ORDER_STATUSES = ['approved', 'completed', 'done', 'verified', 'paid'] as const;

export type OrderStatus =
  | 'pending'
  | 'payment_failed'
  | 'paid'
  | 'approved'
  | 'completed'
  | 'done'
  | 'verified'
  | 'rejected'
  | 'cancelled'
  | 'refunded';

export type FulfillmentStage =
  | 'pending_payment'
  | 'payment_failed'
  | 'paid'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'processing'
  | 'dispatched'
  | 'delivered'
  | 'cancelled';

export function isPaidOrderStatus(status?: string | null): boolean {
  return (
    status === 'approved' ||
    status === 'completed' ||
    status === 'done' ||
    status === 'verified' ||
    status === 'paid'
  );
}

export interface OrderRecord {
  id: string;
  userId: string;
  customerEmail: string;
  customerName?: string;
  patientId: string;
  profileCategory?: ProfileCategory;
  productId: string;
  productName: string;
  productType?: string;
  productPrice?: number;
  taxAmount?: number;
  amount: number;
  currency: string;
  paymentMethod:
    | 'razorpay'
    | 'cashfree'
    | 'google_pay'
    | 'upi_id'
    | 'online'
    | 'offline_upi'
    | 'bank_transfer'
    | 'complimentary'
    | 'trial';
  upiId?: string;
  upiRequestStatus?: 'requested' | 'verified' | 'expired';
  transactionRef?: string;
  status: OrderStatus;
  fulfillmentStage?: FulfillmentStage;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  gatewayVerified?: boolean;
  reviewedBy?: string;
  reviewReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CardRecord {
  id: string;
  patientId: string;
  ownerId: string;
  serialNumber: string;
  publicSlug: string;
  nfcUrl?: string;
  publicUrl?: string;
  templateId?: string;
  productionStatus: 'pending' | 'printed' | 'dispatched' | 'delivered' | 'replaced' | 'blocked';
  trackingNumber?: string;
  replacementReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ProductCardType =
  | 'nfc_qr_pvc'
  | 'metal_nfc'
  | 'family_pack'
  | 'digital_pass'
  | 'helmet_tag'
  | 'pet_tag'
  | 'patient_tag'
  | 'kids_tag'
  | 'find_owner_tag';

export interface ProductItem {
  id: string;
  name: string;
  tagline?: string;
  description?: string;
  price: number;
  currency: string;
  cardType: ProductCardType;
  category?: 'tag' | 'card' | 'plan';
  compatibleProfileCategories?: Array<ProfileCategory | 'all'>;
  isDefault?: boolean;
  legacyOnly?: boolean;
  fulfillmentType?: 'self_print' | 'dispatched';
  imageUrl?: string;
  backImageUrl?: string;
  badgeText?: string;
  features?: string[];
  showOnShop?: boolean;
  sortOrder?: number;
  active: boolean;
  updatedAt?: unknown;
}

export interface TemplateCustomTexts {
  brandTitle?: string;
  brandSup?: string;
  brandTagline?: string;
  sashLine1?: string;
  sashLine2?: string;
  bloodGroupLabel?: string;
  allergyLabel?: string;
  serialPrefix?: string;
  organDonorLabel?: string;
  emergencyLine1?: string;
  emergencyLine2?: string;
  scanLine1?: string;
  scanLine2?: string;
  tapOrScanText?: string;
  footerPromptText?: string;
  backHeaderTitle?: string;
  backNameLabel?: string;
  backBloodLabel?: string;
  backOrganDonorLabel?: string;
  backAllergiesTitle?: string;
  backConditionsTitle?: string;
  backMedsPrefix?: string;
  backEmergencyTitle?: string;
  backClinicalTitle?: string;
  backFooterRightText?: string;
}

export interface TemplateLayoutOptions {
  showBuiltInHeaderLogo?: boolean;
  showTopRightSash?: boolean;
  showEcgLine?: boolean;
  showFooterBar?: boolean;
  frontBackdropOpacity?: number;
  backBackdropOpacity?: number;
}

export interface TemplateFieldOffset {
  dx: number;
  dy: number;
}

export type FrontMovableFieldKey =
  | 'frontPhoto'
  | 'frontName'
  | 'frontBloodGroup'
  | 'frontAllergy'
  | 'frontSerial'
  | 'frontEmergencyBar'
  | 'frontQrBlock';

export type BackMovableFieldKey =
  | 'backName'
  | 'backBloodGroup'
  | 'backOrganDonor'
  | 'backAllergies'
  | 'backConditions'
  | 'backEmergencyBar'
  | 'backClinical';

export type TemplateFieldKey = FrontMovableFieldKey | BackMovableFieldKey;

export type TemplateFieldOffsets = Partial<Record<TemplateFieldKey, TemplateFieldOffset>>;

export const DEFAULT_TEMPLATE_CUSTOM_TEXTS: Required<TemplateCustomTexts> = {
  brandTitle: 'LIFORA',
  brandSup: 'TM',
  brandTagline: 'Tap or Scan to Access Medical Information',
  sashLine1: 'EMERGENCY',
  sashLine2: 'HEALTH ID',
  bloodGroupLabel: 'Blood Group:',
  allergyLabel: 'Allergy:',
  serialPrefix: 'ID:',
  organDonorLabel: 'ORGAN DONOR',
  emergencyLine1: 'EMERGENCY',
  emergencyLine2: 'CONTACT',
  scanLine1: 'SCAN FOR',
  scanLine2: 'MEDICAL INFORMATION',
  tapOrScanText: 'TAP OR SCAN',
  footerPromptText: 'Need a LIFORA Card? Get yours at:',
  backHeaderTitle: 'LIFORA™ SIGNATURE MEDICAL SUMMARY',
  backNameLabel: 'CARDHOLDER FULL NAME',
  backBloodLabel: 'BLOOD GROUP',
  backOrganDonorLabel: 'ORGAN DONOR',
  backAllergiesTitle: 'CRITICAL ALLERGIES',
  backConditionsTitle: 'CONDITIONS & MEDICATIONS',
  backMedsPrefix: 'Meds:',
  backEmergencyTitle: 'PRIMARY EMERGENCY CONTACT',
  backClinicalTitle: 'PHYSICIAN / HOSPITAL / AMBULANCE',
  backFooterRightText: 'TAP OR SCAN TO KNOW PATIENT MEDICAL DETAILS',
};

export const DEFAULT_TEMPLATE_LAYOUT_OPTIONS: Required<TemplateLayoutOptions> = {
  showBuiltInHeaderLogo: true,
  showTopRightSash: true,
  showEcgLine: true,
  showFooterBar: true,
  frontBackdropOpacity: 0.3,
  backBackdropOpacity: 0.92,
};

export interface CardTemplate {
  id: string;
  name: string;
  profileCategory?: ProfileCategory | 'all';
  linkedProductIds?: string[];
  qrPosition?: 'right' | 'left' | 'bottom';
  enabledFields?: string[];
  accentColor: string;
  secondaryColor: string;
  backgroundStyle?: string;
  frontImageUrl?: string;
  backImageUrl?: string;
  isCustomUpload?: boolean;
  showCaduceus?: boolean;
  showHexPattern?: boolean;
  showPlusPattern?: boolean;
  customTexts?: TemplateCustomTexts;
  layoutOptions?: TemplateLayoutOptions;
  fieldOffsets?: TemplateFieldOffsets;
  enabled?: boolean;
  isDefault: boolean;
  updatedAt?: unknown;
}

export interface CardFooterConfig {
  logoTagline?: string;
  websiteUrl: string;
  contactNumber: string;
  promoMessage: string;
  publicProfileFooterText?: string;
  footerVisible: boolean;
  websiteVisible: boolean;
  contactVisible: boolean;
  showNfcIcon?: boolean;
  showTapOrScanText?: boolean;
}

export interface WebsiteContentConfig {
  heroTitle: string;
  heroSubtitle: string;
  supportEmail: string;
  supportPhone: string;
  faqs: { q: string; a: string }[];
  termsText: string;
  privacyText: string;
  notificationTemplateApproval: string;
  notificationTemplateDispatch: string;
}

export interface BrandingConfig {
  brandName: string;
  tagline: string;
  logoUrl: string;
  primaryColor: string;
  accentColor: string;
}

export interface MandatoryFieldFlags {
  fullName: boolean;
  dateOfBirth: boolean;
  gender: boolean;
  bloodGroup: boolean;
  photoUrl: boolean;
  allergies: boolean;
  conditions: boolean;
  medications: boolean;
  medicalNotes: boolean;
  organDonor: boolean;
  emergencyContacts: boolean;
  doctorDetails: boolean;
  hospitalDetails: boolean;
  ambulanceNumber: boolean;
  address: boolean;
  aadhaarNumber: boolean;
  panNumber: boolean;
  healthInsurance: boolean;
}

export const FORM_MANDATORY_FIELD_LABELS: {
  key: keyof MandatoryFieldFlags;
  label: string;
}[] = [
  { key: 'fullName', label: 'Patient Full Name' },
  { key: 'bloodGroup', label: 'Blood Group' },
  { key: 'dateOfBirth', label: 'Date of Birth' },
  { key: 'gender', label: 'Gender' },
  { key: 'photoUrl', label: 'Patient Photo' },
  { key: 'allergies', label: 'Allergies' },
  { key: 'conditions', label: 'Medical Conditions' },
  { key: 'medications', label: 'Current Medications' },
  { key: 'medicalNotes', label: 'Clinical / Medical Notes' },
  { key: 'organDonor', label: 'Organ Donor Status' },
  { key: 'emergencyContacts', label: 'Emergency Contacts (Name & Phone)' },
  { key: 'doctorDetails', label: 'Primary Doctor Details' },
  { key: 'hospitalDetails', label: 'Preferred Hospital Details' },
  { key: 'ambulanceNumber', label: 'Preferred Ambulance Helpline' },
  { key: 'address', label: 'Residential / Dispatch Address' },
  { key: 'aadhaarNumber', label: 'Aadhaar Number / Card' },
  { key: 'panNumber', label: 'PAN Number / Card' },
  { key: 'healthInsurance', label: 'Health / Medical Insurance Details' },
];

export type CardEditableElementKey =
  | 'photo'
  | 'fullName'
  | 'bloodGroup'
  | 'allergies'
  | 'organDonor'
  | 'emergencyContact'
  | 'secondaryEmergencyContact'
  | 'dateOfBirthAndGender'
  | 'conditions'
  | 'medications'
  | 'clinicalDetails'
  | 'medicalNotesOrAddress'
  | 'cardHeaderAndBadges'
  | 'cardColors'
  | 'cardLayoutMove'
  | 'templateSelection';

export type CardEditableElementsPolicy = Record<CardEditableElementKey, boolean>;

export interface CardEditPolicyConfig {
  allowUserCardEditing: boolean;
  editableElements: CardEditableElementsPolicy;
}

export const CARD_EDITABLE_ELEMENT_LABELS: {
  key: CardEditableElementKey;
  label: string;
  group: 'Front Elements' | 'Back Elements' | 'Design & Layout';
}[] = [
  { key: 'photo', label: 'Card Photo (Upload / Crop)', group: 'Front Elements' },
  { key: 'fullName', label: 'Cardholder Full Name', group: 'Front Elements' },
  { key: 'bloodGroup', label: 'Blood Group', group: 'Front Elements' },
  { key: 'allergies', label: 'Allergies Summary', group: 'Front Elements' },
  { key: 'emergencyContact', label: 'Primary Emergency Contact', group: 'Front Elements' },
  { key: 'organDonor', label: 'Organ Donor Status', group: 'Front Elements' },
  { key: 'dateOfBirthAndGender', label: 'Date of Birth & Gender', group: 'Back Elements' },
  { key: 'conditions', label: 'Medical Conditions', group: 'Back Elements' },
  { key: 'medications', label: 'Current Medications', group: 'Back Elements' },
  { key: 'secondaryEmergencyContact', label: 'Secondary Emergency Contact', group: 'Back Elements' },
  { key: 'clinicalDetails', label: 'Doctor, Hospital & Ambulance', group: 'Back Elements' },
  { key: 'medicalNotesOrAddress', label: 'Medical Notes & Address', group: 'Back Elements' },
  { key: 'cardHeaderAndBadges', label: 'Card Header & Scan/Tap Labels', group: 'Design & Layout' },
  { key: 'cardColors', label: 'Card Accent & Secondary Colors', group: 'Design & Layout' },
  { key: 'cardLayoutMove', label: 'Reposition / Move Card Elements', group: 'Design & Layout' },
  { key: 'templateSelection', label: 'Switch Card Design Template', group: 'Design & Layout' },
];

export const DEFAULT_CARD_EDIT_POLICY: CardEditPolicyConfig = {
  allowUserCardEditing: true,
  editableElements: {
    photo: true,
    fullName: true,
    bloodGroup: true,
    allergies: true,
    organDonor: true,
    emergencyContact: true,
    secondaryEmergencyContact: true,
    dateOfBirthAndGender: true,
    conditions: true,
    medications: true,
    clinicalDetails: true,
    medicalNotesOrAddress: true,
    cardHeaderAndBadges: true,
    cardColors: true,
    cardLayoutMove: true,
    templateSelection: true,
  },
};

export type CategoryFieldInputType = 'text' | 'textarea' | 'date' | 'tel' | 'email' | 'select' | 'boolean';

export interface CategoryFieldDefinition {
  key: string;
  label: string;
  type: CategoryFieldInputType;
  required: boolean;
  visible: boolean;
  order: number;
  publicVisibleDefault: boolean;
  showOnCardDefault?: boolean;
  templateMapping?: string;
  section?: 'identity' | 'contact' | 'medical' | 'emergency' | 'extra';
  options?: string[];
}

export type CategoryFieldConfigs = Record<ProfileCategory, CategoryFieldDefinition[]>;

export const DEFAULT_CATEGORY_FIELD_CONFIGS: CategoryFieldConfigs = {
  adult: [
    { key: 'fullName', label: 'Full Name', type: 'text', required: true, visible: true, order: 1, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'dateOfBirth', label: 'Date of Birth', type: 'date', required: false, visible: true, order: 2, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'gender', label: 'Gender', type: 'select', required: false, visible: true, order: 3, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity', options: ['Male', 'Female', 'Non-Binary', 'Prefer Not to Say'] },
    { key: 'bloodGroup', label: 'Blood Group', type: 'select', required: true, visible: true, order: 4, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity', options: ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] },
    { key: 'mobileNumber', label: 'Mobile Number', type: 'tel', required: false, visible: true, order: 5, publicVisibleDefault: false, showOnCardDefault: false, section: 'contact' },
    { key: 'emailAddress', label: 'Email Address', type: 'email', required: false, visible: true, order: 6, publicVisibleDefault: false, showOnCardDefault: false, section: 'contact' },
    { key: 'address', label: 'Residential Address', type: 'text', required: false, visible: true, order: 7, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'allergies', label: 'Allergies', type: 'text', required: false, visible: true, order: 8, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'conditions', label: 'Existing Medical Conditions', type: 'text', required: false, visible: true, order: 9, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'medications', label: 'Current Medications', type: 'text', required: false, visible: true, order: 10, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'medicalNotes', label: 'Important Medical Info', type: 'textarea', required: false, visible: true, order: 11, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'emergencyContacts', label: 'Emergency Contacts', type: 'text', required: true, visible: true, order: 12, publicVisibleDefault: true, showOnCardDefault: true, section: 'emergency' },
    { key: 'aadhaarNumber', label: 'Aadhaar (Optional)', type: 'text', required: false, visible: true, order: 13, publicVisibleDefault: false, showOnCardDefault: false, section: 'extra' },
    { key: 'panNumber', label: 'PAN (Optional)', type: 'text', required: false, visible: true, order: 14, publicVisibleDefault: false, showOnCardDefault: false, section: 'extra' },
  ],
  kid: [
    { key: 'fullName', label: "Child's Full Name", type: 'text', required: true, visible: true, order: 1, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'dateOfBirth', label: 'Date of Birth', type: 'date', required: false, visible: true, order: 2, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'gender', label: 'Gender', type: 'select', required: false, visible: true, order: 3, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity', options: ['Male', 'Female', 'Prefer Not to Say'] },
    { key: 'bloodGroup', label: 'Blood Group', type: 'select', required: true, visible: true, order: 4, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity', options: ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] },
    { key: 'guardianName', label: 'Parent / Guardian Name', type: 'text', required: true, visible: true, order: 5, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'guardianPhone', label: 'Parent / Guardian Mobile', type: 'tel', required: true, visible: true, order: 6, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'guardianAltPhone', label: 'Alternate Contact Number', type: 'tel', required: false, visible: true, order: 7, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'guardianRelation', label: 'Relationship with Child', type: 'text', required: false, visible: true, order: 8, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'address', label: 'Address / City / PIN Code', type: 'text', required: false, visible: true, order: 9, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'allergies', label: 'Allergies', type: 'text', required: false, visible: true, order: 10, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'conditions', label: 'Existing Medical Conditions', type: 'text', required: false, visible: true, order: 11, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'medications', label: 'Current Medications', type: 'text', required: false, visible: true, order: 12, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'medicalNotes', label: 'Important Medical Notes', type: 'textarea', required: false, visible: true, order: 13, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
  ],
  pet: [
    { key: 'fullName', label: 'Pet Name', type: 'text', required: true, visible: true, order: 1, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'petType', label: 'Pet Type (Dog / Cat / Bird / Other)', type: 'select', required: true, visible: true, order: 2, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity', options: ['Dog', 'Cat', 'Bird', 'Rabbit', 'Other'] },
    { key: 'petBreed', label: 'Breed', type: 'text', required: false, visible: true, order: 3, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'dateOfBirth', label: 'Age / DOB', type: 'text', required: false, visible: true, order: 4, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'gender', label: 'Gender', type: 'select', required: false, visible: true, order: 5, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity', options: ['Male', 'Female', 'Unknown'] },
    { key: 'petColor', label: 'Colour / Markings', type: 'text', required: false, visible: true, order: 6, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'petMicrochipOrId', label: 'Identification / Microchip Details', type: 'text', required: false, visible: true, order: 7, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'ownerName', label: 'Owner Name', type: 'text', required: true, visible: true, order: 8, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'mobileNumber', label: 'Owner Mobile Number', type: 'tel', required: true, visible: true, order: 9, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'guardianAltPhone', label: 'Alternate Contact Number', type: 'tel', required: false, visible: true, order: 10, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'emailAddress', label: 'Owner Email (Optional)', type: 'email', required: false, visible: true, order: 11, publicVisibleDefault: false, showOnCardDefault: false, section: 'contact' },
    { key: 'address', label: 'Residential Address / City / PIN', type: 'text', required: false, visible: true, order: 12, publicVisibleDefault: true, showOnCardDefault: true, section: 'contact' },
    { key: 'allergies', label: 'Pet Allergies', type: 'text', required: false, visible: true, order: 13, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'conditions', label: 'Existing Medical Conditions', type: 'text', required: false, visible: true, order: 14, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'vaccinationDetails', label: 'Vaccination Details', type: 'text', required: false, visible: true, order: 15, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'vetName', label: 'Veterinary Doctor / Clinic', type: 'text', required: false, visible: true, order: 16, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'medications', label: 'Current Medications', type: 'text', required: false, visible: true, order: 17, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'medicalNotes', label: 'Additional Care Notes', type: 'textarea', required: false, visible: true, order: 18, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
  ],
  helmet: [
    { key: 'fullName', label: 'Owner / Rider Full Name', type: 'text', required: true, visible: true, order: 1, publicVisibleDefault: true, showOnCardDefault: true, section: 'identity' },
    { key: 'mobileNumber', label: 'Rider Mobile Number', type: 'tel', required: true, visible: true, order: 2, publicVisibleDefault: false, showOnCardDefault: false, section: 'contact' },
    { key: 'guardianAltPhone', label: 'Alternate Contact Number', type: 'tel', required: false, visible: true, order: 3, publicVisibleDefault: false, showOnCardDefault: false, section: 'contact' },
    { key: 'emailAddress', label: 'Email (Optional)', type: 'email', required: false, visible: true, order: 4, publicVisibleDefault: false, showOnCardDefault: false, section: 'contact' },
    { key: 'emergencyContacts', label: 'Emergency Contact (ICE)', type: 'text', required: true, visible: true, order: 5, publicVisibleDefault: true, showOnCardDefault: true, section: 'emergency' },
    { key: 'bloodGroup', label: 'Blood Group (Optional)', type: 'select', required: false, visible: true, order: 6, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical', options: ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'] },
    { key: 'conditions', label: 'Important Medical Conditions', type: 'text', required: false, visible: true, order: 7, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'allergies', label: 'Allergies', type: 'text', required: false, visible: true, order: 8, publicVisibleDefault: true, showOnCardDefault: true, section: 'medical' },
    { key: 'emergencyInstructions', label: 'Emergency Instructions', type: 'textarea', required: false, visible: true, order: 9, publicVisibleDefault: true, showOnCardDefault: true, section: 'emergency' },
    { key: 'address', label: 'Address / City / PIN (Optional)', type: 'text', required: false, visible: true, order: 10, publicVisibleDefault: true, showOnCardDefault: false, section: 'contact' },
    { key: 'helmetType', label: 'Helmet Type (Optional)', type: 'text', required: false, visible: true, order: 11, publicVisibleDefault: true, showOnCardDefault: false, section: 'extra' },
    { key: 'helmetBrand', label: 'Helmet Brand / Model (Optional)', type: 'text', required: false, visible: true, order: 12, publicVisibleDefault: true, showOnCardDefault: false, section: 'extra' },
    { key: 'helmetColor', label: 'Helmet Colour (Optional)', type: 'text', required: false, visible: true, order: 13, publicVisibleDefault: true, showOnCardDefault: false, section: 'extra' },
    { key: 'helmetSerialNumber', label: 'Helmet Serial / Plate ID (Optional)', type: 'text', required: false, visible: true, order: 14, publicVisibleDefault: true, showOnCardDefault: false, section: 'extra' },
  ],
};

export interface FormPoliciesConfig {
  mandatoryFields: MandatoryFieldFlags;
  publicMandatoryFields: {
    bloodGroup: boolean;
    allergies: boolean;
    emergencyContacts: boolean;
  };
  cardEditPolicy?: CardEditPolicyConfig;
  categoryFieldConfigs?: CategoryFieldConfigs;
}

export interface GlobalSystemConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  allowNewRegistrations: boolean;
  requireMfaForAdmins: boolean;
  offlinePaymentsEnabled: boolean;
  onlinePaymentsEnabled: boolean;
  auditRetentionDays: number;
  enabledModules: {
    nfcTap: boolean;
    multilingualPublic: boolean;
    cardProductionStudio: boolean;
    replacementRequests: boolean;
  };
}

export interface PaymentMethodsConfig {
  razorpayEnabled: boolean;
  razorpayKeyId: string;
  razorpayKeySecretSet: boolean;
  cashfreeEnabled: boolean;
  cashfreeAppId: string;
  cashfreeSecretSet: boolean;
  cashfreeEnvironment: 'sandbox' | 'production';
  googlePayEnabled: boolean;
  googlePayUpiId: string;
  upiIdEnabled: boolean;
  merchantUpiName: string;
}

export interface SupportTicketMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderEmail?: string;
  senderRole: UserRole;
  text: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  patientId?: string;
  type: 'replacement_card' | 'profile_help' | 'billing' | 'general';
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  adminNotes?: string;
  messages?: SupportTicketMessage[];
  closedAt?: string;
  resolvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorEmail?: string;
  actorRole: UserRole;
  action: string;
  category?: string;
  resourceId: string;
  previousValue?: string;
  updatedValue?: string;
  reason?: string;
  createdAt?: unknown;
}

export interface SecurityEventEntry {
  id: string;
  actorId: string;
  actorEmail?: string;
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  detail: string;
  createdAt?: unknown;
}

export const MAX_MEDICAL_FILE_BYTES = 5 * 1024 * 1024; // 5 MB strict limit

export type MedicalFolderCategory =
  | 'prescriptions'
  | 'lab_tests'
  | 'xrays'
  | 'discharge_summaries'
  | 'vaccinations'
  | 'health_insurance'
  | 'general';

export type MedicalFileCategory =
  | 'prescription'
  | 'record'
  | 'lab_test'
  | 'xray'
  | 'vaccination'
  | 'health_insurance'
  | 'other';

export const MEDICAL_FOLDER_CATEGORIES: { value: MedicalFolderCategory; label: string }[] = [
  { value: 'prescriptions', label: 'Prescriptions' },
  { value: 'lab_tests', label: 'Lab Tests & Diagnostics' },
  { value: 'xrays', label: 'X-Rays, CT & MRI Scans' },
  { value: 'discharge_summaries', label: 'Hospital Records & Discharge' },
  { value: 'vaccinations', label: 'Vaccination Certificates' },
  { value: 'health_insurance', label: 'Health Insurance' },
  { value: 'general', label: 'General Medical History' },
];

export const MEDICAL_FILE_CATEGORIES: { value: MedicalFileCategory; label: string }[] = [
  { value: 'prescription', label: 'Prescription' },
  { value: 'record', label: 'Medical Record' },
  { value: 'lab_test', label: 'Lab Test / Report' },
  { value: 'xray', label: 'X-Ray / Imaging' },
  { value: 'vaccination', label: 'Vaccination' },
  { value: 'health_insurance', label: 'Health Insurance Policy' },
  { value: 'other', label: 'Other Document' },
];

export interface MedicalFolder {
  id: string;
  ownerId: string;
  patientId: string;
  name: string;
  category: MedicalFolderCategory;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MedicalFile {
  id: string;
  ownerId: string;
  patientId: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  category: MedicalFileCategory;
  recordDate?: string;
  notes?: string;
  storagePath: string;
  downloadUrl?: string;
  storageBackend: 'firebase_storage' | 'server_vault';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const DEFAULT_CARD_FOOTER: CardFooterConfig = {
  logoTagline: 'Tap or Scan to Access Medical Information',
  websiteUrl: 'https://lifora-care.in',
  contactNumber: '',
  promoMessage: 'SCAN QR CODE OR TAP ON PHONE / NFC READER FOR PATIENT RECORD',
  publicProfileFooterText: 'Need a LIFORA Card? Get yours at:',
  footerVisible: true,
  websiteVisible: true,
  contactVisible: false,
  showNfcIcon: true,
  showTapOrScanText: true,
};

export const DEFAULT_BRANDING: BrandingConfig = {
  brandName: 'LIFORA',
  tagline: 'Tap or Scan to Access Medical Information',
  logoUrl: '/assets/aistudio/lifora-logo-tight.png',
  primaryColor: '#11126B',
  accentColor: '#354BFF',
};

export const DEFAULT_WEBSITE_CONTENT: WebsiteContentConfig = {
  heroTitle: 'Instant emergency medical identity, one tap away.',
  heroSubtitle: 'LIFORA equips patients with encrypted NFC and QR Health ID cards so paramedics, doctors, and hospitals can access critical medical records in seconds.',
  supportEmail: 'contact@lifora-care.in',
  supportPhone: '',
  faqs: [
    { q: 'How do first responders open a LIFORA Health ID?', a: 'Any smartphone can tap the NFC card or scan the printed QR code to view authorized emergency medical details immediately without installing an app.' },
    { q: 'Who can edit my medical information?', a: 'Only the verified account owner and authorized LIFORA patient support administrators can update medical records.' },
    { q: 'What happens if a card is lost or stolen?', a: 'You can request a replacement and administrators can immediately revoke the compromised card credential and issue a new serial.' },
  ],
  termsText: 'LIFORA Health ID provides emergency medical summary cards and digital profile hosting. Always consult licensed physicians for clinical decisions.',
  privacyText: 'Patient medical records are isolated in private Firestore documents. Public emergency cards expose only fields explicitly authorized by policy.',
  notificationTemplateApproval: 'Your LIFORA Health ID payment has been approved and your card is now queued for production.',
  notificationTemplateDispatch: 'Your LIFORA Health ID card has been dispatched. Track your shipment inside your LIFORA dashboard.',
};

export const DEFAULT_FORM_POLICIES: FormPoliciesConfig = {
  mandatoryFields: {
    fullName: true,
    dateOfBirth: true,
    gender: false,
    bloodGroup: true,
    photoUrl: false,
    allergies: true,
    conditions: false,
    medications: false,
    medicalNotes: false,
    organDonor: false,
    emergencyContacts: true,
    doctorDetails: false,
    hospitalDetails: false,
    ambulanceNumber: false,
    address: false,
    aadhaarNumber: false,
    panNumber: false,
    healthInsurance: false,
  },
  publicMandatoryFields: {
    bloodGroup: true,
    allergies: true,
    emergencyContacts: true,
  },
  cardEditPolicy: DEFAULT_CARD_EDIT_POLICY,
  categoryFieldConfigs: DEFAULT_CATEGORY_FIELD_CONFIGS,
};

export const DEFAULT_GLOBAL_CONFIG: GlobalSystemConfig = {
  maintenanceMode: false,
  maintenanceMessage: 'LIFORA is undergoing scheduled platform maintenance. Emergency public QR/NFC profiles remain online.',
  allowNewRegistrations: true,
  requireMfaForAdmins: true,
  offlinePaymentsEnabled: true,
  onlinePaymentsEnabled: true,
  auditRetentionDays: 365,
  enabledModules: {
    nfcTap: true,
    multilingualPublic: true,
    cardProductionStudio: true,
    replacementRequests: true,
  },
};

export const DEFAULT_PAYMENT_CONFIG: PaymentMethodsConfig = {
  razorpayEnabled: true,
  razorpayKeyId: '',
  razorpayKeySecretSet: false,
  cashfreeEnabled: false,
  cashfreeAppId: '',
  cashfreeSecretSet: false,
  cashfreeEnvironment: 'sandbox',
  googlePayEnabled: true,
  googlePayUpiId: '',
  upiIdEnabled: true,
  merchantUpiName: 'LIFORA Health',
};

export const DEFAULT_PRODUCTS: ProductItem[] = [
  {
    id: 'prod_nfc_pvc',
    name: 'LIFORA Smart Health ID (PVC + NFC + QR)',
    tagline: 'Waterproof ISO CR80 Medical Identity Card',
    description:
      'Waterproof CR80 medical card with dual NFC chip and high-contrast QR code, professionally printed & dispatched to your registered address.',
    price: 499,
    currency: 'INR',
    cardType: 'nfc_qr_pvc',
    category: 'card',
    compatibleProfileCategories: ['adult'],
    isDefault: true,
    fulfillmentType: 'dispatched',
    badgeText: 'Default · Adult Health ID',
    features: [
      'Dual NFC + QR Access',
      'Printed & Dispatched to Registered Address',
      'Free Lifetime Medical Profile Updates',
    ],
    showOnShop: true,
    sortOrder: 1,
    active: true,
  },
  {
    id: 'prod_helmet_tag',
    name: 'LIFORA Helmet Tag',
    tagline: 'Rider & Cycling Emergency QR + NFC Decal',
    description:
      'High-visibility 3M weatherproof smart QR + NFC tag engineered for motorcycle and cycling helmets. First responders scan or tap without unlocking your phone to see blood group, allergies, and ICE contacts.',
    price: 399,
    currency: 'INR',
    cardType: 'helmet_tag',
    category: 'tag',
    compatibleProfileCategories: ['helmet'],
    isDefault: true,
    fulfillmentType: 'dispatched',
    badgeText: 'Default · Helmet Safety',
    features: [
      '3M Weatherproof UV & Rain Resistant Sticker + NFC',
      'Instant Golden-Hour Blood Group & Allergy Lookup',
      '1-Tap Calling to Emergency Contacts on lifora-care.in',
      'Pack of 2 Matching Helmet Side + Rear Tags',
    ],
    showOnShop: true,
    sortOrder: 2,
    active: true,
  },
  {
    id: 'prod_pet_tag',
    name: 'LIFORA Pet Tag',
    tagline: 'Smart Collar QR + NFC Pet Recovery Tag',
    description:
      'Featherweight anodized & epoxy-sealed collar tag for dogs and cats. Anyone finding your pet scans the QR or taps NFC to view owner phone numbers, vaccination alerts, and vet notes instantly.',
    price: 449,
    currency: 'INR',
    cardType: 'pet_tag',
    category: 'tag',
    compatibleProfileCategories: ['pet'],
    isDefault: true,
    fulfillmentType: 'dispatched',
    badgeText: 'Default · Pet Recovery',
    features: [
      'Waterproof & Chew-Resistant Steel Ring Tag',
      'Instant Owner Call & WhatsApp Recovery Link',
      'Dietary, Medication & Veterinarian Alerts',
      'Zero App Required for Finders to Scan',
    ],
    showOnShop: true,
    sortOrder: 3,
    active: true,
  },
  {
    id: 'prod_kids_tag',
    name: 'LIFORA Kids Health ID Tag',
    tagline: 'School Bag, Excursion & Child Safety Tag',
    description:
      'Clip-on smart safety tag for school backpacks, sports kits, and field trips. Connects trusted adults or school staff immediately with parents while keeping home privacy fully controlled by parents.',
    price: 399,
    currency: 'INR',
    cardType: 'kids_tag',
    category: 'tag',
    compatibleProfileCategories: ['kid'],
    isDefault: true,
    fulfillmentType: 'dispatched',
    badgeText: 'Default · Child Safety',
    features: [
      'Child-Safe Rounded Silicone Sleeve & Lanyard Loop',
      'Parent & Guardian Multi-Contact Emergency Directory',
      'Food & Peanut Allergy Red-Flag Alerts',
      'Privacy Toggle Controlled from Parent Dashboard',
    ],
    showOnShop: true,
    sortOrder: 4,
    active: true,
  },
  {
    id: 'prod_self_print_499',
    name: 'LIFORA Self-Print Health ID (Print At Your Own)',
    tagline: 'Instant Digital CR80 Print-Ready Pack',
    description:
      'Download high-resolution CR80 card artwork & print at home or any local print shop. Instant public profile & Medical Vault activation.',
    price: 499,
    currency: 'INR',
    cardType: 'digital_pass',
    category: 'plan',
    compatibleProfileCategories: ['adult', 'kid'],
    isDefault: false,
    fulfillmentType: 'self_print',
    badgeText: 'Self-Print',
    features: [
      'Self-Print CR80 PDF & PNG',
      'Active Public Emergency QR Link',
      'Unlimited Profile Updates',
    ],
    showOnShop: true,
    sortOrder: 5,
    active: true,
  },
  {
    id: 'prod_metal_nfc',
    name: 'LIFORA Executive Metal Health ID',
    tagline: 'Precision Brushed Steel NFC + QR Card',
    description:
      'Laser-etched brushed steel NFC & QR medical credential built for extreme durability and dispatched to your registered address.',
    price: 1299,
    currency: 'INR',
    cardType: 'metal_nfc',
    category: 'card',
    compatibleProfileCategories: ['adult'],
    isDefault: false,
    fulfillmentType: 'dispatched',
    badgeText: 'Executive Metal',
    features: [
      'Anodized Steel Core',
      'Priority Printing & Dispatch',
      '24/7 Instant Credential Revocation',
    ],
    showOnShop: true,
    sortOrder: 6,
    active: true,
  },
  {
    id: 'prod_family_pack',
    name: 'LIFORA Family Care Pack (4 Cards)',
    tagline: 'Complete Family Protection Bundle',
    description:
      'Four linked smart Health ID cards for parents, children, and senior dependents, printed and dispatched to your registered address.',
    price: 1699,
    currency: 'INR',
    cardType: 'family_pack',
    category: 'card',
    compatibleProfileCategories: ['adult', 'kid'],
    isDefault: false,
    fulfillmentType: 'dispatched',
    badgeText: '4-Card Bundle',
    features: [
      '4 Independent Patient Profiles',
      'Printed & Dispatched to Registered Address',
      'Priority Customer Support',
    ],
    showOnShop: true,
    sortOrder: 7,
    active: true,
  },
  {
    id: 'prod_trial_3day',
    name: 'LIFORA 3-Day Trial Plan',
    tagline: 'Free 72-Hour Digital Emergency Profile',
    description:
      '3-day trial Health ID activation (QR + Public Emergency Profile). Valid for 3 days only.',
    price: 0,
    currency: 'INR',
    cardType: 'digital_pass',
    category: 'plan',
    compatibleProfileCategories: ['all'],
    isDefault: false,
    fulfillmentType: 'self_print',
    badgeText: '3-Day Free Trial',
    features: [
      '3-Day Full Public Profile',
      'QR Card Preview',
      'Auto-Expires After 3 Days',
    ],
    showOnShop: true,
    sortOrder: 8,
    active: true,
  },
  {
    id: 'prod_patient_tag',
    name: 'LIFORA Patient Tag',
    tagline: 'Senior, Alzheimer’s & Chronic Care Smart Tag',
    description:
      'Legacy senior and chronic care smart tag record preserved for existing orders.',
    price: 499,
    currency: 'INR',
    cardType: 'patient_tag',
    category: 'tag',
    compatibleProfileCategories: ['adult'],
    legacyOnly: true,
    fulfillmentType: 'dispatched',
    badgeText: 'Clinical Care (Legacy)',
    features: [
      'High-Contrast Medical Emblem + Dual QR & NFC',
      'Displays Conditions, Daily Meds & Doctor Info',
      'Links Directly to Family Caregiver Numbers',
    ],
    showOnShop: false,
    sortOrder: 90,
    active: false,
  },
  {
    id: 'prod_find_owner_tag',
    name: 'LIFORA Find My Owner Tag (Legacy)',
    tagline: 'Legacy Recovery Tag Record',
    description:
      'Legacy tag product retained solely for backwards compatibility with existing historical orders.',
    price: 349,
    currency: 'INR',
    cardType: 'find_owner_tag',
    category: 'tag',
    compatibleProfileCategories: [],
    legacyOnly: true,
    fulfillmentType: 'dispatched',
    badgeText: 'Legacy Record',
    features: ['Legacy compatibility record'],
    showOnShop: false,
    sortOrder: 99,
    active: false,
  },
];

export const TRIAL_DURATION_DAYS = 3;

export function formatPaymentMethodLabel(method?: string): string {
  switch (method) {
    case 'razorpay':
      return 'Razorpay';
    case 'cashfree':
      return 'Cashfree';
    case 'google_pay':
      return 'Google Pay';
    case 'upi_id':
      return 'UPI ID Request';
    case 'offline_upi':
      return 'UPI (Legacy)';
    case 'bank_transfer':
      return 'Bank Transfer (Legacy)';
    case 'online':
      return 'Online Gateway (Legacy)';
    case 'complimentary':
      return 'Complimentary';
    case 'trial':
      return '3-Day Trial';
    default:
      return method || '—';
  }
}

export function isValidUpiId(raw: string): boolean {
  return /^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z0-9]{2,}$/.test(raw.trim());
}

export function isTrialProductOrOrder(
  productName?: string,
  productId?: string,
  paymentMethod?: string
): boolean {
  if (paymentMethod === 'trial') return true;
  const n = (productName || '').toLowerCase();
  const id = (productId || '').toLowerCase();
  return n.includes('trial') || id.includes('trial');
}

export function parseExpiryMs(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Date-only format YYYY-MM-DD expires at end of that day UTC
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T23:59:59.999Z`);
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

export function getEffectivePlanExpiry(
  patient?: PatientProfile | null,
  ordersForPatient: OrderRecord[] = [],
  userProfile?: UserProfile | null
): string | null {
  if (!patient) return null;
  const approvedPaid = ordersForPatient.some(
    (o) => isPaidOrderStatus(o.status) && !isTrialProductOrOrder(o.productName, o.productId, o.paymentMethod)
  );
  if (patient.planType === 'paid' || patient.planType === 'complimentary' || approvedPaid) {
    return null;
  }
  if (patient.planType === 'trial' && patient.planExpiresAt) {
    return patient.planExpiresAt;
  }
  if (userProfile?.accessType === 'trial' && userProfile.trialEndsAt) {
    return userProfile.trialEndsAt;
  }
  return null;
}

export function isPatientTrialExpired(
  patient?: PatientProfile | null,
  ordersForPatient: OrderRecord[] = [],
  userProfile?: UserProfile | null
): boolean {
  const expiry = getEffectivePlanExpiry(patient, ordersForPatient, userProfile);
  const ms = parseExpiryMs(expiry);
  return ms !== null && Date.now() >= ms;
}

export function isPatientPlanActive(
  patient?: PatientProfile | null,
  ordersForPatient: OrderRecord[] = [],
  userProfile?: UserProfile | null
): boolean {
  if (!patient) return false;
  if (patient.cardStatus === 'blocked' || patient.cardStatus === 'deactivated' || patient.cardStatus === 'replaced') {
    return false;
  }
  if (userProfile?.accessType === 'complimentary' || patient.adminApprovedActive) {
    return true;
  }
  if (isPatientTrialExpired(patient, ordersForPatient, userProfile)) {
    return false;
  }
  if (ordersForPatient.some((o) => isPaidOrderStatus(o.status))) {
    return true;
  }
  if (patient.cardStatus !== 'pending_payment') {
    return true;
  }
  return false;
}

export function getTrialRemainingLabel(
  patient?: PatientProfile | null,
  ordersForPatient: OrderRecord[] = [],
  userProfile?: UserProfile | null
): string | null {
  const expiry = getEffectivePlanExpiry(patient, ordersForPatient, userProfile);
  const ms = parseExpiryMs(expiry);
  if (ms === null) return null;
  const diff = ms - Date.now();
  if (diff <= 0) return '3-day trial expired';
  const hours = Math.ceil(diff / (60 * 60 * 1000));
  if (hours <= 24) return `${hours}h left in 3-day trial`;
  const days = Math.ceil(hours / 24);
  return `${days} day(s) left in 3-day trial`;
}

export const DEFAULT_CARD_TEMPLATE_ID = 'tpl_lifora_signature';

export const LEGACY_BUILT_IN_TEMPLATE_IDS = new Set([
  'tpl_clinical_emerald',
  'tpl_lifora_navy',
  'tpl_vivid_cyan',
  'tpl_emergency_crimson',
  'tpl_navy_minimal',
  'tpl_crimson_response',
  'tpl_obsidian_elite',
]);

export const DEFAULT_CARD_TEMPLATES: CardTemplate[] = [
  {
    id: 'tpl_lifora_signature',
    name: 'LIFORA Smart Health ID (Adult Signature)',
    profileCategory: 'adult',
    linkedProductIds: ['prod_nfc_pvc', 'prod_self_print_499', 'prod_metal_nfc', 'prod_family_pack'],
    qrPosition: 'right',
    accentColor: '#354BFF',
    secondaryColor: '#0C236B',
    backgroundStyle: 'signature_emergency',
    showCaduceus: true,
    showHexPattern: true,
    showPlusPattern: true,
    enabled: true,
    isDefault: true,
  },
  {
    id: 'tpl_lifora_kids',
    name: 'LIFORA Kids Health ID (Child Safety)',
    profileCategory: 'kid',
    linkedProductIds: ['prod_kids_tag', 'prod_self_print_499'],
    qrPosition: 'right',
    accentColor: '#0284C7',
    secondaryColor: '#1E3A8A',
    backgroundStyle: 'kids_safety',
    showCaduceus: false,
    showHexPattern: true,
    showPlusPattern: true,
    customTexts: {
      sashLine1: 'KIDS SAFETY',
      sashLine2: 'HEALTH ID',
      scanLine1: 'SCAN TO CONTACT',
      scanLine2: 'PARENT / GUARDIAN',
      backHeaderTitle: 'LIFORA™ KIDS SAFETY & MEDICAL SUMMARY',
      backNameLabel: 'CHILD FULL NAME',
      backEmergencyTitle: 'PARENT / GUARDIAN EMERGENCY CONTACT',
    },
    enabled: true,
    isDefault: true,
  },
  {
    id: 'tpl_lifora_pet',
    name: 'LIFORA Pet Tag (Collar & Recovery)',
    profileCategory: 'pet',
    linkedProductIds: ['prod_pet_tag'],
    qrPosition: 'right',
    accentColor: '#059669',
    secondaryColor: '#064E3B',
    backgroundStyle: 'pet_tag',
    showCaduceus: false,
    showHexPattern: false,
    showPlusPattern: false,
    customTexts: {
      sashLine1: 'PET RECOVERY',
      sashLine2: 'SCAN IF FOUND',
      scanLine1: 'SCAN IF PET FOUND',
      scanLine2: 'CALL OWNER IMMEDIATELY',
      backHeaderTitle: 'LIFORA™ PET CARE & RECOVERY SUMMARY',
      backNameLabel: 'PET NAME & BREED',
      backEmergencyTitle: 'PET OWNER CONTACT',
    },
    enabled: true,
    isDefault: true,
  },
  {
    id: 'tpl_lifora_helmet',
    name: 'LIFORA Helmet Sticker / Tag (Rider ICE)',
    profileCategory: 'helmet',
    linkedProductIds: ['prod_helmet_tag'],
    qrPosition: 'right',
    accentColor: '#EA580C',
    secondaryColor: '#111827',
    backgroundStyle: 'helmet_sticker',
    showCaduceus: false,
    showHexPattern: false,
    showPlusPattern: true,
    customTexts: {
      sashLine1: 'HELMET ICE',
      sashLine2: 'RIDER SAFETY',
      scanLine1: 'SCAN IN EMERGENCY',
      scanLine2: 'VIEW RIDER ICE & BLOOD',
      backHeaderTitle: 'LIFORA™ HELMET RIDER EMERGENCY DECAL',
      backNameLabel: 'RIDER / OWNER NAME',
      backEmergencyTitle: 'PRIMARY RIDER EMERGENCY CONTACT (ICE)',
    },
    enabled: true,
    isDefault: true,
  },
];

export type SupportedLanguage = 'en' | 'hi' | 'mr' | 'es' | 'ar';

export const DEFAULT_TRANSLATIONS: Record<SupportedLanguage, Record<string, string>> = {
  en: {
    emergencyRecord: 'Emergency Medical Record',
    bloodGroup: 'Blood Group',
    dateOfBirth: 'Date Of Birth',
    gender: 'Gender',
    address: 'Residential Address',
    allergies: 'Allergies',
    conditions: 'Medical Conditions',
    medications: 'Current Medications',
    emergencyContacts: 'Emergency Contacts',
    primaryDoctor: 'Primary Physician',
    preferredHospital: 'Preferred Hospital',
    ambulance: 'Ambulance Service',
    organDonor: 'Registered Organ Donor',
    medicalNotes: 'Clinical Notes',
    cardSerial: 'Card Serial',
    verifiedActive: 'Active Verified Credential',
    revokedTitle: 'Credential Inactive or Revoked',
    revokedDesc: 'This LIFORA Health ID card has been deactivated, blocked, or set to private by the owner or administrator.',
    noneReported: 'None reported',
    governmentIds: 'Government IDs',
    aadhaarCard: 'Aadhaar Card',
    panCard: 'PAN Card',
    healthInsurance: 'Health / Medical Insurance',
    sharedDocuments: 'Shared Medical Vault Documents',
    insuranceCompany: 'Insurance Company',
    memberId: 'Customer / Member ID',
    policyNumber: 'Policy Number',
    expiryDate: 'Expiry Date',
    agentContact: 'Agent Contact',
    openDocument: 'View Document',
  },
  hi: {
    emergencyRecord: 'आपातकालीन चिकित्सा रिकॉर्ड',
    bloodGroup: 'रक्त समूह',
    dateOfBirth: 'जन्म तिथि',
    gender: 'लिंग',
    address: 'पता',
    allergies: 'एलर्जी',
    conditions: 'चिकित्सा स्थितियाँ',
    medications: 'वर्तमान दवाएं',
    emergencyContacts: 'आपातकालीन संपर्क',
    primaryDoctor: 'प्राथमिक चिकित्सक',
    preferredHospital: 'पसंदीदा अस्पताल',
    ambulance: 'एम्बुलेंस सेवा',
    organDonor: 'पंजीकृत अंग दाता',
    medicalNotes: 'चिकित्सा नोट्स',
    cardSerial: 'कार्ड क्रमांक',
    verifiedActive: 'सक्रिय सत्यापित कार्ड',
    revokedTitle: 'कार्ड निष्क्रिय या रद्द',
    revokedDesc: 'यह LIFORA हेल्थ आईडी कार्ड निष्क्रिय या ब्लॉक कर दिया गया है।',
    noneReported: 'कोई जानकारी नहीं',
    governmentIds: 'सरकारी पहचान पत्र',
    aadhaarCard: 'आधार कार्ड',
    panCard: 'पैन कार्ड',
    healthInsurance: 'स्वास्थ्य / चिकित्सा बीमा',
    sharedDocuments: 'साझा मेडिकल वॉल्ट दस्तावेज़',
    insuranceCompany: 'बीमा कंपनी',
    memberId: 'ग्राहक / सदस्य आईडी',
    policyNumber: 'पॉलिसी नंबर',
    expiryDate: 'समाप्ति तिथि',
    agentContact: 'एजेंट संपर्क',
    openDocument: 'दस्तावेज़ देखें',
  },
  mr: {
    emergencyRecord: 'आपत्कालीन वैद्यकीय नोंद',
    bloodGroup: 'रक्तगट',
    dateOfBirth: 'जन्मतारीख',
    gender: 'लिंग',
    address: 'पत्ता',
    allergies: 'ॲलर्जी',
    conditions: 'वैद्यकीय स्थिती',
    medications: 'सध्याची औषधे',
    emergencyContacts: 'आपत्कालीन संपर्क',
    primaryDoctor: 'प्रमुख डॉक्टर',
    preferredHospital: 'प्राधान्य रुग्णालय',
    ambulance: 'रुग्णवाहिका सेवा',
    organDonor: 'नोंदणीकृत अवयव दाता',
    medicalNotes: 'वैद्यकीय टिपा',
    cardSerial: 'कार्ड क्रमांक',
    verifiedActive: 'सक्रिय प्रमाणित ओळखपत्र',
    revokedTitle: 'ओळखपत्र निष्क्रिय किंवा रद्द',
    revokedDesc: 'हे LIFORA हेल्थ आयडी कार्ड तात्पुरते बंद किंवा ब्लॉक केले आहे.',
    noneReported: 'कोणतीही नोंद नाही',
    governmentIds: 'शासकीय ओळखपत्रे',
    aadhaarCard: 'आधार कार्ड',
    panCard: 'पॅन कार्ड',
    healthInsurance: 'आरोग्य / वैद्यकीय विमा',
    sharedDocuments: 'सामायिक वैद्यकीय कागदपत्रे',
    insuranceCompany: 'विमा कंपनी',
    memberId: 'ग्राहक / सदस्य आयडी',
    policyNumber: 'पॉलिसी क्रमांक',
    expiryDate: 'मुदत समाप्ती तारीख',
    agentContact: 'एजंट संपर्क',
    openDocument: 'दस्तऐवज पहा',
  },
  es: {
    emergencyRecord: 'Registro Médico de Emergencia',
    bloodGroup: 'Grupo Sanguíneo',
    dateOfBirth: 'Fecha de Nacimiento',
    gender: 'Género',
    address: 'Dirección',
    allergies: 'Alergias',
    conditions: 'Condiciones Médicas',
    medications: 'Medicamentos Actuales',
    emergencyContacts: 'Contactos de Emergencia',
    primaryDoctor: 'Médico de Cabecera',
    preferredHospital: 'Hospital Preferido',
    ambulance: 'Servicio de Ambulancia',
    organDonor: 'Donante de Órganos Registrado',
    medicalNotes: 'Notas Clínicas',
    cardSerial: 'Serie de Tarjeta',
    verifiedActive: 'Credencial Activa Verificada',
    revokedTitle: 'Credencial Inactiva o Revocada',
    revokedDesc: 'Esta tarjeta LIFORA Health ID ha sido desactivada o bloqueada.',
    noneReported: 'Ninguno reportado',
    governmentIds: 'Documentos Oficiales',
    aadhaarCard: 'Tarjeta Aadhaar',
    panCard: 'Tarjeta PAN',
    healthInsurance: 'Seguro Médico',
    sharedDocuments: 'Documentos Médicos Compartidos',
    insuranceCompany: 'Aseguradora',
    memberId: 'ID de Miembro',
    policyNumber: 'Número de Póliza',
    expiryDate: 'Fecha de Vencimiento',
    agentContact: 'Contacto del Agente',
    openDocument: 'Ver Documento',
  },
  ar: {
    emergencyRecord: 'السجل الطبي الطارئ',
    bloodGroup: 'فصيلة الدم',
    dateOfBirth: 'تاريخ الميلاد',
    gender: 'الجنس',
    address: 'العنوان',
    allergies: 'الحساسية',
    conditions: 'الحالات الطبية',
    medications: 'الأدوية الحالية',
    emergencyContacts: 'جهات اتصال الطوارئ',
    primaryDoctor: 'الطبيب المعالج',
    preferredHospital: 'المستشفى المفضل',
    ambulance: 'خدمة الإسعاف',
    organDonor: 'متبرع بالأعضاء مسجل',
    medicalNotes: 'ملاحظات سريرية',
    cardSerial: 'الرقم التسلسلي للبطاقة',
    verifiedActive: 'بطاقة نشطة ومعتمدة',
    revokedTitle: 'البطاقة غير نشطة أو ملغاة',
    revokedDesc: 'تم تعطيل أو حظر بطاقة LIFORA الصحية هذه.',
    noneReported: 'لا يوجد',
    governmentIds: 'الهويات الحكومية',
    aadhaarCard: 'بطاقة أدهار',
    panCard: 'بطاقة بان',
    healthInsurance: 'التأمين الصحي / الطبي',
    sharedDocuments: 'المستندات الطبية المشتركة',
    insuranceCompany: 'شركة التأمين',
    memberId: 'رقم العضوية',
    policyNumber: 'رقم البوليصة',
    expiryDate: 'تاريخ الانتهاء',
    agentContact: 'جهة اتصال الوكيل',
    openDocument: 'عرض المستند',
  },
};
