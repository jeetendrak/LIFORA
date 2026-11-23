import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Baby,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Crop,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  HardHat,
  HeartPulse,
  LifeBuoy,
  Lock,
  LogOut,
  PawPrint,
  Plus,
  Power,
  Printer,
  QrCode,
  Send,
  Share2,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  createSupportTicket,
  deleteCustomerAccountPermanently,
  deleteCustomerPendingOrder,
  deletePatientProfilePermanently,
  dismissUserPlanNotification,
  getLatestTicketMessage,
  getTicketLastActivityMs,
  isTicketClosedStatus,
  makeCardSerial,
  makeId,
  makeSlug,
  maskAadhaarNumber,
  maskPanNumber,
  replyToSupportTicket,
  toggleCustomerCardDisabled,
  updateCustomerOrderPaymentResult,
  updateCustomerPatientFields,
  upsertOrderForPatientCheckout,
  upsertPatientProfile,
} from '../lib/firestoreApi';
import { formatProductTypeLabel } from '../lib/shopProductAssets';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  DEFAULT_CARD_VISIBILITY_SETTINGS,
  DEFAULT_CATEGORY_FIELD_CONFIGS,
  DEFAULT_FORCED_VISIBILITY,
  DEFAULT_VISIBILITY_SETTINGS,
  MAX_MEDICAL_FILE_BYTES,
  PROFILE_CATEGORY_OPTIONS,
  VISIBILITY_FIELD_LABELS,
  formatPaymentMethodLabel,
  getDefaultTemplateIdForCategory,
  getProfileCategoryLabel,
  getTrialRemainingLabel,
  isPaidOrderStatus,
  isPatientPlanActive,
  isPatientTrialExpired,
  isValidUpiId,
  type CardRecord,
  type CardVisibilitySettings,
  type CategoryFieldDefinition,
  type EmergencyContact,
  type FulfillmentStage,
  type HealthInsurancePolicy,
  type IdentityDocMeta,
  type MedicalFolder,
  type OrderRecord,
  type PatientProfile,
  type PatientVisibilitySettings,
  type ProductItem,
  type ProfileCategory,
  type SupportTicket,
} from '../types/lifora';
import { CardArtworkStudio } from './CardArtworkStudio';
import { CardPhotoEditorModal } from './CardPhotoEditorModal';
import { MedicalVaultPanel } from './MedicalVaultPanel';
import { ProductMediaCard } from './ProductMediaCard';
import { SearchFilterBar } from './SearchFilterBar';
import { SupportTicketThread } from './SupportTicketThread';

interface CustomerDashboardProps {
  onNavigate: (path: string) => void;
}

type CustomerTab = 'overview' | 'profile' | 'vault' | 'preview' | 'orders' | 'support';

function splitCsvEntries(raw?: string): string[] {
  const parts = String(raw || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [''];
}

function joinCsvEntries(items: string[]): string {
  return items
    .map((item) => item.trim())
    .filter(Boolean)
    .join(', ')
    .slice(0, 1000);
}

function withDoctorPrefix(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /^dr\.?$/i.test(trimmed)) return 'Dr. ';
  if (/^dr\.\s+/i.test(trimmed)) return trimmed;
  if (/^dr\./i.test(trimmed)) return `Dr. ${trimmed.slice(3).trim()}`;
  if (/^dr\s+/i.test(trimmed)) return `Dr. ${trimmed.slice(2).trim()}`;
  return `Dr. ${trimmed}`;
}

function sanitizeDoctorNameForSave(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /^dr\.?$/i.test(trimmed)) return '';
  if (/^dr\.?\s*/i.test(trimmed)) {
    const rest = trimmed.replace(/^dr\.?\s*/i, '').trim();
    return rest ? `Dr. ${rest}` : '';
  }
  return `Dr. ${trimmed}`;
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function loadCashfreeCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as unknown as { Cashfree?: unknown }).Cashfree) return Promise.resolve(true);
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://sdk.cashfree.com/js/v3/cashfree.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function isAllowedIdentityFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/') || mime === 'application/pdf') return true;
  return /\.(png|jpe?g|webp|gif|pdf)$/i.test(file.name || '');
}

function inferIdentityMimeType(file: File): string {
  if (file.type) return file.type;
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function readIdentityFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read selected document file.'));
    reader.readAsDataURL(file);
  });
}

function formatDocBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function computePolicyDaysRemaining(expiryDate?: string): number | null {
  if (!expiryDate) return null;
  const parsed = new Date(`${expiryDate}T23:59:59`);
  if (Number.isNaN(parsed.getTime())) return null;
  const diffMs = parsed.getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

function createEmptyInsurancePolicy(): HealthInsurancePolicy {
  return {
    id: makeId('ins'),
    insuranceCompany: '',
    memberId: '',
    policyNumber: '',
    expiryDate: '',
    agentContactNumber: '',
    renewalReminderEnabled: true,
    reminderDaysBefore: 30,
    showOnPublicProfile: true,
  };
}

export function CustomerDashboard({ onNavigate }: CustomerDashboardProps) {
  const { firebaseUser, userProfile, role, getIdToken, signOut } = useAuth();
  const { branding, products, templates, formPolicies, paymentConfig } = useSettings();
  const [tab, setTab] = useState<CustomerTab>('overview');
  const [patients, setPatients] = useState<PatientProfile[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [folders, setFolders] = useState<MedicalFolder[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const formatCustomerError = (err: unknown, fallback: string): string => {
    let readable = err instanceof Error && err.message ? err.message : fallback;
    try {
      const parsed = JSON.parse(readable) as { error?: string; path?: string };
      if (parsed?.error) {
        readable = parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
      }
    } catch {
      // Keep raw readable string
    }
    return readable;
  };
  const [identityDocBusy, setIdentityDocBusy] = useState<'aadhaar' | 'pan' | null>(null);
  const [identityPreviewDoc, setIdentityPreviewDoc] = useState<{
    label: string;
    url: string;
    mimeType: string;
    fileName: string;
  } | null>(null);
  const [showDeleteAccountBox, setShowDeleteAccountBox] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [profilePendingDelete, setProfilePendingDelete] = useState<PatientProfile | null>(null);
  const [showProfilePhotoEditor, setShowProfilePhotoEditor] = useState(false);
  const [rawUploadedPhotoUrl, setRawUploadedPhotoUrl] = useState<string>('');
  const profilePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const aadhaarFileInputRef = useRef<HTMLInputElement | null>(null);
  const panFileInputRef = useRef<HTMLInputElement | null>(null);
  const autoDisabledPatientsRef = useRef<Set<string>>(new Set());
  const [dismissedPlanNotifIds, setDismissedPlanNotifIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('lifora_dismissed_plan_notifs');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const activePlanPopup = useMemo(() => {
    const notif = userProfile?.planNotification;
    if (!notif || notif.dismissed === true) return null;
    if (dismissedPlanNotifIds.includes(notif.id)) return null;
    return notif;
  }, [userProfile?.planNotification, dismissedPlanNotifIds]);

  const handleClosePlanPopup = async () => {
    if (!activePlanPopup) return;
    const notifId = activePlanPopup.id;
    setDismissedPlanNotifIds((prev) => {
      const next = prev.includes(notifId) ? prev : [...prev, notifId].slice(-30);
      try {
        localStorage.setItem('lifora_dismissed_plan_notifs', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
    if (firebaseUser?.uid) {
      await dismissUserPlanNotification(firebaseUser.uid).catch(() => null);
    }
  };

  // Create New Profile Category Selection Modal (Default MUST be SELECT = '')
  const [showCreateCategoryModal, setShowCreateCategoryModal] = useState(false);
  const [newProfileCategory, setNewProfileCategory] = useState<'' | ProfileCategory>('');
  const [createCategoryError, setCreateCategoryError] = useState<string | null>(null);

  // Copy Information From Existing Profile state
  const [showCopyProfilePanel, setShowCopyProfilePanel] = useState(false);
  const [copySourcePatientId, setCopySourcePatientId] = useState('');
  const [copyGroupAddress, setCopyGroupAddress] = useState(true);
  const [copyGroupEmergency, setCopyGroupEmergency] = useState(true);
  const [copyGroupContact, setCopyGroupContact] = useState(true);
  const [copyPendingConfirmOverwrite, setCopyPendingConfirmOverwrite] = useState(false);

  // Product Selection Confirmation Popup (before checkout / after Send Card for Approval / on Pay Now)
  const [showProductConfirmPopup, setShowProductConfirmPopup] = useState(false);
  const [popupProductId, setPopupProductId] = useState<string>('');
  const [popupPatientId, setPopupPatientId] = useState<string>('');
  const checkoutFormRef = useRef<HTMLFormElement | null>(null);

  // Patient form state
  const [formState, setFormState] = useState({
    profileCategory: 'adult' as ProfileCategory,
    fullName: '',
    dateOfBirth: '',
    gender: 'Prefer not to say',
    bloodGroup: 'O+',
    mobileNumber: '',
    emailAddress: '',
    photoUrl: '',
    allergies: '',
    conditions: '',
    medications: '',
    medicalNotes: '',
    organDonor: false,
    doctorName: 'Dr. ',
    doctorPhone: '',
    hospitalName: '',
    hospitalPhone: '',
    ambulanceNumber: '108',
    address: '',
    city: '',
    state: '',
    pinCode: '',
    // Kid specific
    guardianName: '',
    guardianRelation: '',
    guardianPhone: '',
    guardianAltPhone: '',
    schoolName: '',
    // Pet specific
    petType: 'Dog',
    petBreed: '',
    petColor: '',
    petMicrochipOrId: '',
    vaccinationDetails: '',
    vetName: '',
    vetPhone: '',
    ownerName: '',
    // Helmet specific
    helmetType: '',
    helmetBrand: '',
    helmetColor: '',
    helmetSerialNumber: '',
    emergencyInstructions: '',
    customCategoryFields: {} as Record<string, string>,
    aadhaarNumber: '',
    panNumber: '',
    aadhaarDoc: null as IdentityDocMeta | null,
    panDoc: null as IdentityDocMeta | null,
    hasHealthInsurance: false,
    healthInsurances: [] as HealthInsurancePolicy[],
    publicVaultEnabled: false,
    publicVaultFolderIds: [] as string[],
    publicVisible: true,
    emergencyContacts: [{ name: '', relation: '', phone: '' }] as EmergencyContact[],
    visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS },
    cardVisibilitySettings: { ...DEFAULT_CARD_VISIBILITY_SETTINGS },
  });
  const [allergyItems, setAllergyItems] = useState<string[]>(['']);
  const [conditionItems, setConditionItems] = useState<string[]>(['']);
  const [medicationItems, setMedicationItems] = useState<string[]>(['']);

  // Order form state — exclude legacyOnly & find_owner_tag from active customer purchases
  const activeProducts = useMemo(
    () =>
      products.filter(
        (p) => p.active !== false && !p.legacyOnly && p.cardType !== 'find_owner_tag'
      ),
    [products]
  );
  const [selectedProductId, setSelectedProductId] = useState(
    () =>
      products.find(
        (p) => p.active !== false && !p.legacyOnly && p.cardType !== 'find_owner_tag' && p.isDefault
      )?.id ||
      products.find((p) => p.active !== false && !p.legacyOnly && p.cardType !== 'find_owner_tag')?.id ||
      ''
  );
  const [paymentMethod, setPaymentMethod] = useState<'razorpay' | 'cashfree' | 'google_pay' | 'upi_id'>('razorpay');
  const [transactionRef, setTransactionRef] = useState('');
  const [upiIdInput, setUpiIdInput] = useState('');
  const [upiRequestError, setUpiRequestError] = useState<string | null>(null);
  const [upiRequestSent, setUpiRequestSent] = useState<{
    upiId: string;
    requestRef: string;
    amount: number;
    currency: string;
  } | null>(null);

  const enabledPaymentMethods = useMemo(() => {
    const list: Array<{
      id: 'razorpay' | 'cashfree' | 'google_pay' | 'upi_id';
      label: string;
      sub: string;
    }> = [];
    if (paymentConfig.razorpayEnabled) {
      list.push({ id: 'razorpay', label: 'Razorpay', sub: 'Cards, UPI & NetBanking' });
    }
    if (paymentConfig.cashfreeEnabled) {
      list.push({ id: 'cashfree', label: 'Cashfree', sub: 'UPI, Cards & NetBanking' });
    }
    if (paymentConfig.googlePayEnabled) {
      list.push({ id: 'google_pay', label: 'Google Pay', sub: 'Instant GPay UPI' });
    }
    if (paymentConfig.upiIdEnabled) {
      list.push({ id: 'upi_id', label: 'UPI ID', sub: 'Send collect request' });
    }
    return list;
  }, [
    paymentConfig.razorpayEnabled,
    paymentConfig.cashfreeEnabled,
    paymentConfig.googlePayEnabled,
    paymentConfig.upiIdEnabled,
  ]);

  useEffect(() => {
    if (enabledPaymentMethods.length === 0) return;
    if (!enabledPaymentMethods.some((m) => m.id === paymentMethod)) {
      setPaymentMethod(enabledPaymentMethods[0].id);
    }
  }, [enabledPaymentMethods, paymentMethod]);
  const [showAllPatientOrders, setShowAllPatientOrders] = useState(false);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<'url' | 'whatsapp' | null>(null);

  // Support ticket & search/filter state
  const [ticketType, setTicketType] = useState<SupportTicket['type']>('replacement_card');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [replyBusyId, setReplyBusyId] = useState<string | null>(null);
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const ticketExpandInitRef = useRef<string | null>(null);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [orderMethodFilter, setOrderMethodFilter] = useState('all');
  const [supportSearch, setSupportSearch] = useState('');
  const [supportStatusFilter, setSupportStatusFilter] = useState('all');
  const [supportTypeFilter, setSupportTypeFilter] = useState('all');

  useEffect(() => {
    if (!firebaseUser) return;
    const qPatients = query(collection(db, 'patients'), where('ownerId', '==', firebaseUser.uid));
    const unsubP = onSnapshot(
      qPatients,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as PatientProfile);
        setPatients(list);
        if (list.length > 0 && !selectedPatientId) {
          setSelectedPatientId(list[0].id);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'patients')
    );

    const qOrders = query(collection(db, 'orders'), where('userId', '==', firebaseUser.uid));
    const unsubO = onSnapshot(
      qOrders,
      (snap) => setOrders(snap.docs.map((d) => d.data() as OrderRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const qCards = query(collection(db, 'cards'), where('ownerId', '==', firebaseUser.uid));
    const unsubC = onSnapshot(
      qCards,
      (snap) => setCards(snap.docs.map((d) => d.data() as CardRecord)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'cards')
    );

    const qFolders = query(collection(db, 'medical_folders'), where('ownerId', '==', firebaseUser.uid));
    const unsubF = onSnapshot(
      qFolders,
      (snap) => setFolders(snap.docs.map((d) => d.data() as MedicalFolder)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'medical_folders')
    );

    const qTickets = query(collection(db, 'support_tickets'), where('userId', '==', firebaseUser.uid));
    const unsubT = onSnapshot(
      qTickets,
      (snap) => setTickets(snap.docs.map((d) => d.data() as SupportTicket)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'support_tickets')
    );

    return () => {
      unsubP();
      unsubO();
      unsubC();
      unsubF();
      unsubT();
    };
  }, [firebaseUser]);

  const activePatient = patients.find((p) => p.id === selectedPatientId) || patients[0] || null;
  const activePatientOrders = activePatient
    ? orders.filter((o) => o.patientId === activePatient.id)
    : [];
  const activePatientCards = activePatient
    ? cards.filter((c) => c.patientId === activePatient.id)
    : [];
  const activePatientFolders = useMemo(
    () => (activePatient ? folders.filter((f) => f.patientId === activePatient.id) : []),
    [folders, activePatient?.id]
  );
  const expiringInsuranceAlerts = useMemo(() => {
    if (!activePatient?.hasHealthInsurance || !activePatient.healthInsurances?.length) return [];
    return activePatient.healthInsurances
      .filter((pol) => pol.renewalReminderEnabled !== false && Boolean(pol.expiryDate))
      .map((pol) => {
        const days = computePolicyDaysRemaining(pol.expiryDate);
        const threshold = Math.max(1, Number(pol.reminderDaysBefore ?? 30));
        return { policy: pol, daysRemaining: days, threshold };
      })
      .filter((item) => item.daysRemaining !== null && item.daysRemaining <= item.threshold);
  }, [activePatient?.hasHealthInsurance, activePatient?.healthInsurances]);
  const approvedOrdersForPatient = activePatientOrders.filter((o) => isPaidOrderStatus(o.status));
  const hasActivePlan = isPatientPlanActive(activePatient, activePatientOrders, userProfile);
  const trialExpired = isPatientTrialExpired(activePatient, activePatientOrders, userProfile);
  const trialRemainingLabel = getTrialRemainingLabel(activePatient, activePatientOrders, userProfile);
  const isCardDisabledByUser = Boolean(activePatient && activePatient.publicVisible === false);
  const isCardUsable = Boolean(activePatient && hasActivePlan && !isCardDisabledByUser);

  const sortedCustomerTickets = useMemo(() => {
    return [...tickets].sort((a, b) => {
      const aClosed = isTicketClosedStatus(a.status) ? 1 : 0;
      const bClosed = isTicketClosedStatus(b.status) ? 1 : 0;
      if (aClosed !== bClosed) return aClosed - bClosed;
      return getTicketLastActivityMs(b) - getTicketLastActivityMs(a);
    });
  }, [tickets]);

  const customerActiveTickets = useMemo(
    () => sortedCustomerTickets.filter((t) => !isTicketClosedStatus(t.status)),
    [sortedCustomerTickets]
  );

  const customerNewReplies = useMemo(
    () =>
      customerActiveTickets.filter((t) => {
        const last = getLatestTicketMessage(t);
        return last?.senderRole === 'admin' || last?.senderRole === 'super_admin';
      }),
    [customerActiveTickets]
  );

  const latestCustomerActiveId = customerActiveTickets[0]?.id ?? null;

  useEffect(() => {
    if (latestCustomerActiveId !== ticketExpandInitRef.current) {
      ticketExpandInitRef.current = latestCustomerActiveId;
      if (latestCustomerActiveId) {
        setExpandedTicketId(latestCustomerActiveId);
      }
    }
  }, [latestCustomerActiveId]);

  const isProductCompatibleWithCategory = (
    product: ProductItem,
    category: ProfileCategory
  ): boolean => {
    if (product.legacyOnly || product.cardType === 'find_owner_tag') return false;
    const compat = product.compatibleProfileCategories;
    if (!compat || compat.length === 0) return true;
    return compat.includes('all') || compat.includes(category);
  };

  const getCompatibleProductsForCategory = (category: ProfileCategory): ProductItem[] => {
    const matched = activeProducts.filter((p) => isProductCompatibleWithCategory(p, category));
    return matched;
  };

  const getDefaultProductForCategory = (category: ProfileCategory): ProductItem | null => {
    const compat = getCompatibleProductsForCategory(category);
    if (compat.length === 0) return null;
    const explicitNonTrialDefault = compat.find(
      (p) => p.isDefault && !p.id.includes('trial') && p.price > 0
    );
    if (explicitNonTrialDefault) return explicitNonTrialDefault;
    const explicitDefault = compat.find((p) => p.isDefault);
    if (explicitDefault) return explicitDefault;
    if (category === 'adult') {
      const adult499 = compat.find((p) => p.id === 'prod_nfc_pvc');
      if (adult499) return adult499;
    }
    return compat[0] || null;
  };

  const activePatientCategory: ProfileCategory = activePatient?.profileCategory || 'adult';
  const categoryCompatibleProducts = useMemo(
    () => getCompatibleProductsForCategory(activePatientCategory),
    [activeProducts, activePatientCategory]
  );

  const openProductConfirmationForPatient = (targetPatient?: PatientProfile | null) => {
    const pat = targetPatient || activePatient;
    if (!pat) {
      setShowCreateCategoryModal(true);
      setNewProfileCategory('');
      setCreateCategoryError(null);
      return;
    }
    const cat: ProfileCategory = pat.profileCategory || 'adult';
    const compat = getCompatibleProductsForCategory(cat);
    const openOrder = orders.find(
      (o) =>
        o.patientId === pat.id &&
        (o.status === 'pending' || o.status === 'payment_failed' || o.status === 'cancelled')
    );
    const defaultProd = getDefaultProductForCategory(cat);
    const initialProdId =
      (openOrder && compat.some((p) => p.id === openOrder.productId)
        ? openOrder.productId
        : null) ||
      (compat.some((p) => p.id === selectedProductId) ? selectedProductId : null) ||
      defaultProd?.id ||
      compat[0]?.id ||
      '';

    setSelectedPatientId(pat.id);
    setPopupPatientId(pat.id);
    setPopupProductId(initialProdId);
    if (initialProdId) setSelectedProductId(initialProdId);
    setTab('orders');
    setShowProductConfirmPopup(true);
  };

  useEffect(() => {
    const pool = categoryCompatibleProducts.length > 0 ? categoryCompatibleProducts : activeProducts;
    if (pool.length === 0) {
      if (selectedProductId !== '') setSelectedProductId('');
      return;
    }
    try {
      const preferred = sessionStorage.getItem('lifora_preferred_product_id');
      if (preferred && activeProducts.some((p) => p.id === preferred)) {
        sessionStorage.removeItem('lifora_preferred_product_id');
        setSelectedProductId(preferred);
        setTab('orders');
        return;
      }
    } catch {
      // Ignore storage access errors
    }
    if (!pool.some((p) => p.id === selectedProductId)) {
      const def = getDefaultProductForCategory(activePatientCategory) || pool[0];
      setSelectedProductId(def.id);
    }
  }, [activeProducts, categoryCompatibleProducts, activePatientCategory, selectedProductId]);

  const selectedProduct =
    categoryCompatibleProducts.find((p) => p.id === selectedProductId) ||
    getDefaultProductForCategory(activePatientCategory) ||
    categoryCompatibleProducts[0] ||
    null;
  const publicProfilePath = activePatient ? `/p/${activePatient.publicSlug}` : '';
  const publicProfileFullUrl =
    typeof window !== 'undefined' && activePatient
      ? `${window.location.origin}/p/${activePatient.publicSlug}`
      : publicProfilePath;

  useEffect(() => {
    if (!activePatient) return;
    if (!trialExpired || hasActivePlan) {
      autoDisabledPatientsRef.current.delete(activePatient.id);
      return;
    }
    if (
      trialExpired &&
      !hasActivePlan &&
      activePatient.publicVisible !== false &&
      !autoDisabledPatientsRef.current.has(activePatient.id)
    ) {
      autoDisabledPatientsRef.current.add(activePatient.id);
      toggleCustomerCardDisabled({
        patient: activePatient,
        disable: true,
        actorRole: role,
        reason: 'Automatic deactivation on 3-day trial expiration',
        publicMandatoryFields: formPolicies.publicMandatoryFields,
      }).catch(() => null);
    }
  }, [activePatient?.id, trialExpired, hasActivePlan, activePatient?.publicVisible]);

  useEffect(() => {
    if (!activePatient) return;
    setProfileError(null);
    setCopyPendingConfirmOverwrite(false);
    setFormState({
      profileCategory: activePatient.profileCategory || 'adult',
      fullName: activePatient.fullName || '',
      dateOfBirth: activePatient.dateOfBirth || '',
      gender: activePatient.gender || 'Prefer not to say',
      bloodGroup: activePatient.bloodGroup || (activePatient.profileCategory === 'pet' ? '' : 'O+'),
      mobileNumber: activePatient.mobileNumber || '',
      emailAddress: activePatient.emailAddress || '',
      photoUrl: activePatient.photoUrl || '',
      allergies: activePatient.allergies || '',
      conditions: activePatient.conditions || '',
      medications: activePatient.medications || '',
      medicalNotes: activePatient.medicalNotes || '',
      organDonor: Boolean(activePatient.organDonor),
      doctorName: withDoctorPrefix(activePatient.doctorName),
      doctorPhone: activePatient.doctorPhone || '',
      hospitalName: activePatient.hospitalName || '',
      hospitalPhone: activePatient.hospitalPhone || '',
      ambulanceNumber: activePatient.ambulanceNumber || '108',
      address: activePatient.address || '',
      city: activePatient.city || '',
      state: activePatient.state || '',
      pinCode: activePatient.pinCode || '',
      guardianName: activePatient.guardianName || '',
      guardianRelation: activePatient.guardianRelation || '',
      guardianPhone: activePatient.guardianPhone || '',
      guardianAltPhone: activePatient.guardianAltPhone || '',
      schoolName: activePatient.schoolName || '',
      petType: activePatient.petType || 'Dog',
      petBreed: activePatient.petBreed || '',
      petColor: activePatient.petColor || '',
      petMicrochipOrId: activePatient.petMicrochipOrId || '',
      vaccinationDetails: activePatient.vaccinationDetails || '',
      vetName: activePatient.vetName || '',
      vetPhone: activePatient.vetPhone || '',
      ownerName: activePatient.ownerName || '',
      helmetType: activePatient.helmetType || '',
      helmetBrand: activePatient.helmetBrand || '',
      helmetColor: activePatient.helmetColor || '',
      helmetSerialNumber: activePatient.helmetSerialNumber || '',
      emergencyInstructions: activePatient.emergencyInstructions || '',
      customCategoryFields: { ...(activePatient.customCategoryFields || {}) },
      aadhaarNumber: activePatient.aadhaarNumber || '',
      panNumber: activePatient.panNumber || '',
      aadhaarDoc: activePatient.aadhaarDoc ?? null,
      panDoc: activePatient.panDoc ?? null,
      hasHealthInsurance: Boolean(
        activePatient.hasHealthInsurance ??
          (activePatient.healthInsurances && activePatient.healthInsurances.length > 0)
      ),
      healthInsurances: (activePatient.healthInsurances || []).map((pol) => ({
        ...pol,
        renewalReminderEnabled: pol.renewalReminderEnabled !== false,
        reminderDaysBefore: pol.reminderDaysBefore ?? 30,
        showOnPublicProfile: pol.showOnPublicProfile !== false,
      })),
      publicVaultEnabled: Boolean(activePatient.publicVaultEnabled),
      publicVaultFolderIds: activePatient.publicVaultFolderIds || [],
      publicVisible: activePatient.publicVisible !== false,
      emergencyContacts:
        activePatient.emergencyContacts && activePatient.emergencyContacts.length > 0
          ? activePatient.emergencyContacts.slice(0, 2).map((c) => ({
              ...c,
              relation: c.relation === 'Emergency Contact' ? '' : c.relation || '',
            }))
          : [{ name: '', relation: '', phone: '' }],
      visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS, ...(activePatient.visibilitySettings || {}) },
      cardVisibilitySettings: {
        ...DEFAULT_CARD_VISIBILITY_SETTINGS,
        ...(activePatient.cardVisibilitySettings || {}),
      },
    });
    setRawUploadedPhotoUrl('');
    setAllergyItems(splitCsvEntries(activePatient.allergies));
    setConditionItems(splitCsvEntries(activePatient.conditions));
    setMedicationItems(splitCsvEntries(activePatient.medications));
  }, [
    activePatient?.id,
    activePatient?.publicVisible,
    JSON.stringify(activePatient?.cardVisibilitySettings || {}),
  ]);

  const buildAutoFitSquareDataUrl = (img: HTMLImageElement): string => {
    const size = 380;
    const scale = Math.min(size / img.width, size / img.height);
    const drawW = Math.max(1, Math.round(img.width * scale));
    const drawH = Math.max(1, Math.round(img.height * scale));
    const dx = Math.round((size - drawW) / 2);
    const dy = Math.round((size - drawH) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, dx, dy, drawW, drawH);
    let dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    if (dataUrl.length > 180000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    }
    return dataUrl;
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => {
        const autoFitted = buildAutoFitSquareDataUrl(img);
        if (autoFitted) {
          setRawUploadedPhotoUrl(rawDataUrl);
          setFormState((prev) => ({ ...prev, photoUrl: autoFitted }));
          setStatusMsg(
            'Photo uploaded and auto-fitted! Use "Adjust Size / Move / Crop" to resize, reposition, or crop.'
          );
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleResetPhotoToAutoFit = () => {
    const source = rawUploadedPhotoUrl || formState.photoUrl;
    if (!source) return;
    const img = new Image();
    if (!source.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      const autoFitted = buildAutoFitSquareDataUrl(img);
      if (autoFitted) {
        setFormState((prev) => ({ ...prev, photoUrl: autoFitted }));
        setStatusMsg('Photo reset to default Auto-Fit.');
      }
    };
    img.src = source;
  };

  const handleCopyOverviewLink = async (kind: 'url' | 'whatsapp') => {
    if (!activePatient || !isCardUsable) return;
    const text =
      kind === 'url'
        ? publicProfileFullUrl
        : `Emergency Medical Profile for ${activePatient.fullName} (LIFORA ID: ${activePatient.cardSerial}): ${publicProfileFullUrl}`;
    await navigator.clipboard.writeText(text);
    setCopiedLink(kind);
    setTimeout(() => setCopiedLink(null), 1800);
  };

  const handleToggleDisableCard = async (disable: boolean) => {
    if (!activePatient) return;
    setBusy(true);
    setProfileError(null);
    setStatusMsg(null);
    try {
      await toggleCustomerCardDisabled({
        patient: activePatient,
        disable,
        actorRole: role,
        publicMandatoryFields: formPolicies.publicMandatoryFields,
      });
      setStatusMsg(
        disable
          ? `Card disabled for ${activePatient.fullName}. QR scans, NFC taps, downloads, and public URL access are now blocked.`
          : `Card re-enabled for ${activePatient.fullName}. Public emergency access is active.`
      );
    } catch (err) {
      setProfileError(formatCustomerError(err, 'Unable to update card access right now. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccountPermanently = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      setStatusMsg('Please type DELETE to confirm permanent account deletion.');
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      await deleteCustomerAccountPermanently({ role, getIdToken });
      onNavigate('/');
    } catch (err) {
      setStatusMsg(
        err instanceof Error
          ? err.message
          : 'Unable to delete account automatically. Please try signing in again cleanly and retry.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteSpecificProfile = async () => {
    if (!profilePendingDelete) return;
    const target = profilePendingDelete;
    setBusy(true);
    setStatusMsg(null);
    try {
      await deletePatientProfilePermanently({
        patient: target,
        actorRole: role,
        getIdToken,
      });
      setProfilePendingDelete(null);
      if (selectedPatientId === target.id) {
        const remaining = patients.filter((p) => p.id !== target.id);
        setSelectedPatientId(remaining[0]?.id || '');
      }
      setStatusMsg(`Deleted patient profile "${target.fullName}" (${target.cardSerial}) and its linked records.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to delete the selected patient profile.');
    } finally {
      setBusy(false);
    }
  };

  const ensureActivePatientForDocUpload = async (): Promise<PatientProfile | null> => {
    if (!firebaseUser) return null;
    if (activePatient) return activePatient;
    const cat: ProfileCategory = formState.profileCategory || 'adult';
    const newId = makeId('pat');
    const created = await upsertPatientProfile(
      {
        id: newId,
        ownerId: firebaseUser.uid,
        publicSlug: makeSlug(),
        cardSerial: makeCardSerial(),
        profileCategory: cat,
        fullName: formState.fullName.trim() || userProfile?.displayName || 'New Profile',
        dateOfBirth: formState.dateOfBirth || '',
        gender: formState.gender || 'Prefer not to say',
        bloodGroup: formState.bloodGroup || (cat === 'pet' || cat === 'helmet' ? '' : 'O+'),
        mobileNumber: formState.mobileNumber || '',
        emailAddress: formState.emailAddress || firebaseUser.email || '',
        photoUrl: formState.photoUrl || '',
        allergies: joinCsvEntries(allergyItems),
        conditions: joinCsvEntries(conditionItems),
        medications: joinCsvEntries(medicationItems),
        medicalNotes: formState.medicalNotes || '',
        organDonor: formState.organDonor,
        emergencyContacts: formState.emergencyContacts.filter((c) => c.name.trim() || c.phone.trim()),
        doctorName: sanitizeDoctorNameForSave(formState.doctorName),
        doctorPhone: formState.doctorPhone || '',
        hospitalName: formState.hospitalName || '',
        hospitalPhone: formState.hospitalPhone || '',
        ambulanceNumber: formState.ambulanceNumber || '108',
        address: formState.address || '',
        city: formState.city || '',
        state: formState.state || '',
        pinCode: formState.pinCode || '',
        guardianName: formState.guardianName || '',
        guardianRelation: formState.guardianRelation || '',
        guardianPhone: formState.guardianPhone || '',
        guardianAltPhone: formState.guardianAltPhone || '',
        schoolName: formState.schoolName || '',
        aadhaarNumber: formState.aadhaarNumber || '',
        panNumber: formState.panNumber || '',
        aadhaarDoc: formState.aadhaarDoc ?? null,
        panDoc: formState.panDoc ?? null,
        hasHealthInsurance: formState.hasHealthInsurance,
        healthInsurances: formState.healthInsurances,
        publicVaultEnabled: formState.publicVaultEnabled,
        publicVaultFolderIds: formState.publicVaultFolderIds,
        publicVisible: formState.publicVisible,
        cardStatus: 'pending_payment',
        templateId: getDefaultTemplateIdForCategory(cat),
        approvalRequested: false,
        visibilitySettings: formState.visibilitySettings,
        cardVisibilitySettings: formState.cardVisibilitySettings,
        adminForcedVisibility: { ...DEFAULT_FORCED_VISIBILITY },
      },
      true,
      role,
      'Auto-created patient profile during document upload',
      formPolicies.publicMandatoryFields
    );
    setPatients((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
    setSelectedPatientId(created.id);
    return created;
  };

  const handleIdentityDocUpload = async (
    docType: 'aadhaar' | 'pan',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !firebaseUser) return;
    setProfileError(null);
    setStatusMsg(null);
    if (!isAllowedIdentityFile(file)) {
      setProfileError('Please upload a PNG, JPG, WEBP, or PDF file for Aadhaar / PAN card.');
      return;
    }
    if (file.size > MAX_MEDICAL_FILE_BYTES) {
      setProfileError('Identity document exceeds the 5 MB file size limit.');
      return;
    }

    setIdentityDocBusy(docType);
    try {
      const targetPatient = await ensureActivePatientForDocUpload();
      if (!targetPatient) throw new Error('Unable to locate or create patient profile.');

      const fileId = makeId(docType === 'aadhaar' ? 'aadh' : 'pan');
      const mimeType = inferIdentityMimeType(file);
      const safeName = (file.name || `${docType}-card`).trim().slice(0, 160);

      let storagePath = '';
      let downloadUrl = '';
      let storageBackend: 'firebase_storage' | 'server_vault' = 'server_vault';

      try {
        storagePath = `identity_docs/${targetPatient.ownerId}/${targetPatient.id}/${docType}/${fileId}_${safeName.replace(/[^a-zA-Z0-9._\-]/g, '_')}`;
        const storageRef = ref(storage, storagePath);
        await Promise.race([
          uploadBytes(storageRef, file, { contentType: mimeType }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Firebase Storage upload timed out')), 2500)
          ),
        ]);
        downloadUrl = await getDownloadURL(storageRef);
        storageBackend = 'firebase_storage';
      } catch {
        const token = await getIdToken();
        if (!token) throw new Error('Authentication token unavailable. Please sign in again.');
        const base64Data = await readIdentityFileBase64(file);
        const resp = await fetch('/api/vault/upload', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fileId,
            patientId: targetPatient.id,
            fileName: safeName,
            mimeType,
            base64Data,
            docKind: docType,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          error?: string;
          storagePath?: string;
        };
        if (!resp.ok || !data.storagePath) {
          throw new Error(data.error || 'Document upload failed.');
        }
        storagePath = data.storagePath;
        downloadUrl = '';
        storageBackend = 'server_vault';
      }

      const previousDoc = docType === 'aadhaar' ? targetPatient.aadhaarDoc : targetPatient.panDoc;
      if (previousDoc?.fileId && previousDoc.storageBackend === 'server_vault') {
        const token = await getIdToken().catch(() => null);
        if (token) {
          fetch(`/api/vault/file/${encodeURIComponent(previousDoc.fileId)}`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ownerId: targetPatient.ownerId, patientId: targetPatient.id }),
          }).catch(() => null);
        }
      }

      const docMeta: IdentityDocMeta = {
        fileId,
        fileName: safeName,
        mimeType,
        fileSize: file.size,
        storagePath,
        downloadUrl,
        storageBackend,
        uploadedAt: new Date().toISOString(),
      };

      setFormState((prev) => ({
        ...prev,
        ...(docType === 'aadhaar' ? { aadhaarDoc: docMeta } : { panDoc: docMeta }),
      }));

      await updateCustomerPatientFields(
        targetPatient,
        docType === 'aadhaar' ? { aadhaarDoc: docMeta } : { panDoc: docMeta },
        role,
        formPolicies.publicMandatoryFields
      );

      setStatusMsg(
        `${docType === 'aadhaar' ? 'Aadhaar Card' : 'PAN Card'} "${safeName}" uploaded securely.`
      );
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : `Failed to upload ${docType.toUpperCase()} document.`
      );
    } finally {
      setIdentityDocBusy(null);
    }
  };

  const handleIdentityDocAccess = async (
    docType: 'aadhaar' | 'pan',
    disposition: 'inline' | 'attachment'
  ) => {
    const docMeta = docType === 'aadhaar' ? formState.aadhaarDoc : formState.panDoc;
    if (!docMeta || !activePatient) return;
    setProfileError(null);
    try {
      let url = '';
      if (docMeta.storageBackend === 'firebase_storage' && docMeta.downloadUrl) {
        url = docMeta.downloadUrl;
      } else {
        const token = await getIdToken();
        if (!token) throw new Error('Authentication required to read identity document.');
        const resp = await fetch('/api/vault/sign-read', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fileId: docMeta.fileId,
            patientId: activePatient.id,
            docType,
            disposition,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!resp.ok || !data.url) {
          throw new Error(data.error || 'Could not authorize document access.');
        }
        url = data.url;
      }

      if (disposition === 'inline') {
        setIdentityPreviewDoc({
          label: docType === 'aadhaar' ? 'Aadhaar Card Document' : 'PAN Card Document',
          url,
          mimeType: docMeta.mimeType,
          fileName: docMeta.fileName,
        });
      } else {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = docMeta.fileName;
        anchor.rel = 'noopener noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to open uploaded document.');
    }
  };

  const handleIdentityDocRemove = async (docType: 'aadhaar' | 'pan') => {
    const docMeta = docType === 'aadhaar' ? formState.aadhaarDoc : formState.panDoc;
    if (!docMeta) return;
    setIdentityDocBusy(docType);
    setProfileError(null);
    try {
      if (docMeta.storageBackend === 'firebase_storage' && docMeta.storagePath) {
        await deleteObject(ref(storage, docMeta.storagePath)).catch(() => null);
      } else if (docMeta.storageBackend === 'server_vault' && activePatient) {
        const token = await getIdToken().catch(() => null);
        if (token) {
          await fetch(`/api/vault/file/${encodeURIComponent(docMeta.fileId)}`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ownerId: activePatient.ownerId, patientId: activePatient.id }),
          }).catch(() => null);
        }
      }
      setFormState((prev) => ({
        ...prev,
        ...(docType === 'aadhaar' ? { aadhaarDoc: null } : { panDoc: null }),
      }));
      if (activePatient) {
        await updateCustomerPatientFields(
          activePatient,
          docType === 'aadhaar' ? { aadhaarDoc: null } : { panDoc: null },
          role,
          formPolicies.publicMandatoryFields
        );
      }
      setStatusMsg(
        `Removed uploaded ${docType === 'aadhaar' ? 'Aadhaar Card' : 'PAN Card'} document.`
      );
    } catch (err) {
      setProfileError(
        formatCustomerError(err, `Failed to remove ${docType.toUpperCase()} document.`)
      );
    } finally {
      setIdentityDocBusy(null);
    }
  };

  const handleCreateNewProfile = () => {
    if (!firebaseUser) return;
    setCreateCategoryError(null);
    setNewProfileCategory('');
    setShowCreateCategoryModal(true);
  };

  const handleConfirmCreateProfileWithCategory = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!firebaseUser) {
      setCreateCategoryError('Your login session is unavailable. Please refresh or sign in again to create a profile.');
      return;
    }
    if (!newProfileCategory) {
      setCreateCategoryError('Please select a profile category (Adult, Kid, Pet, or Helmet Sticker / Tag) before continuing.');
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    setProfileError(null);
    setCreateCategoryError(null);
    try {
      const cat: ProfileCategory = newProfileCategory;
      const newId = makeId('pat');
      const defaultName =
        cat === 'adult'
          ? (userProfile?.displayName || 'New Adult Profile').slice(0, 120)
          : cat === 'kid'
            ? 'New Kid Profile'
            : cat === 'pet'
              ? 'New Pet Profile'
              : 'New Helmet Tag';
      const defaultTpl = getDefaultTemplateIdForCategory(cat);
      const created = await upsertPatientProfile(
        {
          id: newId,
          ownerId: firebaseUser.uid,
          publicSlug: makeSlug(),
          cardSerial: makeCardSerial(),
          profileCategory: cat,
          fullName: defaultName,
          dateOfBirth: '',
          gender: 'Prefer not to say',
          bloodGroup: cat === 'pet' ? '' : cat === 'helmet' ? '' : 'O+',
          mobileNumber: cat === 'adult' || cat === 'helmet' ? (userProfile?.phone || '').slice(0, 30) : '',
          emailAddress: (firebaseUser.email || '').slice(0, 254),
          photoUrl: '',
          allergies: '',
          conditions: '',
          medications: '',
          medicalNotes: '',
          organDonor: false,
          emergencyContacts: [{ name: '', relation: '', phone: '' }],
          doctorName: '',
          doctorPhone: '',
          hospitalName: '',
          hospitalPhone: '',
          ambulanceNumber: '108',
          address: '',
          city: '',
          state: '',
          pinCode: '',
          guardianName: cat === 'kid' ? (userProfile?.displayName || '').slice(0, 120) : '',
          guardianPhone: cat === 'kid' ? (userProfile?.phone || '').slice(0, 30) : '',
          guardianAltPhone: '',
          guardianRelation: cat === 'kid' ? 'Parent' : '',
          schoolName: '',
          petType: cat === 'pet' ? 'Dog' : '',
          petBreed: '',
          petColor: '',
          petMicrochipOrId: '',
          vaccinationDetails: '',
          vetName: '',
          vetPhone: '',
          ownerName: cat === 'pet' ? (userProfile?.displayName || '').slice(0, 120) : '',
          helmetType: '',
          helmetBrand: '',
          helmetColor: '',
          helmetSerialNumber: '',
          emergencyInstructions: '',
          customCategoryFields: {},
          aadhaarNumber: '',
          panNumber: '',
          aadhaarDoc: null,
          panDoc: null,
          hasHealthInsurance: false,
          healthInsurances: [],
          publicVaultEnabled: false,
          publicVaultFolderIds: [],
          publicVisible: true,
          cardStatus: 'pending_payment',
          templateId: defaultTpl,
          approvalRequested: false,
          visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS },
          cardVisibilitySettings: { ...DEFAULT_CARD_VISIBILITY_SETTINGS },
          adminForcedVisibility: { ...DEFAULT_FORCED_VISIBILITY },
        },
        true,
        role,
        `Created ${getProfileCategoryLabel(cat)} profile`,
        formPolicies.publicMandatoryFields
      );
      setPatients((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
      setShowCreateCategoryModal(false);
      setNewProfileCategory('');
      setSelectedPatientId(created.id);
      const defProd = getDefaultProductForCategory(cat);
      if (defProd) setSelectedProductId(defProd.id);
      setTab('profile');
      setStatusMsg(
        `Created new ${getProfileCategoryLabel(cat)} profile with automatic template. Complete the details below or copy address & contacts from an existing profile.`
      );
    } catch (err) {
      let readable =
        err instanceof Error
          ? err.message
          : 'Unable to create profile right now. Please try again.';
      try {
        const parsed = JSON.parse(readable) as { error?: string; path?: string };
        if (parsed?.error) {
          readable = parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
        }
      } catch {
        // Keep raw error string
      }
      setCreateCategoryError(readable);
      setProfileError(readable);
    } finally {
      setBusy(false);
    }
  };

  const otherCopySourcePatients = useMemo(
    () => patients.filter((p) => p.id !== activePatient?.id),
    [patients, activePatient?.id]
  );

  const selectedCopySource =
    otherCopySourcePatients.find((p) => p.id === copySourcePatientId) ||
    otherCopySourcePatients[0] ||
    null;

  const hasOverwriteConflictForCopy = (): boolean => {
    if (!selectedCopySource) return false;
    const cat = formState.profileCategory;
    if (copyGroupAddress) {
      if (
        (formState.address.trim() && selectedCopySource.address?.trim()) ||
        (formState.city.trim() && selectedCopySource.city?.trim()) ||
        (formState.state.trim() && selectedCopySource.state?.trim()) ||
        (formState.pinCode.trim() && selectedCopySource.pinCode?.trim())
      ) {
        return true;
      }
    }
    if (
      copyGroupEmergency &&
      formState.emergencyContacts.some((c) => c.name.trim() || c.phone.trim()) &&
      (selectedCopySource.emergencyContacts || []).some((c) => c.name.trim() || c.phone.trim())
    ) {
      return true;
    }
    if (copyGroupContact) {
      if (cat === 'kid' && (formState.guardianName.trim() || formState.guardianPhone.trim())) {
        return true;
      }
      if (cat === 'pet' && (formState.ownerName.trim() || formState.mobileNumber.trim())) {
        return true;
      }
      if ((cat === 'adult' || cat === 'helmet') && (formState.mobileNumber.trim() || formState.emailAddress.trim())) {
        return true;
      }
    }
    return false;
  };

  const applyCopyFromExistingProfile = (confirmedOverwrite = false) => {
    if (!selectedCopySource) return;
    if (!copyGroupAddress && !copyGroupEmergency && !copyGroupContact) {
      setProfileError('Select at least one compatible information group to copy.');
      return;
    }
    if (!confirmedOverwrite && hasOverwriteConflictForCopy()) {
      setCopyPendingConfirmOverwrite(true);
      return;
    }
    const cat = formState.profileCategory;
    const srcPrimaryContact = selectedCopySource.emergencyContacts?.[0];
    setFormState((prev) => {
      const next = { ...prev };
      if (copyGroupAddress) {
        if (selectedCopySource.address) next.address = selectedCopySource.address;
        if (selectedCopySource.city) next.city = selectedCopySource.city;
        if (selectedCopySource.state) next.state = selectedCopySource.state;
        if (selectedCopySource.pinCode) next.pinCode = selectedCopySource.pinCode;
      }
      if (copyGroupEmergency && (selectedCopySource.emergencyContacts || []).length > 0) {
        next.emergencyContacts = selectedCopySource.emergencyContacts!.slice(0, 2).map((c) => ({
          name: c.name || '',
          relation: cat === 'pet' ? '' : c.relation || '',
          phone: c.phone || '',
        }));
      }
      if (copyGroupContact) {
        const srcOwnerName =
          selectedCopySource.ownerName ||
          selectedCopySource.guardianName ||
          (selectedCopySource.profileCategory !== 'pet' ? selectedCopySource.fullName : '') ||
          srcPrimaryContact?.name ||
          '';
        const srcPhone =
          selectedCopySource.mobileNumber ||
          selectedCopySource.guardianPhone ||
          srcPrimaryContact?.phone ||
          '';
        const srcAltPhone = selectedCopySource.guardianAltPhone || '';
        const srcEmail = selectedCopySource.emailAddress || '';
        if (cat === 'kid') {
          if (srcOwnerName) next.guardianName = srcOwnerName;
          if (srcPhone) next.guardianPhone = srcPhone;
          if (srcAltPhone) next.guardianAltPhone = srcAltPhone;
          if (!next.guardianRelation) next.guardianRelation = 'Parent';
        } else if (cat === 'pet') {
          if (srcOwnerName) next.ownerName = srcOwnerName;
          if (srcPhone) next.mobileNumber = srcPhone;
          if (srcAltPhone) next.guardianAltPhone = srcAltPhone;
          if (srcEmail) next.emailAddress = srcEmail;
        } else {
          if (srcPhone) next.mobileNumber = srcPhone;
          if (srcAltPhone) next.guardianAltPhone = srcAltPhone;
          if (srcEmail) next.emailAddress = srcEmail;
        }
      }
      return next;
    });
    setCopyPendingConfirmOverwrite(false);
    setShowCopyProfilePanel(false);
    setStatusMsg(
      `Copied selected compatible details from "${selectedCopySource.fullName}" into this ${getProfileCategoryLabel(cat)} profile (records remain completely independent). Review and click "Save Medical Profile".`
    );
  };

  const getCategoryFieldDefinitions = (category: ProfileCategory): CategoryFieldDefinition[] => {
    const configured = formPolicies.categoryFieldConfigs?.[category];
    if (Array.isArray(configured) && configured.length > 0) {
      return [...configured].sort((a, b) => (a.order || 0) - (b.order || 0));
    }
    return DEFAULT_CATEGORY_FIELD_CONFIGS[category] || [];
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      setProfileError('Your login session is unavailable. Please refresh or sign in again.');
      return;
    }
    setProfileError(null);
    setStatusMsg(null);

    const cat: ProfileCategory = formState.profileCategory || activePatient?.profileCategory || 'adult';
    const catFieldDefs = getCategoryFieldDefinitions(cat);
    const catFieldMap = new Map(catFieldDefs.map((f) => [f.key, f]));
    const isCatReq = (key: string, defaultReq: boolean) => {
      const def = catFieldMap.get(key);
      if (!def) return defaultReq;
      if (def.visible === false) return false;
      return Boolean(def.required);
    };
    const isCatVisible = (key: string, fallback = true) => {
      const def = catFieldMap.get(key);
      return def ? def.visible !== false : fallback;
    };

    const cleanContacts = formState.emergencyContacts
      .slice(0, 2)
      .filter((c) => c.name.trim() || c.phone.trim());
    const mergedAllergies = joinCsvEntries(allergyItems);
    const mergedConditions = joinCsvEntries(conditionItems);
    const mergedMedications = joinCsvEntries(medicationItems);
    const isAdultOrKid = cat === 'adult' || cat === 'kid';
    const cleanAadhaar = isAdultOrKid ? formState.aadhaarNumber.replace(/[\s-]+/g, '').trim().slice(0, 20) : '';
    const cleanPan = isAdultOrKid ? formState.panNumber.replace(/\s+/g, '').toUpperCase().trim().slice(0, 20) : '';
    const cleanInsurances = isAdultOrKid && formState.hasHealthInsurance
      ? formState.healthInsurances
          .map((pol) => ({
            ...pol,
            insuranceCompany: pol.insuranceCompany.trim(),
            memberId: (pol.memberId || '').trim(),
            policyNumber: pol.policyNumber.trim(),
            expiryDate: pol.expiryDate.trim(),
            agentContactNumber: (pol.agentContactNumber || '').trim(),
            renewalReminderEnabled: pol.renewalReminderEnabled !== false,
            reminderDaysBefore: Number(pol.reminderDaysBefore ?? 30) || 30,
            showOnPublicProfile: pol.showOnPublicProfile !== false,
          }))
          .filter(
            (pol) =>
              pol.insuranceCompany ||
              pol.policyNumber ||
              pol.expiryDate ||
              pol.memberId ||
              pol.agentContactNumber
          )
      : [];

    const mf = formPolicies.mandatoryFields;
    const cleanDoctorName = isAdultOrKid ? sanitizeDoctorNameForSave(formState.doctorName) : '';
    const missingFields: string[] = [];

    if (isCatReq('fullName', true) && !formState.fullName.trim()) {
      missingFields.push(cat === 'pet' ? 'Pet Name' : cat === 'kid' ? "Child's Full Name" : cat === 'helmet' ? 'Owner / Rider Full Name' : 'Full Name');
    }

    if (cat === 'adult') {
      if ((isCatReq('bloodGroup', mf.bloodGroup)) && !formState.bloodGroup.trim()) missingFields.push('Blood Group');
      if (mf.dateOfBirth && isCatVisible('dateOfBirth') && !formState.dateOfBirth.trim()) missingFields.push('Date of Birth');
      if (mf.gender && isCatVisible('gender') && (!formState.gender.trim() || formState.gender === 'Prefer not to say')) {
        missingFields.push('Gender');
      }
      if (mf.photoUrl && !formState.photoUrl.trim()) missingFields.push('Patient Photo');
      if (mf.allergies && !mergedAllergies.trim()) missingFields.push('Allergies');
      if (mf.conditions && !mergedConditions.trim()) missingFields.push('Medical Conditions');
      if (mf.medications && !mergedMedications.trim()) missingFields.push('Current Medications');
      if (mf.medicalNotes && !formState.medicalNotes.trim()) missingFields.push('Clinical / Medical Notes');
      if ((mf.emergencyContacts || isCatReq('emergencyContacts', true)) && !cleanContacts.some((c) => c.name.trim() && c.phone.trim())) {
        missingFields.push('Emergency Contact (Name & Phone)');
      }
      if (mf.doctorDetails && (!cleanDoctorName || !formState.doctorPhone.trim())) missingFields.push('Primary Doctor Name & Phone');
      if (mf.hospitalDetails && (!formState.hospitalName.trim() || !formState.hospitalPhone.trim())) missingFields.push('Preferred Hospital Name & Phone');
      if (mf.ambulanceNumber && !formState.ambulanceNumber.trim()) missingFields.push('Ambulance Helpline');
      if (mf.address && !formState.address.trim()) missingFields.push('Residential / Dispatch Address');
      if (isCatReq('aadhaarNumber', false) && !cleanAadhaar && !formState.aadhaarDoc) missingFields.push('Aadhaar Number / Upload');
      if (isCatReq('panNumber', false) && !cleanPan && !formState.panDoc) missingFields.push('PAN Number / Upload');
    } else if (cat === 'kid') {
      if (isCatReq('bloodGroup', true) && !formState.bloodGroup.trim()) missingFields.push('Blood Group');
      if (isCatReq('guardianName', true) && !formState.guardianName.trim()) missingFields.push('Parent / Guardian Name');
      if (isCatReq('guardianPhone', true) && !formState.guardianPhone.trim()) missingFields.push('Parent / Guardian Mobile Number');
      if (mf.emergencyContacts && !cleanContacts.some((c) => c.name.trim() && c.phone.trim()) && !formState.guardianPhone.trim()) {
        missingFields.push('Parent / Emergency Contact');
      }
      if (mf.allergies && !mergedAllergies.trim()) missingFields.push('Allergies');
    } else if (cat === 'pet') {
      if (isCatReq('petType', true) && !formState.petType.trim()) missingFields.push('Pet Type');
      if (isCatReq('ownerName', true) && !formState.ownerName.trim()) missingFields.push('Owner Name');
      if (isCatReq('mobileNumber', true) && !formState.mobileNumber.trim()) missingFields.push('Owner Mobile Number');
    } else if (cat === 'helmet') {
      if (isCatReq('mobileNumber', true) && !formState.mobileNumber.trim()) missingFields.push('Rider Mobile Number');
      if (isCatReq('emergencyContacts', true) && !cleanContacts.some((c) => c.name.trim() && c.phone.trim())) {
        missingFields.push('Emergency Contact (Name & Phone)');
      }
    }

    if (
      isAdultOrKid &&
      mf.healthInsurance &&
      (!formState.hasHealthInsurance ||
        cleanInsurances.length === 0 ||
        cleanInsurances.some((p) => !p.insuranceCompany || !p.policyNumber || !p.expiryDate))
    ) {
      missingFields.push('Health / Medical Insurance (Company, Policy Number & Expiry Date)');
    }
    if (
      isAdultOrKid &&
      formState.hasHealthInsurance &&
      cleanInsurances.some((p) => !p.insuranceCompany || !p.policyNumber)
    ) {
      missingFields.push('Insurance Company & Policy Number for each added policy');
    }

    // Check any custom fields marked required by Admin
    const standardHandledKeys = new Set([
      'fullName', 'dateOfBirth', 'gender', 'bloodGroup', 'mobileNumber', 'emailAddress',
      'address', 'allergies', 'conditions', 'medications', 'medicalNotes', 'emergencyContacts',
      'aadhaarNumber', 'panNumber', 'guardianName', 'guardianPhone', 'guardianAltPhone',
      'guardianRelation', 'schoolName', 'petType', 'petBreed', 'petColor', 'petMicrochipOrId',
      'vaccinationDetails', 'vetName', 'ownerName', 'helmetType', 'helmetBrand', 'helmetColor',
      'helmetSerialNumber', 'emergencyInstructions',
    ]);
    for (const def of catFieldDefs) {
      if (!standardHandledKeys.has(def.key) && def.visible !== false && def.required) {
        if (!String(formState.customCategoryFields[def.key] || '').trim()) {
          missingFields.push(def.label);
        }
      }
    }

    if (missingFields.length > 0) {
      setProfileError(`Please complete mandatory field(s): ${missingFields.join(', ')}.`);
      return;
    }

    // Build combined formatted address if structured fields entered
    const combinedAddress = formState.address.trim() || [formState.city, formState.state, formState.pinCode].filter(Boolean).join(', ');
    const finalEmergencyContacts =
      cleanContacts.length > 0
        ? cleanContacts
        : cat === 'kid' && formState.guardianPhone.trim()
          ? [{ name: formState.guardianName.trim() || 'Parent / Guardian', relation: formState.guardianRelation.trim() || 'Parent', phone: formState.guardianPhone.trim() }]
          : cat === 'pet' && formState.mobileNumber.trim()
            ? [{ name: formState.ownerName.trim() || 'Pet Owner', relation: 'Owner', phone: formState.mobileNumber.trim() }]
            : cleanContacts;

    setBusy(true);
    try {
      const payload = {
        ...formState,
        profileCategory: cat,
        address: combinedAddress,
        doctorName: cleanDoctorName,
        allergies: mergedAllergies,
        conditions: mergedConditions,
        medications: mergedMedications,
        aadhaarNumber: cleanAadhaar,
        panNumber: cleanPan,
        aadhaarDoc: isAdultOrKid ? formState.aadhaarDoc : null,
        panDoc: isAdultOrKid ? formState.panDoc : null,
        hasHealthInsurance: isAdultOrKid ? formState.hasHealthInsurance : false,
        healthInsurances: cleanInsurances,
        emergencyContacts: finalEmergencyContacts,
      };
      setFormState((s) => ({ ...s, ...payload }));
      if (!activePatient) {
        const newId = makeId('pat');
        const created = await upsertPatientProfile(
          {
            id: newId,
            ownerId: firebaseUser.uid,
            publicSlug: makeSlug(),
            cardSerial: makeCardSerial(),
            ...payload,
            cardStatus: 'pending_payment',
            templateId: getDefaultTemplateIdForCategory(cat),
            approvalRequested: false,
            adminForcedVisibility: { ...DEFAULT_FORCED_VISIBILITY },
          },
          true,
          role,
          undefined,
          formPolicies.publicMandatoryFields
        );
        setPatients((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
        setSelectedPatientId(created.id);
      } else {
        await updateCustomerPatientFields(
          activePatient,
          payload,
          role,
          formPolicies.publicMandatoryFields
        );
      }
      setStatusMsg(`${getProfileCategoryLabel(cat)} profile, card visibility, and public privacy settings saved.`);
    } catch (err) {
      setProfileError(
        formatCustomerError(
          err,
          'Unable to save Medical Profile changes right now. Please verify your entries and try again.'
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSendUpiCollectRequest = () => {
    const product = selectedProduct;
    if (!product) {
      setStatusMsg('No compatible active products are currently available for this profile.');
      return null;
    }
    const cleanUpi = upiIdInput.trim();
    if (!isValidUpiId(cleanUpi)) {
      setUpiRequestError('Please enter a valid UPI ID (e.g. name@okicici or 9876543210@ybl).');
      return null;
    }
    const requestRef = `UPI-REQ-${Date.now().toString().slice(-6)}`;
    setUpiRequestError(null);
    const payload = {
      upiId: cleanUpi,
      requestRef,
      amount: product.price,
      currency: product.currency,
    };
    setUpiRequestSent(payload);
    if (!transactionRef.trim()) {
      setTransactionRef(requestRef);
    }
    return payload;
  };

  const buildOrderSnapshotPayload = (params: {
    orderId: string;
    product: ProductItem;
    paymentMethod: OrderRecord['paymentMethod'];
    transactionRef: string;
    fulfillmentStage: FulfillmentStage;
    upiId?: string;
    upiRequestStatus?: 'requested' | 'verified' | 'expired';
    gatewayOrderId?: string;
    gatewayPaymentId?: string;
    gatewayVerified?: boolean;
  }): Omit<OrderRecord, 'createdAt' | 'updatedAt'> => ({
    id: params.orderId,
    userId: firebaseUser!.uid,
    customerEmail: firebaseUser!.email || '',
    customerName: userProfile?.displayName || firebaseUser!.displayName || '',
    patientId: activePatient!.id,
    profileCategory: activePatient!.profileCategory || 'adult',
    productId: params.product.id,
    productName: params.product.name,
    productType: params.product.cardType,
    productPrice: Number(params.product.price) || 0,
    taxAmount: 0,
    amount: Number(params.product.price) || 0,
    currency: params.product.currency || 'INR',
    paymentMethod: params.paymentMethod,
    ...(params.upiId ? { upiId: params.upiId } : {}),
    ...(params.upiRequestStatus ? { upiRequestStatus: params.upiRequestStatus } : {}),
    transactionRef: params.transactionRef,
    status: 'pending',
    fulfillmentStage: params.fulfillmentStage,
    gatewayOrderId: params.gatewayOrderId || '',
    gatewayPaymentId: params.gatewayPaymentId || '',
    gatewayVerified: Boolean(params.gatewayVerified),
  });

  const handleRazorpayCheckout = async () => {
    if (!firebaseUser || !activePatient) return;
    const product = selectedProduct;
    if (!product || !isProductCompatibleWithCategory(product, activePatientCategory)) {
      setStatusMsg('Please select an active product compatible with this profile category.');
      openProductConfirmationForPatient(activePatient);
      return;
    }
    if (!paymentConfig.razorpayEnabled) {
      setStatusMsg('Razorpay checkout is currently disabled by the administrator.');
      return;
    }
    if (product.price <= 0) {
      setBusy(true);
      setStatusMsg(null);
      try {
        await upsertOrderForPatientCheckout({
          order: buildOrderSnapshotPayload({
            orderId: makeId('ord'),
            product,
            paymentMethod: 'razorpay',
            transactionRef: `FREE-${Date.now()}`,
            fulfillmentStage: 'pending_approval',
          }),
          patient: activePatient,
          origin: window.location.origin,
        });
        setStatusMsg('Complimentary order submitted for administrator activation.');
      } catch (err) {
        setStatusMsg(formatCustomerError(err, 'Unable to submit complimentary order.'));
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    let activeFirestoreOrderId = '';
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication token unavailable. Please sign in again.');

      const { orderId: firestoreOrderId } = await upsertOrderForPatientCheckout({
        order: buildOrderSnapshotPayload({
          orderId: makeId('ord'),
          product,
          paymentMethod: 'razorpay',
          transactionRef: '',
          fulfillmentStage: 'pending_payment',
        }),
        patient: activePatient,
        origin: window.location.origin,
      });
      activeFirestoreOrderId = firestoreOrderId;

      const createResp = await fetch('/api/payments/razorpay/create-order', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          productId: product.id,
          patientId: activePatient.id,
          receipt: firestoreOrderId,
          notes: {
            firestoreOrderId,
            patientId: activePatient.id,
            productId: product.id,
          },
          fallbackKeyId: paymentConfig.razorpayKeyId,
        }),
      });
      const createData = (await createResp.json().catch(() => ({}))) as {
        mode?: 'server_order' | 'client_only';
        keyId?: string;
        orderId?: string | null;
        amountPaise?: number;
        currency?: string;
        error?: string;
      };
      if (!createResp.ok || !createData.keyId) {
        throw new Error(createData.error || 'Unable to initialize Razorpay checkout.');
      }

      const loaded = await loadRazorpayCheckoutScript();
      const RazorpayCtor = (window as unknown as {
        Razorpay?: new (opts: Record<string, unknown>) => {
          open: () => void;
          on?: (event: string, cb: (payload: any) => void) => void;
        };
      }).Razorpay;
      if (!loaded || !RazorpayCtor) {
        throw new Error('Could not load Razorpay Checkout script. Please check your network or retry.');
      }

      let paymentFinished = false;
      const rzp = new RazorpayCtor({
        key: createData.keyId,
        amount: createData.amountPaise || Math.round(product.price * 100),
        currency: createData.currency || product.currency || 'INR',
        name: branding.brandName || 'LIFORA Health ID',
        description: `${product.name} — ${activePatient.fullName}`,
        ...(createData.orderId ? { order_id: createData.orderId } : {}),
        prefill: {
          name: activePatient.fullName || userProfile?.displayName || firebaseUser.displayName || '',
          email: firebaseUser.email || '',
        },
        theme: { color: branding.primaryColor || '#11126B' },
        handler: async (rzpRes: {
          razorpay_payment_id: string;
          razorpay_order_id?: string;
          razorpay_signature?: string;
        }) => {
          paymentFinished = true;
          try {
            let verified = false;
            if (rzpRes.razorpay_order_id && rzpRes.razorpay_signature) {
              const verifyResp = await fetch('/api/payments/razorpay/verify', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  ...rzpRes,
                  firestoreOrderId,
                }),
              });
              const verifyData = (await verifyResp.json().catch(() => ({}))) as {
                verified?: boolean;
                error?: string;
              };
              if (!verifyResp.ok && verifyData.error) {
                throw new Error(verifyData.error);
              }
              verified = Boolean(verifyData.verified);
            }
            await updateCustomerOrderPaymentResult({
              orderId: firestoreOrderId,
              status: 'pending',
              fulfillmentStage: 'pending_approval',
              paymentMethod: 'razorpay',
              transactionRef: rzpRes.razorpay_payment_id,
              gatewayOrderId: rzpRes.razorpay_order_id || createData.orderId || '',
              gatewayPaymentId: rzpRes.razorpay_payment_id,
              gatewayVerified: verified,
            });
            setTransactionRef('');
            setStatusMsg(
              `Razorpay payment ${rzpRes.razorpay_payment_id}${verified ? ' (Server Signature Verified)' : ''} recorded for ${product.name}! Your order is queued for administrator approval.`
            );
          } catch (err) {
            await updateCustomerOrderPaymentResult({
              orderId: firestoreOrderId,
              status: 'payment_failed',
              fulfillmentStage: 'payment_failed',
              paymentMethod: 'razorpay',
              transactionRef: rzpRes.razorpay_payment_id || '',
              gatewayVerified: false,
            }).catch(() => null);
            setStatusMsg(err instanceof Error ? err.message : 'Razorpay payment verification failed. You can retry with Pay Now.');
          } finally {
            setBusy(false);
          }
        },
        modal: {
          ondismiss: () => {
            if (!paymentFinished && activeFirestoreOrderId) {
              updateCustomerOrderPaymentResult({
                orderId: activeFirestoreOrderId,
                status: 'cancelled',
                fulfillmentStage: 'pending_payment',
                paymentMethod: 'razorpay',
                gatewayVerified: false,
              }).catch(() => null);
              setStatusMsg('Razorpay checkout was closed before completion. Click "Pay Now" anytime to retry without duplicate orders.');
            }
            setBusy(false);
          },
        },
      });
      if (typeof rzp.on === 'function') {
        rzp.on('payment.failed', () => {
          paymentFinished = true;
          if (activeFirestoreOrderId) {
            updateCustomerOrderPaymentResult({
              orderId: activeFirestoreOrderId,
              status: 'payment_failed',
              fulfillmentStage: 'payment_failed',
              paymentMethod: 'razorpay',
              gatewayVerified: false,
            }).catch(() => null);
          }
          setStatusMsg('Razorpay payment failed. Click "Pay Now" on your order to retry.');
          setBusy(false);
        });
      }
      rzp.open();
    } catch (err) {
      if (activeFirestoreOrderId) {
        await updateCustomerOrderPaymentResult({
          orderId: activeFirestoreOrderId,
          status: 'payment_failed',
          fulfillmentStage: 'payment_failed',
          paymentMethod: 'razorpay',
          gatewayVerified: false,
        }).catch(() => null);
      }
      setStatusMsg(err instanceof Error ? err.message : 'Razorpay initialization failed.');
      setBusy(false);
    }
  };

  const handleCashfreeCheckout = async () => {
    if (!firebaseUser || !activePatient) return;
    const product = selectedProduct;
    if (!product || !isProductCompatibleWithCategory(product, activePatientCategory)) {
      setStatusMsg('Please select an active product compatible with this profile category.');
      openProductConfirmationForPatient(activePatient);
      return;
    }
    if (!paymentConfig.cashfreeEnabled) {
      setStatusMsg('Cashfree checkout is currently disabled by the administrator.');
      return;
    }
    if (product.price <= 0) {
      setBusy(true);
      setStatusMsg(null);
      try {
        await upsertOrderForPatientCheckout({
          order: buildOrderSnapshotPayload({
            orderId: makeId('ord'),
            product,
            paymentMethod: 'cashfree',
            transactionRef: `FREE-${Date.now()}`,
            fulfillmentStage: 'pending_approval',
          }),
          patient: activePatient,
          origin: window.location.origin,
        });
        setStatusMsg('Complimentary order submitted for administrator activation.');
      } catch (err) {
        setStatusMsg(formatCustomerError(err, 'Unable to submit complimentary order.'));
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    let activeFirestoreOrderId = '';
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication token unavailable. Please sign in again.');
      const { orderId: firestoreOrderId } = await upsertOrderForPatientCheckout({
        order: buildOrderSnapshotPayload({
          orderId: makeId('ord'),
          product,
          paymentMethod: 'cashfree',
          transactionRef: '',
          fulfillmentStage: 'pending_payment',
        }),
        patient: activePatient,
        origin: window.location.origin,
      });
      activeFirestoreOrderId = firestoreOrderId;

      const cfMerchantOrderId = `cf_${firestoreOrderId.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 32)}_${Date.now().toString().slice(-6)}`;
      const createResp = await fetch('/api/payments/cashfree/create-order', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          orderId: cfMerchantOrderId,
          productId: product.id,
          patientId: activePatient.id,
          customerName: activePatient.fullName || userProfile?.displayName || firebaseUser.displayName || '',
          customerEmail: firebaseUser.email || '',
          customerPhone: activePatient.mobileNumber || activePatient.guardianPhone || activePatient.emergencyContacts?.[0]?.phone || '',
          fallbackAppId: paymentConfig.cashfreeAppId,
          fallbackEnvironment: paymentConfig.cashfreeEnvironment,
        }),
      });
      const createData = (await createResp.json().catch(() => ({}))) as {
        orderId?: string;
        cfOrderId?: string;
        paymentSessionId?: string;
        environment?: 'sandbox' | 'production';
        error?: string;
      };
      if (!createResp.ok || !createData.paymentSessionId || !createData.orderId) {
        throw new Error(createData.error || 'Unable to initialize Cashfree checkout.');
      }

      const loaded = await loadCashfreeCheckoutScript();
      const CashfreeFn = (window as unknown as {
        Cashfree?: (opts: { mode: 'sandbox' | 'production' }) => {
          checkout: (opts: {
            paymentSessionId: string;
            redirectTarget: '_modal' | '_self' | '_blank';
          }) => Promise<{ error?: { message?: string }; paymentDetails?: unknown }>;
        };
      }).Cashfree;
      if (!loaded || !CashfreeFn) {
        throw new Error(
          'Could not load Cashfree Checkout script. Please check your network connection and try again.'
        );
      }

      const cashfree = CashfreeFn({
        mode: createData.environment === 'production' ? 'production' : 'sandbox',
      });
      const checkoutResult = await cashfree.checkout({
        paymentSessionId: createData.paymentSessionId,
        redirectTarget: '_modal',
      });

      if (checkoutResult?.error) {
        await updateCustomerOrderPaymentResult({
          orderId: firestoreOrderId,
          status: 'payment_failed',
          fulfillmentStage: 'payment_failed',
          paymentMethod: 'cashfree',
          gatewayOrderId: createData.orderId,
          gatewayVerified: false,
        }).catch(() => null);
        throw new Error(checkoutResult.error.message || 'Cashfree payment was cancelled or failed. Click Pay Now to retry.');
      }

      const verifyResp = await fetch('/api/payments/cashfree/verify', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          orderId: createData.orderId,
          firestoreOrderId,
        }),
      });
      const verifyData = (await verifyResp.json().catch(() => ({}))) as {
        verified?: boolean;
        orderStatus?: string;
        paymentId?: string;
        error?: string;
      };
      if (!verifyResp.ok) {
        throw new Error(verifyData.error || 'Cashfree verification lookup failed.');
      }

      const txRef = verifyData.paymentId || createData.orderId;
      const isFailedOrder =
        verifyData.orderStatus &&
        ['EXPIRED', 'TERMINATED', 'FAILED', 'CANCELLED'].includes(verifyData.orderStatus.toUpperCase());
      await updateCustomerOrderPaymentResult({
        orderId: firestoreOrderId,
        status: isFailedOrder ? 'payment_failed' : 'pending',
        fulfillmentStage: isFailedOrder ? 'payment_failed' : 'pending_approval',
        paymentMethod: 'cashfree',
        transactionRef: txRef,
        gatewayOrderId: createData.orderId,
        gatewayPaymentId: verifyData.paymentId || txRef,
        gatewayVerified: Boolean(verifyData.verified),
      });
      setTransactionRef('');
      setStatusMsg(
        verifyData.verified
          ? `Cashfree payment ${txRef} verified! Your order for ${product.name} is queued for administrator approval.`
          : isFailedOrder
            ? `Cashfree reported status ${verifyData.orderStatus}. Click "Pay Now" to retry payment.`
            : `Cashfree order ${txRef} (${verifyData.orderStatus || 'PENDING'}) recorded. An administrator will verify and activate your card.`
      );
    } catch (err) {
      if (activeFirestoreOrderId) {
        await updateCustomerOrderPaymentResult({
          orderId: activeFirestoreOrderId,
          status: 'payment_failed',
          fulfillmentStage: 'payment_failed',
          paymentMethod: 'cashfree',
          gatewayVerified: false,
        }).catch(() => null);
      }
      setStatusMsg(err instanceof Error ? err.message : 'Cashfree initialization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !activePatient) return;
    if (enabledPaymentMethods.length === 0) {
      setStatusMsg('All payment methods are currently disabled by the administrator.');
      return;
    }
    if (!enabledPaymentMethods.some((m) => m.id === paymentMethod)) {
      setStatusMsg('The selected payment method is not enabled.');
      return;
    }
    const product = selectedProduct;
    if (!product || !isProductCompatibleWithCategory(product, activePatientCategory)) {
      setStatusMsg('Please select an active product compatible with this profile category.');
      openProductConfirmationForPatient(activePatient);
      return;
    }

    let cleanUpiId = '';
    let collectRef = '';
    if (paymentMethod === 'upi_id') {
      cleanUpiId = upiIdInput.trim();
      if (!isValidUpiId(cleanUpiId)) {
        setUpiRequestError('Please enter a valid UPI ID (e.g. name@okicici or 9876543210@ybl).');
        return;
      }
      const req = upiRequestSent && upiRequestSent.upiId === cleanUpiId
        ? upiRequestSent
        : handleSendUpiCollectRequest();
      if (!req) return;
      collectRef = req.requestRef;
    }

    setBusy(true);
    setStatusMsg(null);
    try {
      const orderId = makeId('ord');
      const fallbackPrefix =
        paymentMethod === 'razorpay'
          ? 'RZP'
          : paymentMethod === 'cashfree'
            ? 'CF'
            : paymentMethod === 'google_pay'
              ? 'GPAY'
              : 'UPI-REQ';
      await upsertOrderForPatientCheckout({
        order: buildOrderSnapshotPayload({
          orderId,
          product,
          paymentMethod,
          upiId: paymentMethod === 'upi_id' ? cleanUpiId : undefined,
          upiRequestStatus: paymentMethod === 'upi_id' ? 'requested' : undefined,
          transactionRef: transactionRef.trim() || collectRef || `${fallbackPrefix}-${Date.now()}`,
          fulfillmentStage: 'pending_approval',
        }),
        patient: activePatient,
        origin: window.location.origin,
      });
      setTransactionRef('');
      if (paymentMethod === 'upi_id') {
        setStatusMsg(
          `Payment request sent to UPI ID ${cleanUpiId} (${product.currency} ${product.price}). Approve it in your UPI app; your order is queued for verification.`
        );
      } else {
        setStatusMsg(
          `${formatPaymentMethodLabel(paymentMethod)} order submitted! Payment verification is pending administrator approval.`
        );
      }
    } catch (err) {
      setStatusMsg(formatCustomerError(err, 'Unable to place order. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const newTicketId = makeId('tkt');
      await createSupportTicket({
        id: newTicketId,
        userId: firebaseUser.uid,
        userName: (userProfile?.displayName || firebaseUser.displayName || 'Customer').slice(0, 120),
        userEmail: (userProfile?.email || firebaseUser.email || '').slice(0, 254),
        patientId: activePatient?.id || '',
        type: ticketType,
        subject: ticketSubject.trim(),
        message: ticketMessage.trim(),
        status: 'open',
      });
      setTicketSubject('');
      setTicketMessage('');
      setExpandedTicketId(newTicketId);
      setStatusMsg('Request submitted to LIFORA Support.');
    } catch (err) {
      setStatusMsg(formatCustomerError(err, 'Unable to submit support request. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePendingOrder = async (order: OrderRecord) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const patientPendingCards = cards.filter(
        (c) => c.patientId === order.patientId && c.productionStatus === 'pending'
      );
      const patientOrdersList = orders.filter((o) => o.patientId === order.patientId);
      await deleteCustomerPendingOrder({
        order,
        pendingCardsForPatient: patientPendingCards,
        remainingOrdersForPatient: patientOrdersList,
        actorRole: role,
      });
      setConfirmDeleteOrderId(null);
      setStatusMsg(`Removed "${order.productName}" (${order.currency} ${order.amount}) from your orders.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to delete order item.');
    } finally {
      setBusy(false);
    }
  };

  const handleMenuPublicProfile = () => {
    if (!activePatient) {
      setStatusMsg('Create a patient profile first and activate a plan to open your Public Profile.');
      return;
    }
    if (!hasActivePlan) {
      setStatusMsg(
        trialExpired
          ? 'Your 3-day trial plan has expired. Purchase or renew a plan to reactivate your Public Profile link.'
          : 'No active plan for this patient profile yet. Complete payment to activate your Public Profile link.'
      );
      setTab('orders');
      return;
    }
    if (isCardDisabledByUser) {
      setStatusMsg('Your card is currently disabled. Re-enable your card on the Overview page to restore public emergency access.');
      setTab('overview');
      return;
    }
    onNavigate(`/p/${activePatient.publicSlug}`);
  };

  const forcedPolicies = activePatient?.adminForcedVisibility || DEFAULT_FORCED_VISIBILITY;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Customer-Only Top Bar (No Admin/SuperAdmin links exposed!) */}
      <header className="bg-white border-b border-slate-200 px-6 py-2 no-print">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <img
              src={branding.logoUrl || '/assets/aistudio/lifora-logo-tight.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-16 sm:h-[72px] w-auto object-contain"
            />
          </div>

          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-600">
            {[
              { id: 'overview', label: 'Overview' },
              { id: 'profile', label: 'Medical Profile' },
              { id: 'vault', label: 'Medical Vault' },
              { id: 'preview', label: 'Card Preview' },
              { id: 'orders', label: 'Orders & Payments' },
              { id: 'support', label: 'Support & Replacement' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as CustomerTab)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  tab === item.id
                    ? 'border-blue-700 text-slate-950 font-semibold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                {item.label}
                {item.id === 'support' && customerActiveTickets.length > 0 && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                      customerNewReplies.length > 0
                        ? 'bg-rose-600 text-white'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {customerNewReplies.length > 0
                      ? customerNewReplies.length
                      : customerActiveTickets.length}
                  </span>
                )}
              </button>
            ))}

            <button
              type="button"
              onClick={handleMenuPublicProfile}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                isCardUsable
                  ? 'border-transparent text-[#354BFF] hover:text-[#11126B] font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
              title={
                isCardUsable
                  ? `Open ${publicProfilePath}`
                  : !hasActivePlan
                    ? 'Active plan required to activate your public profile link'
                    : 'Card disabled — re-enable your card on Overview'
              }
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Public Profile
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {(role === 'admin' || role === 'super_admin') && (
              <button
                type="button"
                onClick={() => onNavigate(role === 'super_admin' ? '/super-admin' : '/admin')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                {role === 'super_admin' ? 'Super Admin Console' : 'Admin Console'}
              </button>
            )}
            <span className="hidden sm:inline text-xs text-slate-500">
              {firebaseUser?.email}
            </span>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                onNavigate('/');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-6 py-8 flex-1 space-y-6">
        {/* Patient Profile Selector Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-slate-500">Active Patient Profile:</span>
            {patients.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activePatient?.id || ''}
                  onChange={(e) => {
                    setSelectedPatientId(e.target.value);
                    setConfirmDeleteOrderId(null);
                  }}
                  className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-medium bg-white"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} · {getProfileCategoryLabel(p.profileCategory)} ({p.cardSerial})
                    </option>
                  ))}
                </select>
                {activePatient && (
                  <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-indigo-50 text-[#11126B] border border-indigo-200">
                    {getProfileCategoryLabel(activePatient.profileCategory)}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-sm text-slate-600">No patient profile created yet</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {activePatient && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setProfilePendingDelete(activePatient)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Profile
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleCreateNewProfile}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Patient Profile
            </button>
          </div>
        </div>

        {profilePendingDelete && (
          <div className="bg-red-50 border border-red-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
            <div className="space-y-1">
              <p className="text-sm font-bold text-red-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                Delete Patient Profile: {profilePendingDelete.fullName} ({profilePendingDelete.cardSerial})?
              </p>
              <p className="text-xs text-red-800">
                This permanently removes only this patient profile, its public emergency link (/p/{profilePendingDelete.publicSlug}), associated cards, orders, and vault files. Your LIFORA account and other patient profiles will stay intact.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeleteSpecificProfile}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
              >
                {busy ? 'Deleting Profile...' : 'Confirm Delete Profile'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setProfilePendingDelete(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {statusMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-4 py-3 rounded-xl no-print">
            {statusMsg}
          </div>
        )}

        {profileError && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center justify-between gap-3 no-print">
            <span>{profileError}</span>
            <button
              type="button"
              onClick={() => setProfileError(null)}
              className="text-red-600 hover:text-red-800 shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {tab !== 'support' && customerActiveTickets.length > 0 && (
          <div
            className={`rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 border no-print ${
              customerNewReplies.length > 0
                ? 'bg-blue-50 border-blue-300 text-blue-950'
                : 'bg-slate-100 border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-center gap-2.5 text-xs min-w-0">
              <Bell
                className={`w-4 h-4 shrink-0 ${
                  customerNewReplies.length > 0 ? 'text-blue-700' : 'text-slate-600'
                }`}
              />
              <span className="truncate">
                {customerNewReplies.length > 0 ? (
                  <>
                    <strong>New Support Reply</strong> on &ldquo;{customerNewReplies[0].subject}&rdquo;
                  </>
                ) : (
                  <>
                    <strong>
                      {customerActiveTickets.length} Active Support{' '}
                      {customerActiveTickets.length === 1 ? 'Chat' : 'Chats'}
                    </strong>{' '}
                    — &ldquo;{customerActiveTickets[0].subject}&rdquo;
                  </>
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setTab('support');
                setExpandedTicketId(
                  customerNewReplies[0]?.id || customerActiveTickets[0]?.id || null
                );
              }}
              className={`px-3 py-1.5 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 ${
                customerNewReplies.length > 0
                  ? 'bg-blue-700 hover:bg-blue-800'
                  : 'bg-slate-800 hover:bg-slate-900'
              }`}
            >
              View Chat
            </button>
          </div>
        )}

        {/* Mobile Tab Selector */}
        <div className="flex md:hidden gap-1 overflow-x-auto pb-1 no-print">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'profile', label: 'Medical Profile' },
            { id: 'vault', label: 'Medical Vault' },
            { id: 'preview', label: 'Card Preview' },
            { id: 'orders', label: 'Orders' },
            { id: 'support', label: 'Support' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as CustomerTab)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                tab === item.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {item.label}
              {item.id === 'support' && customerActiveTickets.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                    customerNewReplies.length > 0
                      ? 'bg-rose-600 text-white'
                      : tab === item.id
                        ? 'bg-white/20 text-white'
                        : 'bg-blue-100 text-blue-800'
                  }`}
                >
                  {customerNewReplies.length > 0
                    ? customerNewReplies.length
                    : customerActiveTickets.length}
                </span>
              )}
            </button>
          ))}
          <button
            type="button"
            onClick={handleMenuPublicProfile}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
              isCardUsable
                ? 'bg-indigo-50 border border-indigo-200 text-[#354BFF]'
                : 'bg-slate-100 border border-slate-200 text-slate-400'
            }`}
          >
            <ExternalLink className="w-3 h-3" />
            Public Profile
          </button>
        </div>

        {tab === 'overview' && (
          <div className="space-y-6">
            {expiringInsuranceAlerts.length > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-amber-700" />
                    Health Insurance Renewal Reminder
                  </p>
                  {expiringInsuranceAlerts.map(({ policy, daysRemaining }) => (
                    <p key={policy.id} className="text-xs text-amber-900">
                      <span className="font-semibold">{policy.insuranceCompany}</span> (Policy:{' '}
                      <span className="font-mono">{policy.policyNumber}</span>){' '}
                      {daysRemaining !== null && daysRemaining < 0
                        ? `expired ${Math.abs(daysRemaining)} day(s) ago (${policy.expiryDate}).`
                        : daysRemaining === 0
                          ? `expires today (${policy.expiryDate}).`
                          : `expires in ${daysRemaining} day(s) (${policy.expiryDate}).`}
                      {policy.agentContactNumber ? ` · Agent: ${policy.agentContactNumber}` : ''}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setTab('profile')}
                  className="px-3.5 py-2 text-xs font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg whitespace-nowrap shrink-0"
                >
                  Manage Insurance Policies
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <UserCheck className="w-5 h-5 text-blue-700" />
                <p className="mt-3 text-xs text-slate-500">Account Access &amp; Plan</p>
                <p className="mt-1 text-xl font-bold text-slate-900">
                  {activePatient?.activePlanName || userProfile?.activePlanName || (
                    <span className="capitalize">
                      {userProfile?.accessType || 'standard'} · {userProfile?.status || 'active'}
                    </span>
                  )}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {trialRemainingLabel
                    ? trialRemainingLabel
                    : `Status: ${(userProfile?.status || 'active').toUpperCase()} · Role: Customer Portal`}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <HeartPulse className="w-5 h-5 text-red-600" />
                <p className="mt-3 text-xs text-slate-500">Patient Profiles</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">{patients.length}</p>
                <p className="mt-2 text-xs text-slate-500">
                  Card Status: {activePatient ? (isCardDisabledByUser ? 'Disabled by You' : activePatient.cardStatus) : 'Not set up'}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <CreditCard className="w-5 h-5 text-emerald-700" />
                <p className="mt-3 text-xs text-slate-500">Orders &amp; Cards (Selected Patient)</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                  {activePatientOrders.length} Orders · {activePatientCards.length} Cards
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {isCardUsable
                    ? trialRemainingLabel
                      ? `Trial Active (${trialRemainingLabel}) · ${publicProfilePath}`
                      : `${activePatient?.activePlanName ? `${activePatient.activePlanName} Active` : 'Plan Active'} · Public ID: ${publicProfilePath}`
                    : trialExpired
                      ? '3-Day Trial Expired — renew or purchase a plan'
                      : isCardDisabledByUser
                        ? 'Card Disabled — QR scan & NFC tap blocked'
                        : 'No active plan — complete payment to activate'}
                </p>
              </div>
            </div>

            {/* Dedicated Public Profile Link & Card Control on Overview */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#354BFF]">
                  Public Emergency Profile &amp; Card Access Control
                </p>
                {isCardUsable && activePatient ? (
                  <>
                    <p className="text-sm font-semibold text-slate-900">
                      {activePatient.fullName} ({activePatient.cardSerial})
                      {trialRemainingLabel && (
                        <span className="ml-2 text-xs font-semibold text-amber-700">
                          · {trialRemainingLabel}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-600">
                      Public Link (Read-Only):{' '}
                      <a
                        href={publicProfilePath}
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate(publicProfilePath);
                        }}
                        className="font-mono font-semibold text-[#354BFF] hover:underline break-all"
                      >
                        {publicProfileFullUrl}
                      </a>
                    </p>
                  </>
                ) : activePatient && trialExpired && !hasActivePlan ? (
                  <p className="text-sm text-red-700 font-medium">
                    Your 3-day trial plan for <span className="font-bold">{activePatient.fullName}</span> has expired. Card scan, download, copy, and public profile access are disabled until you purchase or renew a plan.
                  </p>
                ) : activePatient && hasActivePlan && isCardDisabledByUser ? (
                  <p className="text-sm text-amber-800 font-medium">
                    Card Disabled for <span className="font-bold">{activePatient.fullName}</span>. No medical information will be accessible when scanned via QR or tapped via NFC. Re-enable below at any time.
                  </p>
                ) : activePatient ? (
                  <p className="text-sm text-slate-600">
                    No active plan for <span className="font-semibold text-slate-900">{activePatient.fullName}</span>. Purchase a plan to enable card scan, download, copy, and public emergency link.
                  </p>
                ) : (
                  <p className="text-sm text-slate-600">
                    Create a patient profile and complete a plan purchase to generate your public emergency link.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {isCardUsable && activePatient ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleCopyOverviewLink('url')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {copiedLink === 'url' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedLink === 'url' ? 'Copied URL!' : 'Copy Public URL'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyOverviewLink('whatsapp')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {copiedLink === 'whatsapp' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                      {copiedLink === 'whatsapp' ? 'Copied Message!' : 'Copy Share Text'}
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(
                        `Emergency Medical Profile for ${activePatient.fullName} (LIFORA ID: ${activePatient.cardSerial}): ${publicProfileFullUrl}`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => setTab('preview')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#354BFF]" />
                      Print / Download Card
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate(publicProfilePath)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Public Profile
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggleDisableCard(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Power className="w-3.5 h-3.5" />
                      Disable Card
                    </button>
                  </>
                ) : activePatient && hasActivePlan && isCardDisabledByUser ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleDisableCard(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Power className="w-3.5 h-3.5" />
                    Re-enable Card Access
                  </button>
                ) : activePatient ? (
                  <button
                    type="button"
                    onClick={() => openProductConfirmationForPatient(activePatient)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0 shadow-xs"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {trialExpired ? 'Pay Now · Renew Plan' : 'Pay Now'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleCreateNewProfile}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Patient Profile
                  </button>
                )}
              </div>
            </div>

            {/* Danger Zone Separator & Deletion Controls */}
            <div className="border-t border-slate-300 pt-6 space-y-3">
              <h2 className="text-base font-bold text-red-700">Danger Zone</h2>
              {activePatient && (
                <div className="bg-white border border-red-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Trash2 className="w-4 h-4 text-red-600" />
                      Delete Specific Patient Profile
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Permanently delete <span className="font-semibold text-slate-900">{activePatient.fullName}</span> ({activePatient.cardSerial}), including its public emergency link, cards, orders, and vault files, without deleting your account or other profiles.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setProfilePendingDelete(activePatient)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-300 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Selected Profile
                  </button>
                </div>
              )}
              <div className="bg-white border border-red-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                      Account Privacy &amp; Permanent Deletion
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      {userProfile?.isTestUser
                        ? 'This protected test account can only be disabled or managed by an Administrator or Super Administrator.'
                        : 'Permanently delete your LIFORA account, all patient profiles, public emergency links, card records, orders, and uploaded medical vault files. This action cannot be undone.'}
                    </p>
                  </div>
                  {userProfile?.isTestUser ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap shrink-0">
                      <Lock className="w-3.5 h-3.5" />
                      Protected Test Account
                    </span>
                  ) : (
                    !showDeleteAccountBox && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowDeleteAccountBox(true);
                          setDeleteConfirmText('');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-300 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete My Account Permanently
                      </button>
                    )
                  )}
                </div>

                {!userProfile?.isTestUser && showDeleteAccountBox && (
                  <div className="border-t border-red-100 pt-4 space-y-3">
                    <p className="text-xs font-semibold text-red-800">
                      Type <span className="font-mono bg-red-100 px-1.5 py-0.5 rounded">DELETE</span> below to permanently erase your account and all stored medical data:
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={deleteConfirmText}
                        onChange={(e) => setDeleteConfirmText(e.target.value)}
                        placeholder="Type DELETE to confirm"
                        className="border border-red-300 rounded-lg px-3 py-2 text-sm font-mono w-60"
                      />
                      <button
                        type="button"
                        disabled={busy || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                        onClick={handleDeleteAccountPermanently}
                        className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
                      >
                        {busy ? 'Deleting Account...' : 'Confirm Permanent Deletion'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setShowDeleteAccountBox(false);
                          setDeleteConfirmText('');
                        }}
                        className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'profile' && (
          <form onSubmit={handleSaveProfile} noValidate className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900">
                    {formState.profileCategory === 'pet'
                      ? 'Pet Medical & Tag Profile'
                      : formState.profileCategory === 'kid'
                        ? 'Child Medical & Guardian Profile'
                        : formState.profileCategory === 'helmet'
                          ? 'Helmet Emergency Sticker / Tag Profile'
                          : 'Patient Medical & Visibility Profile'}
                  </h2>
                  <span className="px-2.5 py-0.5 text-[11px] font-bold rounded-md bg-indigo-50 text-[#11126B] border border-indigo-200">
                    {getProfileCategoryLabel(formState.profileCategory)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing category-specific fields for {getProfileCategoryLabel(formState.profileCategory)}. Fields marked with <span className="text-red-600 font-bold">*</span> are mandatory.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {otherCopySourcePatients.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCopyProfilePanel((v) => !v);
                      setCopyPendingConfirmOverwrite(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy From Existing Profile
                  </button>
                )}
                <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={formState.publicVisible}
                    onChange={(e) => setFormState((s) => ({ ...s, publicVisible: e.target.checked }))}
                    className="rounded border-slate-300"
                  />
                  Enable Card &amp; Public Emergency Access
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {busy ? 'Saving...' : 'Save Medical Profile'}
                </button>
              </div>
            </div>

            {showCopyProfilePanel && otherCopySourcePatients.length > 0 && (
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[#11126B] flex items-center gap-1.5">
                      <Copy className="w-3.5 h-3.5 text-[#354BFF]" />
                      Copy Information From Existing Profile
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Reuse shared contact, address, and emergency details into this {getProfileCategoryLabel(formState.profileCategory)} without linking records. Sensitive adult clinical history, Aadhaar, and PAN are never copied into Pet or Helmet profiles.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCopyProfilePanel(false);
                      setCopyPendingConfirmOverwrite(false);
                    }}
                    className="p-1 text-slate-500 hover:text-slate-800 rounded"
                    aria-label="Close copy panel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Source Profile
                    </label>
                    <select
                      value={copySourcePatientId}
                      onChange={(e) => {
                        setCopySourcePatientId(e.target.value);
                        setCopyPendingConfirmOverwrite(false);
                      }}
                      className="w-full border border-indigo-200 rounded-lg px-3 py-2 text-xs bg-white font-medium"
                    >
                      {otherCopySourcePatients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName} · {getProfileCategoryLabel(p.profileCategory)} ({p.cardSerial})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-4 md:pt-5 text-xs">
                    <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={copyGroupAddress}
                        onChange={(e) => {
                          setCopyGroupAddress(e.target.checked);
                          setCopyPendingConfirmOverwrite(false);
                        }}
                      />
                      Address / City / PIN
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={copyGroupEmergency}
                        onChange={(e) => {
                          setCopyGroupEmergency(e.target.checked);
                          setCopyPendingConfirmOverwrite(false);
                        }}
                      />
                      Emergency Contacts
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={copyGroupContact}
                        onChange={(e) => {
                          setCopyGroupContact(e.target.checked);
                          setCopyPendingConfirmOverwrite(false);
                        }}
                      />
                      {formState.profileCategory === 'kid'
                        ? 'Parent / Guardian Contact'
                        : formState.profileCategory === 'pet'
                          ? 'Owner Name / Phone / Email'
                          : 'Mobile / Email'}
                    </label>
                  </div>
                </div>

                {selectedCopySource && (
                  <div className="bg-white/90 border border-indigo-100 rounded-lg p-2.5 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p>
                        <span className="font-semibold text-slate-800">Address:</span>{' '}
                        {selectedCopySource.address || [selectedCopySource.city, selectedCopySource.state, selectedCopySource.pinCode].filter(Boolean).join(', ') || 'Not set'}
                      </p>
                      <p>
                        <span className="font-semibold text-slate-800">Emergency Contact:</span>{' '}
                        {selectedCopySource.emergencyContacts?.[0]
                          ? `${selectedCopySource.emergencyContacts[0].name} (${selectedCopySource.emergencyContacts[0].phone})`
                          : 'Not set'}
                      </p>
                    </div>
                    {copyPendingConfirmOverwrite ? (
                      <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
                        <span className="font-semibold text-amber-900">
                          Destination fields already have values. Overwrite?
                        </span>
                        <button
                          type="button"
                          onClick={() => applyCopyFromExistingProfile(true)}
                          className="px-2.5 py-1 text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-md"
                        >
                          Confirm Overwrite
                        </button>
                        <button
                          type="button"
                          onClick={() => setCopyPendingConfirmOverwrite(false)}
                          className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => applyCopyFromExistingProfile(false)}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                      >
                        Apply Selected Info
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 1. Profile Photograph Section */}
            <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-900">
                    {formState.profileCategory === 'pet'
                      ? 'Pet Photograph (Auto-Fit by Default)'
                      : formState.profileCategory === 'kid'
                        ? 'Child Photograph (Auto-Fit by Default)'
                        : formState.profileCategory === 'helmet'
                          ? 'Rider / Profile Photograph (Optional, Auto-Fit)'
                          : 'Patient Photograph (Auto-Fit by Default)'}{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.photoUrl && (
                      <span className="text-red-600">*</span>
                    )}
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Uploaded photos are automatically auto-fitted. Adjust size, move left/right/top/bottom, or crop anytime.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {formState.photoUrl ? (
                  <img
                    src={formState.photoUrl}
                    alt="Patient preview"
                    className={`w-20 h-20 object-contain bg-white p-0.5 border-2 border-[#354BFF]/30 shrink-0 shadow-xs ${
                      (() => {
                        const tpl = templates.find((t) => t.id === activePatient?.templateId);
                        return tpl?.backgroundStyle === 'clean_pearl' &&
                          !tpl?.frontImageUrl &&
                          !tpl?.backImageUrl &&
                          !tpl?.customTexts &&
                          !tpl?.fieldOffsets &&
                          !tpl?.layoutOptions
                          ? 'rounded-xl'
                          : 'rounded-full';
                      })()
                    }`}
                  />
                ) : (
                  <div
                    className={`w-20 h-20 bg-white border-2 border-dashed border-slate-300 flex items-center justify-center text-[11px] font-semibold text-slate-400 shrink-0 ${
                      (() => {
                        const tpl = templates.find((t) => t.id === activePatient?.templateId);
                        return tpl?.backgroundStyle === 'clean_pearl' &&
                          !tpl?.frontImageUrl &&
                          !tpl?.backImageUrl &&
                          !tpl?.customTexts &&
                          !tpl?.fieldOffsets &&
                          !tpl?.layoutOptions
                          ? 'rounded-xl'
                          : 'rounded-full';
                      })()
                    }`}
                  >
                    No Photo
                  </div>
                )}

                <div className="flex-1 min-w-[220px] flex flex-wrap items-center gap-2">
                  <input
                    ref={profilePhotoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => profilePhotoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {formState.photoUrl ? 'Upload New Photo' : 'Upload User Photo'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowProfilePhotoEditor(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#354BFF] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors"
                  >
                    <Crop className="w-3.5 h-3.5" />
                    Adjust Size / Move / Crop
                  </button>

                  {formState.photoUrl && (
                    <>
                      {rawUploadedPhotoUrl && (
                        <button
                          type="button"
                          onClick={handleResetPhotoToAutoFit}
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                        >
                          Auto-Fit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setFormState((s) => ({ ...s, photoUrl: '' }));
                          setRawUploadedPhotoUrl('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>
              <CardPhotoEditorModal
                isOpen={showProfilePhotoEditor}
                initialPhotoUrl={rawUploadedPhotoUrl || formState.photoUrl}
                frameShape={(() => {
                  const tpl = templates.find((t) => t.id === activePatient?.templateId);
                  return tpl?.backgroundStyle === 'clean_pearl' &&
                    !tpl?.frontImageUrl &&
                    !tpl?.backImageUrl &&
                    !tpl?.customTexts &&
                    !tpl?.fieldOffsets &&
                    !tpl?.layoutOptions
                    ? 'rounded'
                    : 'circle';
                })()}
                onClose={() => setShowProfilePhotoEditor(false)}
                onSave={(croppedDataUrl) => {
                  setFormState((s) => ({ ...s, photoUrl: croppedDataUrl }));
                  setShowProfilePhotoEditor(false);
                  setStatusMsg('Photo adjusted! Click "Save Medical Profile" to save your changes.');
                }}
              />
            </div>

            {/* Category-Specific Primary Identification & Medical Fields */}
            {formState.profileCategory === 'pet' ? (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Pet Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={formState.fullName}
                      onChange={(e) => setFormState((s) => ({ ...s, fullName: e.target.value }))}
                      placeholder="e.g. Bruno"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Pet Type <span className="text-red-600">*</span>
                    </label>
                    <select
                      value={formState.petType}
                      onChange={(e) => setFormState((s) => ({ ...s, petType: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="">Select Pet Type</option>
                      {['Dog', 'Cat', 'Bird', 'Rabbit', 'Other'].map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Breed</label>
                    <input
                      type="text"
                      value={formState.petBreed}
                      onChange={(e) => setFormState((s) => ({ ...s, petBreed: e.target.value }))}
                      placeholder="e.g. Labrador, Persian..."
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Gender</label>
                    <select
                      value={formState.gender}
                      onChange={(e) => setFormState((s) => ({ ...s, gender: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="Prefer not to say">Not specified</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Date Of Birth / Approximate Age</label>
                    <input
                      type="date"
                      value={formState.dateOfBirth}
                      onChange={(e) => setFormState((s) => ({ ...s, dateOfBirth: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Colour / Markings</label>
                    <input
                      type="text"
                      value={formState.petColor}
                      onChange={(e) => setFormState((s) => ({ ...s, petColor: e.target.value }))}
                      placeholder="e.g. Golden with white chest patch"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Microchip / Municipal Tag ID (Optional)</label>
                    <input
                      type="text"
                      value={formState.petMicrochipOrId}
                      onChange={(e) => setFormState((s) => ({ ...s, petMicrochipOrId: e.target.value }))}
                      placeholder="15-digit microchip or collar tag number"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-3">
                  <h3 className="text-xs font-bold text-emerald-950 uppercase tracking-wide">
                    Pet Owner Contact &amp; Address
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Owner Full Name <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={formState.ownerName}
                        onChange={(e) => setFormState((s) => ({ ...s, ownerName: e.target.value }))}
                        placeholder="Owner Name"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Owner Mobile Number <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={formState.mobileNumber}
                        onChange={(e) => setFormState((s) => ({ ...s, mobileNumber: e.target.value }))}
                        placeholder="+91 98..."
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Contact</label>
                      <input
                        type="text"
                        value={formState.guardianAltPhone}
                        onChange={(e) => setFormState((s) => ({ ...s, guardianAltPhone: e.target.value }))}
                        placeholder="Secondary phone"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Owner Email</label>
                      <input
                        type="email"
                        value={formState.emailAddress}
                        onChange={(e) => setFormState((s) => ({ ...s, emailAddress: e.target.value }))}
                        placeholder="owner@email.com"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Vaccination Details</label>
                    <input
                      type="text"
                      value={formState.vaccinationDetails}
                      onChange={(e) => setFormState((s) => ({ ...s, vaccinationDetails: e.target.value }))}
                      placeholder="Rabies, DHPPi up to date..."
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Vet Doctor / Clinic Name</label>
                    <input
                      type="text"
                      value={formState.vetName}
                      onChange={(e) => setFormState((s) => ({ ...s, vetName: e.target.value }))}
                      placeholder="Dr. / Pet Care Clinic"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Vet Clinic Phone</label>
                    <input
                      type="text"
                      value={formState.vetPhone}
                      onChange={(e) => setFormState((s) => ({ ...s, vetPhone: e.target.value }))}
                      placeholder="Vet helpline"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>
            ) : formState.profileCategory === 'helmet' ? (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Rider / Owner Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={formState.fullName}
                      onChange={(e) => setFormState((s) => ({ ...s, fullName: e.target.value }))}
                      placeholder="Rider Full Name"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Rider Mobile Number <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={formState.mobileNumber}
                      onChange={(e) => setFormState((s) => ({ ...s, mobileNumber: e.target.value }))}
                      placeholder="+91 98..."
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Contact</label>
                    <input
                      type="text"
                      value={formState.guardianAltPhone}
                      onChange={(e) => setFormState((s) => ({ ...s, guardianAltPhone: e.target.value }))}
                      placeholder="Secondary phone"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group (Optional)</label>
                    <select
                      value={formState.bloodGroup}
                      onChange={(e) => setFormState((s) => ({ ...s, bloodGroup: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="">Not specified</option>
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 space-y-3">
                  <h3 className="text-xs font-bold text-amber-950 uppercase tracking-wide">
                    Helmet &amp; Gear Details (Optional)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Helmet Type</label>
                      <select
                        value={formState.helmetType}
                        onChange={(e) => setFormState((s) => ({ ...s, helmetType: e.target.value }))}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      >
                        <option value="">Select Helmet Type</option>
                        {['Full-Face Motorcycle', 'Modular / Flip-Up', 'Open-Face', 'Cycling Helmet', 'Construction / Industrial', 'Other'].map((ht) => (
                          <option key={ht} value={ht}>{ht}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Helmet Brand</label>
                      <input
                        type="text"
                        value={formState.helmetBrand}
                        onChange={(e) => setFormState((s) => ({ ...s, helmetBrand: e.target.value }))}
                        placeholder="e.g. Royal Enfield, Axor, MT..."
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Helmet Colour</label>
                      <input
                        type="text"
                        value={formState.helmetColor}
                        onChange={(e) => setFormState((s) => ({ ...s, helmetColor: e.target.value }))}
                        placeholder="e.g. Matte Black / Neon"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Serial / Vehicle Reg. ID</label>
                      <input
                        type="text"
                        value={formState.helmetSerialNumber}
                        onChange={(e) => setFormState((s) => ({ ...s, helmetSerialNumber: e.target.value }))}
                        placeholder="Optional bike / gear ID"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono bg-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Emergency Responder Instructions</label>
                    <input
                      type="text"
                      value={formState.emergencyInstructions}
                      onChange={(e) => setFormState((s) => ({ ...s, emergencyInstructions: e.target.value }))}
                      placeholder="e.g. Do not remove helmet unless trained; call primary contact immediately"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    />
                  </div>
                </div>
              </div>
            ) : formState.profileCategory === 'kid' ? (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Child&apos;s Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={formState.fullName}
                      onChange={(e) => setFormState((s) => ({ ...s, fullName: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Date Of Birth <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="date"
                      value={formState.dateOfBirth}
                      onChange={(e) => setFormState((s) => ({ ...s, dateOfBirth: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Gender</label>
                    <select
                      value={formState.gender}
                      onChange={(e) => setFormState((s) => ({ ...s, gender: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="Prefer not to say">Prefer not to say</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                    <select
                      value={formState.bloodGroup}
                      onChange={(e) => setFormState((s) => ({ ...s, bloodGroup: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="">Not specified</option>
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-3">
                  <h3 className="text-xs font-bold text-[#11126B] uppercase tracking-wide">
                    Parent / Legal Guardian Information
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Parent / Guardian Name <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={formState.guardianName}
                        onChange={(e) => setFormState((s) => ({ ...s, guardianName: e.target.value }))}
                        placeholder="Full name of parent or guardian"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Relationship</label>
                      <input
                        type="text"
                        value={formState.guardianRelation}
                        onChange={(e) => setFormState((s) => ({ ...s, guardianRelation: e.target.value }))}
                        placeholder="Mother, Father, Guardian..."
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Parent / Guardian Mobile <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={formState.guardianPhone}
                        onChange={(e) => setFormState((s) => ({ ...s, guardianPhone: e.target.value }))}
                        placeholder="+91 98..."
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Contact</label>
                      <input
                        type="text"
                        value={formState.guardianAltPhone}
                        onChange={(e) => setFormState((s) => ({ ...s, guardianAltPhone: e.target.value }))}
                        placeholder="Secondary guardian phone"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Parent Email</label>
                      <input
                        type="email"
                        value={formState.emailAddress}
                        onChange={(e) => setFormState((s) => ({ ...s, emailAddress: e.target.value }))}
                        placeholder="parent@email.com"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">School / Daycare Name (Optional)</label>
                      <input
                        type="text"
                        value={formState.schoolName}
                        onChange={(e) => setFormState((s) => ({ ...s, schoolName: e.target.value }))}
                        placeholder="School or daycare center"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Full Name{' '}
                      {formPolicies.mandatoryFields.fullName && <span className="text-red-600">*</span>}
                    </label>
                    <input
                      type="text"
                      value={formState.fullName}
                      onChange={(e) => setFormState((s) => ({ ...s, fullName: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Date Of Birth{' '}
                      {formPolicies.mandatoryFields.dateOfBirth && <span className="text-red-600">*</span>}
                    </label>
                    <input
                      type="date"
                      value={formState.dateOfBirth}
                      onChange={(e) => setFormState((s) => ({ ...s, dateOfBirth: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Gender {formPolicies.mandatoryFields.gender && <span className="text-red-600">*</span>}
                    </label>
                    <select
                      value={formState.gender}
                      onChange={(e) => setFormState((s) => ({ ...s, gender: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="Prefer not to say">Prefer not to say</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Blood Group{' '}
                      {formPolicies.mandatoryFields.bloodGroup && <span className="text-red-600">*</span>}
                    </label>
                    <select
                      value={formState.bloodGroup}
                      onChange={(e) => setFormState((s) => ({ ...s, bloodGroup: e.target.value }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      {!formPolicies.mandatoryFields.bloodGroup && (
                        <option value="">Not specified</option>
                      )}
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
                    <input
                      type="text"
                      value={formState.mobileNumber}
                      onChange={(e) => setFormState((s) => ({ ...s, mobileNumber: e.target.value }))}
                      placeholder="+91 98..."
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                    <input
                      type="email"
                      value={formState.emailAddress}
                      onChange={(e) => setFormState((s) => ({ ...s, emailAddress: e.target.value }))}
                      placeholder="name@email.com"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Allergies / Conditions / Medications / Structured Address / Notes */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Allergies (+ Add multiple) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Allergies {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.allergies && <span className="text-red-600">*</span>}
                  </label>
                  <button
                    type="button"
                    onClick={() => setAllergyItems((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                </div>
                <div className="space-y-2">
                  {allergyItems.map((val, idx) => (
                    <div key={`allergy-${idx}`} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => {
                          const next = [...allergyItems];
                          next[idx] = e.target.value;
                          setAllergyItems(next);
                        }}
                        placeholder={
                          formState.profileCategory === 'pet'
                            ? 'Chicken, Flea medication, Pollen...'
                            : idx === 0
                              ? 'Penicillin, Peanuts, Dust...'
                              : `Additional allergy #${idx + 1}`
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                      {allergyItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setAllergyItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove allergy"
                          className="p-2 text-slate-400 hover:text-red-600 rounded-lg border border-slate-200 hover:border-red-200 bg-white shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Medical Conditions (+ Add multiple) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Medical Conditions{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.conditions && <span className="text-red-600">*</span>}
                  </label>
                  <button
                    type="button"
                    onClick={() => setConditionItems((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                </div>
                <div className="space-y-2">
                  {conditionItems.map((val, idx) => (
                    <div key={`cond-${idx}`} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => {
                          const next = [...conditionItems];
                          next[idx] = e.target.value;
                          setConditionItems(next);
                        }}
                        placeholder={
                          formState.profileCategory === 'pet'
                            ? 'Hip dysplasia, Seizures...'
                            : idx === 0
                              ? 'Hypertension, Asthma, Diabetes...'
                              : `Additional condition #${idx + 1}`
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                      {conditionItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setConditionItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove medical condition"
                          className="p-2 text-slate-400 hover:text-red-600 rounded-lg border border-slate-200 hover:border-red-200 bg-white shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Current Medications (+ Add multiple) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Current Medications{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.medications && <span className="text-red-600">*</span>}
                  </label>
                  <button
                    type="button"
                    onClick={() => setMedicationItems((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                </div>
                <div className="space-y-2">
                  {medicationItems.map((val, idx) => (
                    <div key={`med-${idx}`} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => {
                          const next = [...medicationItems];
                          next[idx] = e.target.value;
                          setMedicationItems(next);
                        }}
                        placeholder={idx === 0 ? 'Medication name & dosage...' : `Additional medication #${idx + 1}`}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                      {medicationItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setMedicationItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove medication"
                          className="p-2 text-slate-400 hover:text-red-600 rounded-lg border border-slate-200 hover:border-red-200 bg-white shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {formState.profileCategory === 'pet'
                    ? 'Pet Care & Emergency Notes'
                    : 'Clinical / Emergency Notes'}{' '}
                  {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.medicalNotes && <span className="text-red-600">*</span>}
                </label>
                <input
                  type="text"
                  value={formState.medicalNotes}
                  onChange={(e) => setFormState((s) => ({ ...s, medicalNotes: e.target.value }))}
                  placeholder={
                    formState.profileCategory === 'pet'
                      ? 'Temperament, special diet, microchip registry...'
                      : 'Pacemaker, special instructions for paramedics...'
                  }
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            {/* Structured Address / Location */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {formState.profileCategory === 'helmet'
                    ? 'Address (Optional)'
                    : 'Residential / Dispatch Address'}{' '}
                  {(formState.profileCategory === 'adult' && formPolicies.mandatoryFields.address) ||
                  formState.profileCategory === 'kid' ||
                  formState.profileCategory === 'pet' ? (
                    <span className="text-red-600">*</span>
                  ) : null}
                </label>
                <input
                  type="text"
                  value={formState.address}
                  onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))}
                  placeholder="House / Street / Locality..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  value={formState.city}
                  onChange={(e) => setFormState((s) => ({ ...s, city: e.target.value }))}
                  placeholder="City"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                  <input
                    type="text"
                    value={formState.state}
                    onChange={(e) => setFormState((s) => ({ ...s, state: e.target.value }))}
                    placeholder="State"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">PIN Code</label>
                  <input
                    type="text"
                    value={formState.pinCode}
                    onChange={(e) => setFormState((s) => ({ ...s, pinCode: e.target.value }))}
                    placeholder="411001"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Doctor / Hospital / Organ Donor — shown only for Adult & Kid */}
            {(formState.profileCategory === 'adult' || formState.profileCategory === 'kid') && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {formState.profileCategory === 'kid' ? 'Pediatrician / Primary Doctor' : 'Primary Doctor Name'}{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.doctorDetails && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={formState.doctorName}
                    placeholder="Dr. Full Name"
                    onChange={(e) => setFormState((s) => ({ ...s, doctorName: e.target.value }))}
                    onBlur={() =>
                      setFormState((s) => ({ ...s, doctorName: withDoctorPrefix(s.doctorName) }))
                    }
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Doctor Phone{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.doctorDetails && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={formState.doctorPhone}
                    onChange={(e) => setFormState((s) => ({ ...s, doctorPhone: e.target.value }))}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ambulance Number{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.ambulanceNumber && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={formState.ambulanceNumber}
                    onChange={(e) => setFormState((s) => ({ ...s, ambulanceNumber: e.target.value }))}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Preferred Hospital{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.hospitalDetails && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={formState.hospitalName}
                    onChange={(e) => setFormState((s) => ({ ...s, hospitalName: e.target.value }))}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Hospital Phone{' '}
                    {formState.profileCategory === 'adult' && formPolicies.mandatoryFields.hospitalDetails && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="text"
                    value={formState.hospitalPhone}
                    onChange={(e) => setFormState((s) => ({ ...s, hospitalPhone: e.target.value }))}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                {formState.profileCategory === 'adult' && (
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={formState.organDonor}
                        onChange={(e) => setFormState((s) => ({ ...s, organDonor: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      Registered Organ Donor
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Dynamic Admin-Defined Extra Category Fields */}
            {(() => {
              const standardHandledKeys = new Set([
                'photoUrl', 'fullName', 'dateOfBirth', 'gender', 'bloodGroup', 'mobileNumber',
                'emailAddress', 'allergies', 'conditions', 'medications', 'address', 'city',
                'state', 'pinCode', 'medicalNotes', 'doctorName', 'doctorPhone', 'hospitalName',
                'hospitalPhone', 'ambulanceNumber', 'organDonor', 'emergencyContacts',
                'aadhaarNumber', 'panNumber', 'healthInsurance', 'guardianName', 'guardianPhone',
                'guardianAltPhone', 'guardianRelation', 'schoolName', 'petType', 'petBreed',
                'petColor', 'petMicrochipOrId', 'vaccinationDetails', 'vetName', 'vetPhone',
                'ownerName', 'helmetType', 'helmetBrand', 'helmetColor', 'helmetSerialNumber',
                'emergencyInstructions',
              ]);
              const extraDefs = getCategoryFieldDefinitions(formState.profileCategory).filter(
                (def) => def.visible !== false && !standardHandledKeys.has(def.key)
              );
              if (extraDefs.length === 0) return null;
              return (
                <div className="border-t border-slate-100 pt-4 space-y-3">
                  <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                    Additional {getProfileCategoryLabel(formState.profileCategory)} Details
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {extraDefs.map((def) => (
                      <div key={def.key}>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {def.label} {def.required && <span className="text-red-600">*</span>}
                        </label>
                        {def.type === 'select' && def.options && def.options.length > 0 ? (
                          <select
                            value={formState.customCategoryFields[def.key] || ''}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                customCategoryFields: {
                                  ...s.customCategoryFields,
                                  [def.key]: e.target.value,
                                },
                              }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                          >
                            <option value="">Select</option>
                            {def.options.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={def.type === 'date' ? 'date' : 'text'}
                            value={formState.customCategoryFields[def.key] || ''}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                customCategoryFields: {
                                  ...s.customCategoryFields,
                                  [def.key]: e.target.value,
                                },
                              }))
                            }
                            placeholder={`Enter ${def.label}`}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Emergency Contacts (Up to 2) */}
            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Emergency Contacts (Up to 2){' '}
                  {formPolicies.mandatoryFields.emergencyContacts && <span className="text-red-600">*</span>}
                </h3>
                {formState.emergencyContacts.length < 2 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((s) => ({
                        ...s,
                        emergencyContacts: [
                          ...s.emergencyContacts.slice(0, 1),
                          { name: '', relation: '', phone: '' },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Emergency Contact
                  </button>
                ) : (
                  <span className="text-[11px] font-medium text-slate-500">
                    2 / 2 contacts added
                  </span>
                )}
              </div>

              <div className="space-y-3">
                {formState.emergencyContacts.slice(0, 2).map((contact, idx) => (
                  <div
                    key={`ec-${idx}`}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">
                        {idx === 0 ? 'Primary Emergency Contact' : 'Secondary Emergency Contact'}
                      </span>
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setFormState((s) => ({
                              ...s,
                              emergencyContacts: s.emergencyContacts.filter((_, i) => i !== idx),
                            }))
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:underline"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Contact Name
                        </label>
                        <input
                          type="text"
                          placeholder="Contact Name"
                          value={contact.name || ''}
                          onChange={(e) => {
                            const next = [...formState.emergencyContacts];
                            next[idx] = {
                              ...(next[idx] || { name: '', relation: '', phone: '' }),
                              name: e.target.value,
                            };
                            setFormState((s) => ({ ...s, emergencyContacts: next }));
                          }}
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Relation
                        </label>
                        <input
                          type="text"
                          placeholder="Relation"
                          value={contact.relation || ''}
                          onChange={(e) => {
                            const next = [...formState.emergencyContacts];
                            next[idx] = {
                              ...(next[idx] || { name: '', relation: '', phone: '' }),
                              relation: e.target.value,
                            };
                            setFormState((s) => ({ ...s, emergencyContacts: next }));
                          }}
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Phone Number
                        </label>
                        <input
                          type="text"
                          placeholder="Phone Number"
                          value={contact.phone || ''}
                          onChange={(e) => {
                            const next = [...formState.emergencyContacts];
                            next[idx] = {
                              ...(next[idx] || { name: '', relation: '', phone: '' }),
                              phone: e.target.value,
                            };
                            setFormState((s) => ({ ...s, emergencyContacts: next }));
                          }}
                          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {(formState.profileCategory === 'adult' || formState.profileCategory === 'kid') && (
              <>
            {/* Government IDs & Document Upload (Optional) */}
            <div className="border-t border-slate-100 pt-4">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-700" />
                  Government IDs &amp; Card Uploads (Optional){' '}
                  {(formPolicies.mandatoryFields.aadhaarNumber || formPolicies.mandatoryFields.panNumber) && (
                    <span className="text-red-600">*</span>
                  )}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Optional: upload your Aadhaar and PAN card copies (image or PDF, max 5 MB) for verification. Both IDs are hidden from your Public Profile by default; if enabled publicly, only the last 4 digits of Aadhaar and last 5 characters of PAN are visible.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(() => {
                  const aadhaarPolicy = forcedPolicies.showAadhaar || 'auto';
                  const aadhaarLocked = aadhaarPolicy !== 'auto';
                  const aadhaarVisible =
                    aadhaarPolicy === 'force_on'
                      ? true
                      : aadhaarPolicy === 'force_off'
                        ? false
                        : formState.visibilitySettings.showAadhaar === true;
                  const aadhaarPreview = maskAadhaarNumber(formState.aadhaarNumber);

                  const aadhaarDocPolicy = forcedPolicies.showAadhaarDoc || 'auto';
                  const aadhaarDocLocked = aadhaarDocPolicy !== 'auto';
                  const aadhaarDocVisible =
                    aadhaarDocPolicy === 'force_on'
                      ? true
                      : aadhaarDocPolicy === 'force_off'
                        ? false
                        : formState.visibilitySettings.showAadhaarDoc === true;

                  const panPolicy = forcedPolicies.showPan || 'auto';
                  const panLocked = panPolicy !== 'auto';
                  const panVisible =
                    panPolicy === 'force_on'
                      ? true
                      : panPolicy === 'force_off'
                        ? false
                        : formState.visibilitySettings.showPan === true;
                  const panPreview = maskPanNumber(formState.panNumber);

                  const panDocPolicy = forcedPolicies.showPanDoc || 'auto';
                  const panDocLocked = panDocPolicy !== 'auto';
                  const panDocVisible =
                    panDocPolicy === 'force_on'
                      ? true
                      : panDocPolicy === 'force_off'
                        ? false
                        : formState.visibilitySettings.showPanDoc === true;

                  return (
                    <>
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Aadhaar Card Number{' '}
                            {formPolicies.mandatoryFields.aadhaarNumber && (
                              <span className="text-red-600">*</span>
                            )}
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={14}
                            placeholder="12-digit Aadhaar (e.g. 1234 5678 9012)"
                            value={formState.aadhaarNumber}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                aadhaarNumber: e.target.value.replace(/[^\d\s-]/g, '').slice(0, 14),
                              }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono bg-white"
                          />
                        </div>

                        <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-700">
                              Upload Aadhaar Card (Image / PDF)
                            </span>
                            <input
                              ref={aadhaarFileInputRef}
                              type="file"
                              accept="image/*,.pdf,application/pdf"
                              onChange={(e) => handleIdentityDocUpload('aadhaar', e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={identityDocBusy === 'aadhaar' || busy}
                              onClick={() => aadhaarFileInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md"
                            >
                              <Upload className="w-3 h-3" />
                              {identityDocBusy === 'aadhaar'
                                ? 'Uploading...'
                                : formState.aadhaarDoc
                                  ? 'Replace Aadhaar'
                                  : 'Upload Aadhaar'}
                            </button>
                          </div>
                          {formState.aadhaarDoc ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100">
                              <span className="font-medium text-slate-800 truncate max-w-[200px]">
                                {formState.aadhaarDoc.fileName} ({formatDocBytes(formState.aadhaarDoc.fileSize)})
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleIdentityDocAccess('aadhaar', 'inline')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded"
                                >
                                  <Eye className="w-3 h-3" />
                                  View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleIdentityDocAccess('aadhaar', 'attachment')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                                >
                                  <Download className="w-3 h-3" />
                                  Download
                                </button>
                                <button
                                  type="button"
                                  disabled={identityDocBusy === 'aadhaar'}
                                  onClick={() => handleIdentityDocRemove('aadhaar')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400">No Aadhaar file uploaded yet (max 5 MB).</p>
                          )}
                        </div>

                        <div className="space-y-2 pt-0.5">
                          <label
                            className={`flex items-center gap-2 text-xs ${
                              aadhaarLocked ? 'text-slate-400' : 'text-slate-700 cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={aadhaarLocked}
                              checked={aadhaarVisible}
                              onChange={(e) =>
                                setFormState((s) => ({
                                  ...s,
                                  visibilitySettings: {
                                    ...s.visibilitySettings,
                                    showAadhaar: e.target.checked,
                                  },
                                }))
                              }
                            />
                            <span>
                              Show Aadhaar Number on Public Profile (only last 4 digits visible)
                              {aadhaarPolicy === 'force_off'
                                ? ' (Hidden by Policy)'
                                : aadhaarPolicy === 'force_on'
                                  ? ' (Mandatory)'
                                  : ''}
                            </span>
                          </label>

                          <label
                            className={`flex items-center gap-2 text-xs ${
                              aadhaarDocLocked ? 'text-slate-400' : 'text-slate-700 cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={aadhaarDocLocked}
                              checked={aadhaarDocVisible}
                              onChange={(e) =>
                                setFormState((s) => ({
                                  ...s,
                                  visibilitySettings: {
                                    ...s.visibilitySettings,
                                    showAadhaarDoc: e.target.checked,
                                  },
                                }))
                              }
                            />
                            <span>
                              Show Uploaded Aadhaar Card Image on Public Profile
                              {aadhaarDocPolicy === 'force_off'
                                ? ' (Hidden by Policy)'
                                : aadhaarDocPolicy === 'force_on'
                                  ? ' (Mandatory)'
                                  : ''}
                            </span>
                          </label>
                        </div>

                        <p className="text-[11px] text-slate-600">
                          {aadhaarVisible || aadhaarDocVisible ? (
                            <>
                              Public display:{' '}
                              {aadhaarVisible && (
                                <span className="font-mono font-semibold text-slate-900">
                                  {aadhaarPreview || 'No number entered'}
                                </span>
                              )}
                              {aadhaarVisible && aadhaarDocVisible && ' · '}
                              {aadhaarDocVisible && (
                                <span className="font-semibold text-emerald-700">
                                  {formState.aadhaarDoc
                                    ? 'Uploaded Aadhaar image visible'
                                    : 'Upload Aadhaar image to display publicly'}
                                </span>
                              )}
                            </>
                          ) : (
                            'Number & uploaded image hidden from public profile (saved privately only).'
                          )}
                        </p>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            PAN Card Number{' '}
                            {formPolicies.mandatoryFields.panNumber && (
                              <span className="text-red-600">*</span>
                            )}
                          </label>
                          <input
                            type="text"
                            maxLength={10}
                            placeholder="10-character PAN (e.g. ABCDE1234F)"
                            value={formState.panNumber}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                panNumber: e.target.value
                                  .replace(/[^a-zA-Z0-9]/g, '')
                                  .toUpperCase()
                                  .slice(0, 10),
                              }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono uppercase bg-white"
                          />
                        </div>

                        <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-700">
                              Upload PAN Card (Image / PDF)
                            </span>
                            <input
                              ref={panFileInputRef}
                              type="file"
                              accept="image/*,.pdf,application/pdf"
                              onChange={(e) => handleIdentityDocUpload('pan', e)}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={identityDocBusy === 'pan' || busy}
                              onClick={() => panFileInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md"
                            >
                              <Upload className="w-3 h-3" />
                              {identityDocBusy === 'pan'
                                ? 'Uploading...'
                                : formState.panDoc
                                  ? 'Replace PAN'
                                  : 'Upload PAN'}
                            </button>
                          </div>
                          {formState.panDoc ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100">
                              <span className="font-medium text-slate-800 truncate max-w-[200px]">
                                {formState.panDoc.fileName} ({formatDocBytes(formState.panDoc.fileSize)})
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleIdentityDocAccess('pan', 'inline')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded"
                                >
                                  <Eye className="w-3 h-3" />
                                  View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleIdentityDocAccess('pan', 'attachment')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                                >
                                  <Download className="w-3 h-3" />
                                  Download
                                </button>
                                <button
                                  type="button"
                                  disabled={identityDocBusy === 'pan'}
                                  onClick={() => handleIdentityDocRemove('pan')}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400">No PAN file uploaded yet (max 5 MB).</p>
                          )}
                        </div>

                        <div className="space-y-2 pt-0.5">
                          <label
                            className={`flex items-center gap-2 text-xs ${
                              panLocked ? 'text-slate-400' : 'text-slate-700 cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={panLocked}
                              checked={panVisible}
                              onChange={(e) =>
                                setFormState((s) => ({
                                  ...s,
                                  visibilitySettings: {
                                    ...s.visibilitySettings,
                                    showPan: e.target.checked,
                                  },
                                }))
                              }
                            />
                            <span>
                              Show PAN Number on Public Profile (only last 5 digits visible)
                              {panPolicy === 'force_off'
                                ? ' (Hidden by Policy)'
                                : panPolicy === 'force_on'
                                  ? ' (Mandatory)'
                                  : ''}
                            </span>
                          </label>

                          <label
                            className={`flex items-center gap-2 text-xs ${
                              panDocLocked ? 'text-slate-400' : 'text-slate-700 cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={panDocLocked}
                              checked={panDocVisible}
                              onChange={(e) =>
                                setFormState((s) => ({
                                  ...s,
                                  visibilitySettings: {
                                    ...s.visibilitySettings,
                                    showPanDoc: e.target.checked,
                                  },
                                }))
                              }
                            />
                            <span>
                              Show Uploaded PAN Card Image on Public Profile
                              {panDocPolicy === 'force_off'
                                ? ' (Hidden by Policy)'
                                : panDocPolicy === 'force_on'
                                  ? ' (Mandatory)'
                                  : ''}
                            </span>
                          </label>
                        </div>

                        <p className="text-[11px] text-slate-600">
                          {panVisible || panDocVisible ? (
                            <>
                              Public display:{' '}
                              {panVisible && (
                                <span className="font-mono font-semibold text-slate-900">
                                  {panPreview || 'No PAN entered'}
                                </span>
                              )}
                              {panVisible && panDocVisible && ' · '}
                              {panDocVisible && (
                                <span className="font-semibold text-emerald-700">
                                  {formState.panDoc
                                    ? 'Uploaded PAN image visible'
                                    : 'Upload PAN image to display publicly'}
                                </span>
                              )}
                            </>
                          ) : (
                            'Number & uploaded image hidden from public profile (saved privately only).'
                          )}
                        </p>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>

            {/* Health / Medical Insurance Policies */}
            <div className="border-t border-slate-100 pt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-700" />
                    Health / Medical Insurance{' '}
                    {formPolicies.mandatoryFields.healthInsurance && (
                      <span className="text-red-600">*</span>
                    )}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Add one or more health insurance policies, set renewal reminders, and control whether each policy appears on your Public Emergency Profile. Upload full policy PDFs inside Medical Vault → Health Insurance.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((s) => ({
                        ...s,
                        hasHealthInsurance: true,
                        healthInsurances:
                          s.healthInsurances.length > 0
                            ? s.healthInsurances
                            : [createEmptyInsurancePolicy()],
                      }))
                    }
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                      formState.hasHealthInsurance
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Yes, Have Insurance
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((s) => ({
                        ...s,
                        hasHealthInsurance: false,
                      }))
                    }
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                      !formState.hasHealthInsurance
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    No
                  </button>
                </div>
              </div>

              {formState.hasHealthInsurance && (
                <div className="space-y-3">
                  {formState.healthInsurances.map((policy, idx) => (
                    <div
                      key={policy.id || `ins-${idx}`}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                          Policy #{idx + 1}
                        </span>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={policy.showOnPublicProfile !== false}
                              onChange={(e) => {
                                const next = [...formState.healthInsurances];
                                next[idx] = { ...policy, showOnPublicProfile: e.target.checked };
                                setFormState((s) => ({ ...s, healthInsurances: next }));
                              }}
                            />
                            Show on Public Profile
                          </label>
                          {formState.healthInsurances.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setFormState((s) => ({
                                  ...s,
                                  healthInsurances: s.healthInsurances.filter((_, i) => i !== idx),
                                }))
                              }
                              className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:underline"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remove
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Insurance Company <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. HDFC ERGO, Star Health, ICICI Lombard"
                            value={policy.insuranceCompany}
                            onChange={(e) => {
                              const next = [...formState.healthInsurances];
                              next[idx] = { ...policy, insuranceCompany: e.target.value };
                              setFormState((s) => ({ ...s, healthInsurances: next }));
                            }}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Customer / Client / Member ID (Optional)
                          </label>
                          <input
                            type="text"
                            placeholder="Member / TPA ID"
                            value={policy.memberId || ''}
                            onChange={(e) => {
                              const next = [...formState.healthInsurances];
                              next[idx] = { ...policy, memberId: e.target.value };
                              setFormState((s) => ({ ...s, healthInsurances: next }));
                            }}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Policy Number <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            placeholder="Policy / Certificate No."
                            value={policy.policyNumber}
                            onChange={(e) => {
                              const next = [...formState.healthInsurances];
                              next[idx] = { ...policy, policyNumber: e.target.value };
                              setFormState((s) => ({ ...s, healthInsurances: next }));
                            }}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Policy Expiry Date{' '}
                            {formPolicies.mandatoryFields.healthInsurance && (
                              <span className="text-red-600">*</span>
                            )}
                          </label>
                          <input
                            type="date"
                            value={policy.expiryDate}
                            onChange={(e) => {
                              const next = [...formState.healthInsurances];
                              next[idx] = { ...policy, expiryDate: e.target.value };
                              setFormState((s) => ({ ...s, healthInsurances: next }));
                            }}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Agent Contact Number
                          </label>
                          <input
                            type="text"
                            placeholder="Agent / TPA Helpline"
                            value={policy.agentContactNumber || ''}
                            onChange={(e) => {
                              const next = [...formState.healthInsurances];
                              next[idx] = { ...policy, agentContactNumber: e.target.value };
                              setFormState((s) => ({ ...s, healthInsurances: next }));
                            }}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                          />
                        </div>
                        <div className="flex flex-col justify-end pb-1.5 space-y-1.5">
                          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={policy.renewalReminderEnabled !== false}
                              onChange={(e) => {
                                const next = [...formState.healthInsurances];
                                next[idx] = { ...policy, renewalReminderEnabled: e.target.checked };
                                setFormState((s) => ({ ...s, healthInsurances: next }));
                              }}
                            />
                            Set Renewal Reminder
                          </label>
                          {policy.renewalReminderEnabled !== false && (
                            <div className="flex items-center gap-2 text-[11px] text-slate-600">
                              <span>Remind</span>
                              <select
                                value={policy.reminderDaysBefore ?? 30}
                                onChange={(e) => {
                                  const next = [...formState.healthInsurances];
                                  next[idx] = {
                                    ...policy,
                                    reminderDaysBefore: Number(e.target.value),
                                  };
                                  setFormState((s) => ({ ...s, healthInsurances: next }));
                                }}
                                className="border border-slate-300 rounded px-2 py-0.5 bg-white text-[11px]"
                              >
                                <option value={7}>7 days before</option>
                                <option value={15}>15 days before</option>
                                <option value={30}>30 days before</option>
                                <option value={60}>60 days before</option>
                              </select>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setFormState((s) => ({
                          ...s,
                          healthInsurances: [...s.healthInsurances, createEmptyInsurancePolicy()],
                        }))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Additional Policy
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('vault')}
                      className="text-xs font-semibold text-[#354BFF] hover:underline"
                    >
                      Upload Policy Copy in Medical Vault →
                    </button>
                  </div>
                </div>
              )}
            </div>
              </>
            )}

            {/* Combined Public Profile Visibility Control & Details to Show on Card */}
            <div className="border-t border-slate-100 pt-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Eye className="w-4 h-4 text-[#354BFF]" />
                      Public Profile Visibility &amp; Details to show on card
                    </h3>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 text-[#11126B] border border-indigo-200">
                      Public Profile Control
                    </span>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                      Details to show on card
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Use the two checkboxes on each field to choose what appears on your online Public Emergency Profile (when someone scans your QR/NFC) and what prints directly on your physical LIFORA Card. Mandatory emergency fields remain locked ON on your public page for responder safety.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((s) => ({
                        ...s,
                        cardVisibilitySettings: { ...DEFAULT_CARD_VISIBILITY_SETTINGS },
                      }))
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg"
                  >
                    Show All on Card
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((s) => ({
                        ...s,
                        cardVisibilitySettings: {
                          ...DEFAULT_CARD_VISIBILITY_SETTINGS,
                          showDateOfBirth: false,
                          showGender: false,
                          showConditions: false,
                          showMedications: false,
                          showDoctor: false,
                          showHospital: false,
                          showAmbulance: false,
                          showMedicalNotes: false,
                          showAddress: false,
                        },
                      }))
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg"
                  >
                    Essential Front Only
                  </button>
                </div>
              </div>

              {/* Dual Matrix: Fields shared between Public Profile & Card */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {(
                  [
                    { publicKey: 'showPhoto', cardKey: 'showPhoto', label: formState.profileCategory === 'pet' ? 'Pet Photo' : 'Photo', placement: 'Front', cats: ['adult', 'kid', 'pet', 'helmet'] },
                    { publicKey: 'showBloodGroup', cardKey: 'showBloodGroup', label: 'Blood Group', placement: 'Front & Back', cats: ['adult', 'kid', 'helmet'] },
                    { publicKey: 'showAllergies', cardKey: 'showAllergies', label: 'Allergies', placement: 'Front & Back', cats: ['adult', 'kid', 'pet', 'helmet'] },
                    { publicKey: 'showOrganDonor', cardKey: 'showOrganDonor', label: 'Organ Donor Status', placement: 'Front & Back', cats: ['adult'] },
                    { publicKey: 'showEmergencyContacts', cardKey: 'showEmergencyContacts', label: formState.profileCategory === 'pet' ? 'Owner / Emergency Contacts' : 'Emergency Contacts', placement: 'Front & Back', cats: ['adult', 'kid', 'pet', 'helmet'] },
                    { publicKey: 'showDateOfBirth', cardKey: 'showDateOfBirth', label: formState.profileCategory === 'pet' ? 'DOB / Age' : 'Date Of Birth', placement: 'Back', cats: ['adult', 'kid', 'pet'] },
                    { publicKey: 'showGender', cardKey: 'showGender', label: 'Gender', placement: 'Back', cats: ['adult', 'kid', 'pet'] },
                    { publicKey: 'showConditions', cardKey: 'showConditions', label: 'Medical Conditions', placement: 'Back', cats: ['adult', 'kid', 'pet', 'helmet'] },
                    { publicKey: 'showMedications', cardKey: 'showMedications', label: 'Current Medications', placement: 'Back', cats: ['adult', 'kid', 'pet'] },
                    { publicKey: 'showDoctor', cardKey: 'showDoctor', label: formState.profileCategory === 'pet' ? 'Vet Doctor / Clinic' : 'Primary Doctor', placement: 'Back', cats: ['adult', 'kid', 'pet'] },
                    { publicKey: 'showHospital', cardKey: 'showHospital', label: 'Preferred Hospital', placement: 'Back', cats: ['adult', 'kid'] },
                    { publicKey: 'showAmbulance', cardKey: 'showAmbulance', label: 'Ambulance Service', placement: 'Back', cats: ['adult', 'kid'] },
                    { publicKey: 'showMedicalNotes', cardKey: 'showMedicalNotes', label: formState.profileCategory === 'helmet' ? 'Responder Instructions' : 'Medical Notes', placement: 'Back', cats: ['adult', 'kid', 'pet', 'helmet'] },
                    { publicKey: 'showAddress', cardKey: 'showAddress', label: 'Address / City', placement: 'Back', cats: ['adult', 'kid', 'pet', 'helmet'] },
                  ] as {
                    publicKey: keyof PatientVisibilitySettings;
                    cardKey: keyof CardVisibilitySettings;
                    label: string;
                    placement: string;
                    cats: ProfileCategory[];
                  }[]
                ).filter((row) => row.cats.includes(formState.profileCategory)).map(({ publicKey, cardKey, label, placement }) => {
                  const forced = forcedPolicies[publicKey] || 'auto';
                  const isPolicyMandatory =
                    (publicKey === 'showBloodGroup' && formPolicies.publicMandatoryFields.bloodGroup) ||
                    (publicKey === 'showAllergies' && formPolicies.publicMandatoryFields.allergies) ||
                    (publicKey === 'showEmergencyContacts' &&
                      formPolicies.publicMandatoryFields.emergencyContacts);
                  const isLocked = forced !== 'auto' || isPolicyMandatory;
                  const publicChecked =
                    forced === 'force_on'
                      ? true
                      : forced === 'force_off'
                        ? false
                        : isPolicyMandatory
                          ? true
                          : formState.visibilitySettings[publicKey] !== false;
                  const cardChecked = formState.cardVisibilitySettings[cardKey] !== false;
                  const lockTag =
                    forced === 'force_off'
                      ? 'Hidden'
                      : isLocked
                        ? 'Mandatory'
                        : '';

                  return (
                    <div
                      key={publicKey}
                      className="p-3 rounded-xl border border-slate-200 bg-white flex flex-col justify-between gap-2.5 hover:border-indigo-200 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{label}</span>
                        <span className="text-[10px] font-mono text-slate-400">Card: {placement}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-xs">
                        <label
                          className={`inline-flex items-center gap-1.5 ${
                            isLocked ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700 cursor-pointer'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={isLocked}
                            checked={publicChecked}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                visibilitySettings: {
                                  ...s.visibilitySettings,
                                  [publicKey]: e.target.checked,
                                },
                              }))
                            }
                            className="accent-[#354BFF]"
                          />
                          <span>
                            Public Profile
                            {lockTag ? ` (${lockTag})` : ''}
                          </span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-slate-800 font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cardChecked}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                cardVisibilitySettings: {
                                  ...s.cardVisibilitySettings,
                                  [cardKey]: e.target.checked,
                                },
                              }))
                            }
                            className="accent-emerald-600"
                          />
                          <span>Card</span>
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Card-Only Layout Elements & Public-Only Identity/Insurance Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-emerald-50/40 border border-emerald-200/80 rounded-xl p-4 space-y-2.5">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      Details to show on card — Card Layout Elements
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Toggle printed identity elements specific to your physical/digital CR80 card.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    {(
                      [
                        { key: 'showFullName', label: 'Cardholder Full Name' },
                        { key: 'showSerial', label: 'Card Serial / ID' },
                        { key: 'showQrCode', label: 'QR Code & Scan Badge' },
                      ] as { key: keyof CardVisibilitySettings; label: string }[]
                    ).map((item) => {
                      const checked = formState.cardVisibilitySettings[item.key] !== false;
                      return (
                        <label
                          key={item.key}
                          className="flex items-center gap-2 p-2.5 rounded-lg border border-emerald-200 bg-white text-slate-800 font-medium cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                cardVisibilitySettings: {
                                  ...s.cardVisibilitySettings,
                                  [item.key]: e.target.checked,
                                },
                              }))
                            }
                            className="accent-emerald-600"
                          />
                          <span>{item.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {(formState.profileCategory === 'adult' || formState.profileCategory === 'kid') && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">
                        Public Profile Only — Government IDs &amp; Insurance
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Sensitive identity numbers &amp; documents never print on the physical card; control Public Profile access here.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {(
                        [
                          'showAadhaar',
                          'showAadhaarDoc',
                          'showPan',
                          'showPanDoc',
                          'showHealthInsurance',
                        ] as (keyof PatientVisibilitySettings)[]
                      ).map((key) => {
                        const forced = forcedPolicies[key] || 'auto';
                        const isLocked = forced !== 'auto';
                        const checked =
                          forced === 'force_on'
                            ? true
                            : forced === 'force_off'
                              ? false
                              : formState.visibilitySettings[key] !== false;
                        const labelText = VISIBILITY_FIELD_LABELS[key] || key.replace('show', '');
                        const lockTag =
                          forced === 'force_off'
                            ? 'Hidden by Policy'
                            : isLocked
                              ? 'Mandatory'
                              : '';
                        return (
                          <label
                            key={key}
                            className={`flex items-center gap-2 p-2 rounded-lg border ${
                              isLocked
                                ? 'bg-slate-100 border-slate-200 text-slate-500'
                                : 'bg-white border-slate-200 text-slate-700 cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={isLocked}
                              checked={checked}
                              onChange={(e) =>
                                setFormState((s) => ({
                                  ...s,
                                  visibilitySettings: {
                                    ...s.visibilitySettings,
                                    [key]: e.target.checked,
                                  },
                                }))
                              }
                              className="accent-[#354BFF]"
                            />
                            <span>
                              {labelText}
                              {lockTag ? ` (${lockTag})` : ''}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Selective Medical Vault Folder Sharing on Public Profile */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.publicVaultEnabled}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, publicVaultEnabled: e.target.checked }))
                      }
                    />
                    <Folder className="w-4 h-4 text-blue-700" />
                    Show Selected Medical Vault Folders on Public Emergency Profile
                  </label>
                  <button
                    type="button"
                    onClick={() => setTab('vault')}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Manage Medical Vault Folders →
                  </button>
                </div>
                {formState.publicVaultEnabled ? (
                  <div className="space-y-2">
                    <p className="text-[11px] text-slate-600">
                      Select which vault folders responders can open from your Public Profile link:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { id: 'root', name: 'Unfiled Records', category: 'general' },
                        ...activePatientFolders.map((f) => ({
                          id: f.id,
                          name: f.name,
                          category: f.category,
                        })),
                      ].map((folderOption) => {
                        const selected = formState.publicVaultFolderIds.includes(folderOption.id);
                        return (
                          <label
                            key={folderOption.id}
                            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer ${
                              selected
                                ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setFormState((s) => ({
                                  ...s,
                                  publicVaultFolderIds: checked
                                    ? Array.from(new Set([...s.publicVaultFolderIds, folderOption.id]))
                                    : s.publicVaultFolderIds.filter((fid) => fid !== folderOption.id),
                                }));
                              }}
                            />
                            <span>{folderOption.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Medical Vault files remain completely private unless enabled above.
                  </p>
                )}
              </div>
            </div>

            {profileError && (
              <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center justify-between gap-3">
                <span>{profileError}</span>
                <button
                  type="button"
                  onClick={() => setProfileError(null)}
                  className="text-red-600 hover:text-red-800 shrink-0"
                  aria-label="Dismiss error"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg"
              >
                {busy ? 'Saving...' : 'Save Medical Profile'}
              </button>
            </div>
          </form>
        )}

        {tab === 'vault' && (
          <div>
            {activePatient ? (
              <MedicalVaultPanel patient={activePatient} />
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                <p className="text-sm text-slate-600">
                  Create a patient profile first to organize prescriptions, lab tests, and medical records.
                </p>
                <button
                  type="button"
                  onClick={handleCreateNewProfile}
                  className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg"
                >
                  Create Patient Profile
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 'preview' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 no-print">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <QrCode className="w-5 h-5 text-[#354BFF]" />
                  Customer Card &amp; QR Preview
                </h2>
                <p className="text-xs text-slate-500">
                  {isCardUsable
                    ? 'Watermark-free card preview, print, download, and public URL sharing unlocked for your active plan.'
                    : 'Customize your card template, adjust your photo, and send your card design for approval. Download, copy, screenshots, and print unlock once payment or admin approval is verified.'}
                </p>
              </div>
              {activePatient && isCardUsable && (
                <button
                  type="button"
                  onClick={() => onNavigate(publicProfilePath)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Public Profile
                </button>
              )}
            </div>
            {!activePatient ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                <p className="text-sm text-slate-600">Create a patient profile first to preview your LIFORA Health ID.</p>
                <button
                  type="button"
                  onClick={handleCreateNewProfile}
                  className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                >
                  Create Patient Profile
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {!hasActivePlan ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                        {trialExpired
                          ? `3-Day Trial Expired for ${activePatient.fullName}`
                          : `Pre-Payment Design Preview — ${activePatient.fullName}`}
                      </p>
                      <p className="text-xs text-amber-900">
                        You can customize your template, adjust your photo, and click &ldquo;Send Card for Approval&rdquo; below. Copy, screenshots, right-click, download, and printing remain blocked until payment is verified or an admin activates your card.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openProductConfirmationForPatient(activePatient)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      {trialExpired ? 'Pay Now / Renew Plan' : 'Pay Now & Select Product'}
                    </button>
                  </div>
                ) : isCardDisabledByUser ? (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                        <Power className="w-4 h-4 text-red-600 shrink-0" />
                        Card Disabled by You
                      </p>
                      <p className="text-xs text-red-800">
                        Downloads, printing, and public scans are paused while your card is disabled. Re-enable card access anytime.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggleDisableCard(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Power className="w-3.5 h-3.5" />
                      Re-enable Card Access
                    </button>
                  </div>
                ) : null}

                <CardArtworkStudio
                  patient={activePatient}
                  mode="customer"
                  isApproved={isCardUsable}
                  onApprovalSent={(submittedPat) => openProductConfirmationForPatient(submittedPat)}
                  disabledReason={
                    !hasActivePlan
                      ? trialExpired
                        ? 'Your 3-day trial has expired. Complete payment or contact admin approval to unlock download, copy, and printing.'
                        : 'Pre-payment preview only. Complete payment or request administrator card activation to unlock download, copy, and printing.'
                      : isCardDisabledByUser
                        ? 'Your card is currently disabled. Re-enable card access to download, print, or share your public link.'
                        : undefined
                  }
                />
              </div>
            )}
          </div>
        )}

        {tab === 'orders' && (
          <div className="space-y-6">
            {/* Selected Patient Payment Details Summary */}
            {activePatient && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Payment &amp; Plan Details for Selected Patient
                  </p>
                  <h2 className="mt-1 text-base font-bold text-slate-900">
                    {activePatient.fullName} · <span className="font-mono text-sm">{activePatient.cardSerial}</span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Card Status: <span className="font-mono font-semibold">{activePatient.cardStatus}</span>
                    {trialRemainingLabel && (
                      <>
                        {' · '}
                        <span className={trialExpired ? 'font-semibold text-red-700' : 'font-semibold text-amber-700'}>
                          {trialRemainingLabel}
                        </span>
                      </>
                    )}
                    {approvedOrdersForPatient.length > 0 ? (
                      <>
                        {' · '}Latest Approved Plan:{' '}
                        <span className="font-semibold text-emerald-700">
                          {approvedOrdersForPatient[0].productName} ({approvedOrdersForPatient[0].currency}{' '}
                          {approvedOrdersForPatient[0].amount})
                        </span>
                      </>
                    ) : activePatient.activePlanName && hasActivePlan ? (
                      <>
                        {' · '}Assigned Plan:{' '}
                        <span className="font-semibold text-emerald-700">{activePatient.activePlanName}</span>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {hasActivePlan ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {trialRemainingLabel
                        ? '3-Day Trial Active'
                        : activePatient.activePlanName || userProfile?.activePlanName || 'Active Paid Plan'}
                    </span>
                  ) : trialExpired ? (
                    <button
                      type="button"
                      onClick={() => openProductConfirmationForPatient(activePatient)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white shadow-xs transition-colors"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Pay Now · Renew Plan
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openProductConfirmationForPatient(activePatient)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#354BFF] hover:bg-[#2826A2] text-white shadow-xs transition-colors"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Pay Now
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                ref={checkoutFormRef}
                onSubmit={handlePlaceOrder}
                className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">Purchase LIFORA Health ID</h2>
                  {activePatient && (
                    <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-indigo-50 text-[#11126B] border border-indigo-200">
                      {getProfileCategoryLabel(activePatientCategory)}
                    </span>
                  )}
                </div>
                {!activePatient ? (
                  <p className="text-xs text-amber-700">Create a patient profile first before placing a card order.</p>
                ) : categoryCompatibleProducts.length === 0 ? (
                  <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                    <p className="font-semibold">
                      No active plans available for {getProfileCategoryLabel(activePatientCategory)} right now
                    </p>
                    <p className="text-amber-800">
                      All compatible plans are currently disabled by the administrator. Please check back soon or contact support.
                    </p>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Select Compatible Product ({getProfileCategoryLabel(activePatientCategory)})
                        </label>
                        <button
                          type="button"
                          onClick={() => openProductConfirmationForPatient(activePatient)}
                          className="text-[11px] font-semibold text-[#354BFF] hover:underline"
                        >
                          Compare &amp; Confirm Product
                        </button>
                      </div>
                      <select
                        value={selectedProduct?.id || selectedProductId}
                        onChange={(e) => setSelectedProductId(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      >
                        {categoryCompatibleProducts.map((p) => {
                          const isCatDef = getDefaultProductForCategory(activePatientCategory)?.id === p.id;
                          return (
                            <option key={p.id} value={p.id}>
                              {p.name} — {p.currency} {p.price}
                              {isCatDef ? ' (Default)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    {selectedProduct && (
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs">
                        <div className="flex items-start gap-3">
                          <ProductMediaCard
                            product={selectedProduct}
                            compact
                            className="w-28 rounded-lg border border-slate-200 bg-white shrink-0 border-b"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 truncate">{selectedProduct.name}</span>
                              <span className="font-mono font-bold text-[#11126B] shrink-0">
                                {selectedProduct.currency} {selectedProduct.price}
                              </span>
                            </div>
                            <p className="text-[11px] font-medium text-[#354BFF]">
                              {formatProductTypeLabel(selectedProduct.cardType)}
                            </p>
                          </div>
                        </div>
                        {selectedProduct.description && (
                          <p className="text-slate-600">{selectedProduct.description}</p>
                        )}
                        <div
                          className={`p-2 rounded-md border text-[11px] font-medium ${
                            selectedProduct.fulfillmentType === 'self_print'
                              ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          }`}
                        >
                          {selectedProduct.fulfillmentType === 'self_print' ? (
                            <>
                              <span className="font-bold">Self-Print Plan:</span> Pay and print/download your CR80 Health ID card yourself once verified.
                            </>
                          ) : (
                            <>
                              <span className="font-bold">Printed &amp; Dispatched Plan:</span> Professionally printed card dispatched to your registered address:{' '}
                              {activePatient.address ? (
                                <span className="font-semibold">{activePatient.address}</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setTab('profile')}
                                  className="underline font-bold text-amber-800 ml-1"
                                >
                                  Add shipping address in Medical Profile
                                </button>
                              )}
                            </>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Patient: <span className="font-semibold text-slate-700">{activePatient.fullName}</span> ({activePatient.cardSerial})
                        </p>
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-slate-700">Payment Method</label>
                      {enabledPaymentMethods.length === 0 ? (
                        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                          All payment methods are temporarily disabled by the administrator. Please check back soon or contact support.
                        </div>
                      ) : (
                        <div
                          className={`grid grid-cols-1 gap-2 ${
                            enabledPaymentMethods.length >= 4
                              ? 'sm:grid-cols-2'
                              : enabledPaymentMethods.length === 3
                                ? 'sm:grid-cols-3'
                                : enabledPaymentMethods.length === 2
                                  ? 'sm:grid-cols-2'
                                  : ''
                          }`}
                        >
                          {enabledPaymentMethods.map((m) => {
                            const active = paymentMethod === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setPaymentMethod(m.id);
                                  setUpiRequestError(null);
                                }}
                                className={`text-left p-2.5 rounded-lg border transition-all ${
                                  active
                                    ? 'border-[#354BFF] bg-indigo-50/70 ring-1 ring-[#354BFF]'
                                    : 'border-slate-200 bg-white hover:bg-slate-50'
                                }`}
                              >
                                <p className={`text-xs font-bold ${active ? 'text-[#11126B]' : 'text-slate-900'}`}>
                                  {m.label}
                                </p>
                                <p className="text-[10px] text-slate-500 mt-0.5">{m.sub}</p>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {enabledPaymentMethods.length > 0 && (
                      <>
                        {paymentMethod === 'upi_id' && (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                            <label className="block text-xs font-semibold text-slate-800">
                              Enter Your UPI ID to Receive Payment Request
                              {paymentConfig.merchantUpiName ? ` from ${paymentConfig.merchantUpiName}` : ''}
                            </label>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={upiIdInput}
                                onChange={(e) => {
                                  setUpiIdInput(e.target.value);
                                  setUpiRequestError(null);
                                }}
                                placeholder="yourname@okicici or 9876543210@ybl"
                                className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                              />
                              <button
                                type="button"
                                onClick={handleSendUpiCollectRequest}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] rounded-lg shrink-0"
                              >
                                <Send className="w-3.5 h-3.5" />
                                Send Request
                              </button>
                            </div>
                            {upiRequestError && (
                              <p className="text-[11px] font-medium text-red-600">{upiRequestError}</p>
                            )}
                            {upiRequestSent && (
                              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 space-y-1">
                                <p className="font-semibold flex items-center gap-1.5">
                                  <Smartphone className="w-3.5 h-3.5 text-emerald-700" />
                                  Payment Request Sent to {upiRequestSent.upiId}
                                </p>
                                <p className="text-emerald-800">
                                  Amount: <span className="font-mono font-semibold">{upiRequestSent.currency} {upiRequestSent.amount}</span> · Request Ref: <span className="font-mono font-semibold">{upiRequestSent.requestRef}</span>. Approve the prompt in your UPI app, then click Confirm &amp; Submit Order below.
                                </p>
                              </div>
                            )}
                          </div>
                        )}

                        {paymentMethod === 'google_pay' && (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-2">
                            <p className="font-semibold text-slate-900">Google Pay (GPay) Checkout</p>
                            <p className="text-[11px] text-slate-600">
                              Complete your payment of{' '}
                              <span className="font-mono font-semibold">
                                {selectedProduct?.currency || 'INR'} {selectedProduct?.price ?? 0}
                              </span>{' '}
                              via Google Pay and enter your Google Pay UPI Transaction ID / UTR below.
                            </p>
                            {paymentConfig.googlePayUpiId && (
                              <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2">
                                <div className="text-[11px]">
                                  <span className="text-slate-500">Payee UPI ID: </span>
                                  <span className="font-mono font-bold text-slate-900">
                                    {paymentConfig.googlePayUpiId}
                                  </span>
                                </div>
                                {selectedProduct && selectedProduct.price > 0 && (
                                  <a
                                    href={`upi://pay?pa=${encodeURIComponent(paymentConfig.googlePayUpiId)}&pn=${encodeURIComponent(paymentConfig.merchantUpiName || branding.brandName || 'LIFORA')}&am=${encodeURIComponent(String(selectedProduct.price))}&cu=${encodeURIComponent(selectedProduct.currency || 'INR')}&tn=${encodeURIComponent(selectedProduct.name)}`}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                                  >
                                    Open UPI / GPay App
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {paymentMethod === 'razorpay' && (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-semibold text-slate-900">Razorpay Secure Checkout</p>
                              {paymentConfig.razorpayKeyId && (
                                <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                  Gateway Active
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">
                              Pay{' '}
                              <span className="font-mono font-semibold">
                                {selectedProduct?.currency || 'INR'} {selectedProduct?.price ?? 0}
                              </span>{' '}
                              via Razorpay (Cards, NetBanking, Wallets, UPI).
                            </p>
                            {paymentConfig.razorpayKeyId && (selectedProduct?.price ?? 0) > 0 && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={handleRazorpayCheckout}
                                className="w-full py-2.5 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-2"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                {busy ? 'Opening Razorpay...' : `Pay ${selectedProduct?.currency || 'INR'} ${selectedProduct?.price ?? 0} with Razorpay`}
                              </button>
                            )}
                          </div>
                        )}

                        {paymentMethod === 'cashfree' && (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-semibold text-slate-900">Cashfree Secure Checkout</p>
                              {paymentConfig.cashfreeAppId && (
                                <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                                  {paymentConfig.cashfreeEnvironment === 'production'
                                    ? 'Live Gateway'
                                    : 'Sandbox Gateway'}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">
                              Pay{' '}
                              <span className="font-mono font-semibold">
                                {selectedProduct?.currency || 'INR'} {selectedProduct?.price ?? 0}
                              </span>{' '}
                              via Cashfree (UPI, Cards, NetBanking, Wallets).
                            </p>
                            {paymentConfig.cashfreeAppId && (selectedProduct?.price ?? 0) > 0 ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={handleCashfreeCheckout}
                                className="w-full py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-2"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                {busy
                                  ? 'Opening Cashfree...'
                                  : `Pay ${selectedProduct?.currency || 'INR'} ${selectedProduct?.price ?? 0} with Cashfree`}
                              </button>
                            ) : (
                              <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                Cashfree checkout credentials are not configured yet by an administrator.
                              </p>
                            )}
                          </div>
                        )}

                        {paymentMethod !== 'cashfree' && (
                          <>
                            <div>
                              <label className="block text-xs font-medium text-slate-700 mb-1">
                                {paymentMethod === 'razorpay'
                                  ? 'Razorpay Payment ID / Reference (Optional)'
                                  : paymentMethod === 'google_pay'
                                    ? 'Google Pay UPI Transaction ID / UTR (Optional)'
                                    : 'UPI Collect Reference / UTR (Optional)'}
                              </label>
                              <input
                                type="text"
                                value={transactionRef}
                                onChange={(e) => setTransactionRef(e.target.value)}
                                placeholder={
                                  paymentMethod === 'razorpay'
                                    ? 'pay_... or payment reference'
                                    : paymentMethod === 'google_pay'
                                      ? 'GPay UPI Ref / 12-digit UTR'
                                      : 'Auto-filled on Send Request or enter UTR'
                                }
                                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                              />
                            </div>

                            <button
                              type="submit"
                              disabled={busy}
                              className={`w-full py-2.5 text-xs font-semibold rounded-lg ${
                                paymentMethod === 'razorpay' &&
                                paymentConfig.razorpayKeyId &&
                                (selectedProduct?.price ?? 0) > 0
                                  ? 'text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300'
                                  : 'text-white bg-blue-700 hover:bg-blue-800'
                              }`}
                            >
                              {busy
                                ? 'Submitting Order...'
                                : paymentMethod === 'razorpay'
                                  ? paymentConfig.razorpayKeyId && (selectedProduct?.price ?? 0) > 0
                                    ? 'Or Submit Manual Razorpay Payment ID'
                                    : 'Submit Razorpay Order'
                                  : paymentMethod === 'google_pay'
                                    ? 'Submit Google Pay Order'
                                    : upiRequestSent
                                      ? 'Confirm & Submit UPI Order'
                                      : 'Send UPI Request & Submit Order'}
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </form>

              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {showAllPatientOrders || !activePatient
                        ? 'All Patient Orders & Payments'
                        : `Orders & Payment Cart — ${activePatient.fullName}`}
                    </h2>
                    <p className="text-xs text-slate-500">
                      Pending or rejected plan selections can be deleted if you chose the wrong plan.
                    </p>
                  </div>
                  {patients.length > 1 && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAllPatientOrders}
                        onChange={(e) => setShowAllPatientOrders(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Show all patients
                    </label>
                  )}
                </div>

                {(() => {
                  const baseOrders =
                    showAllPatientOrders || !activePatient ? orders : activePatientOrders;
                  const oq = orderSearch.trim().toLowerCase();
                  const displayedOrders = baseOrders.filter((o) => {
                    if (orderStatusFilter === 'paid_all') {
                      if (!isPaidOrderStatus(o.status)) return false;
                    } else if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) {
                      return false;
                    }
                    if (orderMethodFilter !== 'all' && o.paymentMethod !== orderMethodFilter) return false;
                    if (!oq) return true;
                    const patName =
                      patients.find((p) => p.id === o.patientId)?.fullName || '';
                    return (
                      o.productName.toLowerCase().includes(oq) ||
                      (o.transactionRef || '').toLowerCase().includes(oq) ||
                      o.id.toLowerCase().includes(oq) ||
                      patName.toLowerCase().includes(oq)
                    );
                  });

                  if (baseOrders.length === 0) {
                    return (
                      <p className="text-sm text-slate-500">
                        No payment orders recorded for {activePatient?.fullName || 'your account'} yet.
                      </p>
                    );
                  }
                  return (
                    <div className="space-y-3">
                      <SearchFilterBar
                        searchValue={orderSearch}
                        onSearchChange={setOrderSearch}
                        searchPlaceholder="Search plan, reference/UTR, or patient..."
                        filters={[
                          {
                            id: 'cust-ord-status',
                            label: 'Status',
                            value: orderStatusFilter,
                            onChange: setOrderStatusFilter,
                            options: [
                              { value: 'all', label: 'All Statuses' },
                              { value: 'pending', label: 'Pending' },
                              { value: 'payment_failed', label: 'Payment Failed' },
                              { value: 'cancelled', label: 'Cancelled' },
                              { value: 'paid_all', label: 'Approved / Completed / Verified' },
                              { value: 'approved', label: 'Approved' },
                              { value: 'completed', label: 'Completed' },
                              { value: 'done', label: 'Done' },
                              { value: 'verified', label: 'Verified' },
                              { value: 'rejected', label: 'Rejected' },
                              { value: 'refunded', label: 'Refunded' },
                            ],
                          },
                          {
                            id: 'cust-ord-method',
                            label: 'Method',
                            value: orderMethodFilter,
                            onChange: setOrderMethodFilter,
                            options: [
                              { value: 'all', label: 'All Methods' },
                              { value: 'razorpay', label: 'Razorpay' },
                              { value: 'cashfree', label: 'Cashfree' },
                              { value: 'google_pay', label: 'Google Pay' },
                              { value: 'upi_id', label: 'UPI ID' },
                            ],
                          },
                        ]}
                        totalCount={baseOrders.length}
                        filteredCount={displayedOrders.length}
                        itemLabel="orders"
                      />

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2 pr-3">Product &amp; Category</th>
                              <th className="py-2 pr-3">Amount</th>
                              <th className="py-2 pr-3">Method</th>
                              <th className="py-2 pr-3">Reference</th>
                              <th className="py-2 pr-3">Status &amp; Stage</th>
                              <th className="py-2 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {displayedOrders.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-6 text-center text-slate-500">
                                  No matching orders found.
                                </td>
                              </tr>
                            ) : (
                              displayedOrders.map((o) => {
                                const canDelete =
                                  o.status === 'pending' ||
                                  o.status === 'rejected' ||
                                  o.status === 'payment_failed' ||
                                  o.status === 'cancelled';
                                const canRetryOrPay =
                                  !isPaidOrderStatus(o.status) && !o.gatewayVerified;
                                const isConfirming = confirmDeleteOrderId === o.id;
                                const orderPat = patients.find((p) => p.id === o.patientId) || null;
                                const patName = orderPat?.fullName || '';
                                const displayPrice = o.productPrice ?? o.amount;
                                return (
                                  <tr key={o.id}>
                                    <td className="py-2.5 pr-3">
                                      <p className="font-medium text-slate-900">{o.productName}</p>
                                        <p className="text-[10px] text-slate-500 mt-0.5">
                                        {getProfileCategoryLabel(o.profileCategory || orderPat?.profileCategory)}
                                        {o.productType ? ` · ${formatProductTypeLabel(o.productType as ProductItem['cardType'])}` : ''}
                                      </p>
                                      {showAllPatientOrders && patName && (
                                        <p className="text-[11px] text-slate-500">{patName}</p>
                                      )}
                                    </td>
                                    <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">
                                      {o.currency} {displayPrice}
                                    </td>
                                    <td className="py-2.5 pr-3">
                                      <span>{formatPaymentMethodLabel(o.paymentMethod)}</span>
                                      {o.upiId && (
                                        <p className="text-[11px] font-mono text-slate-500">{o.upiId}</p>
                                      )}
                                    </td>
                                    <td className="py-2.5 pr-3 font-mono">{o.transactionRef || '—'}</td>
                                    <td className="py-2.5 pr-3 font-semibold capitalize">
                                      <span
                                        className={
                                          isPaidOrderStatus(o.status)
                                            ? 'text-emerald-700'
                                            : o.status === 'rejected' || o.status === 'payment_failed'
                                              ? 'text-red-700'
                                              : 'text-amber-700'
                                        }
                                      >
                                        {o.status.replace('_', ' ')}
                                      </span>
                                      {o.fulfillmentStage && (
                                        <p className="text-[10px] font-normal text-slate-500 capitalize">
                                          {o.fulfillmentStage.replace('_', ' ')}
                                        </p>
                                      )}
                                    </td>
                                    <td className="py-2.5 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center justify-end gap-1.5">
                                        {canRetryOrPay && (
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => {
                                              if (o.productId) setSelectedProductId(o.productId);
                                              openProductConfirmationForPatient(orderPat || activePatient);
                                            }}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-md"
                                          >
                                            <CreditCard className="w-3 h-3" />
                                            {o.status === 'payment_failed' || o.status === 'cancelled'
                                              ? 'Retry Payment'
                                              : 'Pay Now'}
                                          </button>
                                        )}
                                        {canDelete ? (
                                          isConfirming ? (
                                            <div className="inline-flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() => handleDeletePendingOrder(o)}
                                                className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded"
                                              >
                                                Confirm
                                              </button>
                                              <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() => setConfirmDeleteOrderId(null)}
                                                className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                                              >
                                                Cancel
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={busy}
                                              onClick={() => setConfirmDeleteOrderId(o.id)}
                                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md"
                                              title="Delete unpaid / failed order item"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                              Delete
                                            </button>
                                          )
                                        ) : !canRetryOrPay ? (
                                          <span className="text-[11px] text-slate-400">Locked</span>
                                        ) : null}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}

        {tab === 'support' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={handleSubmitTicket} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <LifeBuoy className="w-4 h-4 text-blue-700" />
                Request Replacement Card or Support
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Request Type</label>
                <select
                  value={ticketType}
                  onChange={(e) => setTicketType(e.target.value as SupportTicket['type'])}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  <option value="replacement_card">Lost / Damaged Replacement Card</option>
                  <option value="profile_help">Medical Profile Assistance</option>
                  <option value="billing">Billing &amp; Payment Verification</option>
                  <option value="general">General Inquiry</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                <input
                  required
                  type="text"
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Details</label>
                <textarea
                  required
                  rows={4}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                Submit Request
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-slate-500" />
                  Support &amp; Replacement Chats ({tickets.length})
                </h2>
                {tickets.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                      <span className="w-2 h-2 rounded-full bg-blue-600" />
                      Active: {customerActiveTickets.length}
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      Closed: {tickets.length - customerActiveTickets.length}
                    </span>
                  </div>
                )}
              </div>
              {tickets.length === 0 ? (
                <p className="text-sm text-slate-500">No support requests opened.</p>
              ) : (() => {
                const sq = supportSearch.trim().toLowerCase();
                const filteredCustomerTickets = sortedCustomerTickets.filter((t) => {
                  if (supportStatusFilter === 'open' && t.status !== 'open') return false;
                  if (supportStatusFilter === 'in_progress' && t.status !== 'in_progress') return false;
                  if (
                    supportStatusFilter === 'closed_all' &&
                    t.status !== 'closed' &&
                    t.status !== 'resolved'
                  ) {
                    return false;
                  }
                  if (supportTypeFilter !== 'all' && t.type !== supportTypeFilter) return false;
                  if (!sq) return true;
                  const inReplies = (t.messages || []).some((m) => m.text.toLowerCase().includes(sq));
                  return (
                    t.subject.toLowerCase().includes(sq) ||
                    t.message.toLowerCase().includes(sq) ||
                    inReplies
                  );
                });

                return (
                  <div className="space-y-4">
                    <SearchFilterBar
                      searchValue={supportSearch}
                      onSearchChange={setSupportSearch}
                      searchPlaceholder="Search subject or conversation..."
                      filters={[
                        {
                          id: 'cust-tkt-status',
                          label: 'Status',
                          value: supportStatusFilter,
                          onChange: setSupportStatusFilter,
                          options: [
                            { value: 'all', label: 'All Statuses' },
                            { value: 'open', label: 'Open' },
                            { value: 'in_progress', label: 'In Progress' },
                            { value: 'closed_all', label: 'Resolved & Closed' },
                          ],
                        },
                        {
                          id: 'cust-tkt-type',
                          label: 'Type',
                          value: supportTypeFilter,
                          onChange: setSupportTypeFilter,
                          options: [
                            { value: 'all', label: 'All Types' },
                            { value: 'replacement_card', label: 'Replacement Card' },
                            { value: 'profile_help', label: 'Profile Help' },
                            { value: 'billing', label: 'Billing' },
                            { value: 'general', label: 'General' },
                          ],
                        },
                      ]}
                      totalCount={tickets.length}
                      filteredCount={filteredCustomerTickets.length}
                      itemLabel="tickets"
                    />

                    {filteredCustomerTickets.length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">
                        No matching support tickets found.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {filteredCustomerTickets.map((t) => (
                          <SupportTicketThread
                            key={t.id}
                            ticket={t}
                            viewerRole="customer"
                            expanded={expandedTicketId === t.id}
                            onToggleExpand={() =>
                              setExpandedTicketId((prev) => (prev === t.id ? null : t.id))
                            }
                            customerName={userProfile?.displayName || firebaseUser?.displayName || 'You'}
                            customerEmail={userProfile?.email || firebaseUser?.email || ''}
                            replyDraft={ticketReplies[t.id] || ''}
                            onReplyDraftChange={(val) =>
                              setTicketReplies((prev) => ({ ...prev, [t.id]: val }))
                            }
                            busy={replyBusyId === t.id}
                            onSendReply={async () => {
                              const text = (ticketReplies[t.id] || '').trim();
                              if (!text || !firebaseUser) return;
                              setReplyBusyId(t.id);
                              setStatusMsg(null);
                              try {
                                await replyToSupportTicket({
                                  ticket: t,
                                  text,
                                  senderName:
                                    userProfile?.displayName || firebaseUser.displayName || 'Customer',
                                  senderEmail: userProfile?.email || firebaseUser.email || '',
                                  senderRole: 'customer',
                                });
                                setTicketReplies((prev) => ({ ...prev, [t.id]: '' }));
                                setStatusMsg('Your reply has been sent to LIFORA Support.');
                              } catch (err) {
                                setStatusMsg(
                                  err instanceof Error ? err.message : 'Unable to send reply.'
                                );
                              } finally {
                                setReplyBusyId(null);
                              }
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
        {identityPreviewDoc && (
          <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4 no-print">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{identityPreviewDoc.label}</h3>
                  <p className="text-xs text-slate-500">{identityPreviewDoc.fileName}</p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={identityPreviewDoc.url}
                    download={identityPreviewDoc.fileName}
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </a>
                  <button
                    type="button"
                    onClick={() => setIdentityPreviewDoc(null)}
                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
                    aria-label="Close document preview"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 bg-slate-100 p-4 overflow-auto flex items-center justify-center min-h-[420px]">
                {identityPreviewDoc.mimeType.startsWith('image/') ? (
                  <img
                    src={identityPreviewDoc.url}
                    alt={identityPreviewDoc.fileName}
                    className="max-w-full max-h-[70vh] object-contain rounded-lg shadow"
                  />
                ) : (
                  <iframe
                    src={identityPreviewDoc.url}
                    title={identityPreviewDoc.fileName}
                    className="w-full h-[70vh] rounded-lg border border-slate-200 bg-white"
                  />
                )}
              </div>
            </div>
          </div>
        )}
        {activePlanPopup && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-activated-popup-title"
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print"
          >
            <div className="relative bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-2xl text-center space-y-4">
              <button
                type="button"
                onClick={handleClosePlanPopup}
                aria-label="Close popup"
                className="absolute top-3.5 right-3.5 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6 text-emerald-600" />
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  {activePlanPopup.actionType === 'renewed'
                    ? 'Plan Renewed & Activated'
                    : activePlanPopup.actionType === 'changed'
                      ? 'Plan Updated & Activated'
                      : 'Plan Activated'}
                </p>
                <h3
                  id="plan-activated-popup-title"
                  className="text-lg font-bold text-slate-950"
                >
                  {activePlanPopup.planName}
                </h3>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-700 leading-relaxed">
                Your <strong>{activePlanPopup.planName}</strong> plan is now active. Your LIFORA
                Health ID card and public emergency profile link are enabled and ready to use.
              </div>

              <button
                type="button"
                onClick={handleClosePlanPopup}
                className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#191b8f] rounded-xl transition"
              >
                Got it
              </button>
            </div>
          </div>
        )}
        {/* Create New Profile — Category Selection Modal (Default MUST be SELECT = '') */}
        {showCreateCategoryModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-category-modal-title"
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print"
          >
            <form
              noValidate
              onSubmit={handleConfirmCreateProfileWithCategory}
              className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="create-category-modal-title" className="text-base font-bold text-slate-900">
                    Create New Emergency Profile
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select a profile category first so LIFORA loads the appropriate medical form fields, card template, and compatible products.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateCategoryModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Profile Category <span className="text-red-600">*</span>
                </label>
                <select
                  value={newProfileCategory}
                  onChange={(e) => {
                    setNewProfileCategory((e.target.value as '' | ProfileCategory) || '');
                    setCreateCategoryError(null);
                  }}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white font-medium"
                >
                  <option value="">SELECT</option>
                  {PROFILE_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PROFILE_CATEGORY_OPTIONS.map((opt) => {
                  const selected = newProfileCategory === opt.id;
                  const IconComp =
                    opt.id === 'kid'
                      ? Baby
                      : opt.id === 'pet'
                        ? PawPrint
                        : opt.id === 'helmet'
                          ? HardHat
                          : User;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setNewProfileCategory(opt.id);
                        setCreateCategoryError(null);
                      }}
                      className={`text-left p-3 rounded-xl border transition-all flex items-start gap-2.5 ${
                        selected
                          ? 'border-[#354BFF] bg-indigo-50/70 ring-1 ring-[#354BFF]'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div
                        className={`p-2 rounded-lg shrink-0 ${
                          selected ? 'bg-[#354BFF] text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <IconComp className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">{opt.label}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {opt.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {createCategoryError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {createCategoryError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowCreateCategoryModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
                >
                  {busy ? 'Creating...' : 'Create Profile & Continue'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Product Selection Confirmation Popup (before checkout / after Send Card for Approval) */}
        {showProductConfirmPopup && (() => {
          const popupPat =
            patients.find((p) => p.id === popupPatientId) || activePatient || null;
          const popupCat: ProfileCategory = popupPat?.profileCategory || 'adult';
          const popupProducts = getCompatibleProductsForCategory(popupCat);
          const selectedPopupProd =
            popupProducts.find((p) => p.id === popupProductId) ||
            getDefaultProductForCategory(popupCat) ||
            popupProducts[0] ||
            null;
          const defaultPopupProdId = getDefaultProductForCategory(popupCat)?.id;

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="product-confirm-popup-title"
              className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print"
            >
              <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
                <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 id="product-confirm-popup-title" className="text-base font-bold text-slate-900">
                        Confirm Your LIFORA Product
                      </h3>
                      <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-indigo-50 text-[#11126B] border border-indigo-200">
                        {getProfileCategoryLabel(popupCat)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Profile: <span className="font-semibold text-slate-800">{popupPat?.fullName || 'Selected Profile'}</span> ({popupPat?.cardSerial}) · Select or switch compatible products below before completing payment.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowProductConfirmPopup(false)}
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-3">
                  {popupProducts.length === 0 ? (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      No active compatible products are currently configured for {getProfileCategoryLabel(popupCat)}.
                    </div>
                  ) : (
                    popupProducts.map((prod) => {
                      const isSel = selectedPopupProd?.id === prod.id;
                      const isDef = prod.id === defaultPopupProdId;
                      return (
                        <button
                          key={prod.id}
                          type="button"
                          onClick={() => setPopupProductId(prod.id)}
                          className={`w-full text-left p-4 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            isSel
                              ? 'border-[#354BFF] bg-indigo-50/60 ring-2 ring-[#354BFF]/30'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">{prod.name}</span>
                              {isDef && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-100 text-emerald-800">
                                  <Sparkles className="w-3 h-3" />
                                  Default Recommendation
                                </span>
                              )}
                              <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-700">
                                {prod.fulfillmentType === 'self_print' ? 'Self-Print Digital + Printable' : 'Printed & Dispatched'}
                              </span>
                            </div>
                            {prod.description && (
                              <p className="text-xs text-slate-600">{prod.description}</p>
                            )}
                            {prod.features && prod.features.length > 0 && (
                              <p className="text-[11px] text-slate-500">
                                {prod.features.slice(0, 3).join(' · ')}
                              </p>
                            )}
                          </div>
                          <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
                            <span className="text-base font-extrabold font-mono text-[#11126B]">
                              {prod.currency} {prod.price}
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                isSel ? 'text-[#354BFF]' : 'text-slate-400'
                              }`}
                            >
                              {isSel ? 'Selected' : 'Select'}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-slate-500">Final Payable Amount</p>
                    <p className="text-base font-extrabold text-slate-900 font-mono">
                      {selectedPopupProd
                        ? `${selectedPopupProd.currency} ${selectedPopupProd.price}`
                        : '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowProductConfirmPopup(false)}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!selectedPopupProd}
                      onClick={() => {
                        if (!selectedPopupProd) return;
                        setSelectedProductId(selectedPopupProd.id);
                        setShowProductConfirmPopup(false);
                        setTab('orders');
                        setStatusMsg(
                          `Selected "${selectedPopupProd.name}" (${selectedPopupProd.currency} ${selectedPopupProd.price}). Complete your payment below.`
                        );
                        setTimeout(() => {
                          checkoutFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }, 80);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
                    >
                      Confirm Product &amp; Proceed to Payment
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </main>
    </div>
  );
}
