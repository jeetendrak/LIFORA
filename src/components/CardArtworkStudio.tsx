import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  Printer,
  QrCode,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  generateCardBackSvg,
  generateCardFrontSvg,
  generatePrintReadyCardPdf,
  generateQrDataUrl,
  generateQrSvgString,
  svgToPngBlob,
  triggerFileDownload,
} from '../lib/cardGenerator';
import { writeAuditLog } from '../lib/firestoreApi';
import type { CardTemplate, PatientProfile } from '../types/lifora';

interface CardArtworkStudioProps {
  patient: PatientProfile;
  mode: 'customer' | 'admin';
  isApproved?: boolean;
  templateOverride?: CardTemplate;
}

export function CardArtworkStudio({
  patient,
  mode,
  isApproved,
  templateOverride,
}: CardArtworkStudioProps) {
  const { role, getIdToken, hasPermission } = useAuth();
  const { cardFooter, templates } = useSettings();
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [frontSvg, setFrontSvg] = useState('');
  const [backSvg, setBackSvg] = useState('');
  const [qrSvg, setQrSvg] = useState('');
  const [copiedFlag, setCopiedFlag] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [usePublicShareOrigin, setUsePublicShareOrigin] = useState(false);

  const isCustomerMode = mode === 'customer';
  const isPaymentApproved = Boolean(isApproved) || patient.cardStatus !== 'pending_payment';
  const watermarked = isCustomerMode && !isPaymentApproved;
  const canExportAndShare = !isCustomerMode || isPaymentApproved;
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://lifora.health';
  const isAiStudioDevHost =
    typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');
  const sharedOrigin = isAiStudioDevHost
    ? currentOrigin.replace('https://ais-dev-', 'https://ais-pre-')
    : currentOrigin;
  const origin = canExportAndShare && usePublicShareOrigin ? sharedOrigin : currentOrigin;
  const publicUrl = `${origin}/p/${patient.publicSlug}`;
  const nfcUrl = `${origin}/nfc/${patient.cardSerial}`;
  const whatsappShareText = `Emergency Medical Profile for ${patient.fullName} (LIFORA ID: ${patient.cardSerial}): ${publicUrl}`;
  const whatsappShareHref = `https://wa.me/?text=${encodeURIComponent(whatsappShareText)}`;

  const activeTemplate =
    templateOverride ||
    templates.find((t) => t.id === patient.templateId) ||
    templates.find((t) => t.isDefault) ||
    templates[0];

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
      triggerFileDownload(new Blob([frontSvg], { type: 'image/svg+xml' }), filename);
    } else {
      filename = `${patient.cardSerial}-back.svg`;
      triggerFileDownload(new Blob([backSvg], { type: 'image/svg+xml' }), filename);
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

  const handleDownloadCardPng = async () => {
    if (!canExportAndShare) return;
    setBusyAction('card-png');
    setFeedback(null);
    try {
      const svg = side === 'front' ? frontSvg : backSvg;
      const blob = await svgToPngBlob(svg, 2022, 1276);
      const filename = `${patient.cardSerial}-${side}.png`;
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
      {/* Segmented Front/Back Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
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

        <div className="text-xs font-mono text-slate-500">
          Serial: {patient.cardSerial} · Status: {patient.cardStatus}
        </div>
      </div>

      {/* Card + QR Preview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start no-print">
        <div
          className={`lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 ${
            !canExportAndShare ? 'select-none' : ''
          }`}
          onContextMenu={!canExportAndShare ? (e) => e.preventDefault() : undefined}
          onDragStart={!canExportAndShare ? (e) => e.preventDefault() : undefined}
        >
          <div
            className="w-full aspect-[1011/638] overflow-hidden rounded-xl border border-indigo-200/80 bg-white shadow-sm [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
            dangerouslySetInnerHTML={{ __html: side === 'front' ? frontSvg : backSvg }}
          />
          {isCustomerMode && (
            isPaymentApproved ? (
              <p className="mt-3 text-xs text-emerald-700 flex items-center gap-2 font-medium">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                Approved Card Preview (Watermark-Free). Print, download, or copy your public emergency link below.
              </p>
            ) : (
              <p className="mt-3 text-xs text-slate-600 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                Watermarked Customer Preview. Official unwatermarked print artwork is unlocked after payment approval.
              </p>
            )
          )}
        </div>

        <div
          className={`bg-white border border-slate-200 rounded-xl p-5 flex flex-col items-center ${
            !canExportAndShare ? 'select-none' : ''
          }`}
          onContextMenu={!canExportAndShare ? (e) => e.preventDefault() : undefined}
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
                  {isAiStudioDevHost && (
                    <label className="flex items-start gap-2 text-[11px] text-indigo-950 bg-indigo-50 border border-indigo-200 rounded-lg p-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usePublicShareOrigin}
                        onChange={(e) => setUsePublicShareOrigin(e.target.checked)}
                        className="mt-0.5 rounded border-indigo-300"
                      />
                      <span>Use Shared Public Link (ais-pre) for relatives &amp; WhatsApp groups</span>
                    </label>
                  )}
                </>
              ) : (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                  Public URL will appear here after payment verification and profile activation.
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
              {isAiStudioDevHost && (
                <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200 space-y-1.5 text-[11px] text-indigo-950">
                  <label className="flex items-start gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={usePublicShareOrigin}
                      onChange={(e) => setUsePublicShareOrigin(e.target.checked)}
                      className="mt-0.5 rounded border-indigo-300"
                    />
                    <span>Use Public Shared Origin (ais-pre) for external phone / incognito QR scans</span>
                  </label>
                  <p className="text-indigo-800 leading-relaxed">
                    Workspace <span className="font-mono">ais-dev-*</span> preview URLs require your Google developer session when opened in incognito or on a phone. Enable this after publishing/sharing the app so external scans open without Google login.
                  </p>
                </div>
              )}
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

            <button
              type="button"
              disabled={busyAction === 'qr-png'}
              onClick={() => requestSignedDownload('qr-png')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download QR PNG
            </button>

            <button
              type="button"
              disabled={busyAction === 'qr-svg'}
              onClick={() => requestSignedDownload('qr-svg')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download QR SVG
            </button>

            <button
              type="button"
              disabled={busyAction === 'card-pdf'}
              onClick={handleDownloadCardPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              Download Card PDF
            </button>

            <button
              type="button"
              disabled={busyAction === 'card-png'}
              onClick={handleDownloadCardPng}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Card PNG
            </button>

            <button
              type="button"
              disabled={busyAction === 'card-front-svg'}
              onClick={() =>
                requestSignedDownload(side === 'front' ? 'card-front-svg' : 'card-back-svg')
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Card SVG
            </button>

            <button
              type="button"
              onClick={handlePrintCard}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Card
            </button>

            {!isCustomerMode && hasPermission('patientManagement') && (
              <button
                type="button"
                disabled={busyAction === 'patient-record-json'}
                onClick={() => requestSignedDownload('patient-record-json')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
              >
                <FileJson className="w-3.5 h-3.5" />
                Export Patient Record
              </button>
            )}
          </div>
        </div>
      )}

      {/* Print-Only Production Sheet (Admins OR Paid Customers) */}
      {canExportAndShare && (
        <div className="hidden print-only-sheet p-6 space-y-6">
          <div className="border-b border-slate-300 pb-3">
            <h2 className="text-lg font-bold text-slate-900">
              LIFORA Official Card Production Sheet — {patient.fullName}
            </h2>
            <p className="text-xs font-mono text-slate-600">
              Serial: {patient.cardSerial} · Public Slug: {patient.publicSlug} · CR80 85.6mm × 54.0mm
            </p>
          </div>
          <div className="space-y-6">
            <div>
              <p className="text-xs font-semibold text-slate-600 mb-2">FRONT</p>
              <div className="w-[340px] aspect-[1011/638] [&>svg]:w-full [&>svg]:h-full [&>svg]:block" dangerouslySetInnerHTML={{ __html: frontSvg }} />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-600 mb-2">BACK</p>
              <div className="w-[340px] aspect-[1011/638] [&>svg]:w-full [&>svg]:h-full [&>svg]:block" dangerouslySetInnerHTML={{ __html: backSvg }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
