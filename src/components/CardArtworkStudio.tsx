import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Crop,
  Download,
  Edit3,
  FileJson,
  FileText,
  Lock,
  Printer,
  QrCode,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  CR80_CARD_SPEC,
  generateCardBackSvg,
  generateCardFrontSvg,
  generateExactCr80CardPdf,
  generatePrintReadyCardPdf,
  generateQrDataUrl,
  generateQrSvgString,
  generateSideBySidePngBlob,
  svgToPngBlob,
  toExactCr80Svg,
  toSideBySideCr80Svg,
  triggerFileDownload,
} from '../lib/cardGenerator';
import { updateCustomerPatientFields, upsertPatientProfile, writeAuditLog } from '../lib/firestoreApi';
import {
  DEFAULT_CARD_EDIT_POLICY,
  getDefaultTemplateIdForCategory,
  getProfileCategoryLabel,
  type CardTemplate,
  type PatientProfile,
} from '../types/lifora';
import { CardPhotoEditorModal } from './CardPhotoEditorModal';
import { CustomerCardEditorModal } from './CustomerCardEditorModal';

interface CardArtworkStudioProps {
  patient: PatientProfile;
  mode: 'customer' | 'admin';
  isApproved?: boolean;
  disabledReason?: string;
  templateOverride?: CardTemplate;
  onApprovalSent?: (patient: PatientProfile) => void;
}

export function CardArtworkStudio({
  patient,
  mode,
  isApproved,
  disabledReason,
  templateOverride,
  onApprovalSent,
}: CardArtworkStudioProps) {
  const { role, getIdToken, hasPermission } = useAuth();
  const { cardFooter, templates, formPolicies } = useSettings();
  const [side, setSide] = useState<'both' | 'front' | 'back'>('both');
  const [frontSvg, setFrontSvg] = useState('');
  const [backSvg, setBackSvg] = useState('');
  const [qrSvg, setQrSvg] = useState('');
  const [templatePreviews, setTemplatePreviews] = useState<
    Record<string, { frontSvg: string; backSvg: string }>
  >({});
  const [selectingTemplateId, setSelectingTemplateId] = useState<string | null>(null);
  const [approvingCard, setApprovingCard] = useState(false);
  const [copiedFlag, setCopiedFlag] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [showPhotoEditor, setShowPhotoEditor] = useState(false);
  const [showCardEditor, setShowCardEditor] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(event.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDownloadMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [downloadMenuOpen]);

  const isCustomerMode = mode === 'customer';
  const isPaymentApproved =
    isApproved !== undefined
      ? Boolean(isApproved)
      : patient.cardStatus !== 'pending_payment' || patient.adminApprovedActive === true;
  const watermarked = isCustomerMode && !isPaymentApproved;
  const canExportAndShare = !isCustomerMode || isPaymentApproved;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://lifora-care.in';
  const publicUrl = `${origin}/p/${patient.publicSlug}`;
  const nfcUrl = `${origin}/nfc/${patient.cardSerial}`;
  const whatsappShareText = `Emergency Medical Profile for ${patient.fullName} (LIFORA ID: ${patient.cardSerial}): ${publicUrl}`;
  const whatsappShareHref = `https://wa.me/?text=${encodeURIComponent(whatsappShareText)}`;

  const cardEditPolicy = React.useMemo(
    () => ({
      allowUserCardEditing: formPolicies.cardEditPolicy?.allowUserCardEditing !== false,
      editableElements: {
        ...DEFAULT_CARD_EDIT_POLICY.editableElements,
        ...(formPolicies.cardEditPolicy?.editableElements || {}),
      },
    }),
    [formPolicies.cardEditPolicy]
  );
  const canEditCardDetails = !isCustomerMode || cardEditPolicy.allowUserCardEditing;
  const canEditCardPhoto =
    !isCustomerMode ||
    (cardEditPolicy.allowUserCardEditing && cardEditPolicy.editableElements.photo);
  const canSwitchCardTemplate =
    !isCustomerMode ||
    (cardEditPolicy.allowUserCardEditing && cardEditPolicy.editableElements.templateSelection);

  const disabledTemplateCount = React.useMemo(
    () => templates.filter((t) => t.enabled === false).length,
    [templates]
  );

  const patientCategory = patient.profileCategory || 'adult';
  const defaultTemplateIdForCat = getDefaultTemplateIdForCategory(patientCategory);

  const orderedTemplates = React.useMemo(() => {
    const enabledPool = isCustomerMode ? templates.filter((t) => t.enabled !== false) : templates;
    const categoryMatched = enabledPool.filter((t) => {
      if (!t.profileCategory || t.profileCategory === 'all') {
        if (patientCategory === 'adult') return true;
        return !['tpl_lifora_pet', 'tpl_lifora_helmet', 'tpl_lifora_kids'].includes(t.id);
      }
      return t.profileCategory === patientCategory;
    });
    const effectivePool =
      categoryMatched.length > 0
        ? categoryMatched
        : enabledPool.length > 0
          ? enabledPool
          : templates.slice(0, 1);

    const priorityOrder = [defaultTemplateIdForCat, 'tpl_lifora_signature'];
    return [...effectivePool].sort((a, b) => {
      const idxA = priorityOrder.indexOf(a.id);
      const idxB = priorityOrder.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [templates, isCustomerMode, patientCategory, defaultTemplateIdForCat]);

  const activeTemplate =
    templateOverride ||
    orderedTemplates.find((t) => t.id === patient.templateId) ||
    orderedTemplates.find((t) => t.id === defaultTemplateIdForCat) ||
    orderedTemplates.find((t) => t.isDefault) ||
    orderedTemplates[0];

  useEffect(() => {
    if (canExportAndShare) return;
    const blockNotice =
      'Copy, screenshots, right-click, print, and downloads are locked until payment is verified or an admin approves your card.';
    const onCopyOrCut = (e: ClipboardEvent) => {
      e.preventDefault();
      setFeedback(blockNotice);
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      setFeedback(blockNotice);
    };
    const onDragStart = (e: DragEvent) => {
      e.preventDefault();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (e.key === 'PrintScreen') {
        e.preventDefault();
        navigator.clipboard?.writeText('').catch(() => null);
        setFeedback(blockNotice);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ['c', 's', 'p', 'u', 'a', 'x'].includes(key)) {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        if (!isEditable || key === 'p' || key === 's' || key === 'u') {
          e.preventDefault();
          setFeedback(blockNotice);
        }
      }
    };
    document.addEventListener('copy', onCopyOrCut);
    document.addEventListener('cut', onCopyOrCut);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('dragstart', onDragStart);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('copy', onCopyOrCut);
      document.removeEventListener('cut', onCopyOrCut);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [canExportAndShare]);

  useEffect(() => {
    let active = true;
    const render = async () => {
      const [fSvg, bSvg, qSvg] = await Promise.all([
        generateCardFrontSvg({
          patient,
          template: activeTemplate,
          footer: cardFooter,
          publicUrl,
          watermarked,
        }),
        generateCardBackSvg({
          patient,
          template: activeTemplate,
          footer: cardFooter,
          watermarked,
        }),
        generateQrSvgString(publicUrl, '#11126B', watermarked),
      ]);
      if (active) {
        setFrontSvg(fSvg);
        setBackSvg(bSvg);
        setQrSvg(qSvg);
      }
    };
    render();
    return () => {
      active = false;
    };
  }, [patient, activeTemplate, cardFooter, publicUrl, watermarked]);

  useEffect(() => {
    let active = true;
    const renderGallery = async () => {
      const entries = await Promise.all(
        orderedTemplates.map(async (tpl) => {
          const [fSvg, bSvg] = await Promise.all([
            generateCardFrontSvg({
              patient,
              template: tpl,
              footer: cardFooter,
              publicUrl,
              watermarked,
            }),
            generateCardBackSvg({
              patient,
              template: tpl,
              footer: cardFooter,
              watermarked,
            }),
          ]);
          return [tpl.id, { frontSvg: fSvg, backSvg: bSvg }] as const;
        })
      );
      if (active) {
        setTemplatePreviews(Object.fromEntries(entries));
      }
    };
    renderGallery();
    return () => {
      active = false;
    };
  }, [orderedTemplates, patient, cardFooter, publicUrl, watermarked]);

  const handleSelectTemplate = async (tpl: CardTemplate) => {
    if (tpl.id === activeTemplate.id) return;
    setSelectingTemplateId(tpl.id);
    setFeedback(null);
    try {
      if (isCustomerMode) {
        await updateCustomerPatientFields(
          patient,
          { templateId: tpl.id },
          role,
          formPolicies.publicMandatoryFields
        );
      } else {
        await upsertPatientProfile(
          { ...patient, templateId: tpl.id },
          false,
          role,
          `Card template changed to ${tpl.name}`,
          formPolicies.publicMandatoryFields
        );
      }
      setFeedback(`Card template updated to "${tpl.name}".`);
    } catch (err) {
      console.error('Template selection failed:', err);
      const raw = err instanceof Error ? err.message : '';
      setFeedback(
        raw && !raw.trim().startsWith('{')
          ? raw
          : 'Unable to save selected card template. Please try again.'
      );
    } finally {
      setSelectingTemplateId(null);
    }
  };

  const handleSendForAdminApproval = async (requestApproval: boolean) => {
    if (!isCustomerMode || !activeTemplate) return;
    setApprovingCard(true);
    setFeedback(null);
    try {
      const nowIso = new Date().toISOString();
      await updateCustomerPatientFields(
        patient,
        requestApproval
          ? {
              templateId: activeTemplate.id,
              approvalRequested: true,
              approvalRequestedAt: nowIso,
              userCardApproved: true,
              userCardApprovedAt: nowIso,
              userCardApprovedTemplateId: activeTemplate.id,
            }
          : {
              approvalRequested: false,
              approvalRequestedAt: '',
              userCardApproved: false,
              userCardApprovedAt: '',
              userCardApprovedTemplateId: '',
            },
        role,
        formPolicies.publicMandatoryFields
      );
      await writeAuditLog({
        actorRole: role,
        action: requestApproval ? 'CUSTOMER_SENT_CARD_FOR_APPROVAL' : 'CUSTOMER_WITHDREW_APPROVAL_REQUEST',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: requestApproval ? `${activeTemplate.id} (${activeTemplate.name})` : 'withdrawn',
      }).catch((auditErr) => {
        console.warn('Non-fatal audit log write skipped:', auditErr);
      });
      setFeedback(
        requestApproval
          ? `Card preview "${activeTemplate.name}" submitted. Proceeding to product confirmation & payment...`
          : 'Approval request withdrawn.'
      );
      if (requestApproval) {
        onApprovalSent?.({
          ...patient,
          templateId: activeTemplate.id,
          approvalRequested: true,
          userCardApproved: true,
          userCardApprovedTemplateId: activeTemplate.id,
        });
      }
    } catch (err) {
      console.error('Send card for approval failed:', err);
      const raw = err instanceof Error ? err.message : '';
      setFeedback(
        raw && !raw.trim().startsWith('{')
          ? raw
          : 'Unable to send card for approval right now. Please try again.'
      );
    } finally {
      setApprovingCard(false);
    }
  };

  const handleApproveCardForPrint = async (approve: boolean) => {
    if (!isCustomerMode || !activeTemplate) return;
    setApprovingCard(true);
    setFeedback(null);
    try {
      const updates = approve
        ? {
            templateId: activeTemplate.id,
            userCardApproved: true,
            userCardApprovedAt: new Date().toISOString(),
            userCardApprovedTemplateId: activeTemplate.id,
          }
        : {
            userCardApproved: false,
            userCardApprovedAt: '',
            userCardApprovedTemplateId: '',
          };
      await updateCustomerPatientFields(
        patient,
        updates,
        role,
        formPolicies.publicMandatoryFields
      );
      await writeAuditLog({
        actorRole: role,
        action: approve ? 'USER_APPROVED_CARD' : 'USER_UNAPPROVED_CARD',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: approve ? `${activeTemplate.id} (${activeTemplate.name})` : 'approval withdrawn',
      });
      setFeedback(
        approve
          ? `Card "${activeTemplate.name}" approved and sent to Admin / Super Admin Approved Cards queue.`
          : 'Card approval withdrawn.'
      );
    } catch (err) {
      console.error('Approve card for print failed:', err);
      const raw = err instanceof Error ? err.message : '';
      setFeedback(
        raw && !raw.trim().startsWith('{')
          ? raw
          : 'Unable to update card approval right now. Please try again.'
      );
    } finally {
      setApprovingCard(false);
    }
  };

  const handleSaveEditedPhoto = async (croppedDataUrl: string) => {
    setSavingPhoto(true);
    setFeedback(null);
    try {
      if (isCustomerMode) {
        await updateCustomerPatientFields(
          patient,
          { photoUrl: croppedDataUrl },
          role,
          formPolicies.publicMandatoryFields
        );
      } else {
        await upsertPatientProfile(
          { ...patient, photoUrl: croppedDataUrl },
          false,
          role,
          'Card photo cropped and repositioned',
          formPolicies.publicMandatoryFields
        );
      }
      setShowPhotoEditor(false);
      setFeedback('Card photo updated and saved.');
    } catch (err) {
      console.error('Card photo save failed:', err);
      const raw = err instanceof Error ? err.message : '';
      setFeedback(
        raw && !raw.trim().startsWith('{')
          ? raw
          : 'Failed to update card photo. Please try again.'
      );
    } finally {
      setSavingPhoto(false);
    }
  };

  const copyValue = async (label: string, value: string, auditAction: string) => {
    if (!canExportAndShare) return;
    if (label === 'nfc' && isCustomerMode) return;
    await navigator.clipboard.writeText(value);
    setCopiedFlag(label);
    setTimeout(() => setCopiedFlag(null), 1800);
    await writeAuditLog({
      actorRole: role,
      action: auditAction,
      category: 'cardProduction',
      resourceId: patient.id,
      updatedValue: value,
    });
  };

  const downloadClientAsset = async (
    assetType: 'qr-svg' | 'qr-png' | 'card-front-svg' | 'card-back-svg'
  ) => {
    let filename = '';
    if (assetType === 'qr-svg') {
      filename = `${patient.cardSerial}-qr.svg`;
      const cleanQr = await generateQrSvgString(publicUrl, '#11126B', false);
      triggerFileDownload(new Blob([cleanQr], { type: 'image/svg+xml' }), filename);
    } else if (assetType === 'qr-png') {
      filename = `${patient.cardSerial}-qr.png`;
      const dataUrl = await generateQrDataUrl(publicUrl, '#11126B');
      const res = await fetch(dataUrl);
      triggerFileDownload(await res.blob(), filename);
    } else if (assetType === 'card-front-svg') {
      filename = `${patient.cardSerial}-front.svg`;
      triggerFileDownload(new Blob([toExactCr80Svg(frontSvg)], { type: 'image/svg+xml' }), filename);
    } else {
      filename = `${patient.cardSerial}-back.svg`;
      triggerFileDownload(new Blob([toExactCr80Svg(backSvg)], { type: 'image/svg+xml' }), filename);
    }
    setFeedback(`Downloaded ${filename}`);
    await writeAuditLog({
      actorRole: role,
      action: `ASSET_DOWNLOADED_${assetType.toUpperCase()}`,
      category: 'cardProduction',
      resourceId: patient.id,
      updatedValue: filename,
    });
  };

  const requestSignedDownload = async (
    assetType: 'qr-svg' | 'qr-png' | 'card-front-svg' | 'card-back-svg' | 'patient-record-json'
  ) => {
    if (!canExportAndShare) return;
    if (isCustomerMode && assetType === 'patient-record-json') return;
    setBusyAction(assetType);
    setFeedback(null);
    try {
      if (isCustomerMode && assetType !== 'patient-record-json') {
        await downloadClientAsset(assetType);
        return;
      }

      const token = await getIdToken();
      if (!token) throw new Error('Authentication required');
      const resp = await fetch('/api/production/sign-download', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ patientId: patient.id, assetType, origin }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: 'Download authorization failed' }));
        throw new Error(err.error || 'Download authorization failed');
      }
      const data = (await resp.json()) as { downloadUrl: string; filename: string };
      const fileResp = await fetch(data.downloadUrl);
      if (!fileResp.ok) throw new Error('Failed to fetch signed production asset');
      const blob = await fileResp.blob();
      triggerFileDownload(blob, data.filename);
      setFeedback(`Downloaded ${data.filename}`);
    } catch (err) {
      if (assetType !== 'patient-record-json') {
        await downloadClientAsset(assetType);
      } else {
        setFeedback(err instanceof Error ? err.message : 'Export failed');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSingleSidePng = async (targetSide: 'front' | 'back') => {
    if (!canExportAndShare) return;
    setBusyAction(`card-${targetSide}-png`);
    setFeedback(null);
    try {
      const targetSvg = targetSide === 'front' ? frontSvg : backSvg;
      const blob = await svgToPngBlob(
        targetSvg,
        CR80_CARD_SPEC.pxWidth300Dpi,
        CR80_CARD_SPEC.pxHeight300Dpi
      );
      const filename = `${patient.cardSerial}-${targetSide}.png`;
      triggerFileDownload(blob, filename);
      setFeedback(`Downloaded ${filename}`);
      await writeAuditLog({
        actorRole: role,
        action: `CARD_${targetSide.toUpperCase()}_PNG_DOWNLOADED`,
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: filename,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadCardPng = async () => {
    if (!canExportAndShare) return;
    setBusyAction('card-png');
    setFeedback(null);
    try {
      const targetSide = side === 'both' ? 'front-back-side-by-side' : side;
      const blob =
        side === 'both'
          ? await generateSideBySidePngBlob({ frontSvg, backSvg })
          : await svgToPngBlob(
              side === 'front' ? frontSvg : backSvg,
              CR80_CARD_SPEC.pxWidth300Dpi,
              CR80_CARD_SPEC.pxHeight300Dpi
            );
      const filename =
        side === 'both'
          ? `${patient.cardSerial}-front-back.png`
          : `${patient.cardSerial}-${targetSide}.png`;
      triggerFileDownload(blob, filename);
      setFeedback(`Downloaded ${filename}`);
      await writeAuditLog({
        actorRole: role,
        action: 'CARD_PNG_DOWNLOADED',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: filename,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSideBySidePng = async () => {
    if (!canExportAndShare) return;
    setBusyAction('card-side-by-side-png');
    setFeedback(null);
    try {
      const blob = await generateSideBySidePngBlob({ frontSvg, backSvg });
      const filename = `${patient.cardSerial}-front-back.png`;
      triggerFileDownload(blob, filename);
      setFeedback(`Downloaded ${filename}`);
      await writeAuditLog({
        actorRole: role,
        action: 'CARD_SIDE_BY_SIDE_PNG_DOWNLOADED',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: filename,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSideBySideSvg = async () => {
    if (!canExportAndShare) return;
    setBusyAction('card-side-by-side-svg');
    setFeedback(null);
    try {
      const combined = toSideBySideCr80Svg({ frontSvg, backSvg });
      const filename = `${patient.cardSerial}-front-back.svg`;
      triggerFileDownload(new Blob([combined], { type: 'image/svg+xml;charset=utf-8' }), filename);
      setFeedback(`Downloaded ${filename}`);
      await writeAuditLog({
        actorRole: role,
        action: 'CARD_SIDE_BY_SIDE_SVG_DOWNLOADED',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: filename,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadExactCr80Pdf = async () => {
    if (!canExportAndShare) return;
    setBusyAction('card-cr80-pdf');
    setFeedback(null);
    try {
      const pdfBlob = await generateExactCr80CardPdf({
        svgs: [{ svg: frontSvg }, { svg: backSvg }],
      });
      const filename = `${patient.cardSerial}-card.pdf`;
      triggerFileDownload(pdfBlob, filename);
      setFeedback(`Downloaded ${filename}`);
      await writeAuditLog({
        actorRole: role,
        action: 'CARD_CR80_PDF_DOWNLOADED',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: filename,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadCardPdf = async () => {
    if (!canExportAndShare) return;
    setBusyAction('card-pdf');
    setFeedback(null);
    try {
      const pdfBlob = await generatePrintReadyCardPdf({
        frontSvg,
        backSvg,
        patient,
      });
      const filename = `${patient.cardSerial}-print-ready.pdf`;
      triggerFileDownload(pdfBlob, filename);
      setFeedback(`Downloaded ${filename}`);
      await writeAuditLog({
        actorRole: role,
        action: 'CARD_PDF_DOWNLOADED',
        category: 'cardProduction',
        resourceId: patient.id,
        updatedValue: filename,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintCard = async () => {
    if (!canExportAndShare) return;
    await writeAuditLog({
      actorRole: role,
      action: 'CARD_PRINT_INITIATED',
      category: 'cardProduction',
      resourceId: patient.id,
      updatedValue: patient.cardSerial,
    });
    window.print();
  };

  return (
    <div className="space-y-6">
      {/* Segmented Front/Back Switcher + Edit Photo Action */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSide('both')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                side === 'both' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Front &amp; Back
            </button>
            <button
              type="button"
              onClick={() => setSide('front')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                side === 'front' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Front Artwork
            </button>
            <button
              type="button"
              onClick={() => setSide('back')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                side === 'back' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Back Artwork
            </button>
          </div>

          {canEditCardPhoto && (
            <button
              type="button"
              onClick={() => setShowPhotoEditor(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#354BFF] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Crop className="w-3.5 h-3.5" />
              Edit / Crop Card Photo
            </button>
          )}

          {canEditCardDetails ? (
            <button
              type="button"
              onClick={() => setShowCardEditor(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg shadow-xs transition-colors whitespace-nowrap shrink-0"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit Card Details
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-slate-500 bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap shrink-0">
              <Lock className="w-3 h-3" />
              Card editing disabled by administrator policy.
            </span>
          )}
        </div>

        <div className="text-xs font-mono text-slate-500">
          {getProfileCategoryLabel(patientCategory)} · Serial: {patient.cardSerial} · Status: {patient.cardStatus}
        </div>
      </div>

      {/* Card + QR Preview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start no-print">
        <div
          className={`lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 relative ${
            !canExportAndShare ? 'lifora-unpaid-protected select-none' : ''
          }`}
          onContextMenu={!canExportAndShare ? (e) => e.preventDefault() : undefined}
          onCopy={!canExportAndShare ? (e) => e.preventDefault() : undefined}
          onCut={!canExportAndShare ? (e) => e.preventDefault() : undefined}
          onDragStart={!canExportAndShare ? (e) => e.preventDefault() : undefined}
        >
          {side === 'both' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {patientCategory === 'helmet'
                    ? 'Front Side · Helmet Sticker / Tag'
                    : patientCategory === 'pet'
                      ? 'Front Side · Pet Tag Format'
                      : 'Front Side (85.60 × 53.98 mm)'}
                </p>
                <div
                  className="w-full aspect-[1011/638] overflow-hidden rounded-xl border border-indigo-200/80 bg-white shadow-sm [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                  dangerouslySetInnerHTML={{ __html: frontSvg }}
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {patientCategory === 'helmet'
                    ? 'Back Side · Helmet Summary Tag'
                    : patientCategory === 'pet'
                      ? 'Back Side · Pet Recovery Summary'
                      : 'Back Side (85.60 × 53.98 mm)'}
                </p>
                <div
                  className="w-full aspect-[1011/638] overflow-hidden rounded-xl border border-indigo-200/80 bg-white shadow-sm [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                  dangerouslySetInnerHTML={{ __html: backSvg }}
                />
              </div>
            </div>
          ) : (
            <div
              className="w-full aspect-[1011/638] overflow-hidden rounded-xl border border-indigo-200/80 bg-white shadow-sm [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
              dangerouslySetInnerHTML={{ __html: side === 'front' ? frontSvg : backSvg }}
            />
          )}
          {isCustomerMode && (
            isPaymentApproved ? (
              <p className="mt-3 text-xs text-emerald-700 flex items-center gap-2 font-medium">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                Approved Card Preview (Watermark-Free). Print, download, or copy your public emergency link below.
              </p>
            ) : (
              <p className="mt-3 text-xs text-amber-800 flex items-center gap-2 font-medium">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                Protected Preview Mode — Copy, screenshots, right-click, print, and downloads remain disabled until payment is verified/approved or Admin activates your card.
              </p>
            )
          )}
          {feedback && !canExportAndShare && (
            <p className="mt-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
              {feedback}
            </p>
          )}
        </div>

        <div
          className={`bg-white border border-slate-200 rounded-xl p-5 flex flex-col items-center ${
            !canExportAndShare ? 'lifora-unpaid-protected select-none' : ''
          }`}
          onContextMenu={!canExportAndShare ? (e) => e.preventDefault() : undefined}
          onCopy={!canExportAndShare ? (e) => e.preventDefault() : undefined}
          onDragStart={!canExportAndShare ? (e) => e.preventDefault() : undefined}
        >
          <div className="w-full flex items-center justify-between mb-3">
            <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#354BFF]" />
              {isCustomerMode
                ? isPaymentApproved
                  ? 'QR Code (Approved)'
                  : 'QR Preview (Watermarked)'
                : 'Production QR Code'}
            </span>
          </div>
          <div
            className="w-48 h-48 border border-indigo-200 rounded-xl p-2 bg-white flex items-center justify-center [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />

          {isCustomerMode ? (
            <div className="w-full mt-4 pt-4 border-t border-slate-100 space-y-2.5">
              {isPaymentApproved ? (
                <>
                  <div>
                    <p className="text-xs font-medium text-slate-500">Public Emergency Profile URL</p>
                    <p className="mt-1 text-xs font-mono text-slate-800 break-all select-all bg-slate-50 p-2 rounded border border-slate-200">
                      {publicUrl}
                    </p>
                  </div>
              <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => copyValue('public', publicUrl, 'URL_COPIED_PUBLIC')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {copiedFlag === 'public' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedFlag === 'public' ? 'Copied URL!' : 'Copy Public URL'}
                    </button>
                    <a
                      href={whatsappShareHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Share on WhatsApp
                    </a>
                  </div>
                </>
              ) : (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                  {disabledReason ||
                    'Card scan, download, and public URL sharing are disabled until a plan is active and your card is enabled.'}
                </p>
              )}
            </div>
          ) : (
            <div className="w-full mt-4 pt-4 border-t border-slate-100 space-y-2.5 text-xs">
              <div>
                <span className="font-medium text-slate-500">Public URL</span>
                <p className="font-mono text-slate-800 break-all mt-0.5">{publicUrl}</p>
              </div>
              <div>
                <span className="font-medium text-slate-500">NFC Tap URL</span>
                <p className="font-mono text-slate-800 break-all mt-0.5">{nfcUrl}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Print, Download & Public URL Sharing Controls (Admins OR Paid Customers) */}
      {canExportAndShare && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                {isCustomerMode
                  ? 'Card Print, Download & Public Link Sharing'
                  : 'Production Export & Print Controls'}
              </h4>
              <p className="text-xs text-slate-500">
                {isCustomerMode
                  ? 'Your plan is paid/approved. Print your card, download high-resolution artwork, or copy your public URL to share with family and WhatsApp groups.'
                  : 'Unwatermarked high-resolution artwork, short-lived signed downloads, and native print sheet.'}
              </p>
            </div>
            {feedback && (
              <span className="text-xs font-medium text-emerald-700">{feedback}</span>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => copyValue('public', publicUrl, 'URL_COPIED_PUBLIC')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              {copiedFlag === 'public' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedFlag === 'public' ? 'Copied Public URL!' : 'Copy Public URL'}
            </button>

            <button
              type="button"
              onClick={() => copyValue('whatsapp', whatsappShareText, 'URL_COPIED_WHATSAPP')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg whitespace-nowrap shrink-0"
            >
              {copiedFlag === 'whatsapp' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Share2 className="w-3.5 h-3.5" />}
              {copiedFlag === 'whatsapp' ? 'Copied Share Message!' : 'Copy Share Message'}
            </button>

            {!isCustomerMode && (
              <button
                type="button"
                onClick={() => copyValue('nfc', nfcUrl, 'URL_COPIED_NFC')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                {copiedFlag === 'nfc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                Copy NFC URL
              </button>
            )}

            <div ref={downloadMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={downloadMenuOpen}
                disabled={busyAction !== null}
                onClick={() => setDownloadMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {busyAction ? 'Preparing Download...' : 'Download my Health Card'}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${downloadMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {downloadMenuOpen && (
                <div
                  role="menu"
                  aria-label="Download my Health Card options"
                  className="absolute left-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void handleDownloadCardPdf();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-900 hover:bg-indigo-50/70 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-[#354BFF]" />
                      Front &amp; Back Side-by-Side PDF
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">PDF</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void handleDownloadSideBySidePng();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-indigo-50/70 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-[#354BFF]" />
                      Front &amp; Back Side-by-Side PNG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">PNG</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void handleDownloadSideBySideSvg();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      Front &amp; Back Side-by-Side SVG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">SVG</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void handleDownloadExactCr80Pdf();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      Exact CR80 Duplex PDF (85.6×54mm)
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">CR80</span>
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void handleDownloadSingleSidePng('front');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-indigo-50/70 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-[#354BFF]" />
                      Download Front Side PNG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">FRONT PNG</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void handleDownloadSingleSidePng('back');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-indigo-50/70 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-[#354BFF]" />
                      Download Back Side PNG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">BACK PNG</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void requestSignedDownload('card-front-svg');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      Download Front Side SVG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">FRONT SVG</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void requestSignedDownload('card-back-svg');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      Download Back Side SVG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">BACK SVG</span>
                  </button>

                  {side !== 'both' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDownloadMenuOpen(false);
                        void handleDownloadCardPng();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2">
                        <Download className="w-3.5 h-3.5 text-slate-500" />
                        Card PNG ({side === 'front' ? 'Front' : 'Back'} · 1013×638)
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">PNG</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void requestSignedDownload('qr-png');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <QrCode className="w-3.5 h-3.5 text-slate-500" />
                      QR Code PNG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">PNG</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDownloadMenuOpen(false);
                      void requestSignedDownload('qr-svg');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <QrCode className="w-3.5 h-3.5 text-slate-500" />
                      QR Code SVG
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">SVG</span>
                  </button>

                  {!isCustomerMode && hasPermission('patientManagement') && (
                    <>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setDownloadMenuOpen(false);
                          void requestSignedDownload('patient-record-json');
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <span className="flex items-center gap-2">
                          <FileJson className="w-3.5 h-3.5 text-slate-500" />
                          Export Patient Record
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">JSON</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadSingleSidePng('front')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Front Side
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadSingleSidePng('back')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Back Side
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleDownloadSideBySidePng()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Both Sides
            </button>

            <button
              type="button"
              onClick={handlePrintCard}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Card
            </button>
          </div>
        </div>
      )}

      {/* Pre-Payment Send for Admin Approval (when unpaid) */}
      {isCustomerMode && !isPaymentApproved && activeTemplate && (
        <div className="bg-white border border-amber-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="space-y-1 max-w-2xl">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              Customize Card &amp; Send for Admin Approval
            </h4>
            {patient.approvalRequested ? (
              <p className="text-xs text-emerald-700 font-medium">
                Sent for Admin / Super Admin Approval · Template:{' '}
                <span className="font-semibold">
                  {templates.find((t) => t.id === (patient.userCardApprovedTemplateId || patient.templateId))?.name ||
                    activeTemplate.name}
                </span>
                . Administrators can review and activate your card directly or verify your payment.
              </p>
            ) : (
              <p className="text-xs text-slate-600">
                Your card is awaiting payment or admin approval. Set your photo, pick your preferred template below, and click &ldquo;Send Card for Approval&rdquo; so an Admin / Super Admin can inspect and activate your card.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(!patient.approvalRequested ||
              patient.userCardApprovedTemplateId !== activeTemplate.id) && (
              <button
                type="button"
                disabled={approvingCard}
                onClick={() => handleSendForAdminApproval(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                {approvingCard
                  ? 'Sending...'
                  : patient.approvalRequested
                    ? 'Update Approval Request'
                    : 'Send Card for Approval'}
              </button>
            )}
            {patient.approvalRequested && (
              <button
                type="button"
                disabled={approvingCard}
                onClick={() => handleSendForAdminApproval(false)}
                className="px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                Cancel Request
              </button>
            )}
          </div>
        </div>
      )}

      {/* Customer Card Final Approval for Admin/Super Admin Print Queue */}
      {isCustomerMode && isPaymentApproved && activeTemplate && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Approve Card Design for Official Printing
            </h4>
            {patient.userCardApproved ? (
              <p className="text-xs text-emerald-700 font-medium">
                Approved for Admin Print · Template:{' '}
                <span className="font-semibold">
                  {templates.find((t) => t.id === (patient.userCardApprovedTemplateId || patient.templateId))?.name ||
                    activeTemplate.name}
                </span>
                {patient.userCardApprovedTemplateId &&
                  patient.userCardApprovedTemplateId !== activeTemplate.id && (
                    <span className="text-amber-700 ml-2">
                      (You switched to &ldquo;{activeTemplate.name}&rdquo; — click Approve Updated Card Design to update.)
                    </span>
                  )}
              </p>
            ) : (
              <p className="text-xs text-slate-600">
                Select your preferred template below, verify both Front &amp; Back details, and approve your card so our team can print &amp; dispatch it in standard CR80 (85.60 × 53.98 mm) size.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(!patient.userCardApproved ||
              patient.userCardApprovedTemplateId !== activeTemplate.id) && (
              <button
                type="button"
                disabled={approvingCard}
                onClick={() => handleApproveCardForPrint(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                {approvingCard
                  ? 'Approving...'
                  : patient.userCardApproved
                    ? 'Approve Updated Card Design'
                    : 'Approve Selected Card for Print'}
              </button>
            )}
            {patient.userCardApproved && (
              <button
                type="button"
                disabled={approvingCard}
                onClick={() => handleApproveCardForPrint(false)}
                className="px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                Withdraw Approval
              </button>
            )}
          </div>
        </div>
      )}

      {/* Card Design Template Selector (Front & Back Previews with Real Patient Details) */}
      {!templateOverride && orderedTemplates.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Select Card Design Template (Front &amp; Back Preview)
              </h4>
              <p className="text-xs text-slate-500">
                Inspect both Front and Back artwork populated with {patient.fullName}&rsquo;s records, then choose the template you prefer for your card.
                {isCustomerMode && disabledTemplateCount > 0 && (
                  <span className="ml-1 text-slate-400">
                    ({orderedTemplates.length} enabled by Admin)
                  </span>
                )}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#354BFF]">
              Active: {activeTemplate?.name}
            </span>
          </div>

          <div className="space-y-4">
            {orderedTemplates.map((tpl) => {
              const isSelected = activeTemplate?.id === tpl.id;
              const preview = templatePreviews[tpl.id];
              const isSaving = selectingTemplateId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className={`rounded-xl border p-4 transition-colors ${
                    isSelected
                      ? 'border-[#354BFF] bg-indigo-50/35 ring-1 ring-[#354BFF]/30'
                      : 'border-slate-200 bg-slate-50/40 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{tpl.name}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        Layout:{' '}
                        {tpl.frontImageUrl || tpl.backImageUrl
                          ? 'Custom Uploaded Card Template'
                          : 'Signature Emergency (Circle Photo & Contact Pill)'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isSelected || isSaving || !canSwitchCardTemplate}
                      onClick={() => handleSelectTemplate(tpl)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-[#11126B] text-white cursor-default'
                          : !canSwitchCardTemplate
                            ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                            : 'bg-[#354BFF] hover:bg-[#2826A2] text-white'
                      }`}
                    >
                      {isSelected ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : !canSwitchCardTemplate ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : null}
                      {isSaving
                        ? 'Saving...'
                        : isSelected
                          ? 'Selected Template'
                          : !canSwitchCardTemplate
                            ? 'Template Locked by Admin'
                            : 'Select This Template'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Front View
                      </p>
                      <div className="w-full aspect-[1011/638] overflow-hidden rounded-lg border border-slate-200 bg-white [&>svg]:w-full [&>svg]:h-full [&>svg]:block">
                        {preview?.frontSvg ? (
                          <div className="w-full h-full [&>svg]:w-full [&>svg]:h-full [&>svg]:block" dangerouslySetInnerHTML={{ __html: preview.frontSvg }} />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                            Rendering front...
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Back View
                      </p>
                      <div className="w-full aspect-[1011/638] overflow-hidden rounded-lg border border-slate-200 bg-white [&>svg]:w-full [&>svg]:h-full [&>svg]:block">
                        {preview?.backSvg ? (
                          <div className="w-full h-full [&>svg]:w-full [&>svg]:h-full [&>svg]:block" dangerouslySetInnerHTML={{ __html: preview.backSvg }} />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                            Rendering back...
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Print-Only Card Artwork (no extra text, labels, or dimensions) */}
      {canExportAndShare && (
        <div className="hidden print-only-sheet p-2">
          <div className="cr80-print-pair">
            {(side === 'both' || side === 'front') && (
              <div className="cr80-print-item">
                <div className="cr80-print-card" dangerouslySetInnerHTML={{ __html: toExactCr80Svg(frontSvg) }} />
              </div>
            )}
            {(side === 'both' || side === 'back') && (
              <div className="cr80-print-item">
                <div className="cr80-print-card" dangerouslySetInnerHTML={{ __html: toExactCr80Svg(backSvg) }} />
              </div>
            )}
          </div>
        </div>
      )}
      <CardPhotoEditorModal
        isOpen={showPhotoEditor}
        initialPhotoUrl={patient.photoUrl}
        frameShape={
          activeTemplate?.backgroundStyle === 'clean_pearl' &&
          !activeTemplate?.frontImageUrl &&
          !activeTemplate?.backImageUrl &&
          !activeTemplate?.customTexts &&
          !activeTemplate?.fieldOffsets &&
          !activeTemplate?.layoutOptions
            ? 'rounded'
            : 'circle'
        }
        saving={savingPhoto}
        onClose={() => setShowPhotoEditor(false)}
        onSave={handleSaveEditedPhoto}
      />
      {activeTemplate && (
        <CustomerCardEditorModal
          isOpen={showCardEditor}
          patient={patient}
          template={activeTemplate}
          templates={orderedTemplates}
          cardFooter={cardFooter}
          publicUrl={publicUrl}
          actorRole={role}
          editPolicy={cardEditPolicy}
          isAdminMode={!isCustomerMode}
          publicMandatoryFields={formPolicies.publicMandatoryFields}
          onClose={() => setShowCardEditor(false)}
          onSaved={(msg) => setFeedback(msg || 'Card details saved.')}
        />
      )}
    </div>
  );
}
