import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Crop,
  ExternalLink,
  Eye,
  HeartPulse,
  LifeBuoy,
  Lock,
  LogOut,
  Plus,
  Power,
  Printer,
  QrCode,
  Send,
  Share2,
  Shield,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  createOrderAndCard,
  createSupportTicket,
  deleteCustomerAccountPermanently,
  deleteCustomerPendingOrder,
  deletePatientProfilePermanently,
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
  updateCustomerPatientFields,
  upsertPatientProfile,
} from '../lib/firestoreApi';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  DEFAULT_FORCED_VISIBILITY,
  DEFAULT_VISIBILITY_SETTINGS,
  VISIBILITY_FIELD_LABELS,
  formatPaymentMethodLabel,
  getTrialRemainingLabel,
  isPatientPlanActive,
  isPatientTrialExpired,
  isValidUpiId,
  type CardRecord,
  type EmergencyContact,
  type OrderRecord,
  type PatientProfile,
  type PatientVisibilitySettings,
  type SupportTicket,
} from '../types/lifora';
import { CardArtworkStudio } from './CardArtworkStudio';
import { CardPhotoEditorModal } from './CardPhotoEditorModal';
import { MedicalVaultPanel } from './MedicalVaultPanel';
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

export function CustomerDashboard({ onNavigate }: CustomerDashboardProps) {
  const { firebaseUser, userProfile, role, getIdToken, signOut } = useAuth();
  const { branding, products, formPolicies, paymentConfig } = useSettings();
  const [tab, setTab] = useState<CustomerTab>('overview');
  const [patients, setPatients] = useState<PatientProfile[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDeleteAccountBox, setShowDeleteAccountBox] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [profilePendingDelete, setProfilePendingDelete] = useState<PatientProfile | null>(null);
  const [showProfilePhotoEditor, setShowProfilePhotoEditor] = useState(false);
  const [rawUploadedPhotoUrl, setRawUploadedPhotoUrl] = useState<string>('');
  const profilePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const autoDisabledPatientsRef = useRef<Set<string>>(new Set());

  // Patient form state
  const [formState, setFormState] = useState({
    fullName: '',
    dateOfBirth: '',
    gender: 'Prefer not to say',
    bloodGroup: 'O+',
    photoUrl: '',
    allergies: '',
    conditions: '',
    medications: '',
    medicalNotes: '',
    organDonor: false,
    doctorName: '',
    doctorPhone: '',
    hospitalName: '',
    hospitalPhone: '',
    ambulanceNumber: '108',
    address: '',
    aadhaarNumber: '',
    panNumber: '',
    publicVisible: true,
    emergencyContacts: [{ name: '', relation: '', phone: '' }] as EmergencyContact[],
    visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS },
  });
  const [allergyItems, setAllergyItems] = useState<string[]>(['']);
  const [conditionItems, setConditionItems] = useState<string[]>(['']);
  const [medicationItems, setMedicationItems] = useState<string[]>(['']);

  // Order form state
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id || 'prod_nfc_pvc');
  const [paymentMethod, setPaymentMethod] = useState<'razorpay' | 'google_pay' | 'upi_id'>('razorpay');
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
    const list: Array<{ id: 'razorpay' | 'google_pay' | 'upi_id'; label: string; sub: string }> = [];
    if (paymentConfig.razorpayEnabled) {
      list.push({ id: 'razorpay', label: 'Razorpay', sub: 'Cards, UPI & NetBanking' });
    }
    if (paymentConfig.googlePayEnabled) {
      list.push({ id: 'google_pay', label: 'Google Pay', sub: 'Instant GPay UPI' });
    }
    if (paymentConfig.upiIdEnabled) {
      list.push({ id: 'upi_id', label: 'UPI ID', sub: 'Send collect request' });
    }
    return list;
  }, [paymentConfig.razorpayEnabled, paymentConfig.googlePayEnabled, paymentConfig.upiIdEnabled]);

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
  const approvedOrdersForPatient = activePatientOrders.filter((o) => o.status === 'approved');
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

  const selectedProduct =
    products.find((p) => p.id === selectedProductId) || products.find((p) => p.active) || products[0];
  const publicProfilePath = activePatient ? `/p/${activePatient.publicSlug}` : '';
  const publicProfileFullUrl =
    typeof window !== 'undefined' && activePatient
      ? `${window.location.origin}/p/${activePatient.publicSlug}`
      : publicProfilePath;

  useEffect(() => {
    if (!activePatient) return;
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
    setFormState({
      fullName: activePatient.fullName || '',
      dateOfBirth: activePatient.dateOfBirth || '',
      gender: activePatient.gender || 'Prefer not to say',
      bloodGroup: activePatient.bloodGroup || 'O+',
      photoUrl: activePatient.photoUrl || '',
      allergies: activePatient.allergies || '',
      conditions: activePatient.conditions || '',
      medications: activePatient.medications || '',
      medicalNotes: activePatient.medicalNotes || '',
      organDonor: Boolean(activePatient.organDonor),
      doctorName: activePatient.doctorName || '',
      doctorPhone: activePatient.doctorPhone || '',
      hospitalName: activePatient.hospitalName || '',
      hospitalPhone: activePatient.hospitalPhone || '',
      ambulanceNumber: activePatient.ambulanceNumber || '108',
      address: activePatient.address || '',
      aadhaarNumber: activePatient.aadhaarNumber || '',
      panNumber: activePatient.panNumber || '',
      publicVisible: activePatient.publicVisible !== false,
      emergencyContacts:
        activePatient.emergencyContacts && activePatient.emergencyContacts.length > 0
          ? activePatient.emergencyContacts.slice(0, 2).map((c) => ({
              ...c,
              relation: c.relation === 'Emergency Contact' ? '' : c.relation || '',
            }))
          : [{ name: '', relation: '', phone: '' }],
      visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS, ...(activePatient.visibilitySettings || {}) },
    });
    setRawUploadedPhotoUrl('');
    setAllergyItems(splitCsvEntries(activePatient.allergies));
    setConditionItems(splitCsvEntries(activePatient.conditions));
    setMedicationItems(splitCsvEntries(activePatient.medications));
  }, [activePatient?.id, activePatient?.publicVisible]);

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

  const handleCreateNewProfile = async () => {
    if (!firebaseUser) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const newId = makeId('pat');
      const created = await upsertPatientProfile(
        {
          id: newId,
          ownerId: firebaseUser.uid,
          publicSlug: makeSlug(),
          cardSerial: makeCardSerial(),
          fullName: userProfile?.displayName || 'New Patient',
          dateOfBirth: '',
          gender: 'Prefer not to say',
          bloodGroup: 'O+',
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
          aadhaarNumber: '',
          panNumber: '',
          publicVisible: true,
          cardStatus: 'pending_payment',
          templateId: 'tpl_clinical_emerald',
          visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS },
          adminForcedVisibility: { ...DEFAULT_FORCED_VISIBILITY },
        },
        true,
        role,
        undefined,
        formPolicies.publicMandatoryFields
      );
      setSelectedPatientId(created.id);
      setTab('profile');
      setStatusMsg('Created new patient profile. Complete medical details and submit a plan order.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const cleanContacts = formState.emergencyContacts
        .slice(0, 2)
        .filter((c) => c.name.trim() || c.phone.trim());
      const mergedAllergies = joinCsvEntries(allergyItems);
      const mergedConditions = joinCsvEntries(conditionItems);
      const mergedMedications = joinCsvEntries(medicationItems);
      const cleanAadhaar = formState.aadhaarNumber.replace(/[\s-]+/g, '').trim().slice(0, 20);
      const cleanPan = formState.panNumber.replace(/\s+/g, '').toUpperCase().trim().slice(0, 20);
      setFormState((s) => ({
        ...s,
        allergies: mergedAllergies,
        conditions: mergedConditions,
        medications: mergedMedications,
        aadhaarNumber: cleanAadhaar,
        panNumber: cleanPan,
      }));
      if (!activePatient) {
        const newId = makeId('pat');
        const created = await upsertPatientProfile(
          {
            id: newId,
            ownerId: firebaseUser.uid,
            publicSlug: makeSlug(),
            cardSerial: makeCardSerial(),
            ...formState,
            allergies: mergedAllergies,
            conditions: mergedConditions,
            medications: mergedMedications,
            aadhaarNumber: cleanAadhaar,
            panNumber: cleanPan,
            emergencyContacts: cleanContacts,
            cardStatus: 'pending_payment',
            templateId: 'tpl_clinical_emerald',
            adminForcedVisibility: { ...DEFAULT_FORCED_VISIBILITY },
          },
          true,
          role,
          undefined,
          formPolicies.publicMandatoryFields
        );
        setSelectedPatientId(created.id);
      } else {
        await updateCustomerPatientFields(
          activePatient,
          {
            ...formState,
            allergies: mergedAllergies,
            conditions: mergedConditions,
            medications: mergedMedications,
            aadhaarNumber: cleanAadhaar,
            panNumber: cleanPan,
            emergencyContacts: cleanContacts,
          },
          role,
          formPolicies.publicMandatoryFields
        );
      }
      setStatusMsg('Medical profile and visibility settings saved.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendUpiCollectRequest = () => {
    const product = products.find((p) => p.id === selectedProductId) || products[0];
    if (!product) return null;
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

  const handleRazorpayCheckout = async () => {
    if (!firebaseUser || !activePatient) return;
    const product = products.find((p) => p.id === selectedProductId) || products[0];
    if (!product) return;
    if (!paymentConfig.razorpayEnabled) {
      setStatusMsg('Razorpay checkout is currently disabled by the administrator.');
      return;
    }
    if (product.price <= 0) {
      setBusy(true);
      setStatusMsg(null);
      try {
        const orderId = makeId('ord');
        await createOrderAndCard({
          order: {
            id: orderId,
            userId: firebaseUser.uid,
            customerEmail: firebaseUser.email || '',
            customerName: userProfile?.displayName || firebaseUser.displayName || '',
            patientId: activePatient.id,
            productId: product.id,
            productName: product.name,
            amount: product.price,
            currency: product.currency,
            paymentMethod: 'razorpay',
            transactionRef: `FREE-${Date.now()}`,
            status: 'pending',
          },
          patient: activePatient,
          origin: window.location.origin,
        });
        setStatusMsg('Complimentary order submitted for administrator activation.');
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication token unavailable. Please sign in again.');
      const orderId = makeId('ord');
      const createResp = await fetch('/api/payments/razorpay/create-order', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: product.price,
          currency: product.currency,
          receipt: orderId,
          notes: {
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
        Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
      }).Razorpay;
      if (!loaded || !RazorpayCtor) {
        throw new Error('Could not load Razorpay Checkout script. Please check your network or enter Payment ID manually.');
      }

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
          try {
            let verifiedLabel = '';
            if (rzpRes.razorpay_order_id && rzpRes.razorpay_signature) {
              const verifyResp = await fetch('/api/payments/razorpay/verify', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify(rzpRes),
              });
              const verifyData = (await verifyResp.json().catch(() => ({}))) as {
                verified?: boolean;
                error?: string;
              };
              if (!verifyResp.ok && verifyData.error) {
                throw new Error(verifyData.error);
              }
              if (verifyData.verified) {
                verifiedLabel = ' (Signature Verified)';
              }
            }
            await createOrderAndCard({
              order: {
                id: orderId,
                userId: firebaseUser.uid,
                customerEmail: firebaseUser.email || '',
                customerName: userProfile?.displayName || firebaseUser.displayName || '',
                patientId: activePatient.id,
                productId: product.id,
                productName: product.name,
                amount: product.price,
                currency: product.currency,
                paymentMethod: 'razorpay',
                transactionRef: rzpRes.razorpay_payment_id,
                status: 'pending',
              },
              patient: activePatient,
              origin: window.location.origin,
            });
            setTransactionRef('');
            setStatusMsg(
              `Razorpay payment ${rzpRes.razorpay_payment_id}${verifiedLabel} recorded! Your order is queued for admin confirmation.`
            );
          } catch (err) {
            setStatusMsg(err instanceof Error ? err.message : 'Razorpay payment verification failed.');
          } finally {
            setBusy(false);
          }
        },
        modal: {
          ondismiss: () => {
            setBusy(false);
          },
        },
      });
      rzp.open();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Razorpay initialization failed.');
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
    const product = products.find((p) => p.id === selectedProductId) || products[0];
    if (!product) return;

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
        paymentMethod === 'razorpay' ? 'RZP' : paymentMethod === 'google_pay' ? 'GPAY' : 'UPI-REQ';
      await createOrderAndCard({
        order: {
          id: orderId,
          userId: firebaseUser.uid,
          customerEmail: firebaseUser.email || '',
          customerName: userProfile?.displayName || firebaseUser.displayName || '',
          patientId: activePatient.id,
          productId: product.id,
          productName: product.name,
          amount: product.price,
          currency: product.currency,
          paymentMethod,
          ...(paymentMethod === 'upi_id'
            ? { upiId: cleanUpiId, upiRequestStatus: 'requested' as const }
            : {}),
          transactionRef: transactionRef.trim() || collectRef || `${fallbackPrefix}-${Date.now()}`,
          status: 'pending',
        },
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
      <header className="bg-white border-b border-slate-200 px-6 py-2.5 no-print">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <img
              src={branding.logoUrl || '/assets/aistudio/lifora-logo_c905edd0.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-14 w-auto object-contain"
            />
          </div>

          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-600">
            {[
              { id: 'overview', label: 'Overview' },
              { id: 'profile', label: 'Medical Profile' },
              { id: 'vault', label: 'Medical Vault' },
              { id: 'preview', label: 'Card Preview', locked: !isCardUsable },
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
                    : item.locked
                      ? 'border-transparent text-slate-400 hover:text-slate-600'
                      : 'border-transparent hover:text-slate-900'
                }`}
                title={
                  item.locked
                    ? !hasActivePlan
                      ? 'Active plan required to unlock Card Preview'
                      : 'Card disabled by owner'
                    : undefined
                }
              >
                {item.locked && <Lock className="w-3.5 h-3.5" />}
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
                    {p.fullName} ({p.cardSerial})
                  </option>
                ))}
              </select>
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
            { id: 'preview', label: 'Card Preview', locked: !isCardUsable },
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
                  : item.locked
                    ? 'bg-slate-100 border border-slate-200 text-slate-400'
                    : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {item.locked && <Lock className="w-3 h-3" />}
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <UserCheck className="w-5 h-5 text-blue-700" />
                <p className="mt-3 text-xs text-slate-500">Account Access</p>
                <p className="mt-1 text-xl font-bold text-slate-900 capitalize">
                  {userProfile?.accessType || 'standard'} · {userProfile?.status || 'active'}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {trialRemainingLabel ? trialRemainingLabel : 'Role: Customer Portal'}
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
                      : `Plan Active · Public ID: ${publicProfilePath}`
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
                    onClick={() => setTab('orders')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {trialExpired ? 'Renew / Purchase Plan' : 'Choose Plan & Pay'}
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
                    Permanently delete your LIFORA account, all patient profiles, public emergency links, card records, orders, and uploaded medical vault files. This action cannot be undone.
                  </p>
                </div>
                {!showDeleteAccountBox && (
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
                )}
              </div>

              {showDeleteAccountBox && (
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
          <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Patient Medical &amp; Visibility Profile</h2>
                <p className="text-xs text-slate-500">
                  Update emergency medical details and manage optional public field visibility.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={formState.publicVisible}
                  onChange={(e) => setFormState((s) => ({ ...s, publicVisible: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                Enable Card &amp; Public Emergency Access (Uncheck to Disable Card)
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  required
                  type="text"
                  value={formState.fullName}
                  onChange={(e) => setFormState((s) => ({ ...s, fullName: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Date Of Birth {formPolicies.mandatoryFields.dateOfBirth ? '*' : ''}
                </label>
                <input
                  required={formPolicies.mandatoryFields.dateOfBirth}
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group *</label>
                <select
                  value={formState.bloodGroup}
                  onChange={(e) => setFormState((s) => ({ ...s, bloodGroup: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Allergies (+ Add multiple) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Allergies {formPolicies.mandatoryFields.allergies ? '*' : ''}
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
                        required={formPolicies.mandatoryFields.allergies && idx === 0}
                        type="text"
                        value={val}
                        onChange={(e) => {
                          const next = [...allergyItems];
                          next[idx] = e.target.value;
                          setAllergyItems(next);
                        }}
                        placeholder={idx === 0 ? 'Penicillin, Peanuts, Dust...' : `Additional allergy #${idx + 1}`}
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
                  <label className="block text-xs font-medium text-slate-700">Medical Conditions</label>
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
                        placeholder={idx === 0 ? 'Hypertension, Diabetes...' : `Additional condition #${idx + 1}`}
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
                  <label className="block text-xs font-medium text-slate-700">Current Medications</label>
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
              <div className="md:col-span-2 bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-900">
                      Patient Photograph (Auto-Fit by Default)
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
                        !activePatient?.templateId || activePatient?.templateId === 'tpl_lifora_signature'
                          ? 'rounded-full'
                          : 'rounded-xl'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-20 h-20 bg-white border-2 border-dashed border-slate-300 flex items-center justify-center text-[11px] font-semibold text-slate-400 shrink-0 ${
                        !activePatient?.templateId || activePatient?.templateId === 'tpl_lifora_signature'
                          ? 'rounded-full'
                          : 'rounded-xl'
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
                  frameShape={
                    !activePatient?.templateId || activePatient?.templateId === 'tpl_lifora_signature'
                      ? 'circle'
                      : 'rounded'
                  }
                  onClose={() => setShowProfilePhotoEditor(false)}
                  onSave={(croppedDataUrl) => {
                    setFormState((s) => ({ ...s, photoUrl: croppedDataUrl }));
                    setShowProfilePhotoEditor(false);
                    setStatusMsg('Photo adjusted! Click "Save Medical Profile" below to save your changes.');
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Residential Address</label>
                <input
                  type="text"
                  value={formState.address}
                  onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))}
                  placeholder="City, Street, PIN..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Clinical / Emergency Notes</label>
                <input
                  type="text"
                  value={formState.medicalNotes}
                  onChange={(e) => setFormState((s) => ({ ...s, medicalNotes: e.target.value }))}
                  placeholder="Pacemaker, special instructions for paramedics..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Primary Doctor Name</label>
                <input
                  type="text"
                  value={formState.doctorName}
                  onChange={(e) => setFormState((s) => ({ ...s, doctorName: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Doctor Phone</label>
                <input
                  type="text"
                  value={formState.doctorPhone}
                  onChange={(e) => setFormState((s) => ({ ...s, doctorPhone: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ambulance Number</label>
                <input
                  type="text"
                  value={formState.ambulanceNumber}
                  onChange={(e) => setFormState((s) => ({ ...s, ambulanceNumber: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Hospital</label>
                <input
                  type="text"
                  value={formState.hospitalName}
                  onChange={(e) => setFormState((s) => ({ ...s, hospitalName: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Hospital Phone</label>
                <input
                  type="text"
                  value={formState.hospitalPhone}
                  onChange={(e) => setFormState((s) => ({ ...s, hospitalPhone: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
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
            </div>

            {/* Emergency Contacts (Up to 2) */}
            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Emergency Contacts (Up to 2)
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

            {/* Government IDs (Optional, Opt-In Masked Public Display) */}
            <div className="border-t border-slate-100 pt-4">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-700" />
                  Government IDs (Optional)
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Both IDs are hidden from your Public Profile by default. If you choose to show them publicly, only the last 4 digits of Aadhaar and last 5 characters of PAN are visible; all preceding digits remain masked.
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

                  const panPolicy = forcedPolicies.showPan || 'auto';
                  const panLocked = panPolicy !== 'auto';
                  const panVisible =
                    panPolicy === 'force_on'
                      ? true
                      : panPolicy === 'force_off'
                        ? false
                        : formState.visibilitySettings.showPan === true;
                  const panPreview = maskPanNumber(formState.panNumber);

                  return (
                    <>
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Aadhaar Card Number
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
                            Show on Public Profile (only last 4 digits visible)
                            {aadhaarPolicy === 'force_off'
                              ? ' (Hidden by Policy)'
                              : aadhaarPolicy === 'force_on'
                                ? ' (Mandatory)'
                                : ''}
                          </span>
                        </label>
                        <p className="text-[11px] text-slate-600">
                          {aadhaarVisible ? (
                            aadhaarPreview ? (
                              <>
                                Public display:{' '}
                                <span className="font-mono font-semibold text-slate-900">
                                  {aadhaarPreview}
                                </span>
                              </>
                            ) : (
                              'Enter your Aadhaar number above to preview masked display (XXXX-XXXX-1234).'
                            )
                          ) : (
                            'Hidden from public profile (saved privately only).'
                          )}
                        </p>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            PAN Card Number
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
                            Show on Public Profile (only last 5 digits visible)
                            {panPolicy === 'force_off'
                              ? ' (Hidden by Policy)'
                              : panPolicy === 'force_on'
                                ? ' (Mandatory)'
                                : ''}
                          </span>
                        </label>
                        <p className="text-[11px] text-slate-600">
                          {panVisible ? (
                            panPreview ? (
                              <>
                                Public display:{' '}
                                <span className="font-mono font-semibold text-slate-900">
                                  {panPreview}
                                </span>
                              </>
                            ) : (
                              'Enter your PAN number above to preview masked display (XXXXX1234F).'
                            )
                          ) : (
                            'Hidden from public profile (saved privately only).'
                          )}
                        </p>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>

            {/* Public Field Visibility Controls (Mandatory Fields Locked, Government IDs Opt-In) */}
            <div className="border-t border-slate-100 pt-4">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Eye className="w-4 h-4 text-blue-700" />
                  Public Field Visibility Controls
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Choose which optional fields appear on your public emergency page. Mandatory identifiers stay locked ON, while Government IDs stay hidden unless enabled above.
                </p>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {(Object.keys(DEFAULT_VISIBILITY_SETTINGS) as (keyof PatientVisibilitySettings)[]).map((key) => {
                  const forced = forcedPolicies[key] || 'auto';
                  const isPolicyMandatory =
                    (key === 'showAllergies' && formPolicies.publicMandatoryFields.allergies) ||
                    (key === 'showEmergencyContacts' && formPolicies.publicMandatoryFields.emergencyContacts);
                  const isLocked = forced !== 'auto' || isPolicyMandatory;
                  const checked =
                    forced === 'force_on'
                      ? true
                      : forced === 'force_off'
                        ? false
                        : isPolicyMandatory
                          ? true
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
                      className={`flex items-center gap-2 text-xs p-2.5 rounded-lg border ${
                        isLocked ? 'bg-slate-100 border-slate-200 text-slate-500' : 'bg-white border-slate-200 text-slate-700 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={isLocked}
                        checked={checked}
                        onChange={(e) =>
                          setFormState((s) => ({
                            ...s,
                            visibilitySettings: { ...s.visibilitySettings, [key]: e.target.checked },
                          }))
                        }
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

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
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
                    : trialExpired
                      ? 'Your 3-day trial plan has expired. Card scan, download, and copy are disabled until a new plan is purchased or renewed.'
                      : isCardDisabledByUser
                        ? 'Card access is currently disabled by you. Re-enable your card to unlock QR scans, NFC taps, downloads, and link copying.'
                        : 'Card scan, download, and copy are disabled until an active plan is verified.'}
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
            ) : !hasActivePlan ? (
              <div className="bg-white border border-amber-200 rounded-xl p-8 text-center max-w-2xl mx-auto">
                <ShieldAlert className="w-10 h-10 text-amber-600 mx-auto" />
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  {trialExpired
                    ? `3-Day Trial Expired for ${activePatient.fullName}`
                    : `No Active Plan for ${activePatient.fullName}`}
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  {trialExpired
                    ? 'Your 3-day LIFORA trial has ended. Card scan, download, copy, and public profile link are now disabled.'
                    : 'Card scan, download, and copy are disabled for this patient profile because there is no active plan yet.'}
                  {activePatientOrders.some((o) => o.status === 'pending')
                    ? ' You have a pending payment waiting for administrator approval.'
                    : ' Purchase or renew a plan below to re-enable your card, downloads, copy tools, and public emergency link.'}
                </p>
                <button
                  type="button"
                  onClick={() => setTab('orders')}
                  className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                >
                  <CreditCard className="w-4 h-4" />
                  {trialExpired ? 'Renew / Purchase Plan' : 'Go to Plans & Payment'}
                </button>
              </div>
            ) : isCardDisabledByUser ? (
              <div className="bg-white border border-red-200 rounded-xl p-8 text-center max-w-2xl mx-auto">
                <Power className="w-10 h-10 text-red-600 mx-auto" />
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  Card Disabled by You
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  No medical information is accessible when this card is scanned or tapped via NFC. Card download, print, and public URL copying are also paused while disabled.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleToggleDisableCard(false)}
                  className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                >
                  <Power className="w-4 h-4" />
                  Re-enable Card Access
                </button>
              </div>
            ) : (
              <CardArtworkStudio patient={activePatient} mode="customer" isApproved={true} />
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
                    {approvedOrdersForPatient.length > 0 && (
                      <>
                        {' · '}Latest Approved Plan:{' '}
                        <span className="font-semibold text-emerald-700">
                          {approvedOrdersForPatient[0].productName} ({approvedOrdersForPatient[0].currency}{' '}
                          {approvedOrdersForPatient[0].amount})
                        </span>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {hasActivePlan ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {trialRemainingLabel ? '3-Day Trial Active' : 'Active Paid Plan'}
                    </span>
                  ) : trialExpired ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-50 text-red-700 border border-red-200">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      3-Day Trial Expired · Renew Plan
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Payment Required
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form onSubmit={handlePlaceOrder} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-base font-bold text-slate-900">Purchase LIFORA Health ID</h2>
                {!activePatient ? (
                  <p className="text-xs text-amber-700">Create a patient profile first before placing a card order.</p>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Select Plan / Product</label>
                      <select
                        value={selectedProductId}
                        onChange={(e) => setSelectedProductId(e.target.value)}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      >
                        {products
                          .filter((p) => p.active)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} — {p.currency} {p.price}
                            </option>
                          ))}
                      </select>
                    </div>

                    {selectedProduct && (
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{selectedProduct.name}</span>
                          <span className="font-mono font-bold text-[#11126B]">
                            {selectedProduct.currency} {selectedProduct.price}
                          </span>
                        </div>
                        {selectedProduct.description && (
                          <p className="text-slate-600">{selectedProduct.description}</p>
                        )}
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
                            enabledPaymentMethods.length === 3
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
                            paymentMethod === 'razorpay' && paymentConfig.razorpayKeyId && (selectedProduct?.price ?? 0) > 0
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
                    if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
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
                              { value: 'approved', label: 'Approved' },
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
                              <th className="py-2 pr-3">Product / Plan</th>
                              <th className="py-2 pr-3">Amount</th>
                              <th className="py-2 pr-3">Method</th>
                              <th className="py-2 pr-3">Reference</th>
                              <th className="py-2 pr-3">Status</th>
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
                                const canDelete = o.status === 'pending' || o.status === 'rejected';
                                const isConfirming = confirmDeleteOrderId === o.id;
                                const patName =
                                  patients.find((p) => p.id === o.patientId)?.fullName || '';
                                return (
                                  <tr key={o.id}>
                                    <td className="py-2.5 pr-3">
                                      <p className="font-medium text-slate-900">{o.productName}</p>
                                      {showAllPatientOrders && patName && (
                                        <p className="text-[11px] text-slate-500">{patName}</p>
                                      )}
                                    </td>
                                    <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">
                                      {o.currency} {o.amount}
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
                                          o.status === 'approved'
                                            ? 'text-emerald-700'
                                            : o.status === 'rejected'
                                              ? 'text-red-700'
                                              : 'text-amber-700'
                                        }
                                      >
                                        {o.status}
                                      </span>
                                    </td>
                                    <td className="py-2.5 text-right whitespace-nowrap">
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
                                            title="Delete pending order / cart item"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                            Delete
                                          </button>
                                        )
                                      ) : (
                                        <span className="text-[11px] text-slate-400">Locked</span>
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
      </main>
    </div>
  );
}
