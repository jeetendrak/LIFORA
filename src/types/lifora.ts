export type UserRole = 'customer' | 'admin' | 'super_admin';

export type AccountStatus = 'active' | 'inactive' | 'suspended' | 'deleted';

export type AccessType = 'standard' | 'complimentary' | 'trial';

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
  { key: 'publicProfileManagement', label: 'Public Profile Management', description: 'Control public profile visibility policies, mandatory fields, and active status.', tier: 'operational' },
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

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  role: UserRole;
  status: AccountStatus;
  accessType: AccessType;
  trialEndsAt?: string;
  mfaEnabled?: boolean;
  preferredLanguage?: string;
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

export interface PatientVisibilitySettings {
  showPhoto: boolean;
  showDateOfBirth: boolean;
  showGender: boolean;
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
  showPan: boolean;
}

export type ForcedFieldPolicy = 'auto' | 'force_on' | 'force_off';

export type AdminForcedVisibility = Record<keyof PatientVisibilitySettings, ForcedFieldPolicy>;

export const DEFAULT_VISIBILITY_SETTINGS: PatientVisibilitySettings = {
  showPhoto: true,
  showDateOfBirth: true,
  showGender: true,
  showAddress: true,
  showAllergies: true,
  showConditions: true,
  showMedications: true,
  showMedicalNotes: true,
  showOrganDonor: true,
  showEmergencyContacts: true,
  showDoctor: true,
  showHospital: true,
  showAmbulance: true,
  showAadhaar: false,
  showPan: false,
};

export const DEFAULT_FORCED_VISIBILITY: AdminForcedVisibility = {
  showPhoto: 'auto',
  showDateOfBirth: 'auto',
  showGender: 'auto',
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
  showPan: 'auto',
};

export const VISIBILITY_FIELD_LABELS: Record<keyof PatientVisibilitySettings, string> = {
  showPhoto: 'Photo',
  showDateOfBirth: 'Date Of Birth',
  showGender: 'Gender',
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
  showAadhaar: 'Aadhaar Card (Last 4 Digits)',
  showPan: 'PAN Card (Last 5 Digits)',
};

export interface PatientProfile {
  id: string;
  ownerId: string;
  publicSlug: string;
  cardSerial: string;
  fullName: string;
  dateOfBirth?: string;
  gender?: string;
  bloodGroup: string;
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
  aadhaarNumber?: string;
  panNumber?: string;
  publicVisible: boolean;
  cardStatus: CardStatus;
  templateId?: string;
  visibilitySettings?: PatientVisibilitySettings;
  adminForcedVisibility?: AdminForcedVisibility;
  planType?: 'paid' | 'trial' | 'complimentary';
  planExpiresAt?: string;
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
  fullName?: string;
  dateOfBirth?: string;
  gender?: string;
  bloodGroup?: string;
  cardSerial?: string;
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
  maskedAadhaar?: string;
  maskedPan?: string;
  expiresAt?: string;
  updatedAt?: unknown;
}

export interface OrderRecord {
  id: string;
  userId: string;
  customerEmail: string;
  customerName?: string;
  patientId: string;
  productId: string;
  productName: string;
  amount: number;
  currency: string;
  paymentMethod:
    | 'razorpay'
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
  status: 'pending' | 'approved' | 'rejected' | 'refunded';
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

export interface ProductItem {
  id: string;
  name: string;
  description?: string;
  price: number;
  currency: string;
  cardType: 'nfc_qr_pvc' | 'metal_nfc' | 'family_pack' | 'digital_pass';
  features?: string[];
  active: boolean;
  updatedAt?: unknown;
}

export interface CardTemplate {
  id: string;
  name: string;
  accentColor: string;
  secondaryColor: string;
  backgroundStyle?: string;
  showCaduceus?: boolean;
  showHexPattern?: boolean;
  showPlusPattern?: boolean;
  isDefault: boolean;
  updatedAt?: unknown;
}

export interface CardFooterConfig {
  websiteUrl: string;
  contactNumber: string;
  promoMessage: string;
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

export interface FormPoliciesConfig {
  mandatoryFields: {
    dateOfBirth: boolean;
    allergies: boolean;
    emergencyContacts: boolean;
    doctorDetails: boolean;
    hospitalDetails: boolean;
  };
  publicMandatoryFields: {
    bloodGroup: boolean;
    allergies: boolean;
    emergencyContacts: boolean;
  };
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
  | 'general';

export type MedicalFileCategory =
  | 'prescription'
  | 'record'
  | 'lab_test'
  | 'xray'
  | 'vaccination'
  | 'other';

export const MEDICAL_FOLDER_CATEGORIES: { value: MedicalFolderCategory; label: string }[] = [
  { value: 'prescriptions', label: 'Prescriptions' },
  { value: 'lab_tests', label: 'Lab Tests & Diagnostics' },
  { value: 'xrays', label: 'X-Rays, CT & MRI Scans' },
  { value: 'discharge_summaries', label: 'Hospital Records & Discharge' },
  { value: 'vaccinations', label: 'Vaccination Certificates' },
  { value: 'general', label: 'General Medical History' },
];

export const MEDICAL_FILE_CATEGORIES: { value: MedicalFileCategory; label: string }[] = [
  { value: 'prescription', label: 'Prescription' },
  { value: 'record', label: 'Medical Record' },
  { value: 'lab_test', label: 'Lab Test / Report' },
  { value: 'xray', label: 'X-Ray / Imaging' },
  { value: 'vaccination', label: 'Vaccination' },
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
  websiteUrl: 'https://lifora-care.in',
  contactNumber: '+91 84850 88836',
  promoMessage: 'SCAN QR CODE OR TAP ON PHONE / NFC READER FOR PATIENT RECORD',
  footerVisible: true,
  websiteVisible: true,
  contactVisible: true,
  showNfcIcon: true,
  showTapOrScanText: true,
};

export const DEFAULT_BRANDING: BrandingConfig = {
  brandName: 'LIFORA',
  tagline: 'Tap or Scan to Access Medical Information',
  logoUrl: '/assets/aistudio/lifora-logo_c905edd0.png',
  primaryColor: '#11126B',
  accentColor: '#354BFF',
};

export const DEFAULT_WEBSITE_CONTENT: WebsiteContentConfig = {
  heroTitle: 'Instant emergency medical identity, one tap away.',
  heroSubtitle: 'LIFORA equips patients with encrypted NFC and QR Health ID cards so paramedics, doctors, and hospitals can access critical medical records in seconds.',
  supportEmail: 'support@lifora-care.in',
  supportPhone: '+91 84850 88836',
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
    dateOfBirth: true,
    allergies: true,
    emergencyContacts: true,
    doctorDetails: false,
    hospitalDetails: false,
  },
  publicMandatoryFields: {
    bloodGroup: true,
    allergies: true,
    emergencyContacts: true,
  },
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
  googlePayEnabled: true,
  googlePayUpiId: '',
  upiIdEnabled: true,
  merchantUpiName: 'LIFORA Health',
};

export const DEFAULT_PRODUCTS: ProductItem[] = [
  {
    id: 'prod_trial_3day',
    name: 'LIFORA 3-Day Trial Plan',
    description: '3-day trial Health ID activation (QR + Public Emergency Profile). Valid for 3 days only.',
    price: 0,
    currency: 'INR',
    cardType: 'digital_pass',
    features: ['3-Day Full Public Profile', 'QR Card Preview', 'Auto-Expires After 3 Days'],
    active: true,
  },
  {
    id: 'prod_nfc_pvc',
    name: 'LIFORA Smart Health ID (PVC + NFC + QR)',
    description: 'Waterproof CR80 medical card with dual NFC chip and high-contrast production QR code.',
    price: 499,
    currency: 'INR',
    cardType: 'nfc_qr_pvc',
    features: ['Dual NFC + QR Access', 'Multilingual Emergency Page', 'Free Profile Updates'],
    active: true,
  },
  {
    id: 'prod_metal_nfc',
    name: 'LIFORA Executive Metal Health ID',
    description: 'Laser-etched brushed steel NFC & QR medical credential built for extreme durability.',
    price: 1299,
    currency: 'INR',
    cardType: 'metal_nfc',
    features: ['Anodized Steel Core', 'Priority Production Dispatch', '24/7 Credential Revocation'],
    active: true,
  },
  {
    id: 'prod_family_pack',
    name: 'LIFORA Family Care Pack (4 Cards)',
    description: 'Four linked smart Health ID cards for parents, children, and senior dependents.',
    price: 1699,
    currency: 'INR',
    cardType: 'family_pack',
    features: ['4 Independent Patient Profiles', 'Shared Account Dashboard', 'Priority Support'],
    active: true,
  },
];

export const TRIAL_DURATION_DAYS = 3;

export function formatPaymentMethodLabel(method?: string): string {
  switch (method) {
    case 'razorpay':
      return 'Razorpay';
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
    (o) => o.status === 'approved' && !isTrialProductOrOrder(o.productName, o.productId, o.paymentMethod)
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
  if (userProfile?.accessType === 'complimentary') {
    return true;
  }
  if (isPatientTrialExpired(patient, ordersForPatient, userProfile)) {
    return false;
  }
  if (ordersForPatient.some((o) => o.status === 'approved')) {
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

export const DEFAULT_CARD_TEMPLATES: CardTemplate[] = [
  {
    id: 'tpl_clinical_emerald',
    name: 'Classic Brand Card (Indigo & Electric Blue)',
    accentColor: '#354BFF',
    secondaryColor: '#11126B',
    backgroundStyle: 'clean_pearl',
    showCaduceus: true,
    showHexPattern: true,
    showPlusPattern: true,
    isDefault: true,
  },
  {
    id: 'tpl_lifora_signature',
    name: 'Signature Emergency Card (Circle Photo & Emergency Bar)',
    accentColor: '#354BFF',
    secondaryColor: '#0C236B',
    backgroundStyle: 'signature_emergency',
    showCaduceus: true,
    showHexPattern: true,
    showPlusPattern: true,
    isDefault: false,
  },
  {
    id: 'tpl_lifora_navy',
    name: 'Royal Indigo & Neon Violet',
    accentColor: '#8B3FF2',
    secondaryColor: '#2826A2',
    backgroundStyle: 'clinical_white',
    showCaduceus: true,
    showHexPattern: false,
    showPlusPattern: true,
    isDefault: false,
  },
  {
    id: 'tpl_vivid_cyan',
    name: 'Vivid Blue & Cyan Glow',
    accentColor: '#56DFFF',
    secondaryColor: '#3E56DF',
    backgroundStyle: 'clean_pearl',
    showCaduceus: true,
    showHexPattern: true,
    showPlusPattern: true,
    isDefault: false,
  },
  {
    id: 'tpl_emergency_crimson',
    name: 'Emergency Alert & Deep Indigo',
    accentColor: '#DC2626',
    secondaryColor: '#11126B',
    backgroundStyle: 'clean_pearl',
    showCaduceus: true,
    showHexPattern: true,
    showPlusPattern: false,
    isDefault: false,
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
  },
};
