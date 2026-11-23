import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Crop,
  Eye,
  Layout,
  Lock,
  Move,
  Palette,
  RotateCcw,
  Save,
  Sliders,
  Type,
  X,
} from 'lucide-react';
import {
  CARD_VISIBILITY_FIELD_LABELS,
  DEFAULT_CARD_VISIBILITY_SETTINGS,
  DEFAULT_TEMPLATE_CUSTOM_TEXTS,
  type CardEditableElementKey,
  type CardEditPolicyConfig,
  type CardFooterConfig,
  type CardTemplate,
  type CardVisibilitySettings,
  type PatientCardCustomData,
  type PatientProfile,
  type TemplateFieldKey,
  type TemplateFieldOffsets,
  type UserRole,
} from '../types/lifora';
import { generateCardBackSvg, generateCardFrontSvg } from '../lib/cardGenerator';
import { updateCustomerPatientFields, upsertPatientProfile, writeAuditLog } from '../lib/firestoreApi';
import { CardPhotoEditorModal } from './CardPhotoEditorModal';

interface CustomerCardEditorModalProps {
  isOpen: boolean;
  patient: PatientProfile;
  template: CardTemplate;
  templates: CardTemplate[];
  cardFooter: CardFooterConfig;
  publicUrl: string;
  actorRole: UserRole;
  editPolicy: CardEditPolicyConfig;
  isAdminMode?: boolean;
  publicMandatoryFields?: {
    bloodGroup: boolean;
    allergies: boolean;
    emergencyContacts: boolean;
  };
  onClose: () => void;
  onSaved?: (msg?: string) => void;
}

const MOVABLE_FRONT_OPTIONS: { key: TemplateFieldKey; label: string }[] = [
  { key: 'frontPhoto', label: 'Card Photo' },
  { key: 'frontName', label: 'Full Name' },
  { key: 'frontBloodGroup', label: 'Blood Group' },
  { key: 'frontAllergy', label: 'Allergies Row' },
  { key: 'frontSerial', label: 'Serial & Organ Donor' },
  { key: 'frontEmergencyBar', label: 'Emergency Contact Bar' },
  { key: 'frontQrBlock', label: 'QR Code & Scan Badge' },
];

const MOVABLE_BACK_OPTIONS: { key: TemplateFieldKey; label: string }[] = [
  { key: 'backName', label: 'Cardholder Name Box' },
  { key: 'backBloodGroup', label: 'Blood Group Box' },
  { key: 'backOrganDonor', label: 'Organ Donor Box' },
  { key: 'backAllergies', label: 'Allergies & DOB Box' },
  { key: 'backConditions', label: 'Conditions & Meds Box' },
  { key: 'backEmergencyBar', label: 'Emergency Contact Strip' },
  { key: 'backClinical', label: 'Doctor / Hospital / Notes' },
];

export function CustomerCardEditorModal({
  isOpen,
  patient,
  template,
  templates,
  cardFooter,
  publicUrl,
  actorRole,
  editPolicy,
  isAdminMode = false,
  publicMandatoryFields,
  onClose,
  onSaved,
}: CustomerCardEditorModalProps) {
  const [activeTab, setActiveTab] = useState<'details' | 'visibility' | 'layout'>('details');
  const [previewSide, setPreviewSide] = useState<'both' | 'front' | 'back'>('both');
  const [customData, setCustomData] = useState<PatientCardCustomData>({});
  const [cardVisibility, setCardVisibility] = useState<CardVisibilitySettings>({
    ...DEFAULT_CARD_VISIBILITY_SETTINGS,
  });
  const [photoUrlDraft, setPhotoUrlDraft] = useState<string>('');
  const [templateIdDraft, setTemplateIdDraft] = useState<string>('');
  const [syncToMedicalProfile, setSyncToMedicalProfile] = useState<boolean>(false);
  const [selectedMoveKey, setSelectedMoveKey] = useState<TemplateFieldKey>('frontPhoto');
  const [nudgeStep, setNudgeStep] = useState<4 | 12>(4);
  const [frontSvg, setFrontSvg] = useState('');
  const [backSvg, setBackSvg] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPhotoModal, setShowPhotoModal] = useState(false);

  const canEdit = (key: CardEditableElementKey): boolean =>
    isAdminMode || Boolean(editPolicy.allowUserCardEditing && editPolicy.editableElements[key]);
  const profileCategory = patient.profileCategory || 'adult';
  const isPet = profileCategory === 'pet';
  const isHelmet = profileCategory === 'helmet';
  const isKid = profileCategory === 'kid';

  useEffect(() => {
    if (!isOpen) return;
    const baseCd = patient.cardCustomData || {};
    const p0 = patient.emergencyContacts?.[0];
    const p1 = patient.emergencyContacts?.[1];
    setCustomData({
      fullName: baseCd.fullName ?? patient.fullName ?? '',
      bloodGroup: baseCd.bloodGroup ?? patient.bloodGroup ?? 'O+',
      allergies: baseCd.allergies ?? patient.allergies ?? '',
      organDonor: baseCd.organDonor ?? Boolean(patient.organDonor),
      dateOfBirth: baseCd.dateOfBirth ?? patient.dateOfBirth ?? '',
      gender: baseCd.gender ?? patient.gender ?? '',
      conditions: baseCd.conditions ?? patient.conditions ?? '',
      medications: baseCd.medications ?? patient.medications ?? '',
      emergencyName: baseCd.emergencyName ?? p0?.name ?? '',
      emergencyRelation: baseCd.emergencyRelation ?? (p0?.relation === 'Emergency Contact' ? '' : p0?.relation ?? ''),
      emergencyPhone: baseCd.emergencyPhone ?? p0?.phone ?? '',
      secondaryEmergencyName: baseCd.secondaryEmergencyName ?? p1?.name ?? '',
      secondaryEmergencyPhone: baseCd.secondaryEmergencyPhone ?? p1?.phone ?? '',
      doctorName: baseCd.doctorName ?? patient.doctorName ?? '',
      doctorPhone: baseCd.doctorPhone ?? patient.doctorPhone ?? '',
      hospitalName: baseCd.hospitalName ?? patient.hospitalName ?? '',
      ambulanceNumber: baseCd.ambulanceNumber ?? patient.ambulanceNumber ?? '',
      medicalNotes: baseCd.medicalNotes ?? patient.medicalNotes ?? '',
      address: baseCd.address ?? patient.address ?? '',
      sashLine1: baseCd.sashLine1 ?? template.customTexts?.sashLine1 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine1,
      sashLine2: baseCd.sashLine2 ?? template.customTexts?.sashLine2 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine2,
      scanLine1: baseCd.scanLine1 ?? template.customTexts?.scanLine1 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine1,
      scanLine2: baseCd.scanLine2 ?? template.customTexts?.scanLine2 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine2,
      tapOrScanText: baseCd.tapOrScanText ?? template.customTexts?.tapOrScanText ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.tapOrScanText,
      backHeaderTitle: baseCd.backHeaderTitle ?? template.customTexts?.backHeaderTitle ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.backHeaderTitle,
      accentColor: baseCd.accentColor ?? template.accentColor ?? '#354BFF',
      secondaryColor: baseCd.secondaryColor ?? template.secondaryColor ?? '#11126B',
      fieldOffsets: { ...(baseCd.fieldOffsets || {}) },
    });
    setCardVisibility({
      ...DEFAULT_CARD_VISIBILITY_SETTINGS,
      ...(patient.cardVisibilitySettings || {}),
    });
    setPhotoUrlDraft(patient.photoUrl || '');
    setTemplateIdDraft(patient.templateId || template.id);
    setSyncToMedicalProfile(false);
    setErrorMsg(null);
    setSaving(false);
  }, [isOpen, patient, template]);

  const activeDraftTemplate = useMemo(
    () => templates.find((t) => t.id === templateIdDraft) || template,
    [templates, templateIdDraft, template]
  );

  const previewPatient = useMemo<PatientProfile>(
    () => ({
      ...patient,
      photoUrl: photoUrlDraft,
      templateId: templateIdDraft || patient.templateId,
      cardVisibilitySettings: cardVisibility,
      cardCustomData: customData,
    }),
    [patient, photoUrlDraft, templateIdDraft, cardVisibility, customData]
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    Promise.all([
      generateCardFrontSvg({
        patient: previewPatient,
        template: activeDraftTemplate,
        footer: cardFooter,
        publicUrl,
        watermarked: false,
      }),
      generateCardBackSvg({
        patient: previewPatient,
        template: activeDraftTemplate,
        footer: cardFooter,
        watermarked: false,
      }),
    ])
      .then(([fSvg, bSvg]) => {
        if (cancelled) return;
        setFrontSvg(fSvg);
        setBackSvg(bSvg);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [isOpen, previewPatient, activeDraftTemplate, cardFooter, publicUrl]);

  if (!isOpen) return null;

  const updateFieldOffset = (key: TemplateFieldKey, dxDelta: number, dyDelta: number) => {
    if (!canEdit('cardLayoutMove')) return;
    setCustomData((prev) => {
      const curr = prev.fieldOffsets?.[key] || { dx: 0, dy: 0 };
      const nextDx = Math.max(-180, Math.min(180, Number(curr.dx || 0) + dxDelta));
      const nextDy = Math.max(-160, Math.min(160, Number(curr.dy || 0) + dyDelta));
      const nextOffsets: TemplateFieldOffsets = { ...(prev.fieldOffsets || {}) };
      if (nextDx === 0 && nextDy === 0) {
        delete nextOffsets[key];
      } else {
        nextOffsets[key] = { dx: nextDx, dy: nextDy };
      }
      return { ...prev, fieldOffsets: nextOffsets };
    });
  };

  const resetFieldOffset = (key: TemplateFieldKey) => {
    if (!canEdit('cardLayoutMove')) return;
    setCustomData((prev) => {
      const nextOffsets: TemplateFieldOffsets = { ...(prev.fieldOffsets || {}) };
      delete nextOffsets[key];
      return { ...prev, fieldOffsets: nextOffsets };
    });
  };

  const handleResetCardTextToProfile = () => {
    const p0 = patient.emergencyContacts?.[0];
    const p1 = patient.emergencyContacts?.[1];
    setCustomData((prev) => ({
      ...prev,
      fullName: patient.fullName ?? '',
      bloodGroup: patient.bloodGroup ?? 'O+',
      allergies: patient.allergies ?? '',
      organDonor: Boolean(patient.organDonor),
      dateOfBirth: patient.dateOfBirth ?? '',
      gender: patient.gender ?? '',
      conditions: patient.conditions ?? '',
      medications: patient.medications ?? '',
      emergencyName: p0?.name ?? '',
      emergencyRelation: p0?.relation === 'Emergency Contact' ? '' : p0?.relation ?? '',
      emergencyPhone: p0?.phone ?? '',
      secondaryEmergencyName: p1?.name ?? '',
      secondaryEmergencyPhone: p1?.phone ?? '',
      doctorName: patient.doctorName ?? '',
      doctorPhone: patient.doctorPhone ?? '',
      hospitalName: patient.hospitalName ?? '',
      ambulanceNumber: patient.ambulanceNumber ?? '',
      medicalNotes: patient.medicalNotes ?? '',
      address: patient.address ?? '',
    }));
  };

  const buildCompactCardCustomData = (): PatientCardCustomData => {
    const p0 = patient.emergencyContacts?.[0];
    const p1 = patient.emergencyContacts?.[1];
    const compact: PatientCardCustomData = {};
    const checkStr = (
      val: string | undefined,
      baseline: string | undefined,
      key: keyof PatientCardCustomData
    ) => {
      const nextVal = val ?? '';
      const baseVal = baseline ?? '';
      if (nextVal !== baseVal) {
        (compact as Record<string, unknown>)[key] = nextVal;
      }
    };

    checkStr(customData.fullName, patient.fullName, 'fullName');
    checkStr(customData.bloodGroup, patient.bloodGroup, 'bloodGroup');
    checkStr(customData.allergies, patient.allergies, 'allergies');
    if ((customData.organDonor ?? false) !== Boolean(patient.organDonor)) {
      compact.organDonor = Boolean(customData.organDonor);
    }
    checkStr(customData.dateOfBirth, patient.dateOfBirth, 'dateOfBirth');
    checkStr(customData.gender, patient.gender, 'gender');
    checkStr(customData.conditions, patient.conditions, 'conditions');
    checkStr(customData.medications, patient.medications, 'medications');
    checkStr(customData.emergencyName, p0?.name, 'emergencyName');
    checkStr(
      customData.emergencyRelation,
      p0?.relation === 'Emergency Contact' ? '' : p0?.relation,
      'emergencyRelation'
    );
    checkStr(customData.emergencyPhone, p0?.phone, 'emergencyPhone');
    checkStr(customData.secondaryEmergencyName, p1?.name, 'secondaryEmergencyName');
    checkStr(customData.secondaryEmergencyPhone, p1?.phone, 'secondaryEmergencyPhone');
    checkStr(customData.doctorName, patient.doctorName, 'doctorName');
    checkStr(customData.doctorPhone, patient.doctorPhone, 'doctorPhone');
    checkStr(customData.hospitalName, patient.hospitalName, 'hospitalName');
    checkStr(customData.ambulanceNumber, patient.ambulanceNumber, 'ambulanceNumber');
    checkStr(customData.medicalNotes, patient.medicalNotes, 'medicalNotes');
    checkStr(customData.address, patient.address, 'address');

    const tplTexts = activeDraftTemplate.customTexts || {};
    checkStr(customData.sashLine1, tplTexts.sashLine1 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine1, 'sashLine1');
    checkStr(customData.sashLine2, tplTexts.sashLine2 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine2, 'sashLine2');
    checkStr(customData.scanLine1, tplTexts.scanLine1 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine1, 'scanLine1');
    checkStr(customData.scanLine2, tplTexts.scanLine2 ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine2, 'scanLine2');
    checkStr(customData.tapOrScanText, tplTexts.tapOrScanText ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.tapOrScanText, 'tapOrScanText');
    checkStr(customData.backHeaderTitle, tplTexts.backHeaderTitle ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.backHeaderTitle, 'backHeaderTitle');

    if (customData.accentColor && customData.accentColor !== (activeDraftTemplate.accentColor || '#354BFF')) {
      compact.accentColor = customData.accentColor;
    }
    if (customData.secondaryColor && customData.secondaryColor !== (activeDraftTemplate.secondaryColor || '#11126B')) {
      compact.secondaryColor = customData.secondaryColor;
    }
    if (customData.fieldOffsets && Object.keys(customData.fieldOffsets).length > 0) {
      compact.fieldOffsets = customData.fieldOffsets;
    }
    return compact;
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const compactCustomData = buildCompactCardCustomData();
      const updates: Partial<PatientProfile> = {
        photoUrl: canEdit('photo') ? photoUrlDraft : patient.photoUrl,
        templateId: canEdit('templateSelection') ? templateIdDraft : patient.templateId,
        cardVisibilitySettings: cardVisibility,
        cardCustomData: compactCustomData,
      };

      if (syncToMedicalProfile) {
        if (canEdit('fullName') && customData.fullName?.trim()) {
          updates.fullName = customData.fullName.trim();
        }
        if (canEdit('bloodGroup') && customData.bloodGroup?.trim()) {
          updates.bloodGroup = customData.bloodGroup.trim();
        }
        if (canEdit('allergies')) updates.allergies = customData.allergies ?? '';
        if (canEdit('organDonor')) updates.organDonor = Boolean(customData.organDonor);
        if (canEdit('dateOfBirthAndGender')) {
          updates.dateOfBirth = customData.dateOfBirth ?? '';
          updates.gender = customData.gender ?? '';
        }
        if (canEdit('conditions')) updates.conditions = customData.conditions ?? '';
        if (canEdit('medications')) updates.medications = customData.medications ?? '';
        if (canEdit('clinicalDetails')) {
          updates.doctorName = customData.doctorName ?? '';
          updates.doctorPhone = customData.doctorPhone ?? '';
          updates.hospitalName = customData.hospitalName ?? '';
          updates.ambulanceNumber = customData.ambulanceNumber ?? '';
        }
        if (canEdit('medicalNotesOrAddress')) {
          updates.medicalNotes = customData.medicalNotes ?? '';
          updates.address = customData.address ?? '';
        }
        const nextContacts = [...(patient.emergencyContacts || [])];
        if (canEdit('emergencyContact')) {
          nextContacts[0] = {
            name: customData.emergencyName || '',
            relation: customData.emergencyRelation || '',
            phone: customData.emergencyPhone || '',
          };
        }
        if (canEdit('secondaryEmergencyContact') && (customData.secondaryEmergencyName || customData.secondaryEmergencyPhone)) {
          nextContacts[1] = {
            name: customData.secondaryEmergencyName || '',
            relation: nextContacts[1]?.relation || 'Secondary',
            phone: customData.secondaryEmergencyPhone || '',
          };
        }
        updates.emergencyContacts = nextContacts.filter((c) => c.name?.trim() || c.phone?.trim());
      }

      if (isAdminMode) {
        await upsertPatientProfile(
          { ...patient, ...updates },
          false,
          actorRole,
          'Card design & card details updated from Studio',
          publicMandatoryFields
        );
      } else {
        await updateCustomerPatientFields(
          patient,
          updates,
          actorRole,
          publicMandatoryFields
        );
        await writeAuditLog({
          actorRole,
          action: 'CUSTOMER_UPDATED_CARD_CUSTOMIZATION',
          category: 'cardProduction',
          resourceId: patient.id,
          updatedValue: `Edited card elements (${Object.keys(compactCustomData).length} overrides)`,
        }).catch((auditErr) => {
          console.warn('Non-fatal audit log write skipped:', auditErr);
        });
      }
      onSaved?.('Card details, visibility, and layout saved.');
      onClose();
    } catch (err) {
      console.error('Failed to save card customization:', err);
      const raw = err instanceof Error ? err.message : '';
      setErrorMsg(raw && !raw.trim().startsWith('{') ? raw : 'Unable to save card edits. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const renderLockBadge = (key: CardEditableElementKey) => {
    if (canEdit(key)) return null;
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
        <Lock className="w-2.5 h-2.5" />
        Locked by Admin
      </span>
    );
  };

  const currentOffset = customData.fieldOffsets?.[selectedMoveKey] || { dx: 0, dy: 0 };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 no-print">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#354BFF]" />
              Edit Health ID Card Elements &amp; Layout
            </h3>
            <p className="text-xs text-slate-500">
              Customize what prints on your Front &amp; Back CR80 card. Changes update the live preview immediately.
              {!isAdminMode && ' Fields locked by Admin cannot be altered.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-60 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Card Changes'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70"
              aria-label="Close card editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: Live Card Preview + Editor Controls */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* Left: Live Preview Pane */}
          <div className="lg:col-span-6 p-5 bg-slate-50/70 border-b lg:border-b-0 lg:border-r border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Live Card Preview
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg text-xs">
                {(['both', 'front', 'back'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setPreviewSide(s)}
                    className={`px-2.5 py-1 rounded-md font-semibold capitalize ${
                      previewSide === s ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {s === 'both' ? 'Front & Back' : s}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {(previewSide === 'both' || previewSide === 'front') && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Front Side (85.60 × 53.98 mm)
                  </p>
                  <div
                    className="w-full aspect-[1011/638] overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-sm [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                    dangerouslySetInnerHTML={{ __html: frontSvg }}
                  />
                </div>
              )}
              {(previewSide === 'both' || previewSide === 'back') && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Back Side (85.60 × 53.98 mm)
                  </p>
                  <div
                    className="w-full aspect-[1011/638] overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-sm [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                    dangerouslySetInnerHTML={{ __html: backSvg }}
                  />
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {errorMsg}
              </div>
            )}
          </div>

          {/* Right: Tabs & Controls */}
          <div className="lg:col-span-6 p-5 flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
              <button
                type="button"
                onClick={() => setActiveTab('details')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  activeTab === 'details'
                    ? 'bg-[#11126B] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                Card Elements Text &amp; Photo
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('visibility')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  activeTab === 'visibility'
                    ? 'bg-[#11126B] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Details to Show on Card
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('layout')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ${
                  activeTab === 'layout'
                    ? 'bg-[#11126B] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Layout className="w-3.5 h-3.5" />
                Layout, Colors &amp; Template
              </button>
            </div>

            {activeTab === 'details' && (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50/60 border border-indigo-200/80 rounded-xl p-3">
                  <div className="flex items-center gap-2.5">
                    {photoUrlDraft ? (
                      <img
                        src={photoUrlDraft}
                        alt="Cardholder"
                        className="w-10 h-10 rounded-full object-cover border border-indigo-300"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-indigo-100 text-[#11126B] flex items-center justify-center font-bold">
                        {(customData.fullName || patient.fullName || 'LF').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <p className="font-semibold text-slate-900 flex items-center gap-2">
                        Card Photo
                        {renderLockBadge('photo')}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Upload or crop how your photo fits inside the card frame.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!canEdit('photo')}
                      onClick={() => setShowPhotoModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-45"
                    >
                      <Crop className="w-3.5 h-3.5" />
                      Edit / Crop Photo
                    </button>
                  </div>
                </div>

                {/* Front Elements */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                      Front &amp; Core Card Elements
                    </h4>
                    <button
                      type="button"
                      onClick={handleResetCardTextToProfile}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset Text to Medical Profile
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                        <span>{isPet ? 'Pet Name' : isKid ? 'Child Name' : isHelmet ? 'Rider / Owner Name' : 'Cardholder Name'}</span>
                        {renderLockBadge('fullName')}
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit('fullName')}
                        value={customData.fullName ?? ''}
                        onChange={(e) => setCustomData((p) => ({ ...p, fullName: e.target.value }))}
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>
                    {!isPet && (
                      <div>
                        <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                          <span>{isHelmet ? 'Blood Group (Optional)' : 'Blood Group'}</span>
                          {renderLockBadge('bloodGroup')}
                        </label>
                        <select
                          disabled={!canEdit('bloodGroup')}
                          value={customData.bloodGroup ?? (isHelmet ? '' : 'O+')}
                          onChange={(e) => setCustomData((p) => ({ ...p, bloodGroup: e.target.value }))}
                          className="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          {isHelmet && <option value="">Not specified</option>}
                          {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => (
                            <option key={bg} value={bg}>
                              {bg}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                        <span>Allergies Summary</span>
                        {renderLockBadge('allergies')}
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit('allergies')}
                        value={customData.allergies ?? ''}
                        placeholder="e.g. Penicillin, Dust"
                        onChange={(e) => setCustomData((p) => ({ ...p, allergies: e.target.value }))}
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>
                    {!isPet && !isHelmet && (
                      <div className="flex items-end pb-1">
                        <label className="flex items-center justify-between w-full border border-slate-200 rounded-lg px-3 py-2 cursor-pointer">
                          <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                            <input
                              type="checkbox"
                              disabled={!canEdit('organDonor')}
                              checked={Boolean(customData.organDonor)}
                              onChange={(e) =>
                                setCustomData((p) => ({ ...p, organDonor: e.target.checked }))
                              }
                              className="accent-[#354BFF]"
                            />
                            Organ Donor
                          </span>
                          {renderLockBadge('organDonor')}
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {/* Emergency Contacts */}
                <div className="border-t border-slate-100 pt-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                      Emergency Contacts on Card
                    </h4>
                    {renderLockBadge('emergencyContact')}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      disabled={!canEdit('emergencyContact')}
                      value={customData.emergencyName ?? ''}
                      placeholder="Primary Contact Name"
                      onChange={(e) => setCustomData((p) => ({ ...p, emergencyName: e.target.value }))}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('emergencyContact')}
                      value={customData.emergencyRelation ?? ''}
                      placeholder="Relation (e.g. Spouse)"
                      onChange={(e) =>
                        setCustomData((p) => ({ ...p, emergencyRelation: e.target.value }))
                      }
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('emergencyContact')}
                      value={customData.emergencyPhone ?? ''}
                      placeholder="Primary Phone"
                      onChange={(e) =>
                        setCustomData((p) => ({ ...p, emergencyPhone: e.target.value }))
                      }
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                    <input
                      type="text"
                      disabled={!canEdit('secondaryEmergencyContact')}
                      value={customData.secondaryEmergencyName ?? ''}
                      placeholder="Secondary Contact Name (Optional)"
                      onChange={(e) =>
                        setCustomData((p) => ({ ...p, secondaryEmergencyName: e.target.value }))
                      }
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        disabled={!canEdit('secondaryEmergencyContact')}
                        value={customData.secondaryEmergencyPhone ?? ''}
                        placeholder="Secondary Phone (Alt on Back)"
                        onChange={(e) =>
                          setCustomData((p) => ({ ...p, secondaryEmergencyPhone: e.target.value }))
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                      />
                      {renderLockBadge('secondaryEmergencyContact')}
                    </div>
                  </div>
                </div>

                {/* Back Elements */}
                <div className="border-t border-slate-100 pt-3 space-y-2.5">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                    {isPet ? 'Back Tag Care & Recovery Fields' : isHelmet ? 'Back Tag Safety & Rider Fields' : 'Back Card Medical Summary Fields'}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {!isHelmet && (
                      <>
                        <div>
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                            <span>{isPet ? 'Age / Date of Birth' : 'Date of Birth'}</span>
                            {renderLockBadge('dateOfBirthAndGender')}
                          </label>
                          <input
                            type={isPet ? 'text' : 'date'}
                            disabled={!canEdit('dateOfBirthAndGender')}
                            value={customData.dateOfBirth ?? ''}
                            onChange={(e) =>
                              setCustomData((p) => ({ ...p, dateOfBirth: e.target.value }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                            <span>Gender</span>
                            {renderLockBadge('dateOfBirthAndGender')}
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit('dateOfBirthAndGender')}
                            value={customData.gender ?? ''}
                            placeholder="Male / Female / Other"
                            onChange={(e) => setCustomData((p) => ({ ...p, gender: e.target.value }))}
                            className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                          />
                        </div>
                      </>
                    )}
                    <div>
                      <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                        <span>Medical Conditions</span>
                        {renderLockBadge('conditions')}
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit('conditions')}
                        value={customData.conditions ?? ''}
                        placeholder="e.g. Hypertension, Diabetes"
                        onChange={(e) =>
                          setCustomData((p) => ({ ...p, conditions: e.target.value }))
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                        <span>Current Medications</span>
                        {renderLockBadge('medications')}
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit('medications')}
                        value={customData.medications ?? ''}
                        placeholder="e.g. Metformin 500mg"
                        onChange={(e) =>
                          setCustomData((p) => ({ ...p, medications: e.target.value }))
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                      />
                    </div>
                    {!isPet && !isHelmet && (
                      <>
                        <div>
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                            <span>Primary Doctor</span>
                            {renderLockBadge('clinicalDetails')}
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit('clinicalDetails')}
                            value={customData.doctorName ?? ''}
                            placeholder="Dr. Name"
                            onChange={(e) =>
                              setCustomData((p) => ({ ...p, doctorName: e.target.value }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                            <span>Doctor Phone</span>
                            {renderLockBadge('clinicalDetails')}
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit('clinicalDetails')}
                            value={customData.doctorPhone ?? ''}
                            placeholder="Doctor Phone"
                            onChange={(e) =>
                              setCustomData((p) => ({ ...p, doctorPhone: e.target.value }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                            <span>Preferred Hospital</span>
                            {renderLockBadge('clinicalDetails')}
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit('clinicalDetails')}
                            value={customData.hospitalName ?? ''}
                            placeholder="Hospital Name"
                            onChange={(e) =>
                              setCustomData((p) => ({ ...p, hospitalName: e.target.value }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                            <span>Ambulance Number</span>
                            {renderLockBadge('clinicalDetails')}
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit('clinicalDetails')}
                            value={customData.ambulanceNumber ?? ''}
                            placeholder="108"
                            onChange={(e) =>
                              setCustomData((p) => ({ ...p, ambulanceNumber: e.target.value }))
                            }
                            className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                          />
                        </div>
                      </>
                    )}
                    <div>
                      <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                        <span>{isPet ? 'Care Notes' : isHelmet ? 'Emergency Notes' : 'Medical Notes'}</span>
                        {renderLockBadge('medicalNotesOrAddress')}
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit('medicalNotesOrAddress')}
                        value={customData.medicalNotes ?? ''}
                        placeholder="Responder note"
                        onChange={(e) =>
                          setCustomData((p) => ({ ...p, medicalNotes: e.target.value }))
                        }
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label className="flex items-center justify-between font-medium text-slate-700 mb-1">
                        <span>Address / City</span>
                        {renderLockBadge('medicalNotesOrAddress')}
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit('medicalNotesOrAddress')}
                        value={customData.address ?? ''}
                        placeholder="City / Address"
                        onChange={(e) => setCustomData((p) => ({ ...p, address: e.target.value }))}
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Card Badges & Header Labels */}
                <div className="border-t border-slate-100 pt-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                      Card Header, Sash &amp; Scan Badge Labels
                    </h4>
                    {renderLockBadge('cardHeaderAndBadges')}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      disabled={!canEdit('cardHeaderAndBadges')}
                      value={customData.sashLine1 ?? ''}
                      placeholder="Front Right Header Line 1"
                      onChange={(e) => setCustomData((p) => ({ ...p, sashLine1: e.target.value }))}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('cardHeaderAndBadges')}
                      value={customData.sashLine2 ?? ''}
                      placeholder="Front Right Header Line 2"
                      onChange={(e) => setCustomData((p) => ({ ...p, sashLine2: e.target.value }))}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('cardHeaderAndBadges')}
                      value={customData.scanLine1 ?? ''}
                      placeholder="QR Caption Line 1"
                      onChange={(e) => setCustomData((p) => ({ ...p, scanLine1: e.target.value }))}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('cardHeaderAndBadges')}
                      value={customData.scanLine2 ?? ''}
                      placeholder="QR Caption Line 2"
                      onChange={(e) => setCustomData((p) => ({ ...p, scanLine2: e.target.value }))}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('cardHeaderAndBadges')}
                      value={customData.tapOrScanText ?? ''}
                      placeholder="Tap or Scan Badge Text"
                      onChange={(e) =>
                        setCustomData((p) => ({ ...p, tapOrScanText: e.target.value }))
                      }
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                    <input
                      type="text"
                      disabled={!canEdit('cardHeaderAndBadges')}
                      value={customData.backHeaderTitle ?? ''}
                      placeholder="Back Header Title"
                      onChange={(e) =>
                        setCustomData((p) => ({ ...p, backHeaderTitle: e.target.value }))
                      }
                      className="border border-slate-300 rounded-lg px-3 py-1.5 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 pt-2 border-t border-slate-100 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToMedicalProfile}
                    onChange={(e) => setSyncToMedicalProfile(e.target.checked)}
                    className="accent-[#354BFF]"
                  />
                  <span>
                    Also update my Medical Profile &amp; Public Page with matching field changes
                  </span>
                </label>
              </div>
            )}

            {activeTab === 'visibility' && (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900">Details to Show on Card</h4>
                    <p className="text-[11px] text-slate-500">
                      Check the items you want printed on the Front and Back of your Health ID Card.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCardVisibility({ ...DEFAULT_CARD_VISIBILITY_SETTINGS })
                      }
                      className="px-2.5 py-1 rounded-md font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200"
                    >
                      Show All
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCardVisibility({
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
                        })
                      }
                      className="px-2.5 py-1 rounded-md font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200"
                    >
                      Essential Front Only
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {CARD_VISIBILITY_FIELD_LABELS.filter((item) => {
                    if ((isPet || isHelmet) && (item.key === 'showOrganDonor' || item.key === 'showDoctor' || item.key === 'showHospital' || item.key === 'showAmbulance')) {
                      return false;
                    }
                    if (isHelmet && (item.key === 'showDateOfBirth' || item.key === 'showGender')) {
                      return false;
                    }
                    return true;
                  }).map((item) => {
                    const labelText =
                      isPet && item.key === 'showBloodGroup'
                        ? 'Pet Type / Breed'
                        : isPet && item.key === 'showFullName'
                          ? 'Pet Name'
                          : isPet && item.key === 'showConditions'
                            ? 'Vaccinations & Conditions'
                            : item.label;
                    const checked = cardVisibility[item.key] !== false;
                    return (
                      <label
                        key={item.key}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer ${
                          checked
                            ? 'bg-indigo-50/40 border-[#354BFF]/40 text-slate-900 font-medium'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCardVisibility((prev) => ({
                                ...prev,
                                [item.key]: e.target.checked,
                              }))
                            }
                            className="accent-[#354BFF]"
                          />
                          {labelText}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{item.side}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'layout' && (
              <div className="space-y-4 text-xs">
                {/* Template Selector */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900">Card Design Template</h4>
                    {renderLockBadge('templateSelection')}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {templates
                      .filter((t) => isAdminMode || t.enabled !== false)
                      .map((tpl) => {
                        const selected = tpl.id === activeDraftTemplate.id;
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            disabled={!canEdit('templateSelection')}
                            onClick={() => setTemplateIdDraft(tpl.id)}
                            className={`flex items-center justify-between p-2.5 rounded-lg border text-left disabled:opacity-50 ${
                              selected
                                ? 'border-[#354BFF] bg-indigo-50/60 text-slate-900 font-semibold'
                                : 'border-slate-200 hover:border-slate-300 text-slate-700'
                            }`}
                          >
                            <span className="truncate pr-2">{tpl.name}</span>
                            {selected && <Check className="w-3.5 h-3.5 text-[#354BFF] shrink-0" />}
                          </button>
                        );
                      })}
                  </div>
                </div>

                {/* Colors */}
                <div className="border-t border-slate-100 pt-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-[#354BFF]" />
                      Card Theme Colors
                    </h4>
                    <div className="flex items-center gap-2">
                      {renderLockBadge('cardColors')}
                      {canEdit('cardColors') && (
                        <button
                          type="button"
                          onClick={() =>
                            setCustomData((p) => ({
                              ...p,
                              accentColor: activeDraftTemplate.accentColor || '#354BFF',
                              secondaryColor: activeDraftTemplate.secondaryColor || '#11126B',
                            }))
                          }
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-900"
                        >
                          Reset Colors
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex items-center justify-between p-2.5 border border-slate-200 rounded-lg">
                      <span className="font-medium text-slate-700">Accent Color</span>
                      <input
                        type="color"
                        disabled={!canEdit('cardColors')}
                        value={customData.accentColor || '#354BFF'}
                        onChange={(e) =>
                          setCustomData((p) => ({ ...p, accentColor: e.target.value }))
                        }
                        className="w-9 h-7 rounded border border-slate-300 cursor-pointer disabled:opacity-45"
                      />
                    </label>
                    <label className="flex items-center justify-between p-2.5 border border-slate-200 rounded-lg">
                      <span className="font-medium text-slate-700">Secondary / Navy</span>
                      <input
                        type="color"
                        disabled={!canEdit('cardColors')}
                        value={customData.secondaryColor || '#11126B'}
                        onChange={(e) =>
                          setCustomData((p) => ({ ...p, secondaryColor: e.target.value }))
                        }
                        className="w-9 h-7 rounded border border-slate-300 cursor-pointer disabled:opacity-45"
                      />
                    </label>
                  </div>
                </div>

                {/* Move Elements */}
                <div className="border-t border-slate-100 pt-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Move className="w-3.5 h-3.5 text-[#354BFF]" />
                      Reposition Card Elements
                    </h4>
                    <div className="flex items-center gap-2">
                      {renderLockBadge('cardLayoutMove')}
                      {canEdit('cardLayoutMove') && (
                        <button
                          type="button"
                          onClick={() => setCustomData((p) => ({ ...p, fieldOffsets: {} }))}
                          className="text-[11px] font-semibold text-slate-500 hover:text-slate-900"
                        >
                          Reset All Positions
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Front Elements</p>
                      <div className="space-y-1">
                        {MOVABLE_FRONT_OPTIONS.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            disabled={!canEdit('cardLayoutMove')}
                            onClick={() => {
                              setSelectedMoveKey(item.key);
                              setPreviewSide('front');
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md border text-left flex items-center justify-between disabled:opacity-50 ${
                              selectedMoveKey === item.key
                                ? 'border-[#354BFF] bg-indigo-50 text-[#11126B] font-semibold'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          >
                            <span>{item.label}</span>
                            {customData.fieldOffsets?.[item.key] && (
                              <span className="text-[10px] font-mono text-[#354BFF]">
                                {customData.fieldOffsets[item.key]!.dx},{customData.fieldOffsets[item.key]!.dy}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Back Elements</p>
                      <div className="space-y-1">
                        {MOVABLE_BACK_OPTIONS.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            disabled={!canEdit('cardLayoutMove')}
                            onClick={() => {
                              setSelectedMoveKey(item.key);
                              setPreviewSide('back');
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-md border text-left flex items-center justify-between disabled:opacity-50 ${
                              selectedMoveKey === item.key
                                ? 'border-[#354BFF] bg-indigo-50 text-[#11126B] font-semibold'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          >
                            <span>{item.label}</span>
                            {customData.fieldOffsets?.[item.key] && (
                              <span className="text-[10px] font-mono text-[#354BFF]">
                                {customData.fieldOffsets[item.key]!.dx},{customData.fieldOffsets[item.key]!.dy}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-800">
                        Nudge Selected Element{' '}
                        <span className="font-mono text-[#354BFF]">
                          ({currentOffset.dx}px, {currentOffset.dy}px)
                        </span>
                      </p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[11px] text-slate-500">Step:</span>
                        {([4, 12] as const).map((step) => (
                          <button
                            key={step}
                            type="button"
                            onClick={() => setNudgeStep(step)}
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              nudgeStep === step
                                ? 'bg-[#11126B] text-white'
                                : 'bg-white border border-slate-200 text-slate-600'
                            }`}
                          >
                            {step}px
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={!canEdit('cardLayoutMove')}
                          onClick={() => resetFieldOffset(selectedMoveKey)}
                          className="ml-2 text-[11px] font-semibold text-slate-600 hover:underline disabled:opacity-45"
                        >
                          Reset Item
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!canEdit('cardLayoutMove')}
                        onClick={() => updateFieldOffset(selectedMoveKey, -nudgeStep, 0)}
                        className="p-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-45"
                        title="Move Left"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit('cardLayoutMove')}
                        onClick={() => updateFieldOffset(selectedMoveKey, 0, -nudgeStep)}
                        className="p-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-45"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit('cardLayoutMove')}
                        onClick={() => updateFieldOffset(selectedMoveKey, 0, nudgeStep)}
                        className="p-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-45"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit('cardLayoutMove')}
                        onClick={() => updateFieldOffset(selectedMoveKey, nudgeStep, 0)}
                        className="p-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-45"
                        title="Move Right"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Print resolution: CR80 (85.60 × 53.98 mm · 1011 × 638 SVG).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-60 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Card Changes'}
            </button>
          </div>
        </div>
      </div>

      <CardPhotoEditorModal
        isOpen={showPhotoModal}
        initialPhotoUrl={photoUrlDraft}
        frameShape={
          activeDraftTemplate.backgroundStyle === 'clean_pearl' &&
          !activeDraftTemplate.frontImageUrl &&
          !activeDraftTemplate.backImageUrl &&
          !activeDraftTemplate.customTexts &&
          !activeDraftTemplate.fieldOffsets &&
          !activeDraftTemplate.layoutOptions
            ? 'rounded'
            : 'circle'
        }
        saving={false}
        onClose={() => setShowPhotoModal(false)}
        onSave={async (croppedDataUrl) => {
          setPhotoUrlDraft(croppedDataUrl);
          setShowPhotoModal(false);
        }}
      />
    </div>
  );
}
