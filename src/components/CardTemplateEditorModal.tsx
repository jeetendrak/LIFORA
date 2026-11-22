import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crop,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Lock,
  Move,
  Palette,
  RotateCcw,
  Save,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_TEMPLATE_CUSTOM_TEXTS,
  DEFAULT_TEMPLATE_LAYOUT_OPTIONS,
  DEFAULT_VISIBILITY_SETTINGS,
  type CardFooterConfig,
  type CardTemplate,
  type PatientProfile,
  type TemplateCustomTexts,
  type TemplateFieldKey,
  type TemplateFieldOffsets,
  type TemplateLayoutOptions,
  type UserRole,
} from '../types/lifora';
import { generateCardBackSvg, generateCardFrontSvg } from '../lib/cardGenerator';
import { saveCardTemplate } from '../lib/firestoreApi';
import { TemplateArtworkCropModal } from './TemplateArtworkCropModal';

interface CardTemplateEditorModalProps {
  isOpen: boolean;
  template: CardTemplate | null;
  samplePatient?: PatientProfile | null;
  footerConfig: CardFooterConfig;
  actorRole: UserRole;
  onClose: () => void;
  onSaved: (updated: CardTemplate) => void;
}

const SAMPLE_PREVIEW_PATIENT: PatientProfile = {
  id: 'pat_template_preview',
  ownerId: 'preview',
  publicSlug: 'LF-SAMPLE',
  cardSerial: 'LFR-2026-XXXXXX',
  fullName: 'Your Name',
  dateOfBirth: '1990-01-01',
  gender: 'Your Gender',
  bloodGroup: 'O+',
  allergies: 'Penicillin, Dust',
  conditions: 'Medical Conditions',
  medications: 'Your Medications',
  medicalNotes: 'Emergency responder instructions',
  organDonor: true,
  emergencyContacts: [
    { name: 'Emergency Contact', relation: 'Family', phone: '+91 XXXXXXXXXX' },
  ],
  doctorName: 'Your Physician',
  doctorPhone: '+91 XXXXXXXXXX',
  hospitalName: 'Primary Hospital',
  ambulanceNumber: '108',
  templateId: 'tpl_lifora_signature',
  cardStatus: 'pending_production',
  publicVisible: true,
  adminApprovedActive: true,
  visibilitySettings: DEFAULT_VISIBILITY_SETTINGS,
};

interface MovableFieldSpec {
  key: TemplateFieldKey;
  label: string;
  baseBox: { x: number; y: number; w: number; h: number };
}

const FRONT_MOVABLE_FIELDS: MovableFieldSpec[] = [
  { key: 'frontPhoto', label: 'Patient Photo (Read-only)', baseBox: { x: 54, y: 172, w: 168, h: 168 } },
  { key: 'frontName', label: 'Patient Name (Read-only)', baseBox: { x: 240, y: 152, w: 336, h: 60 } },
  { key: 'frontBloodGroup', label: 'Blood Group Value (Read-only)', baseBox: { x: 240, y: 218, w: 280, h: 42 } },
  { key: 'frontAllergy', label: 'Allergy Value (Read-only)', baseBox: { x: 240, y: 266, w: 380, h: 44 } },
  { key: 'frontSerial', label: 'Patient Serial & Donor (Read-only)', baseBox: { x: 240, y: 318, w: 375, h: 32 } },
  { key: 'frontEmergencyBar', label: 'Emergency Contact Bar (Read-only)', baseBox: { x: 42, y: 382, w: 584, h: 82 } },
  { key: 'frontQrBlock', label: 'QR Code & Scan Block (Read-only)', baseBox: { x: 696, y: 140, w: 240, h: 354 } },
];

const BACK_MOVABLE_FIELDS: MovableFieldSpec[] = [
  { key: 'backName', label: 'Cardholder Name Block (Read-only)', baseBox: { x: 42, y: 96, w: 554, h: 94 } },
  { key: 'backBloodGroup', label: 'Blood Group Block (Read-only)', baseBox: { x: 602, y: 96, w: 152, h: 94 } },
  { key: 'backOrganDonor', label: 'Organ Donor Block (Read-only)', baseBox: { x: 760, y: 96, w: 209, h: 94 } },
  { key: 'backAllergies', label: 'Critical Allergies & DOB Box (Read-only)', baseBox: { x: 42, y: 202, w: 452, h: 146 } },
  { key: 'backConditions', label: 'Conditions & Medications Box (Read-only)', baseBox: { x: 510, y: 202, w: 459, h: 146 } },
  { key: 'backEmergencyBar', label: 'Emergency Contact Strip (Read-only)', baseBox: { x: 42, y: 362, w: 927, h: 84 } },
  { key: 'backClinical', label: 'Physician / Hospital / Notes (Read-only)', baseBox: { x: 42, y: 454, w: 927, h: 96 } },
];

const FRONT_TEXT_FIELDS: { key: keyof TemplateCustomTexts; label: string; placeholder: string }[] = [
  { key: 'brandTitle', label: 'Header Brand Title', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTitle },
  { key: 'brandSup', label: 'Brand Superscript', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandSup },
  { key: 'brandTagline', label: 'Tagline Below Logo', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTagline },
  { key: 'sashLine1', label: 'Top-Right Sash Line 1', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine1 },
  { key: 'sashLine2', label: 'Top-Right Sash Line 2', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine2 },
  { key: 'bloodGroupLabel', label: 'Blood Group Prefix Label', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.bloodGroupLabel },
  { key: 'allergyLabel', label: 'Allergy Prefix Label', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.allergyLabel },
  { key: 'serialPrefix', label: 'Card ID Prefix', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.serialPrefix },
  { key: 'organDonorLabel', label: 'Organ Donor Tag Text', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.organDonorLabel },
  { key: 'emergencyLine1', label: 'Emergency Bar Line 1', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.emergencyLine1 },
  { key: 'emergencyLine2', label: 'Emergency Bar Line 2', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.emergencyLine2 },
  { key: 'scanLine1', label: 'QR Caption Line 1', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine1 },
  { key: 'scanLine2', label: 'QR Caption Line 2', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine2 },
  { key: 'tapOrScanText', label: 'NFC / Tap Badge Text', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.tapOrScanText },
  { key: 'footerPromptText', label: 'Front Footer Prompt', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.footerPromptText },
];

const BACK_TEXT_FIELDS: { key: keyof TemplateCustomTexts; label: string; placeholder: string }[] = [
  { key: 'backHeaderTitle', label: 'Back Header Title', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backHeaderTitle },
  { key: 'backNameLabel', label: 'Cardholder Name Heading', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backNameLabel },
  { key: 'backBloodLabel', label: 'Blood Group Heading', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backBloodLabel },
  { key: 'backOrganDonorLabel', label: 'Organ Donor Heading', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backOrganDonorLabel },
  { key: 'backAllergiesTitle', label: 'Allergies Section Title', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backAllergiesTitle },
  { key: 'backConditionsTitle', label: 'Conditions Section Title', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backConditionsTitle },
  { key: 'backMedsPrefix', label: 'Medications Prefix', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backMedsPrefix },
  { key: 'backEmergencyTitle', label: 'Emergency Contact Heading', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backEmergencyTitle },
  { key: 'backClinicalTitle', label: 'Physician / Hospital Heading', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backClinicalTitle },
  { key: 'backFooterRightText', label: 'Back Footer Right Prompt', placeholder: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backFooterRightText },
];

export function CardTemplateEditorModal({
  isOpen,
  template,
  samplePatient,
  footerConfig,
  actorRole,
  onClose,
  onSaved,
}: CardTemplateEditorModalProps) {
  const [draft, setDraft] = useState<CardTemplate | null>(null);
  const [activeSide, setActiveSide] = useState<'front' | 'back'>('front');
  const [controlTab, setControlTab] = useState<'texts' | 'artwork' | 'positions'>('texts');
  const [selectedFieldKey, setSelectedFieldKey] = useState<TemplateFieldKey>('frontPhoto');
  const [showGuides, setShowGuides] = useState(true);
  const [frontSvg, setFrontSvg] = useState('');
  const [backSvg, setBackSvg] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cropSide, setCropSide] = useState<'front' | 'back' | null>(null);
  const [cropInitialUrl, setCropInitialUrl] = useState('');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const frontFileRef = useRef<HTMLInputElement | null>(null);
  const backFileRef = useRef<HTMLInputElement | null>(null);
  const dragStateRef = useRef<{
    key: TemplateFieldKey;
    startClientX: number;
    startClientY: number;
    origDx: number;
    origDy: number;
  } | null>(null);

  useEffect(() => {
    if (!isOpen || !template) {
      setDraft(null);
      return;
    }
    const resolvedDefaultTagline =
      template.customTexts?.brandTagline !== undefined &&
      template.customTexts.brandTagline.trim() !== DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTagline
        ? template.customTexts.brandTagline
        : (footerConfig.logoTagline ?? template.customTexts?.brandTagline ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTagline);
    setDraft({
      ...template,
      backgroundStyle: 'signature_emergency',
      customTexts: {
        ...DEFAULT_TEMPLATE_CUSTOM_TEXTS,
        ...(template.customTexts || {}),
        brandTagline: resolvedDefaultTagline,
      },
      layoutOptions: { ...DEFAULT_TEMPLATE_LAYOUT_OPTIONS, ...(template.layoutOptions || {}) },
      fieldOffsets: { ...(template.fieldOffsets || {}) },
      showCaduceus: template.showCaduceus !== false,
      showHexPattern: template.showHexPattern !== false,
      showPlusPattern: template.showPlusPattern !== false,
    });
    setActiveSide('front');
    setSelectedFieldKey('frontPhoto');
    setShowGuides(true);
    setErrorMsg(null);
    setSaving(false);
  }, [isOpen, template, footerConfig.logoTagline]);

  const previewPatient = useMemo<PatientProfile>(() => {
    const base = samplePatient || SAMPLE_PREVIEW_PATIENT;
    return {
      ...base,
      templateId: draft?.id || base.templateId,
    };
  }, [samplePatient, draft?.id]);

  useEffect(() => {
    if (!isOpen || !draft) return;
    let cancelled = false;
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://lifora-care.in';
    const publicUrl = `${origin}/p/${previewPatient.publicSlug || 'LF-SAMPLE'}`;

    Promise.all([
      generateCardFrontSvg({
        patient: previewPatient,
        template: draft,
        footer: footerConfig,
        publicUrl,
        watermarked: false,
      }),
      generateCardBackSvg({
        patient: previewPatient,
        template: draft,
        footer: footerConfig,
        watermarked: false,
      }),
    ]).then(([fSvg, bSvg]) => {
      if (cancelled) return;
      setFrontSvg(fSvg);
      setBackSvg(bSvg);
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, draft, previewPatient, footerConfig]);

  if (!isOpen || !draft) return null;

  const activeMovableFields = activeSide === 'front' ? FRONT_MOVABLE_FIELDS : BACK_MOVABLE_FIELDS;
  const currentFieldOffsets: TemplateFieldOffsets = draft.fieldOffsets || {};
  const customTexts: Required<TemplateCustomTexts> = {
    ...DEFAULT_TEMPLATE_CUSTOM_TEXTS,
    ...(draft.customTexts || {}),
  };
  const layoutOptions: Required<TemplateLayoutOptions> = {
    ...DEFAULT_TEMPLATE_LAYOUT_OPTIONS,
    ...(draft.layoutOptions || {}),
  };

  const handleSideSwitch = (nextSide: 'front' | 'back') => {
    setActiveSide(nextSide);
    setSelectedFieldKey(nextSide === 'front' ? 'frontPhoto' : 'backName');
  };

  const updateCustomText = (key: keyof TemplateCustomTexts, value: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            customTexts: {
              ...(prev.customTexts || {}),
              [key]: value,
            },
          }
        : prev
    );
  };

  const updateLayoutOption = <K extends keyof TemplateLayoutOptions>(
    key: K,
    value: TemplateLayoutOptions[K]
  ) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            layoutOptions: {
              ...(prev.layoutOptions || {}),
              [key]: value,
            },
          }
        : prev
    );
  };

  const updateFieldOffset = (key: TemplateFieldKey, dx: number, dy: number) => {
    const clampedDx = Math.max(-500, Math.min(500, Math.round(dx)));
    const clampedDy = Math.max(-350, Math.min(350, Math.round(dy)));
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            fieldOffsets: {
              ...(prev.fieldOffsets || {}),
              [key]: { dx: clampedDx, dy: clampedDy },
            },
          }
        : prev
    );
  };

  const nudgeSelectedField = (deltaX: number, deltaY: number) => {
    const cur = currentFieldOffsets[selectedFieldKey] || { dx: 0, dy: 0 };
    updateFieldOffset(selectedFieldKey, cur.dx + deltaX, cur.dy + deltaY);
  };

  const handleFieldPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    key: TemplateFieldKey
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedFieldKey(key);
    const cur = currentFieldOffsets[key] || { dx: 0, dy: 0 };
    dragStateRef.current = {
      key,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origDx: cur.dx,
      origDy: cur.dy,
    };
  };

  const handleFieldPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scaleX = 1011 / rect.width;
    const scaleY = 638 / rect.height;
    const deltaSvgX = (e.clientX - dragStateRef.current.startClientX) * scaleX;
    const deltaSvgY = (e.clientY - dragStateRef.current.startClientY) * scaleY;
    updateFieldOffset(
      dragStateRef.current.key,
      dragStateRef.current.origDx + deltaSvgX,
      dragStateRef.current.origDy + deltaSvgY
    );
  };

  const handleFieldPointerUp = () => {
    dragStateRef.current = null;
  };

  const handleArtworkFilePick = (side: 'front' | 'back', file?: File) => {
    if (!file) return;
    const mime = (file.type || '').toLowerCase();
    const isImage = mime.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(file.name || '');
    if (!isImage) {
      setErrorMsg('Please select a PNG, JPG, WebP, or SVG image file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('Artwork file must be under 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCropSide(side);
      setCropInitialUrl(String(reader.result || ''));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveTemplate = async () => {
    const cleanName = draft.name.trim();
    if (!cleanName) {
      setErrorMsg('Template name cannot be empty.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const normalizedOffsets: TemplateFieldOffsets = {};
      Object.entries(draft.fieldOffsets || {}).forEach(([k, val]) => {
        if (val && (val.dx !== 0 || val.dy !== 0)) {
          normalizedOffsets[k as TemplateFieldKey] = {
            dx: Math.round(val.dx),
            dy: Math.round(val.dy),
          };
        }
      });

      const payload: CardTemplate = {
        ...draft,
        name: cleanName,
        backgroundStyle: 'signature_emergency',
        isCustomUpload: Boolean(draft.frontImageUrl || draft.backImageUrl || draft.isCustomUpload),
        fieldOffsets: normalizedOffsets,
      };
      await saveCardTemplate(payload, actorRole);
      onSaved(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save template changes.');
    } finally {
      setSaving(false);
    }
  };

  const selectedOffset = currentFieldOffsets[selectedFieldKey] || { dx: 0, dy: 0 };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/70 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Card Template Designer & Field Layout Editor"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-6xl max-h-[95vh] shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#354BFF]" />
              Card Template Designer: {draft.name || 'Untitled Template'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Edit all static template texts, artwork fit, and layout. Patient profile values are read-only and can be freely dragged to any position.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            aria-label="Close template designer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Workspace Split */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* LEFT STAGE: Live Interactive CR80 Card */}
          <div className="lg:col-span-7 bg-slate-100/80 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 sm:p-5 flex flex-col gap-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => handleSideSwitch('front')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    activeSide === 'front'
                      ? 'bg-[#11126B] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Front Side (85.60 × 53.98 mm)
                </button>
                <button
                  type="button"
                  onClick={() => handleSideSwitch('back')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    activeSide === 'back'
                      ? 'bg-[#11126B] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Back Side (85.60 × 53.98 mm)
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowGuides((s) => !s)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  showGuides
                    ? 'bg-indigo-50 text-[#11126B] border-indigo-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {showGuides ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {showGuides ? 'Hide Drag Boxes' : 'Show Drag Boxes'}
              </button>
            </div>

            {/* Interactive SVG + Overlay Stage */}
            <div
              ref={stageRef}
              style={{ aspectRatio: '1011 / 638' }}
              className="relative w-full rounded-[20px] overflow-hidden shadow-lg border border-slate-300 bg-white select-none"
            >
              <div
                className="w-full h-full [&>svg]:w-full [&>svg]:h-full [&>svg]:block pointer-events-none"
                dangerouslySetInnerHTML={{ __html: activeSide === 'front' ? frontSvg : backSvg }}
              />

              {showGuides && (
                <div className="absolute inset-0">
                  {activeMovableFields.map((field) => {
                    const off = currentFieldOffsets[field.key] || { dx: 0, dy: 0 };
                    const leftPct = ((field.baseBox.x + off.dx) / 1011) * 100;
                    const topPct = ((field.baseBox.y + off.dy) / 638) * 100;
                    const widthPct = (field.baseBox.w / 1011) * 100;
                    const heightPct = (field.baseBox.h / 638) * 100;
                    const isSelected = selectedFieldKey === field.key;
                    return (
                      <div
                        key={field.key}
                        onPointerDown={(e) => handleFieldPointerDown(e, field.key)}
                        onPointerMove={handleFieldPointerMove}
                        onPointerUp={handleFieldPointerUp}
                        onPointerCancel={handleFieldPointerUp}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        title={`${field.label} — Drag to reposition`}
                        className={`absolute rounded-md touch-none cursor-move transition-colors ${
                          isSelected
                            ? 'border-2 border-[#354BFF] bg-[#354BFF]/10 ring-2 ring-[#354BFF]/25 z-20'
                            : 'border border-dashed border-sky-500/75 hover:border-[#354BFF] hover:bg-sky-400/10 z-10'
                        }`}
                      >
                        {isSelected && (
                          <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-[#11126B] text-white text-[10px] font-semibold whitespace-nowrap pointer-events-none shadow">
                            {field.label.replace(' (Read-only)', '')} ({off.dx}, {off.dy})
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-600 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-[#354BFF] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-slate-800">
                  Patient Profile Entries Are Protected &amp; Movable Only
                </p>
                <p className="text-[11px] text-slate-500">
                  Previewing with <span className="font-semibold text-slate-700">{previewPatient.fullName}</span>. Patient data (photo, name, blood group, allergies, emergency contact, clinical summary) cannot be edited here, but you can drag any blue dashed box above to position it cleanly over your template artwork.
                </p>
              </div>
            </div>

            {errorMsg && (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {errorMsg}
              </p>
            )}
          </div>

          {/* RIGHT PANEL: 3 Control Tabs */}
          <div className="lg:col-span-5 flex flex-col max-h-[68vh] lg:max-h-[75vh]">
            <div className="px-4 pt-3 border-b border-slate-200 flex gap-1 bg-white sticky top-0 z-10">
              <button
                type="button"
                onClick={() => setControlTab('texts')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  controlTab === 'texts'
                    ? 'border-[#354BFF] text-[#11126B]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                Template Entries
              </button>
              <button
                type="button"
                onClick={() => setControlTab('artwork')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  controlTab === 'artwork'
                    ? 'border-[#354BFF] text-[#11126B]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Artwork &amp; Fit
              </button>
              <button
                type="button"
                onClick={() => setControlTab('positions')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  controlTab === 'positions'
                    ? 'border-[#354BFF] text-[#11126B]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Move className="w-3.5 h-3.5" />
                Move Patient Fields
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
              {/* TAB 1: STATIC TEMPLATE TEXT ENTRIES */}
              {controlTab === 'texts' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900">
                      {activeSide === 'front' ? 'Front Static Template Labels' : 'Back Static Template Labels'}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, customTexts: { ...DEFAULT_TEMPLATE_CUSTOM_TEXTS } }
                            : prev
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset All Texts
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Customize every static template heading, prefix, instruction, or badge label on the {activeSide} side.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(activeSide === 'front' ? FRONT_TEXT_FIELDS : BACK_TEXT_FIELDS).map((item) => (
                      <div key={item.key}>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {item.label}
                        </label>
                        <input
                          type="text"
                          value={customTexts[item.key] ?? ''}
                          placeholder={item.placeholder}
                          onChange={(e) => updateCustomText(item.key, e.target.value)}
                          className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-[#354BFF]"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 2: ARTWORK, AUTO-FIT, RESIZE, BACKDROP OPACITY & ELEMENTS */}
              {controlTab === 'artwork' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Template Name *
                      </label>
                      <input
                        type="text"
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Accent Color
                      </label>
                      <input
                        type="color"
                        value={draft.accentColor || '#354BFF'}
                        onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                        className="h-9 w-full rounded border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Secondary Color
                      </label>
                      <input
                        type="color"
                        value={draft.secondaryColor || '#11126B'}
                        onChange={(e) => setDraft({ ...draft, secondaryColor: e.target.value })}
                        className="h-9 w-full rounded border border-slate-300"
                      />
                    </div>
                    <div className="flex items-end">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 pb-2">
                        <input
                          type="checkbox"
                          checked={draft.enabled !== false}
                          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                        Enabled for Customers
                      </label>
                    </div>
                  </div>

                  {/* Front & Back Artwork Boxes */}
                  <div className="space-y-3 border-t border-slate-100 pt-3">
                    <input
                      ref={frontFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        handleArtworkFilePick('front', e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={backFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        handleArtworkFilePick('back', e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />

                    {/* Front Artwork Manager */}
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Front Image (Shown on Card Front Only)
                        </span>
                        {draft.frontImageUrl && (
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, frontImageUrl: undefined })}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700"
                          >
                            <Trash2 className="w-3 h-3" /> Remove
                          </button>
                        )}
                      </div>
                      {draft.frontImageUrl ? (
                        <div className="flex items-center gap-3">
                          <img
                            src={draft.frontImageUrl}
                            alt="Front artwork"
                            className="w-28 aspect-[1011/638] object-contain rounded-lg border border-slate-200 bg-white shrink-0"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setCropSide('front');
                                setCropInitialUrl(draft.frontImageUrl || '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                            >
                              <Crop className="w-3 h-3" />
                              Auto-Fit / Resize / Move
                            </button>
                            <button
                              type="button"
                              onClick={() => frontFileRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                            >
                              <Upload className="w-3 h-3" />
                              Replace
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => frontFileRef.current?.click()}
                          className="w-full py-2.5 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-xs font-semibold text-[#11126B] flex items-center justify-center gap-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Upload Front Card Artwork
                        </button>
                      )}
                      {draft.frontImageUrl && (
                        <div className="pt-1">
                          <div className="flex justify-between text-[11px] text-slate-600 mb-1">
                            <span>Front Readability Panel Opacity</span>
                            <span className="font-mono tabular-nums">{Math.round(layoutOptions.frontBackdropOpacity * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={0.95}
                            step={0.05}
                            value={layoutOptions.frontBackdropOpacity}
                            onChange={(e) => updateLayoutOption('frontBackdropOpacity', Number(e.target.value))}
                            className="w-full accent-[#354BFF]"
                          />
                        </div>
                      )}
                    </div>

                    {/* Back Artwork Manager */}
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Back Image (Shown on Card Back Only)
                        </span>
                        {draft.backImageUrl && (
                          <button
                            type="button"
                            onClick={() => setDraft({ ...draft, backImageUrl: undefined })}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700"
                          >
                            <Trash2 className="w-3 h-3" /> Remove
                          </button>
                        )}
                      </div>
                      {draft.backImageUrl ? (
                        <div className="flex items-center gap-3">
                          <img
                            src={draft.backImageUrl}
                            alt="Back artwork"
                            className="w-28 aspect-[1011/638] object-contain rounded-lg border border-slate-200 bg-white shrink-0"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setCropSide('back');
                                setCropInitialUrl(draft.backImageUrl || '');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                            >
                              <Crop className="w-3 h-3" />
                              Auto-Fit / Resize / Move
                            </button>
                            <button
                              type="button"
                              onClick={() => backFileRef.current?.click()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                            >
                              <Upload className="w-3 h-3" />
                              Replace
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => backFileRef.current?.click()}
                          className="w-full py-2.5 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-xs font-semibold text-[#11126B] flex items-center justify-center gap-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Upload Back Card Artwork
                        </button>
                      )}
                      {draft.backImageUrl && (
                        <div className="pt-1">
                          <div className="flex justify-between text-[11px] text-slate-600 mb-1">
                            <span>Back Info Boxes Opacity</span>
                            <span className="font-mono tabular-nums">{Math.round(layoutOptions.backBackdropOpacity * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={0.98}
                            step={0.04}
                            value={layoutOptions.backBackdropOpacity}
                            onChange={(e) => updateLayoutOption('backBackdropOpacity', Number(e.target.value))}
                            className="w-full accent-[#354BFF]"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Built-in Elements Toggles */}
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <p className="text-xs font-bold text-slate-800">Template Graphic Elements</p>
                    <p className="text-[11px] text-slate-500">
                      Turn off built-in headers or watermarks if your uploaded custom card design already includes them.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={layoutOptions.showBuiltInHeaderLogo}
                          onChange={(e) => updateLayoutOption('showBuiltInHeaderLogo', e.target.checked)}
                        />
                        Top-Left Brand Logo
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={layoutOptions.showTopRightSash}
                          onChange={(e) => updateLayoutOption('showTopRightSash', e.target.checked)}
                        />
                        Header Sash / Banner
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={layoutOptions.showFooterBar}
                          onChange={(e) => updateLayoutOption('showFooterBar', e.target.checked)}
                        />
                        Bottom Navy Footer Bar
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={layoutOptions.showEcgLine}
                          onChange={(e) => updateLayoutOption('showEcgLine', e.target.checked)}
                        />
                        ECG Heartbeat Line
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={draft.showCaduceus !== false}
                          onChange={(e) => setDraft({ ...draft, showCaduceus: e.target.checked })}
                        />
                        Caduceus Emblem
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={draft.showHexPattern !== false}
                          onChange={(e) => setDraft({ ...draft, showHexPattern: e.target.checked })}
                        />
                        Hex Mesh Pattern
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={draft.showPlusPattern !== false}
                          onChange={(e) => setDraft({ ...draft, showPlusPattern: e.target.checked })}
                        />
                        Plus Icon Pattern
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: MOVE PATIENT FIELDS */}
              {controlTab === 'positions' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900">
                      Movable {activeSide === 'front' ? 'Front' : 'Back'} Patient Fields
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => (prev ? { ...prev, fieldOffsets: {} } : prev))
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset All Positions
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Select any patient block below (or click/drag directly on the card preview) to fine-tune its coordinates. Values remain read-only.
                  </p>

                  <div className="space-y-1.5">
                    {activeMovableFields.map((field) => {
                      const off = currentFieldOffsets[field.key] || { dx: 0, dy: 0 };
                      const isSel = selectedFieldKey === field.key;
                      return (
                        <button
                          key={field.key}
                          type="button"
                          onClick={() => setSelectedFieldKey(field.key)}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left text-xs transition-colors ${
                            isSel
                              ? 'border-[#354BFF] bg-indigo-50/70 text-[#11126B] font-semibold'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span>{field.label}</span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            dx:{off.dx}, dy:{off.dy}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Fine Directional Nudge Controls */}
                  <div className="border-t border-slate-100 pt-3 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800">
                        Nudge Selected Field
                      </span>
                      <button
                        type="button"
                        onClick={() => updateFieldOffset(selectedFieldKey, 0, 0)}
                        className="text-[11px] font-semibold text-[#354BFF] hover:underline"
                      >
                        Reset Field to (0, 0)
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <div className="grid grid-cols-3 gap-1.5 w-36">
                        <div />
                        <button
                          type="button"
                          onClick={() => nudgeSelectedField(0, -10)}
                          className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center"
                          title="Move Up 10px"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <div />
                        <button
                          type="button"
                          onClick={() => nudgeSelectedField(-10, 0)}
                          className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center"
                          title="Move Left 10px"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateFieldOffset(selectedFieldKey, 0, 0)}
                          className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[10px] font-bold text-slate-700"
                          title="Center back to default"
                        >
                          0,0
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeSelectedField(10, 0)}
                          className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center"
                          title="Move Right 10px"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <div />
                        <button
                          type="button"
                          onClick={() => nudgeSelectedField(0, 10)}
                          className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center"
                          title="Move Down 10px"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <div />
                      </div>

                      <div className="flex-1 grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Offset X (dx)
                          </label>
                          <input
                            type="number"
                            value={selectedOffset.dx}
                            onChange={(e) =>
                              updateFieldOffset(
                                selectedFieldKey,
                                Number(e.target.value || 0),
                                selectedOffset.dy
                              )
                            }
                            className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Offset Y (dy)
                          </label>
                          <input
                            type="number"
                            value={selectedOffset.dy}
                            onChange={(e) =>
                              updateFieldOffset(
                                selectedFieldKey,
                                selectedOffset.dx,
                                Number(e.target.value || 0)
                              )
                            }
                            className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Changes apply immediately across Admin Card Studio, Customer Cards, and PDF Print Exports.
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveTemplate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving Template...' : 'Save Template Changes'}
            </button>
          </div>
        </div>
      </div>

      {/* Nested CR80 Artwork Auto-Fit / Resize / Move Modal */}
      <TemplateArtworkCropModal
        isOpen={Boolean(cropSide)}
        sideLabel={cropSide === 'back' ? 'Back' : 'Front'}
        initialImageUrl={cropInitialUrl}
        onClose={() => setCropSide(null)}
        onSave={(compressedDataUrl) => {
          setDraft((prev) => {
            if (!prev) return prev;
            if (cropSide === 'back') {
              return { ...prev, backImageUrl: compressedDataUrl, isCustomUpload: true };
            }
            return { ...prev, frontImageUrl: compressedDataUrl, isCustomUpload: true };
          });
          setCropSide(null);
        }}
      />
    </div>
  );
}
