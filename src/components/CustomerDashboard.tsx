import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  HeartPulse,
  LifeBuoy,
  Lock,
  LogOut,
  Plus,
  Printer,
  QrCode,
  Share2,
  Shield,
  ShieldAlert,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  createOrderAndCard,
  createSupportTicket,
  deleteCustomerPendingOrder,
  makeCardSerial,
  makeId,
  makeSlug,
  updateCustomerPatientFields,
  upsertPatientProfile,
} from '../lib/firestoreApi';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  DEFAULT_FORCED_VISIBILITY,
  DEFAULT_VISIBILITY_SETTINGS,
  VISIBILITY_FIELD_LABELS,
  type CardRecord,
  type EmergencyContact,
  type OrderRecord,
  type PatientProfile,
  type PatientVisibilitySettings,
  type SupportTicket,
} from '../types/lifora';
import { CardArtworkStudio } from './CardArtworkStudio';
import { MedicalVaultPanel } from './MedicalVaultPanel';

interface CustomerDashboardProps {
  onNavigate: (path: string) => void;
}

type CustomerTab = 'overview' | 'profile' | 'vault' | 'preview' | 'orders' | 'support';

export function CustomerDashboard({ onNavigate }: CustomerDashboardProps) {
  const { firebaseUser, userProfile, role, signOut } = useAuth();
  const { branding, products, formPolicies } = useSettings();
  const [tab, setTab] = useState<CustomerTab>('overview');
  const [patients, setPatients] = useState<PatientProfile[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    publicVisible: true,
    emergencyContacts: [{ name: '', relation: 'Spouse', phone: '' }] as EmergencyContact[],
    visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS },
  });

  // Order form state
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id || 'prod_nfc_pvc');
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'offline_upi' | 'bank_transfer'>('offline_upi');
  const [transactionRef, setTransactionRef] = useState('');
  const [showAllPatientOrders, setShowAllPatientOrders] = useState(false);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<'url' | 'whatsapp' | null>(null);

  // Support ticket state
  const [ticketType, setTicketType] = useState<SupportTicket['type']>('replacement_card');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');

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
  const isPatientPaid = Boolean(
    activePatient &&
      (activePatient.cardStatus !== 'pending_payment' || approvedOrdersForPatient.length > 0)
  );
  const selectedProduct =
    products.find((p) => p.id === selectedProductId) || products.find((p) => p.active) || products[0];
  const publicProfilePath = activePatient ? `/p/${activePatient.publicSlug}` : '';
  const publicProfileFullUrl =
    typeof window !== 'undefined' && activePatient
      ? `${window.location.origin}/p/${activePatient.publicSlug}`
      : publicProfilePath;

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
      publicVisible: activePatient.publicVisible !== false,
      emergencyContacts:
        activePatient.emergencyContacts && activePatient.emergencyContacts.length > 0
          ? activePatient.emergencyContacts
          : [{ name: '', relation: 'Family', phone: '' }],
      visibilitySettings: { ...DEFAULT_VISIBILITY_SETTINGS, ...(activePatient.visibilitySettings || {}) },
    });
  }, [activePatient?.id]);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 320;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, size, size);
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          setFormState((prev) => ({ ...prev, photoUrl: canvas.toDataURL('image/jpeg', 0.85) }));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleCopyOverviewLink = async (kind: 'url' | 'whatsapp') => {
    if (!activePatient || !isPatientPaid) return;
    const text =
      kind === 'url'
        ? publicProfileFullUrl
        : `Emergency Medical Profile for ${activePatient.fullName} (LIFORA ID: ${activePatient.cardSerial}): ${publicProfileFullUrl}`;
    await navigator.clipboard.writeText(text);
    setCopiedLink(kind);
    setTimeout(() => setCopiedLink(null), 1800);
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
          emergencyContacts: [{ name: '', relation: 'Emergency Contact', phone: '' }],
          doctorName: '',
          doctorPhone: '',
          hospitalName: '',
          hospitalPhone: '',
          ambulanceNumber: '108',
          address: '',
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
      const cleanContacts = formState.emergencyContacts.filter((c) => c.name.trim() || c.phone.trim());
      if (!activePatient) {
        const newId = makeId('pat');
        const created = await upsertPatientProfile(
          {
            id: newId,
            ownerId: firebaseUser.uid,
            publicSlug: makeSlug(),
            cardSerial: makeCardSerial(),
            ...formState,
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

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !activePatient) return;
    const product = products.find((p) => p.id === selectedProductId) || products[0];
    if (!product) return;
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
          paymentMethod,
          transactionRef: transactionRef.trim() || `TXN-${Date.now()}`,
          status: 'pending',
        },
        patient: activePatient,
        origin: window.location.origin,
      });
      setTransactionRef('');
      setStatusMsg('Order submitted! Payment verification is pending administrator approval.');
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
      await createSupportTicket({
        id: makeId('tkt'),
        userId: firebaseUser.uid,
        patientId: activePatient?.id || '',
        type: ticketType,
        subject: ticketSubject.trim(),
        message: ticketMessage.trim(),
        status: 'open',
      });
      setTicketSubject('');
      setTicketMessage('');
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
    if (activePatient && isPatientPaid) {
      onNavigate(`/p/${activePatient.publicSlug}`);
      return;
    }
    setStatusMsg('No active plan for this patient profile yet. Complete payment to activate your Public Profile link.');
    setTab('orders');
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
              { id: 'preview', label: 'Card Preview', locked: !isPatientPaid },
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
                title={item.locked ? 'Payment required to unlock Card Preview' : undefined}
              >
                {item.locked && <Lock className="w-3.5 h-3.5" />}
                {item.label}
              </button>
            ))}

            <button
              type="button"
              onClick={handleMenuPublicProfile}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                activePatient && isPatientPaid
                  ? 'border-transparent text-[#354BFF] hover:text-[#11126B] font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-600'
              }`}
              title={
                activePatient && isPatientPaid
                  ? `Open ${publicProfilePath}`
                  : 'Complete payment to activate your public profile link'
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

        {statusMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-4 py-3 rounded-xl no-print">
            {statusMsg}
          </div>
        )}

        {/* Mobile Tab Selector */}
        <div className="flex md:hidden gap-1 overflow-x-auto pb-1 no-print">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'profile', label: 'Medical Profile' },
            { id: 'vault', label: 'Medical Vault' },
            { id: 'preview', label: 'Card Preview', locked: !isPatientPaid },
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
            </button>
          ))}
          <button
            type="button"
            onClick={handleMenuPublicProfile}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
              activePatient && isPatientPaid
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
                <p className="mt-2 text-xs text-slate-500">Role: Customer Portal</p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <HeartPulse className="w-5 h-5 text-red-600" />
                <p className="mt-3 text-xs text-slate-500">Patient Profiles</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">{patients.length}</p>
                <p className="mt-2 text-xs text-slate-500">
                  Active Card Status: {activePatient?.cardStatus || 'Not set up'}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <CreditCard className="w-5 h-5 text-emerald-700" />
                <p className="mt-3 text-xs text-slate-500">Orders &amp; Cards (Selected Patient)</p>
                <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                  {activePatientOrders.length} Orders · {activePatientCards.length} Cards
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {activePatient && isPatientPaid
                    ? `Plan Active · Public ID: ${publicProfilePath}`
                    : 'No active plan — complete payment to activate'}
                </p>
              </div>
            </div>

            {/* Dedicated Public Profile Link Card on Overview */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#354BFF]">
                  Public Emergency Profile Link
                </p>
                {activePatient && isPatientPaid ? (
                  <>
                    <p className="text-sm font-semibold text-slate-900">
                      {activePatient.fullName} ({activePatient.cardSerial})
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
                ) : activePatient ? (
                  <p className="text-sm text-slate-600">
                    No active plan for <span className="font-semibold text-slate-900">{activePatient.fullName}</span>. Complete plan payment to activate your public emergency link and watermark-free card preview.
                  </p>
                ) : (
                  <p className="text-sm text-slate-600">
                    Create a patient profile and complete payment to generate your public emergency link.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {activePatient && isPatientPaid ? (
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
                  </>
                ) : activePatient ? (
                  <button
                    type="button"
                    onClick={() => setTab('orders')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    Choose Plan &amp; Pay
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
                Enable Public Emergency Access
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
                  Date of Birth {formPolicies.mandatoryFields.dateOfBirth ? '*' : ''}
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Allergies {formPolicies.mandatoryFields.allergies ? '*' : ''}
                </label>
                <input
                  required={formPolicies.mandatoryFields.allergies}
                  type="text"
                  value={formState.allergies}
                  onChange={(e) => setFormState((s) => ({ ...s, allergies: e.target.value }))}
                  placeholder="Penicillin, Peanuts, Latex..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Medical Conditions</label>
                <input
                  type="text"
                  value={formState.conditions}
                  onChange={(e) => setFormState((s) => ({ ...s, conditions: e.target.value }))}
                  placeholder="Type 2 Diabetes, Hypertension..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Current Medications</label>
                <input
                  type="text"
                  value={formState.medications}
                  onChange={(e) => setFormState((s) => ({ ...s, medications: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Patient Photograph (Auto-Fit Square)</label>
                <div className="flex items-center gap-3">
                  {formState.photoUrl ? (
                    <img
                      src={formState.photoUrl}
                      alt="Patient preview"
                      className="w-16 h-16 rounded-xl object-cover object-center border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-semibold text-slate-400 shrink-0">
                      No Photo
                    </div>
                  )}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700 file:font-semibold"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        Automatically centered &amp; cropped to fit card &amp; public profile.
                      </span>
                      {formState.photoUrl && (
                        <button
                          type="button"
                          onClick={() => setFormState((s) => ({ ...s, photoUrl: '' }))}
                          className="text-[11px] font-semibold text-red-600 hover:underline shrink-0"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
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

            {/* Emergency Contact */}
            <div className="border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">Emergency Contact</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  type="text"
                  placeholder="Contact Name"
                  value={formState.emergencyContacts[0]?.name || ''}
                  onChange={(e) => {
                    const next = [...formState.emergencyContacts];
                    next[0] = { ...(next[0] || { relation: 'Family', phone: '' }), name: e.target.value };
                    setFormState((s) => ({ ...s, emergencyContacts: next }));
                  }}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Relationship"
                  value={formState.emergencyContacts[0]?.relation || ''}
                  onChange={(e) => {
                    const next = [...formState.emergencyContacts];
                    next[0] = { ...(next[0] || { name: '', phone: '' }), relation: e.target.value };
                    setFormState((s) => ({ ...s, emergencyContacts: next }));
                  }}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Phone Number"
                  value={formState.emergencyContacts[0]?.phone || ''}
                  onChange={(e) => {
                    const next = [...formState.emergencyContacts];
                    next[0] = { ...(next[0] || { name: '', relation: 'Family' }), phone: e.target.value };
                    setFormState((s) => ({ ...s, emergencyContacts: next }));
                  }}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            {/* Public Field Visibility Controls (Default ON, Mandatory Fields Locked) */}
            <div className="border-t border-slate-100 pt-4">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Eye className="w-4 h-4 text-blue-700" />
                  Public Field Visibility Controls
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  All user details are shown on your public page by default. Mandatory identifiers (Full Name, Card Serial, Blood Group, and policy-required fields) stay locked ON; toggle any optional field below.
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
                  {activePatient && isPatientPaid
                    ? 'Watermark-free card preview, print, download, and public URL sharing unlocked for your paid plan.'
                    : 'Card preview unlocks automatically once payment for the selected patient profile is verified.'}
                </p>
              </div>
              {activePatient && isPatientPaid && (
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
            ) : !isPatientPaid ? (
              <div className="bg-white border border-amber-200 rounded-xl p-8 text-center max-w-2xl mx-auto">
                <ShieldAlert className="w-10 h-10 text-amber-600 mx-auto" />
                <h3 className="mt-4 text-lg font-bold text-slate-900">
                  No Active Plan for {activePatient.fullName}
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  Card Preview is disabled for this patient profile because payment has not been completed or approved yet.
                  {activePatientOrders.some((o) => o.status === 'pending')
                    ? ' You have a pending payment waiting for administrator approval.'
                    : ' Select a plan and complete payment to unlock your watermark-free Card & QR Preview.'}
                </p>
                <button
                  type="button"
                  onClick={() => setTab('orders')}
                  className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                >
                  <CreditCard className="w-4 h-4" />
                  Go to Plans &amp; Payment
                </button>
              </div>
            ) : (
              <CardArtworkStudio patient={activePatient} mode="customer" isApproved={isPatientPaid} />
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
                    Payment Details for Selected Patient
                  </p>
                  <h2 className="mt-1 text-base font-bold text-slate-900">
                    {activePatient.fullName} · <span className="font-mono text-sm">{activePatient.cardSerial}</span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Card Status: <span className="font-mono font-semibold">{activePatient.cardStatus}</span>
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
                  {isPatientPaid ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Active Paid Plan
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

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
                      <select
                        value={paymentMethod}
                        onChange={(e) =>
                          setPaymentMethod(e.target.value as 'online' | 'offline_upi' | 'bank_transfer')
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                      >
                        <option value="offline_upi">Offline UPI Verification</option>
                        <option value="bank_transfer">Bank Transfer (NEFT / IMPS)</option>
                        <option value="online">Online Gateway Checkout</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Transaction Reference / UTR
                      </label>
                      <input
                        type="text"
                        value={transactionRef}
                        onChange={(e) => setTransactionRef(e.target.value)}
                        placeholder="UTR or Payment Reference"
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                    >
                      {busy ? 'Submitting Order...' : 'Submit Payment Order'}
                    </button>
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
                  const displayedOrders =
                    showAllPatientOrders || !activePatient ? orders : activePatientOrders;
                  if (displayedOrders.length === 0) {
                    return (
                      <p className="text-sm text-slate-500">
                        No payment orders recorded for {activePatient?.fullName || 'your account'} yet.
                      </p>
                    );
                  }
                  return (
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
                          {displayedOrders.map((o) => {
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
                                <td className="py-2.5 pr-3">{o.paymentMethod}</td>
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
                          })}
                        </tbody>
                      </table>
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

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4 flex items-center gap-2">
                <Shield className="w-4 h-4 text-slate-500" />
                Your Support &amp; Replacement History
              </h2>
              {tickets.length === 0 ? (
                <p className="text-sm text-slate-500">No support requests opened.</p>
              ) : (
                <div className="space-y-3">
                  {tickets.map((t) => (
                    <div key={t.id} className="border border-slate-200 rounded-lg p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900">{t.subject}</p>
                        <span className="text-xs font-mono text-slate-600 capitalize">{t.status}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{t.message}</p>
                      {t.adminNotes && (
                        <p className="mt-2 text-xs text-blue-800 bg-blue-50 p-2 rounded">
                          Admin Note: {t.adminNotes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
