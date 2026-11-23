import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Crop,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Layers,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  Palette,
  Power,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShoppingBag,
  Sliders,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { collection, doc, onSnapshot, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  adminApprovePatientCardDirectly,
  adminAssignCustomerPlan,
  adminAssignPatientPlan,
  adminReplaceLostCard,
  adminReviewOrder,
  adminUpdateCardProduction,
  deleteCardTemplate,
  deletePatientProfilePermanently,
  deleteProduct,
  deleteUserByRetentionPolicy,
  getLatestTicketMessage,
  getTicketLastActivityMs,
  isTicketClosedStatus,
  makeCardSerial,
  makeId,
  makeSlug,
  replyToSupportTicket,
  resolveAndCloseSupportTicket,
  saveCardTemplate,
  saveOperationalSetting,
  saveProduct,
  syncPublicProfileProjection,
  updateCustomerUserByAdmin,
  upsertPatientProfile,
  writeAuditLog,
} from '../lib/firestoreApi';
import { triggerFileDownload } from '../lib/cardGenerator';
import { autoFitBrandLogo, LOGO_UPLOAD_SPECS } from '../lib/logoUpload';
import {
  compressProductImageFile,
  formatProductTypeLabel,
} from '../lib/shopProductAssets';
import { ProductMediaCard } from './ProductMediaCard';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  DEFAULT_BRANDING,
  DEFAULT_CARD_EDIT_POLICY,
  DEFAULT_FORCED_VISIBILITY,
  DEFAULT_VISIBILITY_SETTINGS,
  FORM_MANDATORY_FIELD_LABELS,
  PROFILE_CATEGORY_OPTIONS,
  TRIAL_DURATION_DAYS,
  VISIBILITY_FIELD_LABELS,
  formatPaymentMethodLabel,
  getProfileCategoryLabel,
  getTrialRemainingLabel,
  isPaidOrderStatus,
  isPatientPlanActive,
  isPatientTrialExpired,
  isTrialProductOrOrder,
  parseExpiryMs,
  type AdminForcedVisibility,
  type AuditLogEntry,
  type CardFooterConfig,
  type CardRecord,
  type CardTemplate,
  type OrderRecord,
  type OrderStatus,
  type PatientProfile,
  type PatientVisibilitySettings,
  type PaymentMethodsConfig,
  type PermissionKey,
  type ProductItem,
  type ProfileCategory,
  type SupportTicket,
  type SupportedLanguage,
  type UserProfile,
} from '../types/lifora';
import { ApprovedCardsPanel } from './ApprovedCardsPanel';
import { CardArtworkStudio } from './CardArtworkStudio';
import { CardEditPolicyPanel } from './CardEditPolicyPanel';
import { CardTemplateEditorModal } from './CardTemplateEditorModal';
import { CategoryFieldPolicyPanel } from './CategoryFieldPolicyPanel';
import { MedicalVaultPanel } from './MedicalVaultPanel';
import { SearchFilterBar } from './SearchFilterBar';
import { SupportTicketThread } from './SupportTicketThread';
import { TemplateArtworkCropModal } from './TemplateArtworkCropModal';

async function readTemplateImageAsDataUrl(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const isImage =
    mime.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(file.name || '');
  if (!isImage) {
    throw new Error('Please upload a PNG, JPG, WebP, or SVG template artwork file.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Template artwork file must be under 10 MB.');
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected artwork file.'));
    reader.readAsDataURL(file);
  });
}

export interface ExtraTabItem {
  id: string;
  label: string;
  group?: string;
  icon: React.ReactNode;
}

interface AdminDashboardProps {
  onNavigate: (path: string) => void;
  workspaceMode?: 'admin' | 'super_admin';
  initialTab?: string;
  requestedTab?: { id: string; seq: number } | null;
  extraTabs?: ExtraTabItem[];
  renderExtraTab?: (tabId: string, sharedData: AdminSharedData) => React.ReactNode;
}

export interface AdminSharedData {
  users: UserProfile[];
  patients: PatientProfile[];
  orders: OrderRecord[];
  cards: CardRecord[];
  tickets: SupportTicket[];
  auditLogs: AuditLogEntry[];
}

interface AdminTabDef {
  id: string;
  label: string;
  group: string;
  perm?: PermissionKey;
  icon: React.ReactNode;
}

const ADMIN_TABS: AdminTabDef[] = [
  { id: 'overview', label: 'Overview', group: 'Command Center', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'customers', label: 'Customers', group: 'Patients & Identity', perm: 'userManagement', icon: <Users className="w-4 h-4" /> },
  { id: 'patients', label: 'Patients', group: 'Patients & Identity', perm: 'patientManagement', icon: <Building2 className="w-4 h-4" /> },
  { id: 'public-profiles', label: 'Public Profiles', group: 'Patients & Identity', perm: 'publicProfileManagement', icon: <QrCode className="w-4 h-4" /> },
  { id: 'products', label: 'Plans & Products', group: 'Plans, Billing & Cards', perm: 'productManagement', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'orders', label: 'Orders', group: 'Plans, Billing & Cards', perm: 'paymentManagement', icon: <ShoppingBag className="w-4 h-4" /> },
  { id: 'payments', label: 'Payments & Gateways', group: 'Plans, Billing & Cards', perm: 'paymentManagement', icon: <CreditCard className="w-4 h-4" /> },
  { id: 'cards', label: 'Cards Registry', group: 'Plans, Billing & Cards', perm: 'cardManagement', icon: <Layers className="w-4 h-4" /> },
  { id: 'card-production', label: 'Card Studio & Templates', group: 'Plans, Billing & Cards', perm: 'cardProduction', icon: <Printer className="w-4 h-4" /> },
  { id: 'approved-cards', label: 'Approved Cards', group: 'Plans, Billing & Cards', perm: 'cardProduction', icon: <CheckCircle2 className="w-4 h-4" /> },
  { id: 'website-content', label: 'Website Content', group: 'Website & Policies', perm: 'websiteManagement', icon: <Settings className="w-4 h-4" /> },
  { id: 'branding', label: 'Branding & Logo', group: 'Website & Policies', perm: 'brandingManagement', icon: <Palette className="w-4 h-4" /> },
  { id: 'form-field-policies', label: 'Mandatory Fields', group: 'Website & Policies', perm: 'patientManagement', icon: <Sliders className="w-4 h-4" /> },
  { id: 'languages', label: 'Language Management', group: 'Website & Policies', perm: 'translationManagement', icon: <Globe className="w-4 h-4" /> },
  { id: 'support', label: 'Support Desk', group: 'Support & Logs', perm: 'support', icon: <LifeBuoy className="w-4 h-4" /> },
  { id: 'reports', label: 'Reports & Exports', group: 'Support & Logs', perm: 'reports', icon: <FileText className="w-4 h-4" /> },
  { id: 'activity-logs', label: 'Activity Logs', group: 'Support & Logs', icon: <Activity className="w-4 h-4" /> },
];

export function AdminDashboard({
  onNavigate,
  workspaceMode = 'admin',
  initialTab = 'overview',
  requestedTab = null,
  extraTabs = [],
  renderExtraTab,
}: AdminDashboardProps) {
  const { firebaseUser, userProfile, role, hasPermission, signOut, sendResetPassword, getIdToken, isSuperAdmin } = useAuth();
  const {
    cardFooter,
    branding,
    websiteContent,
    formPolicies,
    paymentConfig,
    translations,
    products,
    templates,
  } = useSettings();

  const [activeTab, setActiveTab] = useState(initialTab);

  useEffect(() => {
    if (requestedTab?.id) {
      setActiveTab(requestedTab.id);
    }
  }, [requestedTab?.id, requestedTab?.seq]);
  const [navSearch, setNavSearch] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({
    'Website & Policies': true,
    'Support & Logs': false,
    'System & Security': true,
    'Platform Infrastructure': true,
  });
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [patients, setPatients] = useState<PatientProfile[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  // Per-module search & filter state
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerStatusFilter, setCustomerStatusFilter] = useState('all');
  const [customerAccessFilter, setCustomerAccessFilter] = useState('all');

  const [patientSearch, setPatientSearch] = useState('');
  const [patientBloodFilter, setPatientBloodFilter] = useState('all');
  const [patientStatusFilter, setPatientStatusFilter] = useState('all');
  const [patientPublicFilter, setPatientPublicFilter] = useState('all');

  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [orderMethodFilter, setOrderMethodFilter] = useState('all');

  const [cardSearch, setCardSearch] = useState('');
  const [cardStatusFilter, setCardStatusFilter] = useState('all');

  const [studioPatientSearch, setStudioPatientSearch] = useState('');
  const [publicProfileVisibilityFilter, setPublicProfileVisibilityFilter] = useState('all');

  const [productSearch, setProductSearch] = useState('');
  const [productTypeFilter, setProductTypeFilter] = useState('all');
  const [productStatusFilter, setProductStatusFilter] = useState('all');
  const [productShopFilter, setProductShopFilter] = useState('all');

  const [translationSearch, setTranslationSearch] = useState('');

  const [ticketSearch, setTicketSearch] = useState('');
  const [ticketStatusFilter, setTicketStatusFilter] = useState('all');
  const [ticketTypeFilter, setTicketTypeFilter] = useState('all');

  const [auditSearch, setAuditSearch] = useState('');
  const [auditRoleFilter, setAuditRoleFilter] = useState('all');
  const [auditCategoryFilter, setAuditCategoryFilter] = useState('all');

  // Customer creation invite modal/form
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerEmail, setNewCustomerEmail] = useState('');

  // Selected entities for editing / production
  const [selectedCustomerUid, setSelectedCustomerUid] = useState<string | null>(null);
  const [previewModalPatient, setPreviewModalPatient] = useState<PatientProfile | null>(null);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [editingPatient, setEditingPatient] = useState<PatientProfile | null>(null);
  const [vaultPatient, setVaultPatient] = useState<PatientProfile | null>(null);
  const [patientToDelete, setPatientToDelete] = useState<PatientProfile | null>(null);
  const [deletingPatientBusy, setDeletingPatientBusy] = useState(false);
  const [planUpdatingId, setPlanUpdatingId] = useState<string | null>(null);

  // Local editable settings states
  const [footerDraft, setFooterDraft] = useState<CardFooterConfig>(cardFooter);
  const [brandingDraft, setBrandingDraft] = useState(branding);
  const [logoUploadInfo, setLogoUploadInfo] = useState<string | null>(null);
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [supportBusyId, setSupportBusyId] = useState<string | null>(null);
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const ticketExpandInitRef = useRef<string | null>(null);
  const [websiteDraft, setWebsiteDraft] = useState(websiteContent);
  const [formPolicyDraft, setFormPolicyDraft] = useState(() => ({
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
  const [paymentDraft, setPaymentDraft] = useState<PaymentMethodsConfig>(paymentConfig);
  const [razorpaySecretInput, setRazorpaySecretInput] = useState('');
  const [razorpaySecretMasked, setRazorpaySecretMasked] = useState('');
  const [cashfreeSecretInput, setCashfreeSecretInput] = useState('');
  const [cashfreeSecretMasked, setCashfreeSecretMasked] = useState('');
  const [savingPaymentConfig, setSavingPaymentConfig] = useState(false);
  const [translationLang, setTranslationLang] = useState<SupportedLanguage>('en');
  const [translationDraft, setTranslationDraft] = useState(translations);

  // New / Edit Plan & Shop Product form
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodTagline, setProdTagline] = useState('');
  const [prodBadge, setProdBadge] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodFeaturesText, setProdFeaturesText] = useState('');
  const [prodPrice, setProdPrice] = useState('399');
  const [prodType, setProdType] = useState<ProductItem['cardType']>('helmet_tag');
  const [prodCategory, setProdCategory] = useState<'tag' | 'card' | 'plan'>('tag');
  const [prodFulfillment, setProdFulfillment] = useState<'self_print' | 'dispatched'>('dispatched');
  const [prodImageUrl, setProdImageUrl] = useState('');
  const [prodBackImageUrl, setProdBackImageUrl] = useState('');
  const [prodShowOnShop, setProdShowOnShop] = useState(true);
  const [prodActive, setProdActive] = useState(true);
  const [prodCompatCats, setProdCompatCats] = useState<(ProfileCategory | 'all')[]>(['all']);
  const [prodIsDefault, setProdIsDefault] = useState(false);
  const [prodImageBusy, setProdImageBusy] = useState(false);
  const [prodImageError, setProdImageError] = useState<string | null>(null);
  const [togglingProductId, setTogglingProductId] = useState<string | null>(null);
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const prodImageInputRef = useRef<HTMLInputElement | null>(null);
  const prodBackImageInputRef = useRef<HTMLInputElement | null>(null);

  // Template editor
  const [tplName, setTplName] = useState('Custom Brand Card Template');
  const [tplLogoTagline, setTplLogoTagline] = useState('');
  const [tplAccent, setTplAccent] = useState('#354BFF');
  const [tplSecondary, setTplSecondary] = useState('#11126B');
  const [tplProfileCategory, setTplProfileCategory] = useState<ProfileCategory | 'all'>('all');
  const [tplQrPosition, setTplQrPosition] = useState<'right' | 'left' | 'bottom'>('right');
  const [tplLinkedProductIds, setTplLinkedProductIds] = useState<string[]>([]);
  const [tplFrontImageUrl, setTplFrontImageUrl] = useState('');
  const [tplBackImageUrl, setTplBackImageUrl] = useState('');
  const [tplUploadBusy, setTplUploadBusy] = useState(false);
  const [tplUploadError, setTplUploadError] = useState<string | null>(null);
  const [cropModalState, setCropModalState] = useState<{ side: 'front' | 'back'; imageUrl: string } | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<CardTemplate | null>(null);
  const tplFrontInputRef = useRef<HTMLInputElement | null>(null);
  const tplBackInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { setActiveTab(initialTab); }, [initialTab]);
  useEffect(() => { setFooterDraft(cardFooter); }, [cardFooter]);
  useEffect(() => { setBrandingDraft(branding); }, [branding]);
  useEffect(() => { setWebsiteDraft(websiteContent); }, [websiteContent]);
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
  useEffect(() => { setPaymentDraft(paymentConfig); }, [paymentConfig]);
  useEffect(() => { setTranslationDraft(translations); }, [translations]);

  useEffect(() => {
    if (!firebaseUser || !hasPermission('paymentManagement')) return;
    let active = true;
    (async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const [rzpResp, cfResp] = await Promise.all([
          fetch('/api/admin/payments/razorpay-status', {
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch('/api/admin/payments/cashfree-status', {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);
        if (!active) return;

        let nextRzpSet: boolean | undefined;
        let nextCfSet: boolean | undefined;

        if (rzpResp.ok) {
          const data = (await rzpResp.json()) as { keySecretSet?: boolean; keySecretMasked?: string };
          if (active) {
            setRazorpaySecretMasked(data.keySecretMasked || '');
            if (typeof data.keySecretSet === 'boolean') nextRzpSet = Boolean(data.keySecretSet);
          }
        }
        if (cfResp.ok) {
          const cfData = (await cfResp.json()) as {
            secretKeySet?: boolean;
            secretKeyMasked?: string;
          };
          if (active) {
            setCashfreeSecretMasked(cfData.secretKeyMasked || '');
            if (typeof cfData.secretKeySet === 'boolean') nextCfSet = Boolean(cfData.secretKeySet);
          }
        }
        if (active && (typeof nextRzpSet === 'boolean' || typeof nextCfSet === 'boolean')) {
          setPaymentDraft((prev) => ({
            ...prev,
            ...(typeof nextRzpSet === 'boolean' ? { razorpayKeySecretSet: nextRzpSet } : {}),
            ...(typeof nextCfSet === 'boolean' ? { cashfreeSecretSet: nextCfSet } : {}),
          }));
        }
      } catch {
        // Ignore if server offline
      }
    })();
    return () => {
      active = false;
    };
  }, [firebaseUser?.uid, role]);

  useEffect(() => {
    if (!firebaseUser) return;
    const unsubs: (() => void)[] = [];

    if (hasPermission('userManagement')) {
      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => setUsers(snap.docs.map((d) => d.data() as UserProfile)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'users')
        )
      );
    }
    if (
      hasPermission('patientManagement') ||
      hasPermission('cardProduction') ||
      hasPermission('publicProfileManagement')
    ) {
      unsubs.push(
        onSnapshot(
          collection(db, 'patients'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as PatientProfile);
            setPatients(list);
            if (list.length > 0 && !selectedPatientId) setSelectedPatientId(list[0].id);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'patients')
        )
      );
    }
    if (hasPermission('paymentManagement') || hasPermission('reports')) {
      unsubs.push(
        onSnapshot(
          collection(db, 'orders'),
          (snap) => setOrders(snap.docs.map((d) => d.data() as OrderRecord)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
        )
      );
    }
    if (hasPermission('cardManagement') || hasPermission('cardProduction') || hasPermission('reports')) {
      unsubs.push(
        onSnapshot(
          collection(db, 'cards'),
          (snap) => setCards(snap.docs.map((d) => d.data() as CardRecord)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'cards')
        )
      );
    }
    if (hasPermission('support')) {
      unsubs.push(
        onSnapshot(
          collection(db, 'support_tickets'),
          (snap) => setTickets(snap.docs.map((d) => d.data() as SupportTicket)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'support_tickets')
        )
      );
    }
    unsubs.push(
      onSnapshot(
        query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc')),
        (snap) => setAuditLogs(snap.docs.map((d) => d.data() as AuditLogEntry)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'audit_logs')
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [firebaseUser, role]);

  const allCustomerUsers = useMemo(
    () => users.filter((u) => u.role === 'customer'),
    [users]
  );

  const assignablePlanProducts = useMemo(
    () =>
      [...products]
        .filter((p) => !isTrialProductOrOrder(p.name, p.id))
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999)),
    [products]
  );

  const isUserTrialExpired = (u: UserProfile): boolean => {
    const owned = patients.filter((p) => p.ownerId === u.uid);
    const uExpMs = parseExpiryMs(u.trialEndsAt);
    if (u.accessType === 'trial') {
      if (uExpMs !== null && Date.now() >= uExpMs) return true;
      if (uExpMs === null && owned.some((p) => isPatientTrialExpired(p, orders.filter((o) => o.patientId === p.id), u))) {
        return true;
      }
    }
    return false;
  };

  const customersList = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return allCustomerUsers.filter((u) => {
      if (customerStatusFilter !== 'all' && u.status !== customerStatusFilter) return false;
      if (customerAccessFilter === 'expired_trial') {
        if (!isUserTrialExpired(u)) return false;
      } else if (customerAccessFilter !== 'all' && u.accessType !== customerAccessFilter) {
        return false;
      }
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [allCustomerUsers, customerSearch, customerStatusFilter, customerAccessFilter, patients, orders]);

  const patientBloodGroups = useMemo(() => {
    const defaults = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
    const extras = patients
      .map((p) => (p.bloodGroup || '').trim())
      .filter((bg) => bg && !defaults.includes(bg));
    return [...defaults, ...Array.from(new Set(extras))];
  }, [patients]);

  const userMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users) map.set(u.uid, u);
    return map;
  }, [users]);

  const getOwnerInfo = (ownerId?: string) => {
    if (!ownerId) return { name: 'Unknown Owner', email: '', username: '' };
    const u = userMap.get(ownerId);
    return {
      name: u?.displayName || u?.username || u?.email || ownerId,
      email: u?.email || '',
      username: u?.username || '',
    };
  };

  const filteredPatients = useMemo(() => {
    const q = patientSearch.trim().toLowerCase();
    return patients.filter((pat) => {
      if (patientBloodFilter !== 'all' && pat.bloodGroup !== patientBloodFilter) return false;
      if (patientStatusFilter !== 'all' && pat.cardStatus !== patientStatusFilter) return false;
      if (patientPublicFilter === 'visible' && !pat.publicVisible) return false;
      if (patientPublicFilter === 'hidden' && pat.publicVisible) return false;
      if (!q) return true;
      const owner = userMap.get(pat.ownerId);
      return (
        pat.fullName.toLowerCase().includes(q) ||
        pat.cardSerial.toLowerCase().includes(q) ||
        pat.publicSlug.toLowerCase().includes(q) ||
        (pat.bloodGroup || '').toLowerCase().includes(q) ||
        (pat.allergies || '').toLowerCase().includes(q) ||
        (pat.conditions || '').toLowerCase().includes(q) ||
        (pat.doctorName || '').toLowerCase().includes(q) ||
        (pat.hospitalName || '').toLowerCase().includes(q) ||
        (owner?.displayName || '').toLowerCase().includes(q) ||
        (owner?.email || '').toLowerCase().includes(q) ||
        (owner?.username || '').toLowerCase().includes(q)
      );
    });
  }, [patients, userMap, patientSearch, patientBloodFilter, patientStatusFilter, patientPublicFilter]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((ord) => {
      if (orderStatusFilter === 'paid_all') {
        if (!isPaidOrderStatus(ord.status)) return false;
      } else if (orderStatusFilter !== 'all' && ord.status !== orderStatusFilter) {
        return false;
      }
      if (orderMethodFilter !== 'all' && ord.paymentMethod !== orderMethodFilter) return false;
      if (!q) return true;
      const pat = patients.find((p) => p.id === ord.patientId);
      const owner = userMap.get(ord.userId);
      return (
        ord.id.toLowerCase().includes(q) ||
        ord.customerEmail.toLowerCase().includes(q) ||
        (ord.customerName || '').toLowerCase().includes(q) ||
        ord.productName.toLowerCase().includes(q) ||
        (ord.transactionRef || '').toLowerCase().includes(q) ||
        (pat?.fullName || '').toLowerCase().includes(q) ||
        (owner?.displayName || '').toLowerCase().includes(q)
      );
    });
  }, [orders, patients, userMap, orderSearch, orderStatusFilter, orderMethodFilter]);

  const filteredCards = useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return cards.filter((card) => {
      if (cardStatusFilter !== 'all' && card.productionStatus !== cardStatusFilter) return false;
      if (!q) return true;
      const pat = patients.find((p) => p.id === card.patientId);
      const owner = userMap.get(card.ownerId);
      return (
        card.serialNumber.toLowerCase().includes(q) ||
        card.publicSlug.toLowerCase().includes(q) ||
        card.productionStatus.toLowerCase().includes(q) ||
        (pat?.fullName || '').toLowerCase().includes(q) ||
        (owner?.displayName || '').toLowerCase().includes(q) ||
        (owner?.email || '').toLowerCase().includes(q)
      );
    });
  }, [cards, patients, userMap, cardSearch, cardStatusFilter]);

  const filteredStudioPatients = useMemo(() => {
    const q = studioPatientSearch.trim().toLowerCase();
    return patients.filter((p) => {
      if (
        activeTab === 'public-profiles' &&
        publicProfileVisibilityFilter !== 'all'
      ) {
        if (publicProfileVisibilityFilter === 'visible' && !p.publicVisible) return false;
        if (publicProfileVisibilityFilter === 'hidden' && p.publicVisible) return false;
      }
      if (!q) return true;
      const owner = userMap.get(p.ownerId);
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.cardSerial.toLowerCase().includes(q) ||
        p.publicSlug.toLowerCase().includes(q) ||
        (owner?.displayName || '').toLowerCase().includes(q) ||
        (owner?.email || '').toLowerCase().includes(q)
      );
    });
  }, [patients, userMap, studioPatientSearch, activeTab, publicProfileVisibilityFilter]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (productTypeFilter !== 'all' && p.cardType !== productTypeFilter) return false;
      if (productStatusFilter === 'active' && p.active === false) return false;
      if (productStatusFilter === 'disabled' && p.active !== false) return false;
      if (productShopFilter === 'shown' && p.showOnShop === false) return false;
      if (productShopFilter === 'hidden' && p.showOnShop !== false) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.tagline || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        p.cardType.toLowerCase().includes(q)
      );
    });
  }, [products, productSearch, productTypeFilter, productStatusFilter, productShopFilter]);

  const sortedTickets = useMemo(() => {
    return [...tickets].sort((a, b) => {
      const aClosed = isTicketClosedStatus(a.status) ? 1 : 0;
      const bClosed = isTicketClosedStatus(b.status) ? 1 : 0;
      if (aClosed !== bClosed) return aClosed - bClosed;
      return getTicketLastActivityMs(b) - getTicketLastActivityMs(a);
    });
  }, [tickets]);

  const activeSupportTickets = useMemo(
    () => sortedTickets.filter((t) => !isTicketClosedStatus(t.status)),
    [sortedTickets]
  );

  const pendingReplySupportTickets = useMemo(
    () =>
      activeSupportTickets.filter((t) => {
        const last = getLatestTicketMessage(t);
        const lastIsSupport =
          last?.senderRole === 'admin' || last?.senderRole === 'super_admin';
        return t.status === 'open' || !lastIsSupport;
      }),
    [activeSupportTickets]
  );

  const latestActiveTicketId = activeSupportTickets[0]?.id ?? null;

  useEffect(() => {
    if (latestActiveTicketId !== ticketExpandInitRef.current) {
      ticketExpandInitRef.current = latestActiveTicketId;
      if (latestActiveTicketId) {
        setExpandedTicketId(latestActiveTicketId);
      }
    }
  }, [latestActiveTicketId]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return sortedTickets.filter((tkt) => {
      if (ticketStatusFilter === 'open' && tkt.status !== 'open') return false;
      if (ticketStatusFilter === 'in_progress' && tkt.status !== 'in_progress') return false;
      if (
        ticketStatusFilter === 'closed_all' &&
        tkt.status !== 'closed' &&
        tkt.status !== 'resolved'
      ) {
        return false;
      }
      if (ticketTypeFilter !== 'all' && tkt.type !== ticketTypeFilter) return false;
      if (!q) return true;
      const ticketUser = users.find((u) => u.uid === tkt.userId);
      const inReplies = (tkt.messages || []).some((m) => m.text.toLowerCase().includes(q));
      return (
        tkt.subject.toLowerCase().includes(q) ||
        tkt.message.toLowerCase().includes(q) ||
        (tkt.userName || '').toLowerCase().includes(q) ||
        (tkt.userEmail || '').toLowerCase().includes(q) ||
        (ticketUser?.displayName || '').toLowerCase().includes(q) ||
        (ticketUser?.email || '').toLowerCase().includes(q) ||
        inReplies
      );
    });
  }, [sortedTickets, users, ticketSearch, ticketStatusFilter, ticketTypeFilter]);

  const auditCategories = useMemo(
    () => Array.from(new Set(auditLogs.map((l) => l.category || 'general'))).sort(),
    [auditLogs]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditRoleFilter !== 'all' && log.actorRole !== auditRoleFilter) return false;
      if (auditCategoryFilter !== 'all' && (log.category || 'general') !== auditCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        (log.actorEmail || '').toLowerCase().includes(q) ||
        log.actorId.toLowerCase().includes(q) ||
        log.resourceId.toLowerCase().includes(q) ||
        (log.category || '').toLowerCase().includes(q) ||
        (log.updatedValue || '').toLowerCase().includes(q) ||
        (log.reason || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditRoleFilter, auditCategoryFilter]);

  const stats = useMemo(() => {
    const customers = users.filter((u) => u.role === 'customer');
    return {
      totalCustomers: customers.length,
      totalPatients: patients.length,
      activeCards: cards.filter((c) => ['delivered', 'pending', 'printed', 'dispatched'].includes(c.productionStatus)).length,
      pendingPayments: orders.filter((o) => o.status === 'pending').length,
      successfulPayments: orders.filter((o) => isPaidOrderStatus(o.status)).length,
      totalRevenue: orders
        .filter((o) => isPaidOrderStatus(o.status))
        .reduce((sum, o) => sum + (Number(o.amount) || 0), 0),
      complimentaryAccounts: customers.filter((u) => u.accessType === 'complimentary').length,
      trialAccounts: customers.filter((u) => u.accessType === 'trial').length,
      cardsPending: cards.filter((c) => c.productionStatus === 'pending').length,
      cardsDispatched: cards.filter((c) => c.productionStatus === 'dispatched').length,
      cardsDelivered: cards.filter((c) => c.productionStatus === 'delivered').length,
      deactivatedCards: cards.filter((c) => c.productionStatus === 'blocked' || c.productionStatus === 'replaced').length,
    };
  }, [users, patients, orders, cards]);

  const selectedPatient = patients.find((p) => p.id === selectedPatientId) || patients[0] || null;
  const selectedCustomer = selectedCustomerUid
    ? users.find((u) => u.uid === selectedCustomerUid) || null
    : null;

  const notify = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const handleOpenIdentityDoc = async (
    pat: PatientProfile,
    docType: 'aadhaar' | 'pan',
    disposition: 'inline' | 'attachment'
  ) => {
    const docMeta = docType === 'aadhaar' ? pat.aadhaarDoc : pat.panDoc;
    if (!docMeta) return;
    let targetUrl = '';
    if (docMeta.storageBackend === 'firebase_storage' && docMeta.downloadUrl) {
      targetUrl = docMeta.downloadUrl;
    } else {
      const token = await getIdToken();
      if (!token) {
        notify('Session expired. Please sign in again.');
        return;
      }
      const resp = await fetch('/api/vault/sign-read', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileId: docMeta.fileId,
          patientId: pat.id,
          docType,
          disposition,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        notify(data.error || `Unable to open ${docType.toUpperCase()} document.`);
        return;
      }
      targetUrl = data.url;
    }
    const a = document.createElement('a');
    a.href = targetUrl;
    if (disposition === 'attachment') {
      a.download = docMeta.fileName;
    } else {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCreateCustomerInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !newCustomerEmail.trim()) return;
    const inviteId = makeId('inv');
    await setDoc(doc(db, 'admin_invites', inviteId), {
      inviteId,
      email: newCustomerEmail.trim().toLowerCase(),
      displayName: newCustomerName.trim() || newCustomerEmail.split('@')[0],
      role: 'customer',
      permissions: {},
      status: 'pending',
      createdBy: firebaseUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorRole: role,
      action: 'CUSTOMER_INVITE_CREATED',
      category: 'userManagement',
      resourceId: inviteId,
      updatedValue: newCustomerEmail.trim().toLowerCase(),
    });
    setNewCustomerEmail('');
    setNewCustomerName('');
    notify('Customer onboarding invite created.');
  };

  const resolveCustomerPlanMeta = (
    cust: UserProfile,
    custPatients: PatientProfile[],
    custOrders: OrderRecord[]
  ): {
    selectValue: string;
    badgeLabel: string;
    badgeClass: string;
    subLabel: string;
    isExpired: boolean;
  } => {
    if (cust.accessType === 'complimentary') {
      return {
        selectValue: '__complimentary__',
        badgeLabel: 'Complimentary',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Lifetime Active',
        isExpired: false,
      };
    }

    if (cust.accessType === 'trial') {
      let expMs = parseExpiryMs(cust.trialEndsAt);
      if (expMs === null) {
        for (const pat of custPatients) {
          if (pat.planType === 'trial' && pat.planExpiresAt) {
            const pMs = parseExpiryMs(pat.planExpiresAt);
            if (pMs !== null) {
              expMs = pMs;
              break;
            }
          }
        }
      }
      if (expMs !== null && Date.now() >= expMs) {
        return {
          selectValue: '__trial_expired__',
          badgeLabel: '3-Day Trial · Expired',
          badgeClass: 'bg-red-50 text-red-700 border-red-200',
          subLabel: 'Inactive — select a plan to activate',
          isExpired: true,
        };
      }
      let remaining = 'Active (3-Day Trial)';
      if (expMs !== null) {
        const diff = expMs - Date.now();
        const hours = Math.ceil(diff / 3600_000);
        remaining = hours <= 24 ? `${hours}h remaining` : `${Math.ceil(hours / 24)}d remaining`;
      }
      return {
        selectValue: '__trial__',
        badgeLabel: '3-Day Trial · Active',
        badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
        subLabel: remaining,
        isExpired: false,
      };
    }

    if (cust.activePlanId) {
      const matched = assignablePlanProducts.find((p) => p.id === cust.activePlanId);
      if (matched) {
        return {
          selectValue: matched.id,
          badgeLabel: cust.activePlanName || matched.name,
          badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          subLabel: matched.price > 0 ? `${matched.currency} ${matched.price} · Active` : 'Active Plan',
          isExpired: false,
        };
      }
      if (cust.activePlanName) {
        return {
          selectValue: '__custom_paid__',
          badgeLabel: cust.activePlanName,
          badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          subLabel: 'Active Plan',
          isExpired: false,
        };
      }
    }

    const paidOrders = custOrders.filter(
      (o) => isPaidOrderStatus(o.status) && !isTrialProductOrOrder(o.productName, o.productId, o.paymentMethod)
    );
    if (paidOrders.length > 0) {
      const latest = paidOrders[0];
      const matched = assignablePlanProducts.find((p) => p.id === latest.productId);
      return {
        selectValue: matched ? matched.id : '__custom_paid__',
        badgeLabel: latest.productName,
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Paid Order Active',
        isExpired: false,
      };
    }

    const trialPatients = custPatients.filter((p) => p.planType === 'trial');
    if (trialPatients.length > 0 && !custPatients.some((p) => p.adminApprovedActive || p.planType === 'paid')) {
      const allExpired = trialPatients.every((p) =>
        isPatientTrialExpired(p, custOrders.filter((o) => o.patientId === p.id), cust)
      );
      if (allExpired) {
        return {
          selectValue: '__trial_expired__',
          badgeLabel: '3-Day Trial · Expired',
          badgeClass: 'bg-red-50 text-red-700 border-red-200',
          subLabel: 'Inactive — select a plan to activate',
          isExpired: true,
        };
      }
      const rem = getTrialRemainingLabel(trialPatients[0], [], cust);
      return {
        selectValue: '__trial__',
        badgeLabel: '3-Day Trial · Active',
        badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
        subLabel: rem || 'Active',
        isExpired: false,
      };
    }

    if (custPatients.some((p) => p.adminApprovedActive || p.planType === 'paid')) {
      const namedPat = custPatients.find((p) => p.activePlanName);
      const matched = namedPat?.activePlanId
        ? assignablePlanProducts.find((p) => p.id === namedPat.activePlanId)
        : undefined;
      return {
        selectValue: matched ? matched.id : '__custom_paid__',
        badgeLabel: namedPat?.activePlanName || 'Active Paid Plan',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Admin Active',
        isExpired: false,
      };
    }

    return {
      selectValue: '__standard__',
      badgeLabel: 'Standard · Unpaid',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      subLabel: 'No active plan',
      isExpired: false,
    };
  };

  const resolvePatientPlanMeta = (
    pat: PatientProfile,
    owner: UserProfile | undefined,
    patOrders: OrderRecord[]
  ): {
    selectValue: string;
    badgeLabel: string;
    badgeClass: string;
    subLabel: string;
  } => {
    if (pat.planType === 'complimentary' || (!pat.planType && owner?.accessType === 'complimentary')) {
      return {
        selectValue: '__complimentary__',
        badgeLabel: 'Complimentary',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Active',
      };
    }
    const trialExpiredPat = isPatientTrialExpired(pat, patOrders, owner);
    const trialLabel = getTrialRemainingLabel(pat, patOrders, owner);
    if (trialLabel) {
      return {
        selectValue: trialExpiredPat ? '__trial_expired__' : '__trial__',
        badgeLabel: trialExpiredPat ? 'Trial Expired' : '3-Day Trial',
        badgeClass: trialExpiredPat
          ? 'bg-red-50 text-red-700 border-red-200'
          : 'bg-blue-50 text-blue-800 border-blue-200',
        subLabel: trialLabel,
      };
    }
    if (pat.activePlanId) {
      const matched = assignablePlanProducts.find((p) => p.id === pat.activePlanId);
      return {
        selectValue: matched ? matched.id : '__custom_paid__',
        badgeLabel: pat.activePlanName || matched?.name || 'Active Plan',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Active',
      };
    }
    const paidOrder = patOrders.find(
      (o) => isPaidOrderStatus(o.status) && !isTrialProductOrOrder(o.productName, o.productId, o.paymentMethod)
    );
    if (paidOrder) {
      const matched = assignablePlanProducts.find((p) => p.id === paidOrder.productId);
      return {
        selectValue: matched ? matched.id : '__custom_paid__',
        badgeLabel: paidOrder.productName,
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Paid Order',
      };
    }
    if (pat.adminApprovedActive || pat.planType === 'paid') {
      return {
        selectValue: '__custom_paid__',
        badgeLabel: pat.activePlanName || 'Active Plan',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        subLabel: 'Admin Active',
      };
    }
    return {
      selectValue: '__standard__',
      badgeLabel: 'Unpaid / Inactive',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      subLabel: pat.cardStatus,
    };
  };

  const handleChangeCustomerPlan = async (targetUser: UserProfile, selectedValue: string) => {
    if (!selectedValue || selectedValue === '__trial_expired__' || selectedValue === '__custom_paid__') {
      return;
    }
    const ownedPatients = patients.filter((p) => p.ownerId === targetUser.uid);
    const trialProduct = products.find((p) => isTrialProductOrOrder(p.name, p.id));
    const selectedProduct = assignablePlanProducts.find((p) => p.id === selectedValue);

    const selection =
      selectedValue === '__complimentary__'
        ? { mode: 'complimentary' as const }
        : selectedValue === '__trial__'
          ? { mode: 'trial' as const, product: trialProduct }
          : selectedValue === '__standard__'
            ? { mode: 'standard' as const }
            : selectedProduct
              ? { mode: 'product' as const, product: selectedProduct }
              : null;

    if (!selection) return;
    setPlanUpdatingId(targetUser.uid);
    try {
      const { planLabel } = await adminAssignCustomerPlan({
        targetUser,
        selection,
        ownedPatients,
        actorRole: role,
        publicMandatoryFields: formPolicies.publicMandatoryFields,
      });
      notify(
        selection.mode === 'standard'
          ? `Reverted ${targetUser.email} to Standard / Unpaid.`
          : `Activated "${planLabel}" for ${targetUser.email} (${ownedPatients.length} patient profile${ownedPatients.length === 1 ? '' : 's'} updated).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : `Unable to update plan for ${targetUser.email}`);
    } finally {
      setPlanUpdatingId(null);
    }
  };

  const handleChangePatientPlan = async (
    pat: PatientProfile,
    owner: UserProfile | undefined,
    selectedValue: string
  ) => {
    if (!selectedValue || selectedValue === '__trial_expired__' || selectedValue === '__custom_paid__') {
      return;
    }
    const trialProduct = products.find((p) => isTrialProductOrOrder(p.name, p.id));
    const selectedProduct = assignablePlanProducts.find((p) => p.id === selectedValue);

    const selection =
      selectedValue === '__complimentary__'
        ? { mode: 'complimentary' as const }
        : selectedValue === '__trial__'
          ? { mode: 'trial' as const, product: trialProduct }
          : selectedValue === '__standard__'
            ? { mode: 'standard' as const }
            : selectedProduct
              ? { mode: 'product' as const, product: selectedProduct }
              : null;

    if (!selection) return;
    setPlanUpdatingId(pat.id);
    try {
      const { planLabel } = await adminAssignPatientPlan({
        patient: pat,
        owner,
        selection,
        actorRole: role,
        publicMandatoryFields: formPolicies.publicMandatoryFields,
      });
      notify(
        selection.mode === 'standard'
          ? `Reverted ${pat.fullName} to Standard / Unpaid.`
          : `Activated "${planLabel}" for ${pat.fullName}.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : `Unable to update plan for ${pat.fullName}`);
    } finally {
      setPlanUpdatingId(null);
    }
  };

  const handleCreatePatientForCustomer = async (cust: UserProfile) => {
    const patId = makeId('pat');
    const created = await upsertPatientProfile(
      {
        id: patId,
        ownerId: cust.uid,
        publicSlug: makeSlug(),
        cardSerial: makeCardSerial(),
        fullName: cust.displayName,
        dateOfBirth: '',
        gender: 'Prefer not to say',
        bloodGroup: 'O+',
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
        ambulanceNumber: '108',
        address: '',
        publicVisible: true,
        cardStatus: 'pending_production',
        templateId: 'tpl_lifora_signature',
        visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS },
        adminForcedVisibility: { ...DEFAULT_FORCED_VISIBILITY },
      },
      true,
      role,
      `Created by ${role} for customer ${cust.email}`
    );
    setSelectedPatientId(created.id);
    notify(`Created patient profile ${created.cardSerial} for ${cust.displayName}`);
  };

  const handleExportCsvReport = async () => {
    const token = await getIdToken();
    const rows = orders.map((o) => ({
      OrderID: o.id,
      CustomerEmail: o.customerEmail,
      Product: o.productName,
      Amount: o.amount,
      Currency: o.currency,
      Method: formatPaymentMethodLabel(o.paymentMethod),
      UPI_ID: o.upiId || '',
      Status: o.status,
      Reference: o.transactionRef || '',
    }));
    if (rows.length === 0) {
      notify('No order records available to export.');
      return;
    }
    const resp = await fetch('/api/reports/export', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ rows, reportName: 'lifora-orders-report' }),
    });
    if (resp.ok) {
      const blob = await resp.blob();
      triggerFileDownload(blob, 'lifora-orders-report.csv');
      notify('CSV Report downloaded.');
    }
  };

  const handleExportPdfReport = async () => {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15);
    pdf.text('LIFORA Operational & Card Production Report', 16, 20);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    pdf.text(`Generated: ${new Date().toLocaleString()} | Role: ${role}`, 16, 28);

    const lines = [
      `Total Customers: ${stats.totalCustomers}`,
      `Total Patients: ${stats.totalPatients}`,
      `Active Cards: ${stats.activeCards}`,
      `Pending Payments: ${stats.pendingPayments}`,
      `Successful Payments: ${stats.successfulPayments} (Revenue: ${stats.totalRevenue})`,
      `Complimentary Accounts: ${stats.complimentaryAccounts}`,
      `Trial Accounts: ${stats.trialAccounts}`,
      `Cards Pending Production: ${stats.cardsPending}`,
      `Cards Dispatched: ${stats.cardsDispatched}`,
      `Cards Delivered: ${stats.cardsDelivered}`,
      `Deactivated / Blocked Cards: ${stats.deactivatedCards}`,
    ];
    let y = 42;
    for (const line of lines) {
      pdf.text(line, 16, y);
      y += 8;
    }
    triggerFileDownload(pdf.output('blob'), 'lifora-operational-report.pdf');
    await writeAuditLog({
      actorRole: role,
      action: 'REPORT_EXPORTED_PDF',
      category: 'reports',
      resourceId: 'operational-summary',
    });
    notify('PDF Report downloaded.');
  };

  const visibleAdminTabs = ADMIN_TABS.filter((t) => !t.perm || hasPermission(t.perm));
  const normalizedExtraTabs: AdminTabDef[] = extraTabs.map((t) => ({
    id: t.id,
    label: t.label,
    group: t.group || 'Super Admin Governance',
    icon: t.icon,
  }));
  const allAvailableTabs = [...visibleAdminTabs, ...normalizedExtraTabs];
  const activeTabMeta =
    allAvailableTabs.find((t) => t.id === activeTab) || {
      id: activeTab,
      label: activeTab.replace(/-/g, ' '),
      group: workspaceMode === 'super_admin' ? 'Super Admin Console' : 'Admin Console',
      icon: <BarChart3 className="w-4 h-4" />,
    };

  const navQuery = navSearch.trim().toLowerCase();
  const groupedAdminSections = useMemo(() => {
    const order = [
      'Command Center',
      'Patients & Identity',
      'Plans, Billing & Cards',
      'Website & Policies',
      'Support & Logs',
      'Access & Governance',
      'System & Security',
      'Platform Infrastructure',
      'Super Admin Governance',
    ];
    const map = new Map<string, { group: string; isSuperGroup: boolean; items: AdminTabDef[] }>();
    for (const item of visibleAdminTabs) {
      if (navQuery && !item.label.toLowerCase().includes(navQuery) && !item.group.toLowerCase().includes(navQuery)) {
        continue;
      }
      if (!map.has(item.group)) map.set(item.group, { group: item.group, isSuperGroup: false, items: [] });
      map.get(item.group)!.items.push(item);
    }
    for (const item of normalizedExtraTabs) {
      if (navQuery && !item.label.toLowerCase().includes(navQuery) && !item.group.toLowerCase().includes(navQuery)) {
        continue;
      }
      if (!map.has(item.group)) map.set(item.group, { group: item.group, isSuperGroup: true, items: [] });
      map.get(item.group)!.items.push(item);
    }
    return Array.from(map.values()).sort(
      (a, b) => (order.indexOf(a.group) === -1 ? 99 : order.indexOf(a.group)) - (order.indexOf(b.group) === -1 ? 99 : order.indexOf(b.group))
    );
  }, [visibleAdminTabs, normalizedExtraTabs, navQuery]);

  const handleSelectTab = (tabId: string) => {
    setActiveTab(tabId);
    setMobileNavOpen(false);
    const meta = allAvailableTabs.find((t) => t.id === tabId);
    if (meta?.group) {
      setCollapsedGroups((prev) => ({ ...prev, [meta.group]: false }));
    }
  };

  useEffect(() => {
    const meta = allAvailableTabs.find((t) => t.id === activeTab);
    if (meta?.group && collapsedGroups[meta.group]) {
      setCollapsedGroups((prev) => ({ ...prev, [meta.group]: false }));
    }
  }, [activeTab]);

  const approvedCardsCount = patients.filter((p) => p.userCardApproved === true).length;
  const approvalRequestsPendingCount = patients.filter(
    (p) => p.approvalRequested && p.cardStatus === 'pending_payment' && !p.adminApprovedActive
  ).length;
  const enabledPlansCount = products.filter((p) => p.active !== false).length;

  const renderNavContent = () => (
    <>
      <div className="px-4 py-4 border-b border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 bg-white rounded-xl px-3 py-2 flex items-center justify-center">
            <img
              src={branding.logoUrl || '/assets/aistudio/lifora-logo-tight.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-16 w-auto object-contain"
            />
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden p-2 text-slate-400 hover:text-white rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] font-medium text-slate-400 px-0.5">
          <span className="uppercase tracking-wider">
            {workspaceMode === 'super_admin' ? 'Super Admin Console' : 'Admin Console'}
          </span>
          <span className="font-mono text-slate-500">
            {allAvailableTabs.length} modules
          </span>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            placeholder="Find module..."
            className="w-full bg-slate-900 border border-slate-800 focus:border-slate-600 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 outline-none"
          />
          {navSearch && (
            <button
              type="button"
              onClick={() => setNavSearch('')}
              aria-label="Clear module filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {groupedAdminSections.length === 0 ? (
          <p className="px-3 py-4 text-xs text-slate-500 text-center">No matching modules.</p>
        ) : (
          groupedAdminSections.map((section) => {
            const isOverviewOnly = section.group === 'Command Center';
            const isCollapsed = !navQuery && !isOverviewOnly && Boolean(collapsedGroups[section.group]);
            return (
              <div key={section.group} className="space-y-1">
                {!isOverviewOnly && (
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups((prev) => ({
                        ...prev,
                        [section.group]: !prev[section.group],
                      }))
                    }
                    className={`w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                      section.isSuperGroup
                        ? 'text-sky-400 hover:text-sky-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{section.group}</span>
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                )}

                {!isCollapsed && (
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const isActive = activeTab === item.id;
                      const countText =
                        item.id === 'approved-cards' && approvedCardsCount > 0
                          ? String(approvedCardsCount)
                          : item.id === 'orders' && stats.pendingPayments > 0
                            ? String(stats.pendingPayments)
                            : item.id === 'support' &&
                                (pendingReplySupportTickets.length > 0 || activeSupportTickets.length > 0)
                              ? String(
                                  pendingReplySupportTickets.length > 0
                                    ? pendingReplySupportTickets.length
                                    : activeSupportTickets.length
                                )
                              : null;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectTab(item.id)}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors text-left ${
                            isActive
                              ? section.isSuperGroup
                                ? 'bg-sky-600 text-white'
                                : 'bg-blue-700 text-white'
                              : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            {item.icon}
                            <span className="truncate">{item.label}</span>
                          </span>
                          {countText && (
                            <span
                              className={`text-[11px] font-mono tabular-nums font-semibold ${
                                isActive
                                  ? 'text-white/90'
                                  : item.id === 'support' && pendingReplySupportTickets.length > 0
                                    ? 'text-rose-400'
                                    : item.id === 'orders'
                                      ? 'text-amber-300'
                                      : 'text-slate-400'
                              }`}
                            >
                              {countText}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </nav>

      <div className="p-3.5 border-t border-slate-800 space-y-2 text-xs">
        <p className="text-slate-400 truncate px-1">{firebaseUser?.email}</p>
        <button
          type="button"
          onClick={async () => {
            await signOut();
            onNavigate('/');
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 bg-slate-950 text-slate-200 flex-col shrink-0 no-print sticky top-0 h-screen">
        {renderNavContent()}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-slate-950 text-slate-200 flex flex-col h-full z-10">
            {renderNavContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg border border-slate-200"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500 truncate">
                {activeTabMeta.group} · {role === 'super_admin' ? 'Super Administrator' : 'Administrator'}
              </p>
              <h1 className="text-base font-bold text-slate-950 truncate">
                {activeTabMeta.label}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasPermission('support') && activeSupportTickets.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  handleSelectTab('support');
                  setExpandedTicketId(
                    pendingReplySupportTickets[0]?.id || activeSupportTickets[0]?.id || null
                  );
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                  pendingReplySupportTickets.length > 0
                    ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200'
                }`}
              >
                <Bell className="w-3.5 h-3.5 shrink-0" />
                {pendingReplySupportTickets.length > 0
                  ? `${pendingReplySupportTickets.length} Support Waiting`
                  : `${activeSupportTickets.length} Support Open`}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/dashboard')}
              className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap shrink-0"
            >
              My Patient Profile
            </button>
            {isSuperAdmin && workspaceMode === 'admin' && (
              <button
                type="button"
                onClick={() => onNavigate('/super-admin')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                Super Admin
              </button>
            )}
            {isSuperAdmin && workspaceMode === 'super_admin' && (
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                Standard Admin View
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/?site=1')}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              Public Site
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 space-y-6 overflow-y-auto">
          <div className="max-w-[1440px] mx-auto space-y-6">
          {notice && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-medium no-print flex items-center justify-between gap-3">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-emerald-700 hover:text-emerald-950 font-semibold"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab !== 'support' &&
            hasPermission('support') &&
            pendingReplySupportTickets.length > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 no-print">
                <div className="flex items-center gap-2.5 text-xs text-amber-950 min-w-0">
                  <Bell className="w-4 h-4 text-amber-700 shrink-0" />
                  <span className="truncate">
                    <strong>
                      {pendingReplySupportTickets.length} Support{' '}
                      {pendingReplySupportTickets.length === 1 ? 'Request' : 'Requests'}
                    </strong>{' '}
                    — &ldquo;{pendingReplySupportTickets[0].subject}&rdquo;
                    {pendingReplySupportTickets[0].userName
                      ? ` from ${pendingReplySupportTickets[0].userName}`
                      : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    handleSelectTab('support');
                    setExpandedTicketId(pendingReplySupportTickets[0]?.id || null);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  Open Support Chat
                </button>
              </div>
            )}

          {/* Extra Super Admin Tabs */}
          {extraTabs.some((t) => t.id === activeTab) && renderExtraTab ? (
            renderExtraTab(activeTab, { users, patients, orders, cards, tickets, auditLogs })
          ) : null}

          {/* 1. OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* Action Queue */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Pending Order Verifications</p>
                    <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950">
                      {stats.pendingPayments}
                    </p>
                  </div>
                  {hasPermission('paymentManagement') && (
                    <button
                      type="button"
                      onClick={() => handleSelectTab('orders')}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap"
                    >
                      Review Orders
                    </button>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Card Approvals &amp; Production</p>
                    <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950">
                      {approvalRequestsPendingCount + stats.cardsPending}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {approvalRequestsPendingCount} approval reqs · {stats.cardsPending} print queue
                    </p>
                  </div>
                  {hasPermission('cardProduction') && (
                    <button
                      type="button"
                      onClick={() => handleSelectTab('card-production')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                    >
                      Card Studio
                    </button>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Support Conversations</p>
                    <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950">
                      {pendingReplySupportTickets.length}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {activeSupportTickets.length} active total
                    </p>
                  </div>
                  {hasPermission('support') && (
                    <button
                      type="button"
                      onClick={() => handleSelectTab('support')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                    >
                      Open Support
                    </button>
                  )}
                </div>
              </div>

              {/* Organized Operational Snapshot */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">Accounts &amp; Active Plans</h2>
                    {hasPermission('productManagement') && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('products')}
                        className="text-xs font-semibold text-blue-700 hover:underline"
                      >
                        Manage Plans
                      </button>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <dt className="text-slate-500">Total Customers</dt>
                      <dd className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-950">{stats.totalCustomers}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Total Patients</dt>
                      <dd className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-950">{stats.totalPatients}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Enabled Plans</dt>
                      <dd className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700">
                        {enabledPlansCount} / {products.length}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Trial / Comp.</dt>
                      <dd className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                        {stats.trialAccounts} / {stats.complimentaryAccounts}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">Payments &amp; Revenue</h2>
                    {hasPermission('paymentManagement') && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('payments')}
                        className="text-xs font-semibold text-blue-700 hover:underline"
                      >
                        Gateway Config
                      </button>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-4 text-xs">
                    <div className="col-span-2">
                      <dt className="text-slate-500">Approved Revenue</dt>
                      <dd className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950">
                        INR {stats.totalRevenue.toLocaleString('en-IN')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Successful Payments</dt>
                      <dd className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700">
                        {stats.successfulPayments}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Pending Payments</dt>
                      <dd className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700">
                        {stats.pendingPayments}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">Card Fulfillment Pipeline</h2>
                    {hasPermission('cardManagement') && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('cards')}
                        className="text-xs font-semibold text-blue-700 hover:underline"
                      >
                        All Cards
                      </button>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <dt className="text-slate-500">Active Cards</dt>
                      <dd className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-950">{stats.activeCards}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Approved Cards</dt>
                      <dd className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">{approvedCardsCount}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Dispatched / Delivered</dt>
                      <dd className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                        {stats.cardsDispatched} / {stats.cardsDelivered}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Blocked / Replaced</dt>
                      <dd className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-600">
                        {stats.deactivatedCards}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              {/* Quick Shortcuts */}
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Quick Navigation
                </h2>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'products', label: 'Enable / Disable Plans', perm: 'productManagement' as PermissionKey },
                    { id: 'customers', label: 'Manage Customers', perm: 'userManagement' as PermissionKey },
                    { id: 'patients', label: 'Patient Directory', perm: 'patientManagement' as PermissionKey },
                    { id: 'approved-cards', label: 'Approved Cards', perm: 'cardProduction' as PermissionKey },
                    { id: 'public-profiles', label: 'Public Emergency Profiles', perm: 'publicProfileManagement' as PermissionKey },
                    { id: 'reports', label: 'Export Reports', perm: 'reports' as PermissionKey },
                  ]
                    .filter((shortcut) => hasPermission(shortcut.perm))
                    .map((shortcut) => (
                      <button
                        key={shortcut.id}
                        type="button"
                        onClick={() => handleSelectTab(shortcut.id)}
                        className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
                      >
                        {shortcut.label}
                      </button>
                    ))}
                  {workspaceMode === 'super_admin' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleSelectTab('role-management')}
                        className="px-3.5 py-2 text-xs font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors"
                      >
                        Role &amp; Permission Matrix
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectTab('global-settings')}
                        className="px-3.5 py-2 text-xs font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors"
                      >
                        Global System Settings
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-bold text-slate-900">Recent Administrative Activity</h2>
                  <button
                    type="button"
                    onClick={() => handleSelectTab('activity-logs')}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    View All Logs
                  </button>
                </div>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No administrative activity recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {auditLogs.slice(0, 8).map((log) => (
                      <div key={log.id} className="py-2.5 flex items-center justify-between gap-4">
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-semibold text-slate-900">{log.action}</span>
                          <span className="text-slate-500"> · {log.actorEmail || log.actorId} · {log.resourceId}</span>
                        </div>
                        <span className="font-mono text-slate-400 shrink-0">{log.actorRole}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. CUSTOMERS */}
          {activeTab === 'customers' && (
            <div className="space-y-6">
              {selectedCustomer ? (
                (() => {
                  const custPatients = patients.filter((p) => p.ownerId === selectedCustomer.uid);
                  const custOrders = orders.filter((o) => o.userId === selectedCustomer.uid);
                  const custPlanMeta = resolveCustomerPlanMeta(selectedCustomer, custPatients, custOrders);
                  return (
                    <div className="space-y-6">
                      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedCustomerUid(null)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#354BFF] hover:text-[#11126B]"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            Back to Customers List
                          </button>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <h2 className="text-base font-bold text-slate-900">
                              {selectedCustomer.displayName || selectedCustomer.email}
                            </h2>
                            {selectedCustomer.username && (
                              <span className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 text-slate-700 rounded">
                                @{selectedCustomer.username}
                              </span>
                            )}
                            {selectedCustomer.isTestUser && (
                              <span className="px-2 py-0.5 text-[11px] font-bold bg-indigo-50 text-[#11126B] border border-indigo-200 rounded">
                                Test User Account
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 text-[11px] font-bold rounded capitalize ${
                                selectedCustomer.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-red-50 text-red-700 border border-red-200'
                              }`}
                            >
                              {selectedCustomer.status}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${custPlanMeta.badgeClass}`}
                            >
                              {custPlanMeta.badgeLabel}
                              {custPlanMeta.subLabel ? ` · ${custPlanMeta.subLabel}` : ''}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-slate-500">
                            Email: {selectedCustomer.email} · UID: {selectedCustomer.uid}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
                            <span className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">
                              Change Plan:
                            </span>
                            <select
                              aria-label={`Change plan for ${selectedCustomer.displayName || selectedCustomer.email}`}
                              disabled={planUpdatingId === selectedCustomer.uid}
                              value={custPlanMeta.selectValue}
                              onChange={(e) => handleChangeCustomerPlan(selectedCustomer, e.target.value)}
                              className="border border-slate-300 rounded-md px-2 py-1 text-xs font-semibold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#354BFF]/30 focus:border-[#354BFF] disabled:opacity-60"
                            >
                              {custPlanMeta.selectValue === '__trial_expired__' && (
                                <option value="__trial_expired__" disabled>
                                  Trial Expired — Select Plan...
                                </option>
                              )}
                              {custPlanMeta.selectValue === '__custom_paid__' && (
                                <option value="__custom_paid__" disabled>
                                  {custPlanMeta.badgeLabel} (Active)
                                </option>
                              )}
                              <optgroup label="Special Access">
                                <option value="__trial__">3-Day Trial (Activate / Renew 3 Days)</option>
                                <option value="__complimentary__">Complimentary (Lifetime Active)</option>
                                <option value="__standard__">Standard / Unpaid (Inactive)</option>
                              </optgroup>
                              <optgroup label="Active Plans &amp; Products (Activate Immediately)">
                                {assignablePlanProducts
                                  .filter((p) => p.active !== false || p.id === custPlanMeta.selectValue)
                                  .map((prod) => (
                                    <option key={prod.id} value={prod.id}>
                                      {prod.name} — {prod.currency} {prod.price}
                                      {prod.active === false ? ' [Disabled]' : ''}
                                    </option>
                                  ))}
                              </optgroup>
                            </select>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateCustomerUserByAdmin({
                                user: selectedCustomer,
                                updates: {
                                  status: selectedCustomer.status === 'active' ? 'suspended' : 'active',
                                },
                                actorRole: role,
                                reason: 'Admin status toggle from customer detail',
                              }).then(() => notify(`Updated ${selectedCustomer.email} status`))
                            }
                            className={`px-3 py-1.5 rounded-lg font-semibold ${
                              selectedCustomer.status === 'active'
                                ? 'bg-red-50 text-red-700 hover:bg-red-100 border border-red-200'
                                : 'bg-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            {selectedCustomer.status === 'active' ? 'Disable / Suspend User' : 'Enable / Activate User'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCreatePatientForCustomer(selectedCustomer)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                          >
                            + Add Patient Profile
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              sendResetPassword(selectedCustomer.email).then(() =>
                                notify(`Password reset email dispatched to ${selectedCustomer.email}`)
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium"
                          >
                            Reset Password
                          </button>
                        </div>
                      </div>

                      {/* Owned Patient Profiles (including unpaid & approval requested) */}
                      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 overflow-x-auto">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">
                              Patient Profiles Added by {selectedCustomer.displayName || selectedCustomer.email} ({custPatients.length})
                            </h3>
                            <p className="text-xs text-slate-500">
                              Preview unpaid cards, approve cards active directly without payment, or inspect public emergency pages.
                            </p>
                          </div>
                        </div>

                        {custPatients.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No patient profiles created under this user yet.
                          </p>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 text-slate-500">
                              <tr>
                                <th className="py-2 pr-3">Patient Name</th>
                                <th className="py-2 pr-3">Serial / Public Slug</th>
                                <th className="py-2 pr-3">Blood</th>
                                <th className="py-2 pr-3">Card / Payment State</th>
                                <th className="py-2 pr-3">Change Patient Plan</th>
                                <th className="py-2">Admin Card &amp; Profile Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {custPatients.map((pat) => {
                                const patOrders = custOrders.filter((o) => o.patientId === pat.id);
                                const patPlanMeta = resolvePatientPlanMeta(pat, selectedCustomer, patOrders);
                                return (
                                  <tr key={pat.id}>
                                    <td className="py-3 pr-3">
                                      <p className="font-bold text-slate-900">{pat.fullName}</p>
                                      <p className="text-[11px] text-slate-500">
                                        Owner: {selectedCustomer.displayName || selectedCustomer.email}
                                      </p>
                                    </td>
                                    <td className="py-3 pr-3 font-mono">
                                      {pat.cardSerial}
                                      <p className="text-[11px] text-slate-500">/p/{pat.publicSlug}</p>
                                    </td>
                                    <td className="py-3 pr-3 font-mono font-bold text-red-700">{pat.bloodGroup}</td>
                                    <td className="py-3 pr-3 space-y-1">
                                      <span className="inline-block px-2 py-0.5 rounded bg-slate-100 font-mono capitalize">
                                        {pat.cardStatus}
                                      </span>
                                      <span
                                        className={`block text-[10px] font-semibold border rounded px-1.5 py-0.5 w-fit ${patPlanMeta.badgeClass}`}
                                      >
                                        {patPlanMeta.badgeLabel}
                                        {patPlanMeta.subLabel ? ` · ${patPlanMeta.subLabel}` : ''}
                                      </span>
                                      {pat.approvalRequested && pat.cardStatus === 'pending_payment' && !pat.adminApprovedActive && (
                                        <span className="block text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 w-fit">
                                          User Requested Card Approval
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-3 pr-3">
                                      <select
                                        aria-label={`Change plan for patient ${pat.fullName}`}
                                        disabled={planUpdatingId === pat.id}
                                        value={patPlanMeta.selectValue}
                                        onChange={(e) => handleChangePatientPlan(pat, selectedCustomer, e.target.value)}
                                        className="w-full min-w-[175px] max-w-[220px] border border-slate-300 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-[#354BFF]/30 focus:border-[#354BFF] disabled:opacity-60"
                                      >
                                        {patPlanMeta.selectValue === '__trial_expired__' && (
                                          <option value="__trial_expired__" disabled>
                                            Trial Expired — Select Plan...
                                          </option>
                                        )}
                                        {patPlanMeta.selectValue === '__custom_paid__' && (
                                          <option value="__custom_paid__" disabled>
                                            {patPlanMeta.badgeLabel} (Active)
                                          </option>
                                        )}
                                        <optgroup label="Special Access">
                                          <option value="__trial__">3-Day Trial (Activate / Renew)</option>
                                          <option value="__complimentary__">Complimentary (Active)</option>
                                          <option value="__standard__">Standard / Unpaid (Inactive)</option>
                                        </optgroup>
                                        <optgroup label="Active Plans &amp; Products">
                                          {assignablePlanProducts
                                            .filter((p) => p.active !== false || p.id === patPlanMeta.selectValue)
                                            .map((prod) => (
                                              <option key={prod.id} value={prod.id}>
                                                {prod.name} ({prod.currency} {prod.price})
                                              </option>
                                            ))}
                                        </optgroup>
                                      </select>
                                    </td>
                                    <td className="py-3 flex flex-wrap gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setPreviewModalPatient(pat)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-50 hover:bg-indigo-100 text-[#11126B] font-semibold"
                                      >
                                        <Eye className="w-3 h-3" />
                                        Preview Card
                                      </button>
                                      {(!pat.adminApprovedActive || pat.cardStatus === 'pending_payment') && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            adminApprovePatientCardDirectly({
                                              patient: pat,
                                              actorUid: firebaseUser!.uid,
                                              actorRole: role,
                                              reason: 'Approved active directly without payment by admin',
                                              publicMandatoryFields: formPolicies.publicMandatoryFields,
                                            }).then(() =>
                                              notify(`Activated card & public profile for ${pat.fullName} without payment!`)
                                            )
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                                        >
                                          <CheckCircle2 className="w-3 h-3" />
                                          Approve Card Active
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => onNavigate(`/p/${pat.publicSlug}`)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-800 font-semibold"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        View Public Profile
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingPatient(pat)}
                                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium"
                                      >
                                        Edit Medical
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>

                      {/* Orders & Payments for this Customer */}
                      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 overflow-x-auto">
                        <h3 className="text-sm font-bold text-slate-900">
                          Orders &amp; Payment Verification ({custOrders.length})
                        </h3>
                        {custOrders.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No orders placed by this user yet.
                          </p>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 text-slate-500">
                              <tr>
                                <th className="py-2 pr-3">Order / Patient</th>
                                <th className="py-2 pr-3">Product</th>
                                <th className="py-2 pr-3">Amount</th>
                                <th className="py-2 pr-3">Method / Ref</th>
                                <th className="py-2 pr-3">Status</th>
                                <th className="py-2">Payment Decision</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {custOrders.map((ord) => {
                                const pat = patients.find((p) => p.id === ord.patientId);
                                return (
                                  <tr key={ord.id}>
                                    <td className="py-2.5 pr-3">
                                      <p className="font-mono font-semibold">{ord.id}</p>
                                      <p className="text-[11px] text-slate-600">
                                        Patient: {pat?.fullName || ord.patientId}
                                      </p>
                                    </td>
                                    <td className="py-2.5 pr-3 font-medium">{ord.productName}</td>
                                    <td className="py-2.5 pr-3 font-mono">{ord.currency} {ord.amount}</td>
                                    <td className="py-2.5 pr-3 font-mono">
                                      {formatPaymentMethodLabel(ord.paymentMethod)}
                                      {ord.upiId ? ` (${ord.upiId})` : ''} · {ord.transactionRef || '—'}
                                    </td>
                                    <td className="py-2.5 pr-3 font-semibold capitalize">{ord.status}</td>
                                    <td className="py-2.5 flex flex-wrap gap-1.5">
                                      {(['approved', 'completed', 'done', 'verified'] as Exclude<OrderStatus, 'pending'>[]).map((st) => (
                                        <button
                                          key={st}
                                          type="button"
                                          onClick={() =>
                                            adminReviewOrder({
                                              order: ord,
                                              newStatus: st,
                                              actorUid: firebaseUser!.uid,
                                              actorRole: role,
                                              reason: `Marked payment ${st} by admin`,
                                            }).then(() => notify(`Order ${ord.id} marked ${st} & card activated!`))
                                          }
                                          className="px-2 py-1 rounded bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-semibold capitalize"
                                        >
                                          {st}
                                        </button>
                                      ))}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          adminReviewOrder({
                                            order: ord,
                                            newStatus: 'rejected',
                                            actorUid: firebaseUser!.uid,
                                            actorRole: role,
                                            reason: 'Payment verification failed',
                                          }).then(() => notify(`Rejected order ${ord.id}`))
                                        }
                                        className="px-2 py-1 rounded bg-red-50 text-red-700 hover:bg-red-100 font-medium"
                                      >
                                        Reject
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  );
                })()
              ) : (
                <>
                  <form
                    onSubmit={handleCreateCustomerInvite}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-end gap-4"
                  >
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name</label>
                      <input
                        required
                        type="text"
                        value={newCustomerName}
                        onChange={(e) => setNewCustomerName(e.target.value)}
                        placeholder="Full Name"
                        className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                      <input
                        required
                        type="email"
                        value={newCustomerEmail}
                        onChange={(e) => setNewCustomerEmail(e.target.value)}
                        placeholder="customer@example.com"
                        className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Create Customer Invite
                    </button>
                  </form>

                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <h2 className="text-sm font-bold text-slate-900">
                        Registered Customers ({allCustomerUsers.length}) — Click a user to manage profiles, unpaid cards &amp; payments
                      </h2>
                    </div>

                    <SearchFilterBar
                      searchValue={customerSearch}
                      onSearchChange={setCustomerSearch}
                      searchPlaceholder="Search customer name, username, email, phone, or UID..."
                      filters={[
                        {
                          id: 'cust-status',
                          label: 'Status',
                          value: customerStatusFilter,
                          onChange: setCustomerStatusFilter,
                          options: [
                            { value: 'all', label: 'All Statuses' },
                            { value: 'active', label: 'Active' },
                            { value: 'suspended', label: 'Suspended' },
                            { value: 'inactive', label: 'Inactive' },
                            { value: 'deleted', label: 'Deleted' },
                          ],
                        },
                        {
                          id: 'cust-access',
                          label: 'Access',
                          value: customerAccessFilter,
                          onChange: setCustomerAccessFilter,
                          options: [
                            { value: 'all', label: 'All Access Types' },
                            { value: 'standard', label: 'Standard' },
                            { value: 'trial', label: '3-Day Trial' },
                            { value: 'expired_trial', label: 'Expired Trial' },
                            { value: 'complimentary', label: 'Complimentary' },
                          ],
                        },
                      ]}
                      totalCount={allCustomerUsers.length}
                      filteredCount={customersList.length}
                      itemLabel="customers"
                    />

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 pr-3">Customer (Click for Detail)</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2 pr-3">Current Plan</th>
                            <th className="py-2 pr-3">Change Plan</th>
                            <th className="py-2 pr-3">Profiles / Orders</th>
                            <th className="py-2">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {customersList.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-6 text-center text-slate-500">
                                No matching customers found.
                              </td>
                            </tr>
                          ) : (
                            customersList.map((cust) => {
                              const custPatients = patients.filter((p) => p.ownerId === cust.uid);
                              const custOrders = orders.filter((o) => o.userId === cust.uid);
                              const planMeta = resolveCustomerPlanMeta(cust, custPatients, custOrders);
                              return (
                                <tr key={cust.uid} className="hover:bg-slate-50/70">
                                  <td className="py-3 pr-3">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedCustomerUid(cust.uid)}
                                      className="text-left group"
                                    >
                                      <p className="font-semibold text-[#11126B] group-hover:underline flex items-center gap-1.5">
                                        <span>{cust.displayName}</span>
                                        {cust.username && (
                                          <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                            @{cust.username}
                                          </span>
                                        )}
                                        {cust.isTestUser && (
                                          <span className="text-[10px] font-bold bg-indigo-50 text-[#11126B] border border-indigo-200 px-1.5 py-0.5 rounded">
                                            Test User
                                          </span>
                                        )}
                                      </p>
                                      <p className="font-mono text-slate-500">{cust.email}</p>
                                    </button>
                                  </td>
                                  <td className="py-3 pr-3">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold capitalize border ${
                                        cust.status === 'active'
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          : 'bg-red-50 text-red-700 border-red-200'
                                      }`}
                                    >
                                      {cust.status}
                                    </span>
                                  </td>
                                  <td className="py-3 pr-3">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap ${planMeta.badgeClass}`}
                                    >
                                      {planMeta.badgeLabel}
                                    </span>
                                    {planMeta.subLabel && (
                                      <p className="mt-0.5 text-[10px] text-slate-500">{planMeta.subLabel}</p>
                                    )}
                                  </td>
                                  <td className="py-3 pr-3">
                                    <select
                                      aria-label={`Change plan for ${cust.displayName || cust.email}`}
                                      disabled={planUpdatingId === cust.uid}
                                      value={planMeta.selectValue}
                                      onChange={(e) => handleChangeCustomerPlan(cust, e.target.value)}
                                      className="w-full min-w-[195px] max-w-[240px] border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-[#354BFF]/30 focus:border-[#354BFF] disabled:opacity-60"
                                    >
                                      {planMeta.selectValue === '__trial_expired__' && (
                                        <option value="__trial_expired__" disabled>
                                          Trial Expired — Select Plan...
                                        </option>
                                      )}
                                      {planMeta.selectValue === '__custom_paid__' && (
                                        <option value="__custom_paid__" disabled>
                                          {planMeta.badgeLabel} (Active)
                                        </option>
                                      )}
                                      <optgroup label="Special Access">
                                        <option value="__trial__">3-Day Trial (Activate / Renew 3 Days)</option>
                                        <option value="__complimentary__">Complimentary (Lifetime Active)</option>
                                        <option value="__standard__">Standard / Unpaid (Inactive)</option>
                                      </optgroup>
                                      <optgroup label="Active Plans &amp; Products (Activate Immediately)">
                                        {assignablePlanProducts
                                          .filter((p) => p.active !== false || p.id === planMeta.selectValue)
                                          .map((prod) => (
                                            <option key={prod.id} value={prod.id}>
                                              {prod.name} — {prod.currency} {prod.price}
                                              {prod.active === false ? ' [Disabled]' : ''}
                                            </option>
                                          ))}
                                      </optgroup>
                                    </select>
                                  </td>
                                  <td className="py-3 pr-3 font-mono tabular-nums whitespace-nowrap">
                                    {custPatients.length} patients · {custOrders.length} orders
                                  </td>
                                  <td className="py-3 flex flex-wrap gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedCustomerUid(cust.uid)}
                                      className="px-2.5 py-1 rounded bg-[#11126B] hover:bg-[#2826A2] text-white font-semibold"
                                    >
                                      Open User Page
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateCustomerUserByAdmin({
                                          user: cust,
                                          updates: { status: cust.status === 'active' ? 'suspended' : 'active' },
                                          actorRole: role,
                                          reason: 'Admin status toggle',
                                        }).then(() => notify(`Updated ${cust.email} status`))
                                      }
                                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium"
                                    >
                                      {cust.status === 'active' ? 'Disable' : 'Activate'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCreatePatientForCustomer(cust)}
                                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium"
                                    >
                                      + Patient
                                    </button>
                                    {!cust.isTestUser && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          deleteUserByRetentionPolicy(cust.uid, role, 'Retention policy deletion').then(() =>
                                            notify(`Deleted user record ${cust.email}`)
                                          )
                                        }
                                        className="p-1 rounded text-red-600 hover:bg-red-50"
                                        title="Delete per retention policy"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 3. PATIENTS */}
          {activeTab === 'patients' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 overflow-x-auto">
                <h2 className="text-sm font-bold text-slate-900">All Patient Profiles ({patients.length})</h2>

                <SearchFilterBar
                  searchValue={patientSearch}
                  onSearchChange={setPatientSearch}
                  searchPlaceholder="Search patient name, account owner, serial, slug, allergies, doctor..."
                  filters={[
                    {
                      id: 'pat-blood',
                      label: 'Blood Group',
                      value: patientBloodFilter,
                      onChange: setPatientBloodFilter,
                      options: [
                        { value: 'all', label: 'All Blood Groups' },
                        ...patientBloodGroups.map((bg) => ({ value: bg, label: bg })),
                      ],
                    },
                    {
                      id: 'pat-status',
                      label: 'Card Status',
                      value: patientStatusFilter,
                      onChange: setPatientStatusFilter,
                      options: [
                        { value: 'all', label: 'All Card Statuses' },
                        { value: 'active', label: 'Active' },
                        { value: 'pending_production', label: 'Pending Production' },
                        { value: 'pending_payment', label: 'Pending Payment' },
                        { value: 'printed', label: 'Printed' },
                        { value: 'dispatched', label: 'Dispatched' },
                        { value: 'delivered', label: 'Delivered' },
                        { value: 'blocked', label: 'Blocked' },
                        { value: 'replaced', label: 'Replaced' },
                      ],
                    },
                    {
                      id: 'pat-public',
                      label: 'Public Visibility',
                      value: patientPublicFilter,
                      onChange: setPatientPublicFilter,
                      options: [
                        { value: 'all', label: 'All Visibility' },
                        { value: 'visible', label: 'Visible' },
                        { value: 'hidden', label: 'Hidden' },
                      ],
                    },
                  ]}
                  totalCount={patients.length}
                  filteredCount={filteredPatients.length}
                  itemLabel="patients"
                />

                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Patient Name</th>
                      <th className="py-2 pr-3">Account Owner (Added By)</th>
                      <th className="py-2 pr-3">Serial / Slug</th>
                      <th className="py-2 pr-3">Blood</th>
                      <th className="py-2 pr-3">Card Status</th>
                      <th className="py-2 pr-3">Public</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPatients.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500">
                          No matching patient profiles found.
                        </td>
                      </tr>
                    ) : (
                      filteredPatients.map((pat) => {
                        const owner = getOwnerInfo(pat.ownerId);
                        return (
                          <tr key={pat.id}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-900">
                              <p>{pat.fullName}</p>
                              {pat.approvalRequested && pat.cardStatus === 'pending_payment' && !pat.adminApprovedActive && (
                                <span className="inline-block mt-0.5 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                  Approval Requested
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCustomerUid(pat.ownerId);
                                  setActiveTab('customers');
                                }}
                                className="text-left hover:underline"
                              >
                                <p className="font-medium text-indigo-700">{owner.name}</p>
                                {owner.email && (
                                  <p className="text-[11px] font-mono text-slate-500">{owner.email}</p>
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 pr-3 font-mono">{pat.cardSerial} · {pat.publicSlug}</td>
                            <td className="py-2.5 pr-3 font-mono text-red-700 font-bold">{pat.bloodGroup}</td>
                            <td className="py-2.5 pr-3 font-mono">
                              {pat.cardStatus}
                              {pat.adminApprovedActive && (
                                <span className="block text-[10px] text-emerald-700 font-sans font-semibold">
                                  Admin Active
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">{pat.publicVisible ? 'Visible' : 'Hidden'}</td>
                            <td className="py-2.5 flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewModalPatient(pat)}
                                className="inline-flex items-center gap-1 px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-[#11126B] rounded font-semibold"
                              >
                                <Eye className="w-3 h-3" />
                                Preview Card
                              </button>
                              {(!pat.adminApprovedActive || pat.cardStatus === 'pending_payment') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    adminApprovePatientCardDirectly({
                                      patient: pat,
                                      actorUid: firebaseUser!.uid,
                                      actorRole: role,
                                      reason: 'Approved active directly without payment',
                                      publicMandatoryFields: formPolicies.publicMandatoryFields,
                                    }).then(() => notify(`Activated card & public profile for ${pat.fullName}!`))
                                  }
                                  className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-semibold"
                                >
                                  Approve Active (No Pay)
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onNavigate(`/p/${pat.publicSlug}`)}
                                className="inline-flex items-center gap-1 px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-800 rounded font-medium"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Public
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingPatient(pat)}
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 rounded font-medium"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setVaultPatient(vaultPatient?.id === pat.id ? null : pat)}
                                className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded font-medium"
                              >
                                {vaultPatient?.id === pat.id ? 'Close Vault' : 'Vault'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPatientId(pat.id);
                                  setActiveTab('card-production');
                                }}
                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-medium"
                              >
                                Studio
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  upsertPatientProfile(
                                    { ...pat, cardStatus: pat.cardStatus === 'blocked' ? 'active' : 'blocked' },
                                    false,
                                    role,
                                    'Admin credential block/unblock'
                                  ).then(() => notify(`Updated card status for ${pat.fullName}`))
                                }
                                className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 rounded font-medium"
                              >
                                {pat.cardStatus === 'blocked' ? 'Unblock' : 'Block'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPatientToDelete(pat)}
                                className="px-2 py-1 bg-white border border-red-300 hover:bg-red-50 text-red-700 rounded font-medium inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {patientToDelete && (
                <div className="bg-red-50 border border-red-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-red-900">
                      Delete patient profile &ldquo;{patientToDelete.fullName}&rdquo; ({patientToDelete.cardSerial})?
                    </p>
                    <p className="text-xs text-red-800 mt-0.5">
                      This permanently deletes the patient profile, its public emergency link, and uploaded medical vault records.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deletingPatientBusy}
                      onClick={async () => {
                        setDeletingPatientBusy(true);
                        try {
                          await deletePatientProfilePermanently({
                            patient: patientToDelete,
                            actorRole: role,
                            getIdToken,
                          });
                          if (editingPatient?.id === patientToDelete.id) setEditingPatient(null);
                          if (vaultPatient?.id === patientToDelete.id) setVaultPatient(null);
                          notify(`Deleted patient profile ${patientToDelete.fullName}`);
                          setPatientToDelete(null);
                        } finally {
                          setDeletingPatientBusy(false);
                        }
                      }}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg"
                    >
                      {deletingPatientBusy ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingPatientBusy}
                      onClick={() => setPatientToDelete(null)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {vaultPatient && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl px-5 py-3">
                    <p className="text-xs font-semibold text-slate-700">
                      Inspecting Medical Vault for {vaultPatient.fullName} ({vaultPatient.cardSerial})
                    </p>
                    <button
                      type="button"
                      onClick={() => setVaultPatient(null)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900"
                    >
                      Close Vault
                    </button>
                  </div>
                  <MedicalVaultPanel patient={vaultPatient} isAdminView />
                </div>
              )}
            </div>
          )}

          {/* 4 & 5. ORDERS & PAYMENTS */}
          {(activeTab === 'orders' || activeTab === 'payments') && (
            <div className="space-y-6">
              {activeTab === 'payments' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingPaymentConfig(true);
                    try {
                      let nextSecretSet = paymentDraft.razorpayKeySecretSet;
                      let nextCashfreeSecretSet = paymentDraft.cashfreeSecretSet;
                      const token = await getIdToken();
                      if (token && (paymentDraft.razorpayEnabled || razorpaySecretInput.trim())) {
                        const resp = await fetch('/api/admin/payments/razorpay-secret', {
                          method: 'POST',
                          headers: {
                            Authorization: `Bearer ${token}`,
                            'Content-Type': 'application/json',
                          },
                          body: JSON.stringify({
                            keyId: paymentDraft.razorpayKeyId.trim(),
                            keySecret: razorpaySecretInput.trim() || undefined,
                          }),
                        });
                        if (resp.ok) {
                          const data = (await resp.json()) as {
                            keySecretSet?: boolean;
                            keySecretMasked?: string;
                          };
                          nextSecretSet = Boolean(data.keySecretSet);
                          if (data.keySecretMasked) setRazorpaySecretMasked(data.keySecretMasked);
                        }
                      }
                      if (
                        token &&
                        (paymentDraft.cashfreeEnabled ||
                          paymentDraft.cashfreeAppId.trim() ||
                          cashfreeSecretInput.trim())
                      ) {
                        const cfResp = await fetch('/api/admin/payments/cashfree-secret', {
                          method: 'POST',
                          headers: {
                            Authorization: `Bearer ${token}`,
                            'Content-Type': 'application/json',
                          },
                          body: JSON.stringify({
                            appId: paymentDraft.cashfreeAppId.trim(),
                            secretKey: cashfreeSecretInput.trim() || undefined,
                            environment: paymentDraft.cashfreeEnvironment || 'sandbox',
                          }),
                        });
                        if (cfResp.ok) {
                          const cfData = (await cfResp.json()) as {
                            secretKeySet?: boolean;
                            secretKeyMasked?: string;
                          };
                          nextCashfreeSecretSet = Boolean(cfData.secretKeySet);
                          if (cfData.secretKeyMasked) setCashfreeSecretMasked(cfData.secretKeyMasked);
                        }
                      }
                      const cleanPayload: PaymentMethodsConfig = {
                        ...paymentDraft,
                        razorpayKeyId: paymentDraft.razorpayKeyId.trim(),
                        razorpayKeySecretSet: nextSecretSet,
                        cashfreeAppId: paymentDraft.cashfreeAppId.trim(),
                        cashfreeSecretSet: nextCashfreeSecretSet,
                        cashfreeEnvironment: paymentDraft.cashfreeEnvironment || 'sandbox',
                        googlePayUpiId: paymentDraft.googlePayUpiId.trim(),
                        merchantUpiName: paymentDraft.merchantUpiName.trim() || 'LIFORA Health',
                      };
                      await saveOperationalSetting('payment_config', cleanPayload, role);
                      setPaymentDraft(cleanPayload);
                      setRazorpaySecretInput('');
                      setCashfreeSecretInput('');
                      notify('Payment methods & gateway configuration saved.');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Failed to save payment configuration.');
                    } finally {
                      setSavingPaymentConfig(false);
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <CreditCard className="w-4 h-4 text-[#354BFF]" />
                        Configure Customer Payment Methods
                      </h2>
                      <p className="text-xs text-slate-500">
                        Enable or disable payment methods shown on the customer checkout page and configure Razorpay &amp; Cashfree credentials.
                      </p>
                    </div>
                    <button
                      type="submit"
                      disabled={savingPaymentConfig}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
                    >
                      {savingPaymentConfig ? 'Saving...' : 'Save Payment Settings'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                    {/* Razorpay */}
                    <div
                      className={`border rounded-xl p-4 space-y-3 ${
                        paymentDraft.razorpayEnabled ? 'border-[#354BFF]/50 bg-indigo-50/30' : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <label className="flex items-center justify-between gap-2 font-bold text-slate-900 cursor-pointer">
                        <span>Razorpay Gateway</span>
                        <input
                          type="checkbox"
                          checked={paymentDraft.razorpayEnabled}
                          onChange={(e) =>
                            setPaymentDraft((prev) => ({ ...prev, razorpayEnabled: e.target.checked }))
                          }
                          className="h-4 w-4 accent-[#354BFF]"
                        />
                      </label>
                      <p className="text-[11px] text-slate-500">
                        Accept Cards, NetBanking, Wallets, and UPI via Razorpay Checkout.
                      </p>
                      {paymentDraft.razorpayEnabled && (
                        <div className="space-y-2.5 pt-2 border-t border-indigo-100">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Razorpay Key ID *
                            </label>
                            <input
                              type="text"
                              value={paymentDraft.razorpayKeyId}
                              onChange={(e) =>
                                setPaymentDraft((prev) => ({ ...prev, razorpayKeyId: e.target.value }))
                              }
                              placeholder="rzp_live_... or rzp_test_..."
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-mono"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label className="text-[11px] font-semibold text-slate-700">
                                Razorpay Key Secret
                              </label>
                              {paymentDraft.razorpayKeySecretSet && (
                                <span className="text-[10px] font-semibold text-emerald-700">
                                  Active ({razorpaySecretMasked || 'Saved'})
                                </span>
                              )}
                            </div>
                            <input
                              type="password"
                              value={razorpaySecretInput}
                              onChange={(e) => setRazorpaySecretInput(e.target.value)}
                              placeholder={
                                paymentDraft.razorpayKeySecretSet
                                  ? 'Leave blank to keep existing secret'
                                  : 'Enter Razorpay Key Secret'
                              }
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Cashfree */}
                    <div
                      className={`border rounded-xl p-4 space-y-3 ${
                        paymentDraft.cashfreeEnabled ? 'border-teal-400 bg-teal-50/30' : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <label className="flex items-center justify-between gap-2 font-bold text-slate-900 cursor-pointer">
                        <span>Cashfree Gateway</span>
                        <input
                          type="checkbox"
                          checked={paymentDraft.cashfreeEnabled}
                          onChange={(e) =>
                            setPaymentDraft((prev) => ({ ...prev, cashfreeEnabled: e.target.checked }))
                          }
                          className="h-4 w-4 accent-[#354BFF]"
                        />
                      </label>
                      <p className="text-[11px] text-slate-500">
                        Accept UPI, Cards, Wallets, and NetBanking via Cashfree Payment Gateway.
                      </p>
                      {paymentDraft.cashfreeEnabled && (
                        <div className="space-y-2.5 pt-2 border-t border-teal-100">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Environment
                            </label>
                            <select
                              value={paymentDraft.cashfreeEnvironment || 'sandbox'}
                              onChange={(e) =>
                                setPaymentDraft((prev) => ({
                                  ...prev,
                                  cashfreeEnvironment:
                                    e.target.value === 'production' ? 'production' : 'sandbox',
                                }))
                              }
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                            >
                              <option value="sandbox">Sandbox (Test)</option>
                              <option value="production">Production (Live)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Cashfree App ID *
                            </label>
                            <input
                              type="text"
                              value={paymentDraft.cashfreeAppId}
                              onChange={(e) =>
                                setPaymentDraft((prev) => ({ ...prev, cashfreeAppId: e.target.value }))
                              }
                              placeholder="TEST... or CF..."
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-mono"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label className="text-[11px] font-semibold text-slate-700">
                                Cashfree Secret Key
                              </label>
                              {paymentDraft.cashfreeSecretSet && (
                                <span className="text-[10px] font-semibold text-emerald-700">
                                  Active ({cashfreeSecretMasked || 'Saved'})
                                </span>
                              )}
                            </div>
                            <input
                              type="password"
                              value={cashfreeSecretInput}
                              onChange={(e) => setCashfreeSecretInput(e.target.value)}
                              placeholder={
                                paymentDraft.cashfreeSecretSet
                                  ? 'Leave blank to keep existing secret'
                                  : 'Enter Cashfree Secret Key'
                              }
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Google Pay */}
                    <div
                      className={`border rounded-xl p-4 space-y-3 ${
                        paymentDraft.googlePayEnabled ? 'border-emerald-300 bg-emerald-50/20' : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <label className="flex items-center justify-between gap-2 font-bold text-slate-900 cursor-pointer">
                        <span>Google Pay (GPay)</span>
                        <input
                          type="checkbox"
                          checked={paymentDraft.googlePayEnabled}
                          onChange={(e) =>
                            setPaymentDraft((prev) => ({ ...prev, googlePayEnabled: e.target.checked }))
                          }
                          className="h-4 w-4 accent-[#354BFF]"
                        />
                      </label>
                      <p className="text-[11px] text-slate-500">
                        Allow customers to pay via Google Pay UPI and submit transaction UTR.
                      </p>
                      {paymentDraft.googlePayEnabled && (
                        <div className="space-y-2.5 pt-2 border-t border-emerald-100">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Merchant Google Pay UPI ID (Optional)
                            </label>
                            <input
                              type="text"
                              value={paymentDraft.googlePayUpiId}
                              onChange={(e) =>
                                setPaymentDraft((prev) => ({ ...prev, googlePayUpiId: e.target.value }))
                              }
                              placeholder="lifora@okicici"
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-mono"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* UPI ID Collect Request */}
                    <div
                      className={`border rounded-xl p-4 space-y-3 ${
                        paymentDraft.upiIdEnabled ? 'border-blue-300 bg-blue-50/20' : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <label className="flex items-center justify-between gap-2 font-bold text-slate-900 cursor-pointer">
                        <span>UPI ID (Payment Request)</span>
                        <input
                          type="checkbox"
                          checked={paymentDraft.upiIdEnabled}
                          onChange={(e) =>
                            setPaymentDraft((prev) => ({ ...prev, upiIdEnabled: e.target.checked }))
                          }
                          className="h-4 w-4 accent-[#354BFF]"
                        />
                      </label>
                      <p className="text-[11px] text-slate-500">
                        Customer enters their UPI ID and receives a payment collect request in their UPI app.
                      </p>
                      {paymentDraft.upiIdEnabled && (
                        <div className="space-y-2.5 pt-2 border-t border-blue-100">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Merchant Display Name
                            </label>
                            <input
                              type="text"
                              value={paymentDraft.merchantUpiName}
                              onChange={(e) =>
                                setPaymentDraft((prev) => ({ ...prev, merchantUpiName: e.target.value }))
                              }
                              placeholder="LIFORA Health"
                              className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 overflow-x-auto">
                <h2 className="text-sm font-bold text-slate-900">
                  {activeTab === 'payments' ? 'Payment Approvals & Transactions' : 'All Customer Orders'} ({orders.length})
                </h2>

              <SearchFilterBar
                searchValue={orderSearch}
                onSearchChange={setOrderSearch}
                searchPlaceholder="Search order ID, patient name, account owner, email, product, or UTR..."
                filters={[
                  {
                    id: 'ord-status',
                    label: 'Order Status',
                    value: orderStatusFilter,
                    onChange: setOrderStatusFilter,
                    options: [
                      { value: 'all', label: 'All Statuses' },
                      { value: 'pending', label: 'Pending' },
                      { value: 'payment_failed', label: 'Payment Failed' },
                      { value: 'cancelled', label: 'Cancelled' },
                      { value: 'paid_all', label: 'All Paid (Approved/Completed/Done/Verified)' },
                      { value: 'approved', label: 'Approved' },
                      { value: 'completed', label: 'Completed' },
                      { value: 'done', label: 'Done' },
                      { value: 'verified', label: 'Verified' },
                      { value: 'rejected', label: 'Rejected' },
                      { value: 'refunded', label: 'Refunded' },
                    ],
                  },
                  {
                    id: 'ord-method',
                    label: 'Payment Method',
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
                totalCount={orders.length}
                filteredCount={filteredOrders.length}
                itemLabel="orders"
              />

              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Order ID</th>
                    <th className="py-2 pr-3">Profile &amp; Account Owner</th>
                    <th className="py-2 pr-3">Product &amp; Type</th>
                    <th className="py-2 pr-3">Amount (Locked)</th>
                    <th className="py-2 pr-3">Method / Ref</th>
                    <th className="py-2 pr-3">Status &amp; Stage</th>
                    <th className="py-2">Payment Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No matching orders found.
                      </td>
                    </tr>
                  ) : (
                    filteredOrders.map((ord) => {
                      const pat = patients.find((p) => p.id === ord.patientId);
                      const owner = getOwnerInfo(ord.userId);
                      const snapshotPrice = ord.productPrice ?? ord.amount;
                      return (
                        <tr key={ord.id}>
                          <td className="py-2.5 pr-3 font-mono">{ord.id}</td>
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-slate-900">
                              {pat?.fullName || ord.patientId}
                            </p>
                            <p className="text-[10px] font-semibold text-[#11126B]">
                              {getProfileCategoryLabel(ord.profileCategory || pat?.profileCategory)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Owner: {ord.customerName || owner.name} ({ord.customerEmail})
                            </p>
                          </td>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-slate-900">{ord.productName}</p>
                            {ord.productType && (
                              <p className="text-[10px] text-slate-500 font-mono">
                                {formatProductTypeLabel(ord.productType as ProductItem['cardType'])}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">{ord.currency} {snapshotPrice}</td>
                          <td className="py-2.5 pr-3 font-mono">
                            {formatPaymentMethodLabel(ord.paymentMethod)}
                            {ord.upiId ? ` (${ord.upiId})` : ''} · {ord.transactionRef || '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-semibold capitalize">
                            <span
                              className={
                                isPaidOrderStatus(ord.status)
                                  ? 'text-emerald-700'
                                  : ord.status === 'rejected' || ord.status === 'payment_failed'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }
                            >
                              {ord.status.replace('_', ' ')}
                            </span>
                            {ord.fulfillmentStage && (
                              <p className="text-[10px] font-normal text-slate-500">
                                {ord.fulfillmentStage.replace('_', ' ')}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 flex flex-wrap gap-1">
                            {(['approved', 'completed', 'done', 'verified'] as Exclude<OrderStatus, 'pending'>[]).map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() =>
                                  adminReviewOrder({
                                    order: ord,
                                    newStatus: st,
                                    actorUid: firebaseUser!.uid,
                                    actorRole: role,
                                    reason: `Verified payment marked ${st}`,
                                  }).then(() => notify(`Order ${ord.id} marked ${st} — card & public profile active!`))
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-semibold capitalize"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {st}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() =>
                                adminReviewOrder({
                                  order: ord,
                                  newStatus: 'rejected',
                                  actorUid: firebaseUser!.uid,
                                  actorRole: role,
                                  reason: 'Payment verification failed',
                                }).then(() => notify(`Rejected order ${ord.id}`))
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-red-50 text-red-700 hover:bg-red-100 font-medium"
                            >
                              <XCircle className="w-3 h-3" />
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                adminReviewOrder({
                                  order: ord,
                                  newStatus: 'refunded',
                                  actorUid: firebaseUser!.uid,
                                  actorRole: role,
                                  reason: 'Refund processed by admin',
                                }).then(() => notify(`Marked order ${ord.id} refunded`))
                              }
                              className="px-2 py-1 rounded bg-slate-100 text-slate-700 hover:bg-slate-200 font-medium"
                            >
                              Refund
                            </button>
                            {pat && (
                              <button
                                type="button"
                                onClick={() => setPreviewModalPatient(pat)}
                                className="px-2 py-1 rounded bg-indigo-50 text-[#11126B] hover:bg-indigo-100 font-medium"
                              >
                                Preview Card
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* 6. CARDS */}
          {activeTab === 'cards' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 overflow-x-auto">
              <h2 className="text-sm font-bold text-slate-900">Card Inventory &amp; Serials ({cards.length})</h2>

              <SearchFilterBar
                searchValue={cardSearch}
                onSearchChange={setCardSearch}
                searchPlaceholder="Search card serial, public slug, patient name, or account owner..."
                filters={[
                  {
                    id: 'card-status',
                    label: 'Production Status',
                    value: cardStatusFilter,
                    onChange: setCardStatusFilter,
                    options: [
                      { value: 'all', label: 'All Statuses' },
                      { value: 'pending', label: 'Pending' },
                      { value: 'printed', label: 'Printed' },
                      { value: 'dispatched', label: 'Dispatched' },
                      { value: 'delivered', label: 'Delivered' },
                      { value: 'blocked', label: 'Blocked' },
                      { value: 'replaced', label: 'Replaced' },
                    ],
                  },
                ]}
                totalCount={cards.length}
                filteredCount={filteredCards.length}
                itemLabel="cards"
              />

              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Serial Number</th>
                    <th className="py-2 pr-3">Patient &amp; Account Owner</th>
                    <th className="py-2 pr-3">Public Slug</th>
                    <th className="py-2 pr-3">Production Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCards.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No matching card inventory records found.
                      </td>
                    </tr>
                  ) : (
                    filteredCards.map((card) => {
                      const pat = patients.find((p) => p.id === card.patientId);
                      const owner = getOwnerInfo(card.ownerId);
                      return (
                        <tr key={card.id}>
                          <td className="py-2.5 pr-3 font-mono font-semibold">{card.serialNumber}</td>
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-slate-900">{pat?.fullName || card.patientId}</p>
                            <p className="text-[11px] text-slate-500">Owner: {owner.name}</p>
                          </td>
                          <td className="py-2.5 pr-3 font-mono">{card.publicSlug}</td>
                          <td className="py-2.5 pr-3 font-mono capitalize">{card.productionStatus}</td>
                          <td className="py-2.5 flex flex-wrap gap-1.5">
                            {pat && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPreviewModalPatient(pat)}
                                  className="px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 text-[#11126B] font-semibold"
                                >
                                  Preview
                                </button>
                                {(['printed', 'dispatched', 'delivered', 'blocked'] as const).map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() =>
                                      adminUpdateCardProduction({
                                        card,
                                        patient: pat,
                                        productionStatus: st,
                                        actorRole: role,
                                      }).then(() => notify(`Card ${card.serialNumber} marked ${st}`))
                                    }
                                    className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 capitalize font-medium"
                                  >
                                    Mark {st}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={() =>
                                    adminReplaceLostCard({
                                      oldCard: card,
                                      patient: pat,
                                      reason: 'Lost / compromised replacement',
                                      origin: window.location.origin,
                                      actorRole: role,
                                    }).then((nc) => notify(`Issued replacement serial ${nc.serialNumber}`))
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-50 text-amber-800 hover:bg-amber-100 font-medium"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  Replace Card
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 7. CARD PRODUCTION STUDIO + FOOTER CONTROL + TEMPLATES */}
          {activeTab === 'card-production' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-semibold text-slate-600">Select Patient Card:</span>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={studioPatientSearch}
                      onChange={(e) => setStudioPatientSearch(e.target.value)}
                      placeholder="Filter patient or owner..."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-44"
                    />
                  </div>
                  <select
                    value={selectedPatient?.id || ''}
                    onChange={(e) => setSelectedPatientId(e.target.value)}
                    className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                  >
                    {filteredStudioPatients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} (Owner: {getOwnerInfo(p.ownerId).name}) — {p.cardSerial}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="text-xs font-medium text-emerald-700">
                  Unrestricted Admin Production Mode (No Watermark)
                </span>
              </div>

              {selectedPatient ? (
                <CardArtworkStudio patient={selectedPatient} mode="admin" />
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  No patient profiles exist yet. Create a patient in Customers or Patients first.
                </div>
              )}

              {/* Card Footer Control + Template Customizer */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 no-print">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await saveOperationalSetting('card_footer', footerDraft, role);
                    notify('Card Footer configuration saved and applied to artwork.');
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <h3 className="text-sm font-bold text-slate-900">Card Header &amp; Footer Control</h3>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Tagline Below Logo (Card Header)
                    </label>
                    <input
                      type="text"
                      value={footerDraft.logoTagline ?? 'Tap or Scan to Access Medical Information'}
                      onChange={(e) => setFooterDraft({ ...footerDraft, logoTagline: e.target.value })}
                      placeholder="Tap or Scan to Access Medical Information"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Business Website URL</label>
                    <input
                      type="text"
                      value={footerDraft.websiteUrl}
                      onChange={(e) => setFooterDraft({ ...footerDraft, websiteUrl: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Public Profile Footer Text</label>
                    <input
                      type="text"
                      value={footerDraft.publicProfileFooterText || ''}
                      onChange={(e) =>
                        setFooterDraft({ ...footerDraft, publicProfileFooterText: e.target.value })
                      }
                      placeholder="Need a LIFORA Card? Get yours at:"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Contact Number (Optional — hidden unless Contact Visible is checked)</label>
                    <input
                      type="text"
                      value={footerDraft.contactNumber}
                      onChange={(e) => setFooterDraft({ ...footerDraft, contactNumber: e.target.value })}
                      placeholder="Leave blank to omit phone from card & public footer"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Footer Promotional Message</label>
                    <input
                      type="text"
                      value={footerDraft.promoMessage}
                      onChange={(e) => setFooterDraft({ ...footerDraft, promoMessage: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={footerDraft.footerVisible}
                        onChange={(e) => setFooterDraft({ ...footerDraft, footerVisible: e.target.checked })}
                      />
                      Footer Visible
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={footerDraft.websiteVisible}
                        onChange={(e) => setFooterDraft({ ...footerDraft, websiteVisible: e.target.checked })}
                      />
                      Website Visible
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={footerDraft.contactVisible}
                        onChange={(e) => setFooterDraft({ ...footerDraft, contactVisible: e.target.checked })}
                      />
                      Contact Visible
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-medium text-[#11126B]">
                      <input
                        type="checkbox"
                        checked={footerDraft.showNfcIcon !== false}
                        onChange={(e) => setFooterDraft({ ...footerDraft, showNfcIcon: e.target.checked })}
                      />
                      Show NFC Icon on Card Front
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-medium text-[#11126B]">
                      <input
                        type="checkbox"
                        checked={footerDraft.showTapOrScanText !== false}
                        onChange={(e) => setFooterDraft({ ...footerDraft, showTapOrScanText: e.target.checked })}
                      />
                      Show &ldquo;Tap or Scan&rdquo; Text Below QR
                    </label>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg"
                  >
                    Save Footer Configuration
                  </button>
                </form>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const cleanName = tplName.trim();
                    if (!cleanName) {
                      setTplUploadError('Please enter a template name.');
                      return;
                    }
                    setTplUploadError(null);
                    const id = makeId('tpl');
                    await saveCardTemplate(
                      {
                        id,
                        name: cleanName,
                        profileCategory: tplProfileCategory,
                        qrPosition: tplQrPosition,
                        linkedProductIds: tplLinkedProductIds,
                        accentColor: tplAccent,
                        secondaryColor: tplSecondary,
                        backgroundStyle: 'signature_emergency',
                        showCaduceus: true,
                        showHexPattern: true,
                        showPlusPattern: true,
                        frontImageUrl: tplFrontImageUrl || undefined,
                        backImageUrl: tplBackImageUrl || undefined,
                        isCustomUpload: Boolean(tplFrontImageUrl || tplBackImageUrl),
                        customTexts: tplLogoTagline.trim()
                          ? { brandTagline: tplLogoTagline.trim() }
                          : undefined,
                        enabled: true,
                        isDefault: false,
                      },
                      role
                    );
                    setTplName('Custom Brand Card Template');
                    setTplLogoTagline('');
                    setTplProfileCategory('all');
                    setTplQrPosition('right');
                    setTplLinkedProductIds([]);
                    setTplFrontImageUrl('');
                    setTplBackImageUrl('');
                    notify(`Uploaded & published card template "${cleanName}"`);
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Card Design Templates &amp; Custom Template Upload ({templates.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Upload Front and optional Back CR80 card template artwork (PNG/JPG/WebP/SVG, recommended 1011×638 px), map templates to profile categories &amp; products, and choose QR placement.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Template Name *
                      </label>
                      <input
                        type="text"
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="Template Name"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Tagline Below Logo (Optional)
                      </label>
                      <input
                        type="text"
                        value={tplLogoTagline}
                        onChange={(e) => setTplLogoTagline(e.target.value)}
                        placeholder={footerDraft.logoTagline || 'Tap or Scan to Access Medical Information'}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Profile Category Mapping
                      </label>
                      <select
                        value={tplProfileCategory}
                        onChange={(e) => setTplProfileCategory(e.target.value as ProfileCategory | 'all')}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
                      >
                        <option value="all">All Categories</option>
                        {PROFILE_CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        QR Placement
                      </label>
                      <select
                        value={tplQrPosition}
                        onChange={(e) => setTplQrPosition(e.target.value as 'right' | 'left' | 'bottom')}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
                      >
                        <option value="right">Right (Standard)</option>
                        <option value="left">Left</option>
                        <option value="bottom">Bottom</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Accent Color
                      </label>
                      <input
                        type="color"
                        value={tplAccent}
                        onChange={(e) => setTplAccent(e.target.value)}
                        aria-label="Accent Color"
                        className="h-9 w-full rounded border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Secondary Color
                      </label>
                      <input
                        type="color"
                        value={tplSecondary}
                        onChange={(e) => setTplSecondary(e.target.value)}
                        aria-label="Secondary Color"
                        className="h-9 w-full rounded border border-slate-300"
                      />
                    </div>
                  </div>

                  {/* Linked Products Selector */}
                  <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-700">
                      Link Template to Compatible Products (Optional)
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {products
                        .filter((p) => !p.legacyOnly && p.cardType !== 'find_owner_tag')
                        .map((prod) => {
                          const checked = tplLinkedProductIds.includes(prod.id);
                          return (
                            <label
                              key={prod.id}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                                checked
                                  ? 'bg-indigo-50 border-indigo-300 text-[#11126B] font-semibold'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const on = e.target.checked;
                                  setTplLinkedProductIds((prev) =>
                                    on
                                      ? Array.from(new Set([...prev, prod.id]))
                                      : prev.filter((id) => id !== prod.id)
                                  );
                                }}
                              />
                              <span>{prod.name}</span>
                            </label>
                          );
                        })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {/* Front Template Artwork Upload */}
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">Front Image (Card Front Only)</span>
                        {tplFrontImageUrl && (
                          <button
                            type="button"
                            onClick={() => setTplFrontImageUrl('')}
                            className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-700 font-semibold"
                          >
                            <X className="w-3 h-3" /> Clear
                          </button>
                        )}
                      </div>
                      <input
                        ref={tplFrontInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setTplUploadBusy(true);
                          setTplUploadError(null);
                          try {
                            const rawDataUrl = await readTemplateImageAsDataUrl(file);
                            setCropModalState({ side: 'front', imageUrl: rawDataUrl });
                          } catch (err) {
                            setTplUploadError(
                              err instanceof Error ? err.message : 'Failed to process front template artwork.'
                            );
                          } finally {
                            setTplUploadBusy(false);
                          }
                        }}
                      />
                      {tplFrontImageUrl ? (
                        <div className="space-y-2">
                          <img
                            src={tplFrontImageUrl}
                            alt="Front template preview"
                            className="w-full aspect-[1011/638] object-contain rounded-lg border border-slate-200 bg-white"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => setCropModalState({ side: 'front', imageUrl: tplFrontImageUrl })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-md"
                            >
                              <Crop className="w-3 h-3" />
                              Auto-Fit / Resize / Move
                            </button>
                            <button
                              type="button"
                              onClick={() => tplFrontInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                            >
                              <Upload className="w-3 h-3" />
                              Replace
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={tplUploadBusy}
                          onClick={() => tplFrontInputRef.current?.click()}
                          className="w-full py-4 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 flex flex-col items-center justify-center gap-1 text-slate-600"
                        >
                          <Upload className="w-4 h-4 text-[#354BFF]" />
                          <span className="text-[11px] font-medium">Upload Front Template Image</span>
                        </button>
                      )}
                    </div>

                    {/* Back Template Artwork Upload */}
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">Back Image (Card Back Only)</span>
                        {tplBackImageUrl && (
                          <button
                            type="button"
                            onClick={() => setTplBackImageUrl('')}
                            className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-700 font-semibold"
                          >
                            <X className="w-3 h-3" /> Clear
                          </button>
                        )}
                      </div>
                      <input
                        ref={tplBackInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setTplUploadBusy(true);
                          setTplUploadError(null);
                          try {
                            const rawDataUrl = await readTemplateImageAsDataUrl(file);
                            setCropModalState({ side: 'back', imageUrl: rawDataUrl });
                          } catch (err) {
                            setTplUploadError(
                              err instanceof Error ? err.message : 'Failed to process back template artwork.'
                            );
                          } finally {
                            setTplUploadBusy(false);
                          }
                        }}
                      />
                      {tplBackImageUrl ? (
                        <div className="space-y-2">
                          <img
                            src={tplBackImageUrl}
                            alt="Back template preview"
                            className="w-full aspect-[1011/638] object-contain rounded-lg border border-slate-200 bg-white"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => setCropModalState({ side: 'back', imageUrl: tplBackImageUrl })}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-md"
                            >
                              <Crop className="w-3 h-3" />
                              Auto-Fit / Resize / Move
                            </button>
                            <button
                              type="button"
                              onClick={() => tplBackInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                            >
                              <Upload className="w-3 h-3" />
                              Replace
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={tplUploadBusy}
                          onClick={() => tplBackInputRef.current?.click()}
                          className="w-full py-4 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 flex flex-col items-center justify-center gap-1 text-slate-600"
                        >
                          <Upload className="w-4 h-4 text-[#354BFF]" />
                          <span className="text-[11px] font-medium">Upload Back Template Image</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {tplUploadError && (
                    <p className="text-xs font-medium text-red-600">{tplUploadError}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={tplUploadBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {tplUploadBusy ? 'Processing Artwork...' : 'Upload & Publish Template'}
                    </button>
                    <button
                      type="button"
                      disabled={tplUploadBusy}
                      onClick={async () => {
                        const cleanName = tplName.trim();
                        if (!cleanName) {
                          setTplUploadError('Please enter a template name.');
                          return;
                        }
                        setTplUploadError(null);
                        const newTpl: CardTemplate = {
                          id: makeId('tpl'),
                          name: cleanName,
                          profileCategory: tplProfileCategory,
                          qrPosition: tplQrPosition,
                          linkedProductIds: tplLinkedProductIds,
                          accentColor: tplAccent,
                          secondaryColor: tplSecondary,
                          backgroundStyle: 'signature_emergency',
                          showCaduceus: true,
                          showHexPattern: true,
                          showPlusPattern: true,
                          frontImageUrl: tplFrontImageUrl || undefined,
                          backImageUrl: tplBackImageUrl || undefined,
                          isCustomUpload: Boolean(tplFrontImageUrl || tplBackImageUrl),
                          enabled: true,
                          isDefault: false,
                        };
                        await saveCardTemplate(newTpl, role);
                        setTplName('Custom Brand Card Template');
                        setTplProfileCategory('all');
                        setTplQrPosition('right');
                        setTplLinkedProductIds([]);
                        setTplFrontImageUrl('');
                        setTplBackImageUrl('');
                        setEditingTemplate(newTpl);
                        notify(`Created template "${cleanName}" — opened visual designer.`);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 rounded-lg"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Publish &amp; Customize Layout
                    </button>
                  </div>

                  {/* Enable / Disable, Edit & Manage Available Card Templates */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <p className="text-xs font-semibold text-slate-800">
                      Available Card Templates ({templates.length})
                    </p>
                    <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                      {templates.map((t) => {
                        const isEnabled = t.enabled !== false;
                        const isSignatureCore = t.id === 'tpl_lifora_signature';
                        const catVal = t.profileCategory || 'all';
                        return (
                          <div
                            key={t.id}
                            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
                              isEnabled
                                ? 'bg-white border-slate-200'
                                : 'bg-slate-50 border-slate-200 opacity-75'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="flex items-center gap-1 shrink-0">
                                {t.frontImageUrl ? (
                                  <img
                                    src={t.frontImageUrl}
                                    alt={`${t.name} front`}
                                    title="Front Artwork"
                                    className="w-10 aspect-[1011/638] object-contain rounded border border-slate-200 bg-white"
                                  />
                                ) : null}
                                {t.backImageUrl ? (
                                  <img
                                    src={t.backImageUrl}
                                    alt={`${t.name} back`}
                                    title="Back Artwork"
                                    className="w-10 aspect-[1011/638] object-contain rounded border border-slate-200 bg-white"
                                  />
                                ) : null}
                                {!t.frontImageUrl && !t.backImageUrl && (
                                  <span
                                    className="w-3 h-3 rounded-full shrink-0 border border-slate-300"
                                    style={{ backgroundColor: t.accentColor }}
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <span className="font-medium text-slate-900 truncate block">{t.name}</span>
                                <span className="text-[10px] text-slate-500">
                                  Category: {catVal === 'all' ? 'All Profiles' : getProfileCategoryLabel(catVal)} · QR: {t.qrPosition || 'right'}
                                  {t.linkedProductIds && t.linkedProductIds.length > 0
                                    ? ` · ${t.linkedProductIds.length} linked product(s)`
                                    : ''}
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <select
                                value={catVal}
                                onChange={(e) =>
                                  saveCardTemplate(
                                    { ...t, profileCategory: e.target.value as ProfileCategory | 'all' },
                                    role
                                  ).then(() =>
                                    notify(`Mapped template "${t.name}" to ${e.target.value}.`)
                                  )
                                }
                                title="Template Category Mapping"
                                className="border border-slate-200 rounded px-2 py-1 text-[11px] bg-white"
                              >
                                <option value="all">All Categories</option>
                                {PROFILE_CATEGORY_OPTIONS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => setEditingTemplate(t)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-indigo-50 text-[#11126B] hover:bg-indigo-100 border border-indigo-200"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit Design &amp; Layout
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  saveCardTemplate({ ...t, enabled: !isEnabled }, role).then(() =>
                                    notify(
                                      `${!isEnabled ? 'Enabled' : 'Disabled'} template "${t.name}" for customers.`
                                    )
                                  )
                                }
                                className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                                  isEnabled
                                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                                    : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                                }`}
                              >
                                {isEnabled ? 'Enabled (Click to Disable)' : 'Disabled (Click to Enable)'}
                              </button>
                              {!isSignatureCore && (
                                <button
                                  type="button"
                                  title="Delete uploaded template"
                                  onClick={async () => {
                                    await deleteCardTemplate(t.id, role);
                                    notify(`Removed template "${t.name}".`);
                                  }}
                                  className="p-1.5 rounded text-red-600 hover:bg-red-50 border border-red-200"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {selectedPatient && (
                    <div className="pt-3 border-t border-slate-100">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Assign Template to Selected Patient
                      </label>
                      <select
                        value={selectedPatient.templateId || ''}
                        onChange={async (e) => {
                          await upsertPatientProfile(
                            { ...selectedPatient, templateId: e.target.value },
                            false,
                            role,
                            'Template assigned'
                          );
                          notify('Updated patient card template');
                        }}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                      >
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} {t.enabled === false ? '(Disabled)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </form>
              </div>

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
                    notify('User card editing permissions updated.');
                  } finally {
                    setSavingCardEditPolicy(false);
                  }
                }}
              />
            </div>
          )}

          {/* 7B. USER-APPROVED CARDS (EXACT CR80 PRINT & DOWNLOAD) */}
          {activeTab === 'approved-cards' && (
            <ApprovedCardsPanel
              patients={patients}
              users={users}
              onOpenInStudio={(pid) => {
                setSelectedPatientId(pid);
                setActiveTab('card-production');
              }}
              onNotify={notify}
            />
          )}

          {/* 8. PUBLIC PROFILES */}
          {activeTab === 'public-profiles' && (
            <div className="space-y-6">
              <SearchFilterBar
                searchValue={studioPatientSearch}
                onSearchChange={setStudioPatientSearch}
                searchPlaceholder="Search patient name, serial, or public slug..."
                filters={[
                  {
                    id: 'pub-vis',
                    label: 'Public Visibility',
                    value: publicProfileVisibilityFilter,
                    onChange: setPublicProfileVisibilityFilter,
                    options: [
                      { value: 'all', label: 'All Profiles' },
                      { value: 'visible', label: 'Public Visible' },
                      { value: 'hidden', label: 'Hidden / Disabled' },
                    ],
                  },
                ]}
                totalCount={patients.length}
                filteredCount={filteredStudioPatients.length}
                itemLabel="public profiles"
                rightSlot={
                  filteredStudioPatients.length > 0 ? (
                    <select
                      aria-label="Select patient profile"
                      value={selectedPatient?.id || ''}
                      onChange={(e) => setSelectedPatientId(e.target.value)}
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-medium"
                    >
                      {filteredStudioPatients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName} ({p.cardSerial})
                        </option>
                      ))}
                    </select>
                  ) : null
                }
              />

              {selectedPatient && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Public Profile Governance: {selectedPatient.fullName}
                      </h2>
                      <p className="text-xs font-mono text-slate-500">
                        /p/{selectedPatient.publicSlug} · Public Link:{' '}
                        {isPatientPlanActive(selectedPatient) &&
                        selectedPatient.publicVisible &&
                        !isPatientTrialExpired(selectedPatient)
                          ? 'ACTIVE'
                          : isPatientTrialExpired(selectedPatient)
                            ? 'INACTIVE (Trial Expired)'
                            : !selectedPatient.publicVisible
                              ? 'INACTIVE (Hidden)'
                              : 'INACTIVE (Plan/Payment Pending)'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/p/${selectedPatient.publicSlug}`)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Public Page
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await upsertPatientProfile(
                            { ...selectedPatient, publicVisible: !selectedPatient.publicVisible },
                            false,
                            role,
                            'Admin toggled public profile access'
                          );
                          notify('Updated public profile access.');
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        {selectedPatient.publicVisible ? 'Deactivate Public Access' : 'Activate Public Access'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 pt-4 border-t border-slate-100">
                    {(Object.keys(DEFAULT_VISIBILITY_SETTINGS) as (keyof PatientVisibilitySettings)[]).map((fieldKey) => {
                      const currentPolicy =
                        selectedPatient.adminForcedVisibility?.[fieldKey] || 'auto';
                      return (
                        <div key={fieldKey} className="border border-slate-200 rounded-lg p-3 text-xs">
                          <p className="font-semibold text-slate-800 mb-1.5">
                            {VISIBILITY_FIELD_LABELS[fieldKey] || fieldKey.replace('show', '')}
                          </p>
                          <select
                            value={currentPolicy}
                            onChange={async (e) => {
                              const nextForced: AdminForcedVisibility = {
                                ...DEFAULT_FORCED_VISIBILITY,
                                ...(selectedPatient.adminForcedVisibility || {}),
                                [fieldKey]: e.target.value as 'auto' | 'force_on' | 'force_off',
                              };
                              await upsertPatientProfile(
                                { ...selectedPatient, adminForcedVisibility: nextForced },
                                false,
                                role,
                                `Forced policy ${fieldKey}=${e.target.value}`
                              );
                              await syncPublicProfileProjection({
                                ...selectedPatient,
                                adminForcedVisibility: nextForced,
                              });
                              notify(`Policy for ${fieldKey} updated.`);
                            }}
                            className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
                          >
                            <option value="auto">Customer Choice</option>
                            <option value="force_on">Force ON (Mandatory)</option>
                            <option value="force_off">Force OFF (Hidden)</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 9. PLANS, SMART TAGS & SHOP PRODUCTS */}
          {activeTab === 'products' && (() => {
            const shownOnShopCount = products.filter((item) => item.showOnShop !== false && item.active !== false).length;
            const resetProductForm = () => {
              setEditingProductId(null);
              setProdName('');
              setProdTagline('');
              setProdBadge('');
              setProdDesc('');
              setProdFeaturesText('');
              setProdPrice('399');
              setProdType('helmet_tag');
              setProdCategory('tag');
              setProdFulfillment('dispatched');
              setProdImageUrl('');
              setProdBackImageUrl('');
              setProdShowOnShop(true);
              setProdActive(true);
              setProdCompatCats(['all']);
              setProdIsDefault(false);
              setProdImageError(null);
            };

            const setSingleDefaultForCompatibleCategories = async (targetProd: ProductItem) => {
              const targetCats = targetProd.compatibleProfileCategories?.length
                ? targetProd.compatibleProfileCategories
                : (['all'] as (ProfileCategory | 'all')[]);
              // Clear isDefault on overlapping active products first
              for (const other of products) {
                if (other.id !== targetProd.id && other.isDefault) {
                  const otherCats = other.compatibleProfileCategories?.length
                    ? other.compatibleProfileCategories
                    : (['all'] as (ProfileCategory | 'all')[]);
                  const overlaps =
                    targetCats.includes('all') ||
                    otherCats.includes('all') ||
                    targetCats.some((c) => otherCats.includes(c));
                  if (overlaps) {
                    await saveProduct({ ...other, isDefault: false }, role);
                  }
                }
              }
            };

            return (
            <div className="space-y-6">
              {/* Plan & Shop Summary Bar */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Shop Products &amp; Plans ({enabledPlansCount} Enabled · {shownOnShopCount} Shown on Shop)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Add or edit LIFORA products, configure compatible profile categories, set one default product per category, or toggle <strong>Show on Shop</strong>. Historical orders keep their purchase-time prices.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={resetProductForm}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                  >
                    + Add New Product
                  </button>
                  <button
                    type="button"
                    disabled={togglingProductId === '__all__' || enabledPlansCount === products.length}
                    onClick={async () => {
                      setTogglingProductId('__all__');
                      try {
                        for (const item of products) {
                          if (item.active === false && !item.legacyOnly) {
                            await saveProduct({ ...item, active: true }, role);
                          }
                        }
                        notify('All active catalog plans enabled for customers.');
                      } finally {
                        setTogglingProductId(null);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 border border-emerald-200 rounded-lg"
                  >
                    Enable All Plans
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const existing = editingProductId
                      ? products.find((item) => item.id === editingProductId)
                      : null;
                    if (!existing && prodType === 'find_owner_tag') {
                      setProdImageError('Personal Belongings / Find My Owner Tag cannot be created as a new product.');
                      return;
                    }
                    const numericPrice = Math.max(0, Number(prodPrice) || 0);
                    const parsedFeatures = prodFeaturesText
                      .split(/\r?\n/)
                      .map((line) => line.trim())
                      .filter(Boolean)
                      .slice(0, 10);
                    const cleanCompatCats: (ProfileCategory | 'all')[] =
                      prodCompatCats.length > 0 ? prodCompatCats : ['all'];
                    const nextProductPayload: ProductItem = {
                      id: existing?.id || makeId('prod'),
                      name: prodName.trim(),
                      tagline: prodTagline.trim() || undefined,
                      badgeText: prodBadge.trim() || undefined,
                      description:
                        prodDesc.trim() ||
                        existing?.description ||
                        (prodFulfillment === 'self_print'
                          ? 'Self-Print LIFORA Health ID Plan (Download & Print At Your Own)'
                          : 'Printed LIFORA Smart Tag / Card dispatched to registered address'),
                      price: numericPrice,
                      currency: existing?.currency || 'INR',
                      cardType: prodType,
                      category: prodCategory,
                      fulfillmentType: prodFulfillment,
                      compatibleProfileCategories: cleanCompatCats,
                      isDefault: existing?.legacyOnly ? false : prodIsDefault,
                      legacyOnly: existing?.legacyOnly || prodType === 'find_owner_tag',
                      imageUrl: prodImageUrl.trim() || undefined,
                      backImageUrl: prodBackImageUrl.trim() || undefined,
                      features:
                        parsedFeatures.length > 0
                          ? parsedFeatures
                          : existing?.features ||
                            (prodFulfillment === 'self_print'
                              ? ['Self-Print CR80 Card', 'Active Public Emergency QR Link']
                              : ['Dual NFC + QR Access', 'Printed & Dispatched to Registered Address']),
                      showOnShop: existing?.legacyOnly ? false : prodShowOnShop,
                      sortOrder: existing?.sortOrder ?? products.length + 1,
                      active: existing?.legacyOnly ? false : prodActive,
                    };
                    if (nextProductPayload.isDefault && nextProductPayload.active !== false) {
                      await setSingleDefaultForCompatibleCategories(nextProductPayload);
                    }
                    await saveProduct(nextProductPayload, role);
                    notify(existing ? `Updated "${prodName.trim()}".` : `Created new product "${prodName.trim()}".`);
                    resetProductForm();
                  }}
                  className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      {editingProductId ? 'Edit Product / Replace Image & Copy' : 'Add New Product / Plan'}
                    </h3>
                    {editingProductId && (
                      <button
                        type="button"
                        onClick={resetProductForm}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800"
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>

                  {/* Product Image Preview & Front / Back Upload / Replacement */}
                  <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Live Interactive Preview (Hover to Animate / Flip)
                      </span>
                      {(prodImageUrl.trim() || prodBackImageUrl.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setProdImageUrl('');
                            setProdBackImageUrl('');
                            setProdImageError(null);
                          }}
                          className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 underline"
                        >
                          Reset to Default Artwork
                        </button>
                      )}
                    </div>
                    <div className="rounded-lg overflow-hidden bg-white border border-slate-200">
                      <ProductMediaCard
                        product={{
                          id: editingProductId || 'new',
                          name: prodName || 'LIFORA Product Preview',
                          cardType: prodType,
                          category: prodCategory,
                          fulfillmentType: prodFulfillment,
                          imageUrl: prodImageUrl.trim() || undefined,
                          backImageUrl: prodBackImageUrl.trim() || undefined,
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={prodImageInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={async (ev) => {
                          const file = ev.target.files?.[0];
                          ev.target.value = '';
                          if (!file) return;
                          setProdImageBusy(true);
                          setProdImageError(null);
                          try {
                            const compressed = await compressProductImageFile(file);
                            setProdImageUrl(compressed);
                          } catch (err) {
                            setProdImageError(
                              err instanceof Error ? err.message : 'Unable to process image.'
                            );
                          } finally {
                            setProdImageBusy(false);
                          }
                        }}
                      />
                      <input
                        ref={prodBackImageInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={async (ev) => {
                          const file = ev.target.files?.[0];
                          ev.target.value = '';
                          if (!file) return;
                          setProdImageBusy(true);
                          setProdImageError(null);
                          try {
                            const compressed = await compressProductImageFile(file);
                            setProdBackImageUrl(compressed);
                          } catch (err) {
                            setProdImageError(
                              err instanceof Error ? err.message : 'Unable to process back image.'
                            );
                          } finally {
                            setProdImageBusy(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={prodImageBusy}
                        onClick={() => prodImageInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#11126B] bg-white hover:bg-indigo-50 border border-slate-300 rounded-lg"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{prodImageBusy ? 'Processing...' : 'Front Image'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={prodImageBusy}
                        onClick={() => prodBackImageInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#11126B] bg-white hover:bg-indigo-50 border border-slate-300 rounded-lg"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Back Image (Optional Flip)</span>
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      <input
                        type="text"
                        value={prodImageUrl}
                        onChange={(e) => setProdImageUrl(e.target.value)}
                        placeholder="Front image URL (/assets/... or https://...)"
                        className="w-full border border-slate-300 bg-white rounded-lg px-2.5 py-1.5 text-[11px] font-mono"
                      />
                      <input
                        type="text"
                        value={prodBackImageUrl}
                        onChange={(e) => setProdBackImageUrl(e.target.value)}
                        placeholder="Optional Back image URL (enables Front↔Back flip on hover)"
                        className="w-full border border-slate-300 bg-white rounded-lg px-2.5 py-1.5 text-[11px] font-mono"
                      />
                    </div>
                    {prodImageError && (
                      <p className="text-[11px] font-medium text-red-600">{prodImageError}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Product / Plan Title *</label>
                    <input
                      required
                      type="text"
                      value={prodName}
                      onChange={(e) => setProdName(e.target.value)}
                      placeholder="e.g. LIFORA Helmet Tag"
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Short Subtitle / Tagline</label>
                      <input
                        type="text"
                        value={prodTagline}
                        onChange={(e) => setProdTagline(e.target.value)}
                        placeholder="e.g. Rider QR + NFC Decal"
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Kicker Label</label>
                      <input
                        type="text"
                        value={prodBadge}
                        onChange={(e) => setProdBadge(e.target.value)}
                        placeholder="e.g. Rider Safety"
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                    <textarea
                      rows={3}
                      value={prodDesc}
                      onChange={(e) => setProdDesc(e.target.value)}
                      placeholder="Full product description displayed on Shop and Checkout..."
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Highlights / Features (one per line)
                    </label>
                    <textarea
                      rows={3}
                      value={prodFeaturesText}
                      onChange={(e) => setProdFeaturesText(e.target.value)}
                      placeholder={'3M Weatherproof UV Sticker + NFC\nInstant Blood Group Lookup\nNo App Required'}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Price (INR) *</label>
                      <input
                        required
                        type="number"
                        min={0}
                        value={prodPrice}
                        onChange={(e) => setProdPrice(e.target.value)}
                        placeholder="399"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Product Type</label>
                      <select
                        value={prodType}
                        onChange={(e) => {
                          const nextType = e.target.value as ProductItem['cardType'];
                          setProdType(nextType);
                          if (['helmet_tag', 'pet_tag', 'patient_tag', 'kids_tag', 'find_owner_tag'].includes(nextType)) {
                            setProdCategory('tag');
                            setProdFulfillment('dispatched');
                          } else if (nextType === 'digital_pass') {
                            setProdCategory('plan');
                          } else {
                            setProdCategory('card');
                          }
                        }}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
                      >
                        <option value="helmet_tag">Helmet Tag (QR + NFC)</option>
                        <option value="pet_tag">Pet Tag (QR + NFC)</option>
                        <option value="patient_tag">Patient Tag (QR + NFC)</option>
                        <option value="kids_tag">Kids Tag (QR + NFC)</option>
                        {prodType === 'find_owner_tag' && (
                          <option value="find_owner_tag" disabled>
                            Find My Owner Tag (Legacy Only)
                          </option>
                        )}
                        <option value="nfc_qr_pvc">PVC NFC + QR Card</option>
                        <option value="metal_nfc">Metal NFC Card</option>
                        <option value="family_pack">Family Pack</option>
                        <option value="digital_pass">Self-Print / Digital Plan</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Shop Category</label>
                      <select
                        value={prodCategory}
                        onChange={(e) => setProdCategory(e.target.value as 'tag' | 'card' | 'plan')}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
                      >
                        <option value="tag">Smart Tag</option>
                        <option value="card">Health ID Card</option>
                        <option value="plan">Self-Print / Plan</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Fulfillment</label>
                      <select
                        value={prodFulfillment}
                        onChange={(e) => setProdFulfillment(e.target.value as 'self_print' | 'dispatched')}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
                      >
                        <option value="dispatched">Printed &amp; Dispatched</option>
                        <option value="self_print">Self-Print (Digital)</option>
                      </select>
                    </div>
                  </div>

                  {/* Compatible Profile Categories */}
                  <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2">
                    <label className="block text-xs font-semibold text-slate-800">
                      Compatible Profile Categories
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: 'all', label: 'All Categories' },
                          ...PROFILE_CATEGORY_OPTIONS.map((c) => ({ id: c.id, label: c.label })),
                        ] as { id: ProfileCategory | 'all'; label: string }[]
                      ).map((opt) => {
                        const checked = prodCompatCats.includes(opt.id);
                        return (
                          <label
                            key={opt.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                              checked
                                ? 'bg-indigo-50 border-indigo-300 text-[#11126B] font-semibold'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const on = e.target.checked;
                                if (opt.id === 'all') {
                                  setProdCompatCats(on ? ['all'] : ['adult']);
                                } else {
                                  setProdCompatCats((prev) => {
                                    const filtered = prev.filter((x) => x !== 'all');
                                    const next = on
                                      ? Array.from(new Set([...filtered, opt.id]))
                                      : filtered.filter((x) => x !== opt.id);
                                    return next.length > 0 ? next : ['adult'];
                                  });
                                }
                              }}
                            />
                            <span>{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 pt-1 border-t border-slate-100">
                    <label className="flex items-center gap-2 text-xs font-semibold text-emerald-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prodIsDefault}
                        onChange={(e) => setProdIsDefault(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      Set as Default Product for Selected Category(ies)
                    </label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#11126B] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prodShowOnShop}
                        onChange={(e) => setProdShowOnShop(e.target.checked)}
                        className="rounded border-slate-300 text-[#354BFF]"
                      />
                      Show on Public Shop Page (/shop)
                    </label>
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prodActive}
                        onChange={(e) => setProdActive(e.target.checked)}
                        className="rounded border-slate-300 text-[#354BFF]"
                      />
                      Plan Enabled (Available for customer checkout)
                    </label>
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg transition-colors"
                  >
                    {editingProductId ? 'Save Product Changes' : 'Create & Publish Product'}
                  </button>
                </form>

                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      Shop Products, Smart Tags &amp; Plans ({products.length})
                    </h3>
                    <span className="text-xs font-mono text-slate-500 tabular-nums">
                      {shownOnShopCount} on Shop · {enabledPlansCount} enabled
                    </span>
                  </div>

                  <SearchFilterBar
                    searchValue={productSearch}
                    onSearchChange={setProductSearch}
                    searchPlaceholder="Search tags, cards, or descriptions..."
                    filters={[
                      {
                        id: 'prod-type',
                        label: 'Type',
                        value: productTypeFilter,
                        onChange: setProductTypeFilter,
                        options: [
                          { value: 'all', label: 'All Types' },
                          { value: 'helmet_tag', label: 'Helmet Tag' },
                          { value: 'pet_tag', label: 'Pet Tag' },
                          { value: 'patient_tag', label: 'Patient Tag' },
                          { value: 'kids_tag', label: 'Kids Tag' },
                          { value: 'find_owner_tag', label: 'Find My Owner Tag' },
                          { value: 'nfc_qr_pvc', label: 'PVC NFC + QR Card' },
                          { value: 'metal_nfc', label: 'Metal NFC Card' },
                          { value: 'family_pack', label: 'Family Pack' },
                          { value: 'digital_pass', label: 'Self-Print / Digital' },
                        ],
                      },
                      {
                        id: 'prod-shop',
                        label: 'Shop Page',
                        value: productShopFilter,
                        onChange: setProductShopFilter,
                        options: [
                          { value: 'all', label: 'All Shop States' },
                          { value: 'shown', label: 'Shown on Shop' },
                          { value: 'hidden', label: 'Hidden from Shop' },
                        ],
                      },
                      {
                        id: 'prod-status',
                        label: 'Checkout Status',
                        value: productStatusFilter,
                        onChange: setProductStatusFilter,
                        options: [
                          { value: 'all', label: 'All Plans' },
                          { value: 'active', label: 'Enabled Only' },
                          { value: 'disabled', label: 'Disabled Only' },
                        ],
                      },
                    ]}
                    totalCount={products.length}
                    filteredCount={filteredProducts.length}
                    itemLabel="products"
                  />

                  <div className="space-y-3">
                    {filteredProducts.length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">No matching products found.</p>
                    ) : (
                      filteredProducts.map((p) => {
                        const isEnabled = p.active !== false;
                        const isShownOnShop = p.showOnShop !== false;
                        const isSelfPrint =
                          p.fulfillmentType === 'self_print' ||
                          (p.price === 499 && p.cardType === 'digital_pass');
                        const isBusy = togglingProductId === p.id;
                        return (
                          <div
                            key={p.id}
                            className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 border rounded-xl p-4 text-xs transition-colors ${
                              isEnabled
                                ? 'border-slate-200 bg-white'
                                : 'border-slate-200 bg-slate-50/70 opacity-85'
                            }`}
                          >
                            <div className="flex items-start gap-3.5 min-w-0 flex-1">
                              <ProductMediaCard
                                product={p}
                                compact
                                className="w-24 rounded-lg border border-slate-200 bg-slate-100 shrink-0"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                                  <p className="text-sm font-semibold text-slate-950">{p.name}</p>
                                  <span className="font-mono font-bold text-[#11126B] tabular-nums">
                                    {p.price === 0 ? 'Free (3-Day Trial)' : `${p.currency} ${p.price}`}
                                  </span>
                                </div>
                                {p.tagline && (
                                  <p className="text-[11px] font-medium text-[#354BFF]">{p.tagline}</p>
                                )}
                                {p.description && (
                                  <p className="text-slate-600 leading-relaxed line-clamp-2">{p.description}</p>
                                )}
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px]">
                                  <span className="font-mono text-slate-500">
                                    {formatProductTypeLabel(p.cardType)} · {isSelfPrint ? 'Self-Print' : 'Dispatched'}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-[#11126B] font-semibold">
                                    Categories: {(p.compatibleProfileCategories?.length ? p.compatibleProfileCategories : ['all']).join(', ')}
                                  </span>
                                  {p.isDefault && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                      Category Default
                                    </span>
                                  )}
                                  {p.legacyOnly && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-semibold">
                                      Legacy Historical Only
                                    </span>
                                  )}
                                  <span
                                    className={`font-semibold ${
                                      isEnabled ? 'text-emerald-700' : 'text-rose-700'
                                    }`}
                                  >
                                    {isEnabled ? 'Checkout Enabled' : 'Disabled'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-col sm:items-end gap-2 shrink-0">
                              {/* Direct Show-on-Shop Checkbox */}
                              {!p.legacyOnly && (
                                <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-indigo-50/80 border border-indigo-200 text-[#11126B] font-semibold cursor-pointer">
                                  <input
                                    type="checkbox"
                                    disabled={isBusy}
                                    checked={isShownOnShop}
                                    onChange={async (ev) => {
                                      const nextShop = ev.target.checked;
                                      setTogglingProductId(p.id);
                                      try {
                                        await saveProduct({ ...p, showOnShop: nextShop }, role);
                                        notify(
                                          `"${p.name}" ${nextShop ? 'is now shown on' : 'was hidden from'} the /shop page.`
                                        );
                                      } finally {
                                        setTogglingProductId(null);
                                      }
                                    }}
                                    className="rounded border-slate-300 text-[#354BFF]"
                                  />
                                  <span>Show on Shop</span>
                                </label>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5">
                                {!p.legacyOnly && isEnabled && !p.isDefault && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={async () => {
                                      setTogglingProductId(p.id);
                                      try {
                                        await setSingleDefaultForCompatibleCategories(p);
                                        await saveProduct({ ...p, isDefault: true }, role);
                                        notify(`"${p.name}" set as Category Default.`);
                                      } finally {
                                        setTogglingProductId(null);
                                      }
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold"
                                  >
                                    Set as Default
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingProductId(p.id);
                                    setProdName(p.name);
                                    setProdTagline(p.tagline || '');
                                    setProdBadge(p.badgeText || '');
                                    setProdDesc(p.description || '');
                                    setProdFeaturesText((p.features || []).join('\n'));
                                    setProdPrice(String(p.price));
                                    setProdType(p.cardType);
                                    setProdCategory(
                                      p.category ||
                                        (['helmet_tag', 'pet_tag', 'patient_tag', 'kids_tag', 'find_owner_tag'].includes(p.cardType)
                                          ? 'tag'
                                          : p.cardType === 'digital_pass'
                                            ? 'plan'
                                            : 'card')
                                    );
                                    setProdFulfillment(
                                      p.fulfillmentType || (isSelfPrint ? 'self_print' : 'dispatched')
                                    );
                                    setProdCompatCats(
                                      p.compatibleProfileCategories?.length
                                        ? p.compatibleProfileCategories
                                        : ['all']
                                    );
                                    setProdIsDefault(Boolean(p.isDefault));
                                    setProdImageUrl(p.imageUrl || '');
                                    setProdBackImageUrl(p.backImageUrl || '');
                                    setProdShowOnShop(isShownOnShop);
                                    setProdActive(isEnabled);
                                    setProdImageError(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Edit / Image
                                </button>
                                {!p.legacyOnly && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={async () => {
                                      setTogglingProductId(p.id);
                                      try {
                                        await saveProduct({ ...p, active: !isEnabled }, role);
                                        notify(
                                          `Plan "${p.name}" ${!isEnabled ? 'enabled' : 'disabled'} for customers.`
                                        );
                                      } finally {
                                        setTogglingProductId(null);
                                      }
                                    }}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold transition-colors disabled:opacity-50 ${
                                      isEnabled
                                        ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                    }`}
                                  >
                                    <Power className="w-3.5 h-3.5" />
                                    {isBusy ? 'Saving...' : isEnabled ? 'Disable' : 'Enable'}
                                  </button>
                                )}
                                {confirmDeleteProductId === p.id ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={async () => {
                                      setTogglingProductId(p.id);
                                      try {
                                        await deleteProduct(p.id, role);
                                        if (editingProductId === p.id) resetProductForm();
                                        setConfirmDeleteProductId(null);
                                        notify(`Deleted product "${p.name}".`);
                                      } finally {
                                        setTogglingProductId(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold"
                                  >
                                    Confirm Delete
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteProductId(p.id)}
                                    className="inline-flex items-center gap-1 p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200"
                                    title="Delete product"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
            );
          })()}

          {/* 10. WEBSITE CONTENT */}
          {activeTab === 'website-content' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await saveOperationalSetting('website_content', websiteDraft, role);
                await saveOperationalSetting('form_policies', formPolicyDraft, role);
                notify('Website content and form field policies saved.');
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-4xl"
            >
              <h2 className="text-sm font-bold text-slate-900">Website Content, Legal &amp; Form Policies</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Hero Title</label>
                  <input
                    value={websiteDraft.heroTitle}
                    onChange={(e) => setWebsiteDraft({ ...websiteDraft, heroTitle: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Support Email</label>
                  <input
                    value={websiteDraft.supportEmail}
                    onChange={(e) => setWebsiteDraft({ ...websiteDraft, supportEmail: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div className="text-xs">
                <label className="block font-medium text-slate-700 mb-1">Hero Subtitle</label>
                <textarea
                  rows={2}
                  value={websiteDraft.heroSubtitle}
                  onChange={(e) => setWebsiteDraft({ ...websiteDraft, heroSubtitle: e.target.value })}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Terms &amp; Conditions</label>
                  <textarea
                    rows={3}
                    value={websiteDraft.termsText}
                    onChange={(e) => setWebsiteDraft({ ...websiteDraft, termsText: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Privacy Policy</label>
                  <textarea
                    rows={3}
                    value={websiteDraft.privacyText}
                    onChange={(e) => setWebsiteDraft({ ...websiteDraft, privacyText: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 text-xs">
                <p className="font-semibold text-slate-800 mb-2">Mandatory Patient Form Fields</p>
                <div className="flex flex-wrap gap-4">
                  {(Object.keys(formPolicyDraft.mandatoryFields) as (keyof typeof formPolicyDraft.mandatoryFields)[]).map((k) => (
                    <label key={k} className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={formPolicyDraft.mandatoryFields[k]}
                        onChange={(e) =>
                          setFormPolicyDraft({
                            ...formPolicyDraft,
                            mandatoryFields: { ...formPolicyDraft.mandatoryFields, [k]: e.target.checked },
                          })
                        }
                      />
                      {k}
                    </label>
                  ))}
                </div>
              </div>

              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg">
                Save Website &amp; Form Policies
              </button>
            </form>
          )}

          {/* 11. BRANDING & CARD / PUBLIC PROFILE FOOTER */}
          {activeTab === 'branding' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await saveOperationalSetting('branding', brandingDraft, role);
                await saveOperationalSetting('card_footer', footerDraft, role);
                setLogoUploadInfo(null);
                notify('LIFORA branding, card footer, and public profile footer updated.');
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-3xl"
            >
              <div>
                <h2 className="text-sm font-bold text-slate-900">LIFORA Brand Identity &amp; Footer Controls</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure your organization name, header logo, card footer, and public profile footer text/phone visibility.
                </p>
              </div>

              <div className="text-xs space-y-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Brand Name</label>
                  <input
                    value={brandingDraft.brandName}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, brandName: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Website Tagline</label>
                  <input
                    value={brandingDraft.tagline}
                    onChange={(e) => setBrandingDraft({ ...brandingDraft, tagline: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Tagline Below Logo (Printed / Previewed Card Header)
                  </label>
                  <input
                    value={footerDraft.logoTagline ?? 'Tap or Scan to Access Medical Information'}
                    onChange={(e) => setFooterDraft({ ...footerDraft, logoTagline: e.target.value })}
                    placeholder="Tap or Scan to Access Medical Information"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2"
                  />
                </div>

                {/* Brand Logo Upload with Auto-Fit */}
                <div className="space-y-2.5">
                  <label className="block font-medium text-slate-700">Brand Logo (Auto-Fit)</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 flex flex-col items-center justify-center min-h-[112px]">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                        Light Header Preview
                      </span>
                      <img
                        src={brandingDraft.logoUrl || DEFAULT_BRANDING.logoUrl}
                        alt={brandingDraft.brandName}
                        referrerPolicy="no-referrer"
                        className="max-h-16 max-w-full w-auto object-contain"
                      />
                    </div>
                    <div className="border border-slate-800 rounded-xl p-4 bg-slate-950 flex flex-col items-center justify-center min-h-[112px]">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                        Admin Sidebar Preview
                      </span>
                      <div className="bg-white rounded-lg px-3 py-1.5 flex items-center justify-center max-w-full">
                        <img
                          src={brandingDraft.logoUrl || DEFAULT_BRANDING.logoUrl}
                          alt={brandingDraft.brandName}
                          referrerPolicy="no-referrer"
                          className="max-h-14 max-w-full w-auto object-contain"
                        />
                      </div>
                    </div>
                  </div>

                  <input
                    ref={logoInputRef}
                    type="file"
                    accept={LOGO_UPLOAD_SPECS.acceptAttr}
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setLogoUploading(true);
                      setLogoUploadError(null);
                      setLogoUploadInfo(null);
                      try {
                        const result = await autoFitBrandLogo(file);
                        setBrandingDraft((prev) => ({ ...prev, logoUrl: result.dataUrl }));
                        setLogoUploadInfo(
                          `Logo auto-fitted from ${result.originalWidth}×${result.originalHeight} px to ${result.fittedWidth}×${result.fittedHeight} px (${result.sizeKb} KB ${result.format}). Click "Save Branding & Footer" to publish.`
                        );
                      } catch (err) {
                        setLogoUploadError(
                          err instanceof Error ? err.message : 'Unable to process uploaded logo.'
                        );
                      } finally {
                        setLogoUploading(false);
                      }
                    }}
                  />

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={logoUploading}
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {logoUploading ? 'Processing & Auto-Fitting...' : 'Upload Logo'}
                    </button>
                    <button
                      type="button"
                      disabled={logoUploading}
                      onClick={() => {
                        setBrandingDraft((prev) => ({ ...prev, logoUrl: DEFAULT_BRANDING.logoUrl }));
                        setLogoUploadError(null);
                        setLogoUploadInfo('Restored default LIFORA logo. Click "Save Branding & Footer" to apply.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset to Default
                    </button>
                  </div>

                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[11px] text-slate-600 space-y-1">
                    <p>
                      <strong className="text-slate-800">Recommended Dimensions:</strong>{' '}
                      {LOGO_UPLOAD_SPECS.dimensionsLabel}
                    </p>
                    <p>
                      <strong className="text-slate-800">Max File Size:</strong>{' '}
                      {LOGO_UPLOAD_SPECS.maxSizeLabel} &nbsp;·&nbsp;{' '}
                      <strong className="text-slate-800">Supported Formats:</strong>{' '}
                      {LOGO_UPLOAD_SPECS.supportedFormatsLabel}
                    </p>
                  </div>

                  {logoUploadError && (
                    <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {logoUploadError}
                    </p>
                  )}
                  {logoUploadInfo && (
                    <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      {logoUploadInfo}
                    </p>
                  )}
                </div>

                {/* Card & Public Profile Footer Settings directly on Branding page */}
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900">
                      Card &amp; Public Profile Footer Replacement
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Customize the footer shown at the bottom of printed/previewed cards and public emergency profile pages.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Footer Website URL</label>
                      <input
                        type="text"
                        value={footerDraft.websiteUrl}
                        onChange={(e) => setFooterDraft({ ...footerDraft, websiteUrl: e.target.value })}
                        placeholder="https://lifora-care.in"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Footer Phone Number (Optional)</label>
                      <input
                        type="text"
                        value={footerDraft.contactNumber}
                        onChange={(e) => setFooterDraft({ ...footerDraft, contactNumber: e.target.value })}
                        placeholder="Leave blank to keep hidden"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Public Profile Footer Text</label>
                      <input
                        type="text"
                        value={footerDraft.publicProfileFooterText || ''}
                        onChange={(e) =>
                          setFooterDraft({ ...footerDraft, publicProfileFooterText: e.target.value })
                        }
                        placeholder="Need a LIFORA Card? Get yours at:"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Card Promo Message</label>
                      <input
                        type="text"
                        value={footerDraft.promoMessage}
                        onChange={(e) => setFooterDraft({ ...footerDraft, promoMessage: e.target.value })}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4 pt-1">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={footerDraft.footerVisible}
                        onChange={(e) => setFooterDraft({ ...footerDraft, footerVisible: e.target.checked })}
                      />
                      Show Footer Bar
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={footerDraft.websiteVisible}
                        onChange={(e) => setFooterDraft({ ...footerDraft, websiteVisible: e.target.checked })}
                      />
                      Show Website Link
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={footerDraft.contactVisible}
                        onChange={(e) => setFooterDraft({ ...footerDraft, contactVisible: e.target.checked })}
                      />
                      Show Footer Phone Number
                    </label>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={logoUploading}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg"
              >
                Save Branding &amp; Footer Settings
              </button>
            </form>
          )}

          {/* 11B. MANDATORY FIELD SETTINGS (ADMIN & SUPER ADMIN ACCESSIBLE) */}
          {activeTab === 'form-field-policies' && (
            <>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await saveOperationalSetting('form_policies', formPolicyDraft, role);
                notify('Mandatory & non-mandatory patient form field policies saved.');
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-4xl"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Global Patient Form Field Policies (Mandatory vs Non-Mandatory)
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    All profile fields are displayed when customers create or update a patient profile. Select or unselect any fields to configure whether they are mandatory before saving.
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
                    Public Emergency Page Mandatory Visibility Locks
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
                    Lock Blood Group Visible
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
                    Lock Allergies Visible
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
                    Lock Emergency Contacts Visible
                  </label>
                </div>
              </div>

              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] rounded-lg"
              >
                Save Mandatory Field Settings
              </button>
            </form>
            <div className="mt-6 space-y-6">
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
                    notify('User card editing permissions updated.');
                  } finally {
                    setSavingCardEditPolicy(false);
                  }
                }}
              />
              <CategoryFieldPolicyPanel
                configs={formPolicyDraft.categoryFieldConfigs}
                saving={savingCardEditPolicy}
                onChange={(nextConfigs) =>
                  setFormPolicyDraft((prev) => ({
                    ...prev,
                    categoryFieldConfigs: nextConfigs,
                  }))
                }
                onSave={async () => {
                  setSavingCardEditPolicy(true);
                  try {
                    await saveOperationalSetting('form_policies', formPolicyDraft, role);
                    notify('Category field configuration updated.');
                  } finally {
                    setSavingCardEditPolicy(false);
                  }
                }}
              />
            </div>
            </>
          )}

          {/* 12. LANGUAGE MANAGEMENT */}
          {activeTab === 'languages' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-3xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-slate-900">Multilingual Translation Editor</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={translationSearch}
                      onChange={(e) => setTranslationSearch(e.target.value)}
                      placeholder="Filter keys or text..."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-48"
                    />
                  </div>
                  <select
                    value={translationLang}
                    onChange={(e) => setTranslationLang(e.target.value as SupportedLanguage)}
                    className="border border-slate-300 rounded-lg px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="en">English (en)</option>
                    <option value="hi">Hindi (hi)</option>
                    <option value="mr">Marathi (mr)</option>
                    <option value="es">Spanish (es)</option>
                    <option value="ar">Arabic (ar)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {Object.keys(translationDraft.en)
                  .filter((key) => {
                    const q = translationSearch.trim().toLowerCase();
                    if (!q) return true;
                    const val = (translationDraft[translationLang]?.[key] || '').toLowerCase();
                    return key.toLowerCase().includes(q) || val.includes(q);
                  })
                  .map((key) => (
                    <div key={key}>
                      <label className="block font-mono text-slate-500 mb-1">{key}</label>
                      <input
                        value={translationDraft[translationLang]?.[key] || ''}
                        onChange={(e) =>
                          setTranslationDraft({
                            ...translationDraft,
                            [translationLang]: {
                              ...translationDraft[translationLang],
                              [key]: e.target.value,
                            },
                          })
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5"
                      />
                    </div>
                  ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  saveOperationalSetting('translations', translationDraft, role).then(() =>
                    notify('Translations updated across public & portal views.')
                  )
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg"
              >
                Save Translations
              </button>
            </div>
          )}

          {/* 13. REPORTS */}
          {activeTab === 'reports' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Administrative &amp; Financial Reports</h2>
                  <p className="text-xs text-slate-500">Export authorized order and card production metrics in CSV or PDF.</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleExportCsvReport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdfReport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Download PDF
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                <div className="border border-slate-200 rounded-lg p-4">
                  <span className="text-slate-500">Monthly Orders</span>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums">{orders.length}</p>
                </div>
                <div className="border border-slate-200 rounded-lg p-4">
                  <span className="text-slate-500">Approved Revenue</span>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums">INR {stats.totalRevenue}</p>
                </div>
                <div className="border border-slate-200 rounded-lg p-4">
                  <span className="text-slate-500">Cards Dispatched</span>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums">{stats.cardsDispatched}</p>
                </div>
                <div className="border border-slate-200 rounded-lg p-4">
                  <span className="text-slate-500">Cards Delivered</span>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums">{stats.cardsDelivered}</p>
                </div>
              </div>
            </div>
          )}

          {/* 14. SUPPORT */}
          {activeTab === 'support' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-slate-900">
                  Support &amp; Replacement Chats ({tickets.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                    <span className="w-2 h-2 rounded-full bg-blue-600" />
                    Active: {activeSupportTickets.length}
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Resolved / Closed: {tickets.length - activeSupportTickets.length}
                  </span>
                </div>
              </div>

              <SearchFilterBar
                searchValue={ticketSearch}
                onSearchChange={setTicketSearch}
                searchPlaceholder="Search subject, customer name/email, or message..."
                filters={[
                  {
                    id: 'tkt-status',
                    label: 'Status',
                    value: ticketStatusFilter,
                    onChange: setTicketStatusFilter,
                    options: [
                      { value: 'all', label: 'All Statuses' },
                      { value: 'open', label: 'Open' },
                      { value: 'in_progress', label: 'In Progress' },
                      { value: 'closed_all', label: 'Resolved & Closed' },
                    ],
                  },
                  {
                    id: 'tkt-type',
                    label: 'Request Type',
                    value: ticketTypeFilter,
                    onChange: setTicketTypeFilter,
                    options: [
                      { value: 'all', label: 'All Types' },
                      { value: 'replacement_card', label: 'Replacement Card' },
                      { value: 'profile_help', label: 'Medical Profile Help' },
                      { value: 'billing', label: 'Billing & Payment' },
                      { value: 'general', label: 'General Inquiry' },
                    ],
                  },
                ]}
                totalCount={tickets.length}
                filteredCount={filteredTickets.length}
                itemLabel="tickets"
              />

              {filteredTickets.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  {tickets.length === 0 ? 'No support tickets submitted.' : 'No matching support tickets found.'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {filteredTickets.map((tkt) => {
                    const ticketUser = users.find((u) => u.uid === tkt.userId);
                    const actorDisplayName =
                      userProfile?.displayName ||
                      firebaseUser?.displayName ||
                      (role === 'super_admin' ? 'Super Admin' : 'Admin');
                    const actorEmail = userProfile?.email || firebaseUser?.email || '';

                    return (
                      <SupportTicketThread
                        key={tkt.id}
                        ticket={tkt}
                        viewerRole="admin"
                        expanded={expandedTicketId === tkt.id}
                        onToggleExpand={() =>
                          setExpandedTicketId((prev) => (prev === tkt.id ? null : tkt.id))
                        }
                        customerName={ticketUser?.displayName || tkt.userName}
                        customerEmail={ticketUser?.email || tkt.userEmail}
                        replyDraft={ticketReplies[tkt.id] || ''}
                        onReplyDraftChange={(val) =>
                          setTicketReplies((prev) => ({ ...prev, [tkt.id]: val }))
                        }
                        busy={supportBusyId === tkt.id}
                        onSendReply={async () => {
                          const text = (ticketReplies[tkt.id] || '').trim();
                          if (!text) return;
                          setSupportBusyId(tkt.id);
                          try {
                            await replyToSupportTicket({
                              ticket: tkt,
                              text,
                              senderName: actorDisplayName,
                              senderEmail: actorEmail,
                              senderRole: role,
                            });
                            setTicketReplies((prev) => ({ ...prev, [tkt.id]: '' }));
                            notify('Reply sent to user.');
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Unable to send reply.');
                          } finally {
                            setSupportBusyId(null);
                          }
                        }}
                        onResolveAndClose={async (closingNote) => {
                          setSupportBusyId(tkt.id);
                          try {
                            await resolveAndCloseSupportTicket({
                              ticket: tkt,
                              actorRole: role,
                              actorName: actorDisplayName,
                              actorEmail: actorEmail,
                              closingNote,
                            });
                            setTicketReplies((prev) => ({ ...prev, [tkt.id]: '' }));
                            setExpandedTicketId((prev) => (prev === tkt.id ? null : prev));
                            notify('Ticket marked resolved and closed.');
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Unable to close ticket.');
                          } finally {
                            setSupportBusyId(null);
                          }
                        }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 15. ACTIVITY LOGS */}
          {activeTab === 'activity-logs' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-slate-500" />
                  Operational Activity Logs (Immutable)
                </h2>
                <span className="text-xs text-slate-500">{auditLogs.length} entries</span>
              </div>

              <SearchFilterBar
                searchValue={auditSearch}
                onSearchChange={setAuditSearch}
                searchPlaceholder="Search action, actor, resource ID, or detail..."
                filters={[
                  {
                    id: 'log-role',
                    label: 'Role',
                    value: auditRoleFilter,
                    onChange: setAuditRoleFilter,
                    options: [
                      { value: 'all', label: 'All Roles' },
                      { value: 'super_admin', label: 'Super Admin' },
                      { value: 'admin', label: 'Admin' },
                      { value: 'customer', label: 'Customer' },
                    ],
                  },
                  {
                    id: 'log-category',
                    label: 'Category',
                    value: auditCategoryFilter,
                    onChange: setAuditCategoryFilter,
                    options: [
                      { value: 'all', label: 'All Categories' },
                      ...auditCategories.map((c) => ({ value: c, label: c })),
                    ],
                  },
                ]}
                totalCount={auditLogs.length}
                filteredCount={filteredAuditLogs.length}
                itemLabel="entries"
              />

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Actor</th>
                      <th className="py-2 pr-3">Role</th>
                      <th className="py-2 pr-3">Resource</th>
                      <th className="py-2">Detail / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAuditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No matching activity logs found.
                        </td>
                      </tr>
                    ) : (
                      filteredAuditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 pr-3 font-mono font-semibold">{log.action}</td>
                          <td className="py-2.5 pr-3">{log.actorEmail || log.actorId}</td>
                          <td className="py-2.5 pr-3 font-mono">{log.actorRole}</td>
                          <td className="py-2.5 pr-3 font-mono">{log.resourceId}</td>
                          <td className="py-2.5 text-slate-600">
                            {log.updatedValue || log.reason || '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {/* Global Admin Modals: Edit Patient & Preview Unpaid/Active Card */}
          {editingPatient && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await upsertPatientProfile(
                    editingPatient,
                    false,
                    role,
                    'Admin medical record correction',
                    formPolicies.publicMandatoryFields
                  );
                  setEditingPatient(null);
                  notify('Patient record updated and logged.');
                }}
                className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Edit Patient: {editingPatient.fullName} ({editingPatient.cardSerial})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Account Owner: {getOwnerInfo(editingPatient.ownerId).name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPatient(null)}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Full Name</label>
                    <input
                      value={editingPatient.fullName}
                      onChange={(e) => setEditingPatient({ ...editingPatient, fullName: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Blood Group</label>
                    <input
                      value={editingPatient.bloodGroup}
                      onChange={(e) => setEditingPatient({ ...editingPatient, bloodGroup: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Date of Birth</label>
                    <input
                      type="date"
                      value={editingPatient.dateOfBirth || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, dateOfBirth: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Allergies</label>
                    <input
                      value={editingPatient.allergies || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, allergies: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Conditions</label>
                    <input
                      value={editingPatient.conditions || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, conditions: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Medications</label>
                    <input
                      value={editingPatient.medications || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, medications: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Doctor Name</label>
                    <input
                      value={editingPatient.doctorName || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, doctorName: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Hospital Name</label>
                    <input
                      value={editingPatient.hospitalName || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, hospitalName: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Address</label>
                    <input
                      value={editingPatient.address || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, address: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Aadhaar Number</label>
                    <input
                      value={editingPatient.aadhaarNumber || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, aadhaarNumber: e.target.value })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">PAN Number</label>
                    <input
                      value={editingPatient.panNumber || ''}
                      onChange={(e) => setEditingPatient({ ...editingPatient, panNumber: e.target.value.toUpperCase() })}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono uppercase"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={editingPatient.publicVisible}
                        onChange={(e) => setEditingPatient({ ...editingPatient, publicVisible: e.target.checked })}
                      />
                      Public Profile Visible
                    </label>
                  </div>
                </div>

                {/* Uploaded Identity Docs & Health Insurance Summary */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs border-t border-slate-100 pt-3">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                    <p className="font-semibold text-slate-800">Uploaded Aadhaar Card Document</p>
                    {editingPatient.aadhaarDoc ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-slate-600 truncate max-w-[180px]">
                          {editingPatient.aadhaarDoc.fileName}
                        </span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenIdentityDoc(editingPatient, 'aadhaar', 'inline')}
                            className="px-2 py-1 rounded bg-white border border-slate-300 hover:bg-slate-100 font-medium"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenIdentityDoc(editingPatient, 'aadhaar', 'attachment')}
                            className="px-2 py-1 rounded bg-white border border-slate-300 hover:bg-slate-100 font-medium"
                          >
                            Download
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-slate-500">No Aadhaar file uploaded</p>
                    )}
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                    <p className="font-semibold text-slate-800">Uploaded PAN Card Document</p>
                    {editingPatient.panDoc ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-slate-600 truncate max-w-[180px]">
                          {editingPatient.panDoc.fileName}
                        </span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenIdentityDoc(editingPatient, 'pan', 'inline')}
                            className="px-2 py-1 rounded bg-white border border-slate-300 hover:bg-slate-100 font-medium"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenIdentityDoc(editingPatient, 'pan', 'attachment')}
                            className="px-2 py-1 rounded bg-white border border-slate-300 hover:bg-slate-100 font-medium"
                          >
                            Download
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-slate-500">No PAN file uploaded</p>
                    )}
                  </div>
                </div>

                {editingPatient.hasHealthInsurance && (editingPatient.healthInsurances || []).length > 0 && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
                    <p className="font-semibold text-slate-800">
                      Health Insurance Policies ({editingPatient.healthInsurances?.length})
                    </p>
                    {(editingPatient.healthInsurances || []).map((pol) => (
                      <p key={pol.id} className="text-slate-700 font-mono">
                        {pol.insuranceCompany} · Policy: {pol.policyNumber}
                        {pol.memberId ? ` · Member: ${pol.memberId}` : ''} · Exp: {pol.expiryDate || '—'}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingPatient(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    Save Patient Changes (Audit Logged)
                  </button>
                </div>
              </form>
            </div>
          )}

          {previewModalPatient && (
            <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 no-print">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Admin Card Inspection: {previewModalPatient.fullName} ({previewModalPatient.cardSerial})
                    </h3>
                    <p className="text-xs text-slate-600">
                      Owner: {getOwnerInfo(previewModalPatient.ownerId).name} · Status: {previewModalPatient.cardStatus}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(!previewModalPatient.adminApprovedActive || previewModalPatient.cardStatus === 'pending_payment') && (
                      <button
                        type="button"
                        onClick={async () => {
                          await adminApprovePatientCardDirectly({
                            patient: previewModalPatient,
                            actorUid: firebaseUser!.uid,
                            actorRole: role,
                            reason: 'Approved directly during admin card preview',
                            publicMandatoryFields: formPolicies.publicMandatoryFields,
                          });
                          notify(`Activated card & public profile for ${previewModalPatient.fullName} without payment!`);
                          setPreviewModalPatient(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve Card Active (Without Payment)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const slug = previewModalPatient.publicSlug;
                        setPreviewModalPatient(null);
                        onNavigate(`/p/${slug}`);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Public Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewModalPatient(null)}
                      className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <CardArtworkStudio patient={previewModalPatient} mode="admin" isApproved />
              </div>
            </div>
          )}

          <TemplateArtworkCropModal
            isOpen={Boolean(cropModalState)}
            sideLabel={cropModalState?.side === 'back' ? 'Back' : 'Front'}
            initialImageUrl={cropModalState?.imageUrl || ''}
            onClose={() => setCropModalState(null)}
            onSave={(compressedDataUrl) => {
              if (cropModalState?.side === 'back') {
                setTplBackImageUrl(compressedDataUrl);
              } else {
                setTplFrontImageUrl(compressedDataUrl);
              }
              setCropModalState(null);
            }}
          />

          <CardTemplateEditorModal
            isOpen={Boolean(editingTemplate)}
            template={editingTemplate}
            samplePatient={selectedPatient}
            footerConfig={cardFooter}
            actorRole={role}
            onClose={() => setEditingTemplate(null)}
            onSaved={(updated) => {
              setEditingTemplate(null);
              notify(`Saved template design & layout for "${updated.name}".`);
            }}
          />
          </div>
        </main>
      </div>
    </div>
  );
}
