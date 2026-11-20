import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Download,
  ExternalLink,
  FileText,
  Layers,
  Printer,
  RotateCcw,
  Search,
  Square,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  CR80_CARD_SPEC,
  generateApprovedCardsSheetPdf,
  generateCardBackSvg,
  generateCardFrontSvg,
  generateExactCr80CardPdf,
  generateSideBySidePngBlob,
  svgToPngBlob,
  toExactCr80Svg,
  toSideBySideCr80Svg,
  triggerFileDownload,
} from '../lib/cardGenerator';
import { writeAuditLog } from '../lib/firestoreApi';
import type { PatientProfile, UserProfile } from '../types/lifora';

interface ApprovedCardsPanelProps {
  patients: PatientProfile[];
  users?: UserProfile[];
  onOpenInStudio: (patientId: string) => void;
  onNotify: (msg: string) => void;
}

interface RenderedApprovedCard {
  patient: PatientProfile;
  templateName: string;
  frontSvg: string;
  backSvg: string;
}

export function ApprovedCardsPanel({
  patients,
  users = [],
  onOpenInStudio,
  onNotify,
}: ApprovedCardsPanelProps) {
  const { role } = useAuth();
  const { cardFooter, templates } = useSettings();
  const [side, setSide] = useState<'both' | 'front' | 'back'>('both');
  const [searchTerm, setSearchTerm] = useState('');
  const [templateFilter, setTemplateFilter] = useState('all');
  const [bloodFilter, setBloodFilter] = useState('all');
  const [renderedCards, setRenderedCards] = useState<RenderedApprovedCard[]>([]);
  const [rendering, setRendering] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [printTargetIds, setPrintTargetIds] = useState<string[] | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://lifora-care.in';

  const ownerMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users) map.set(u.uid, u);
    return map;
  }, [users]);

  const approvedPatients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return patients
      .filter((p) => p.userCardApproved === true)
      .filter((p) => {
        if (templateFilter !== 'all') {
          const tplId = p.userCardApprovedTemplateId || p.templateId || '';
          if (tplId !== templateFilter) return false;
        }
        if (bloodFilter !== 'all' && (p.bloodGroup || '').toUpperCase() !== bloodFilter) {
          return false;
        }
        if (!q) return true;
        const owner = ownerMap.get(p.ownerId);
        return (
          p.fullName.toLowerCase().includes(q) ||
          p.cardSerial.toLowerCase().includes(q) ||
          p.publicSlug.toLowerCase().includes(q) ||
          (p.bloodGroup || '').toLowerCase().includes(q) ||
          (owner?.displayName || '').toLowerCase().includes(q) ||
          (owner?.email || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.userCardApprovedAt || '').localeCompare(a.userCardApprovedAt || ''));
  }, [patients, ownerMap, searchTerm, templateFilter, bloodFilter]);

  useEffect(() => {
    let active = true;
    const renderAll = async () => {
      if (approvedPatients.length === 0) {
        setRenderedCards([]);
        setRendering(false);
        return;
      }
      setRendering(true);
      const fallbackTemplate = templates.find((t) => t.isDefault) || templates[0];
      const items = await Promise.all(
        approvedPatients.map(async (pat) => {
          const tpl =
            templates.find((t) => t.id === (pat.userCardApprovedTemplateId || pat.templateId)) ||
            templates.find((t) => t.id === pat.templateId) ||
            fallbackTemplate;
          const publicUrl = `${origin}/p/${pat.publicSlug}`;
          const [fSvg, bSvg] = await Promise.all([
            generateCardFrontSvg({
              patient: pat,
              template: tpl,
              footer: cardFooter,
              publicUrl,
              watermarked: false,
            }),
            generateCardBackSvg({
              patient: pat,
              template: tpl,
              footer: cardFooter,
              watermarked: false,
            }),
          ]);
          return {
            patient: pat,
            templateName: tpl?.name || 'LIFORA Standard',
            frontSvg: toExactCr80Svg(fSvg),
            backSvg: toExactCr80Svg(bSvg),
          };
        })
      );
      if (active) {
        setRenderedCards(items);
        setRendering(false);
      }
    };
    void renderAll();
    return () => {
      active = false;
    };
  }, [approvedPatients, templates, cardFooter, origin]);

  useEffect(() => {
    const validIds = new Set(approvedPatients.map((p) => p.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [approvedPatients]);

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintTargetIds(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  const selectedCards = useMemo(
    () => renderedCards.filter((item) => selectedIds.has(item.patient.id)),
    [renderedCards, selectedIds]
  );

  const allVisibleSelected =
    renderedCards.length > 0 && renderedCards.every((item) => selectedIds.has(item.patient.id));

  const toggleSelectCard = (patientId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(patientId)) next.delete(patientId);
      else next.add(patientId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(renderedCards.map((item) => item.patient.id)));
    }
  };

  const cardsToPrint = useMemo(() => {
    if (!printTargetIds) return renderedCards;
    const idSet = new Set(printTargetIds);
    return renderedCards.filter((item) => idSet.has(item.patient.id));
  }, [renderedCards, printTargetIds]);

  const handleDownloadSinglePng = async (item: RenderedApprovedCard) => {
    setBusyAction(`png-${item.patient.id}`);
    try {
      const blob =
        side === 'both'
          ? await generateSideBySidePngBlob({
              frontSvg: item.frontSvg,
              backSvg: item.backSvg,
            })
          : await svgToPngBlob(
              side === 'front' ? item.frontSvg : item.backSvg,
              CR80_CARD_SPEC.pxWidth300Dpi,
              CR80_CARD_SPEC.pxHeight300Dpi
            );
      const filename =
        side === 'both'
          ? `${item.patient.cardSerial}-front-back.png`
          : `${item.patient.cardSerial}-${side}.png`;
      triggerFileDownload(blob, filename);
      await writeAuditLog({
        actorRole: role,
        action: 'ADMIN_APPROVED_CARD_PNG_DOWNLOADED',
        category: 'cardProduction',
        resourceId: item.patient.id,
        updatedValue: filename,
      });
      onNotify(`Downloaded ${filename}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSingleSvg = async (item: RenderedApprovedCard) => {
    setBusyAction(`svg-${item.patient.id}`);
    try {
      const svg =
        side === 'both'
          ? toSideBySideCr80Svg({ frontSvg: item.frontSvg, backSvg: item.backSvg })
          : toExactCr80Svg(side === 'front' ? item.frontSvg : item.backSvg);
      const filename =
        side === 'both'
          ? `${item.patient.cardSerial}-front-back.svg`
          : `${item.patient.cardSerial}-${side}.svg`;
      triggerFileDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), filename);
      await writeAuditLog({
        actorRole: role,
        action: 'ADMIN_APPROVED_CARD_SVG_DOWNLOADED',
        category: 'cardProduction',
        resourceId: item.patient.id,
        updatedValue: filename,
      });
      onNotify(`Downloaded ${filename}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSingleCr80Pdf = async (item: RenderedApprovedCard) => {
    setBusyAction(`pdf-${item.patient.id}`);
    try {
      const blob =
        side === 'both'
          ? await generateApprovedCardsSheetPdf({
              cards: [
                {
                  serial: item.patient.cardSerial,
                  fullName: item.patient.fullName,
                  svg: item.frontSvg,
                  backSvg: item.backSvg,
                },
              ],
              side: 'both',
            })
          : await generateExactCr80CardPdf({
              svgs: [{ svg: side === 'front' ? item.frontSvg : item.backSvg }],
            });
      const filename =
        side === 'both'
          ? `${item.patient.cardSerial}-front-back.pdf`
          : `${item.patient.cardSerial}-${side}.pdf`;
      triggerFileDownload(blob, filename);
      await writeAuditLog({
        actorRole: role,
        action: 'ADMIN_APPROVED_CARD_PDF_DOWNLOADED',
        category: 'cardProduction',
        resourceId: item.patient.id,
        updatedValue: filename,
      });
      onNotify(`Downloaded ${filename}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchCr80Pdf = async (targetCards: RenderedApprovedCard[], scope: 'selected' | 'all') => {
    if (targetCards.length === 0) return;
    setBusyAction(`${scope}-cr80-pdf`);
    try {
      const svgs =
        side === 'both'
          ? targetCards.flatMap((item) => [{ svg: item.frontSvg }, { svg: item.backSvg }])
          : targetCards.map((item) => ({
              svg: side === 'front' ? item.frontSvg : item.backSvg,
            }));
      const blob = await generateExactCr80CardPdf({ svgs });
      const modeSlug = side === 'both' ? 'front-back' : side;
      const filename = `lifora-approved-${scope}-${modeSlug}.pdf`;
      triggerFileDownload(blob, filename);
      await writeAuditLog({
        actorRole: role,
        action: `ADMIN_${scope.toUpperCase()}_APPROVED_${side.toUpperCase()}_CR80_PDF`,
        category: 'cardProduction',
        resourceId: `count:${targetCards.length}`,
        updatedValue: filename,
      });
      onNotify(
        `Downloaded CR80 PDF for ${targetCards.length} ${scope === 'selected' ? 'selected ' : ''}card(s) at exact 85.60 × 53.98 mm per page.`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchA4SheetPdf = async (targetCards: RenderedApprovedCard[], scope: 'selected' | 'all') => {
    if (targetCards.length === 0) return;
    setBusyAction(`${scope}-a4-pdf`);
    try {
      const cardsPayload = targetCards.map((item) => ({
        serial: item.patient.cardSerial,
        fullName: item.patient.fullName,
        svg: side === 'back' ? item.backSvg : item.frontSvg,
        backSvg: item.backSvg,
      }));
      const blob = await generateApprovedCardsSheetPdf({ cards: cardsPayload, side });
      const modeSlug = side === 'both' ? 'side-by-side' : side;
      const filename = `lifora-approved-${scope}-${modeSlug}-a4-sheet.pdf`;
      triggerFileDownload(blob, filename);
      await writeAuditLog({
        actorRole: role,
        action: `ADMIN_${scope.toUpperCase()}_APPROVED_${side.toUpperCase()}_A4_PDF`,
        category: 'cardProduction',
        resourceId: `count:${targetCards.length}`,
        updatedValue: filename,
      });
      onNotify(
        `Downloaded ${side === 'both' ? 'Side-by-Side Front & Back ' : ''}A4 sheet for ${targetCards.length} ${scope === 'selected' ? 'selected ' : ''}card(s) at 85.60 × 53.98 mm each.`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchSelectedPngs = async (targetCards: RenderedApprovedCard[]) => {
    if (targetCards.length === 0) return;
    setBusyAction('selected-pngs');
    try {
      for (const item of targetCards) {
        const blob =
          side === 'both'
            ? await generateSideBySidePngBlob({
                frontSvg: item.frontSvg,
                backSvg: item.backSvg,
              })
            : await svgToPngBlob(
                side === 'front' ? item.frontSvg : item.backSvg,
                CR80_CARD_SPEC.pxWidth300Dpi,
                CR80_CARD_SPEC.pxHeight300Dpi
              );
        const filename =
          side === 'both'
            ? `${item.patient.cardSerial}-front-back-side-by-side-1013x638each.png`
            : `${item.patient.cardSerial}-${side}-${CR80_CARD_SPEC.pxWidth300Dpi}x${CR80_CARD_SPEC.pxHeight300Dpi}.png`;
        triggerFileDownload(blob, filename);
      }
      await writeAuditLog({
        actorRole: role,
        action: `ADMIN_SELECTED_APPROVED_${side.toUpperCase()}_PNGS`,
        category: 'cardProduction',
        resourceId: `count:${targetCards.length}`,
        updatedValue: `${targetCards.length} PNGs @ 1013x638`,
      });
      onNotify(
        `Downloaded ${targetCards.length} ${side === 'both' ? 'side-by-side ' : `${side} `}PNG file(s) (1013 × 638 px per card).`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintCards = async (
    targetPatientIds: string[] | null,
    scope: 'SINGLE' | 'SELECTED' | 'ALL'
  ) => {
    setPrintTargetIds(targetPatientIds);
    const count = targetPatientIds ? targetPatientIds.length : renderedCards.length;
    await writeAuditLog({
      actorRole: role,
      action: `ADMIN_PRINT_APPROVED_${side.toUpperCase()}_${scope}`,
      category: 'cardProduction',
      resourceId: scope === 'SINGLE' && targetPatientIds?.[0] ? targetPatientIds[0] : `count:${count}`,
      updatedValue: `${side} CR80 85.60x53.98mm`,
    });
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const sideModeLabel =
    side === 'both' ? 'Front & Back' : side === 'front' ? 'Front Only' : 'Back Only';

  return (
    <div className="space-y-6">
      {/* Header & Strict ISO/IEC 7810 ID-1 CR80 Dimension Standards */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              User-Approved Cards Queue ({approvedPatients.length})
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              View Front &amp; Back side-by-side or switch to single-side batches. Select specific cards or export all at strict CR80 / ISO/IEC 7810 ID-1 dimensions.
            </p>
          </div>

          {/* Side-by-Side / Front / Back Toggle */}
          <div
            role="group"
            aria-label="Card side view toggle"
            className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200"
          >
            <button
              type="button"
              onClick={() => setSide('both')}
              className={`px-3.5 py-2 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
                side === 'both'
                  ? 'bg-[#11126B] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Front &amp; Back ({approvedPatients.length})
            </button>
            <button
              type="button"
              onClick={() => setSide('front')}
              className={`px-3.5 py-2 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
                side === 'front'
                  ? 'bg-[#11126B] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Front Cards ({approvedPatients.length})
            </button>
            <button
              type="button"
              onClick={() => setSide('back')}
              className={`px-3.5 py-2 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
                side === 'back'
                  ? 'bg-[#11126B] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Back Cards ({approvedPatients.length})
            </button>
          </div>
        </div>

        {/* Strict Size Spec Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
          <div>
            <span className="text-[11px] font-semibold text-slate-500 block">Inches (CR80 / ISO)</span>
            <span className="font-mono font-bold text-slate-900">
              {CR80_CARD_SPEC.widthIn.toFixed(3)} × {CR80_CARD_SPEC.heightIn.toFixed(3)} in ({CR80_CARD_SPEC.isoWidthIn.toFixed(3)} ISO)
            </span>
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-500 block">Millimeters</span>
            <span className="font-mono font-bold text-slate-900">
              {CR80_CARD_SPEC.widthMm.toFixed(2)} × {CR80_CARD_SPEC.heightMm.toFixed(2)} mm
            </span>
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-500 block">Centimeters</span>
            <span className="font-mono font-bold text-slate-900">
              {CR80_CARD_SPEC.widthCm.toFixed(2)} × {CR80_CARD_SPEC.heightCm.toFixed(2)} cm
            </span>
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-500 block">Pixels (300 DPI Print)</span>
            <span className="font-mono font-bold text-slate-900">
              {CR80_CARD_SPEC.pxWidth300Dpi} × {CR80_CARD_SPEC.pxHeight300Dpi} px
            </span>
          </div>
        </div>

        {/* Search, Filter, Selection Toggle & Batch All Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search name, serial, or slug..."
                className="pl-8 pr-7 py-1.5 text-xs border border-slate-300 rounded-lg w-56"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Clear approved card search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filter by template"
              value={templateFilter}
              onChange={(e) => setTemplateFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-700 font-medium"
            >
              <option value="all">All Templates</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by blood group"
              value={bloodFilter}
              onChange={(e) => setBloodFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-700 font-medium"
            >
              <option value="all">All Blood Groups</option>
              {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>

            {(searchTerm || templateFilter !== 'all' || bloodFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setTemplateFilter('all');
                  setBloodFilter('all');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}

            {renderedCards.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg whitespace-nowrap"
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#354BFF]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-slate-500" />
                )}
                {allVisibleSelected ? 'Deselect All' : `Select All (${renderedCards.length})`}
              </button>
            )}

            {selectedCards.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 underline"
              >
                Clear ({selectedCards.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={renderedCards.length === 0 || busyAction !== null}
              onClick={() => handlePrintCards(null, 'ALL')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print All {sideModeLabel} ({renderedCards.length})
            </button>

            <button
              type="button"
              disabled={renderedCards.length === 0 || busyAction !== null}
              onClick={() => handleBatchA4SheetPdf(renderedCards, 'all')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" />
              {busyAction === 'all-a4-pdf'
                ? 'Generating Sheet...'
                : side === 'both'
                  ? 'Download All Side-by-Side PDF'
                  : `Download All A4 Sheet (${side === 'front' ? 'Front' : 'Back'})`}
            </button>

            <button
              type="button"
              disabled={renderedCards.length === 0 || busyAction !== null}
              onClick={() => handleBatchCr80Pdf(renderedCards, 'all')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              {busyAction === 'all-cr80-pdf'
                ? 'Generating CR80 PDF...'
                : side === 'both'
                  ? 'Download All CR80 Duplex PDF'
                  : `Download All ${side === 'front' ? 'Front' : 'Back'} CR80 PDF`}
            </button>
          </div>
        </div>

        {/* Selected Cards Action Bar */}
        {renderedCards.length > 0 && (
          <div
            className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${
              selectedCards.length > 0
                ? 'bg-indigo-50/80 border-indigo-200'
                : 'bg-slate-50/70 border-slate-200'
            }`}
          >
            <div className="text-xs">
              {selectedCards.length > 0 ? (
                <span className="font-bold text-[#11126B]">
                  {selectedCards.length} of {renderedCards.length} ({sideModeLabel}) selected for print/download
                </span>
              ) : (
                <span className="text-slate-500">
                  Tip: Check the boxes on individual cards below to print or download only your selected cards.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedCards.length === 0 || busyAction !== null}
                onClick={() =>
                  handlePrintCards(
                    selectedCards.map((c) => c.patient.id),
                    'SELECTED'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Selected ({selectedCards.length})
              </button>

              <button
                type="button"
                disabled={selectedCards.length === 0 || busyAction !== null}
                onClick={() => handleBatchA4SheetPdf(selectedCards, 'selected')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-40 rounded-lg whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                {busyAction === 'selected-a4-pdf'
                  ? 'Generating...'
                  : side === 'both'
                    ? `Download Selected Side-by-Side PDF (${selectedCards.length})`
                    : `Download Selected A4 Sheet (${selectedCards.length})`}
              </button>

              <button
                type="button"
                disabled={selectedCards.length === 0 || busyAction !== null}
                onClick={() => handleBatchCr80Pdf(selectedCards, 'selected')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 rounded-lg whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                {busyAction === 'selected-cr80-pdf'
                  ? 'Generating...'
                  : side === 'both'
                    ? `Selected CR80 Duplex PDF (${selectedCards.length})`
                    : `Selected CR80 PDF (${selectedCards.length})`}
              </button>

              <button
                type="button"
                disabled={selectedCards.length === 0 || busyAction !== null}
                onClick={() => handleBatchSelectedPngs(selectedCards)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {busyAction === 'selected-pngs'
                  ? 'Downloading...'
                  : side === 'both'
                    ? `Selected Side-by-Side PNGs (${selectedCards.length})`
                    : `Selected PNGs (${selectedCards.length})`}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Cards Grid */}
      {rendering && renderedCards.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500 no-print">
          Rendering approved cards at CR80 resolution...
        </div>
      ) : renderedCards.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2 no-print">
          <p className="text-sm font-semibold text-slate-800">No User-Approved Cards Yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Once a customer selects a card template and clicks &ldquo;Approve Selected Card for Print&rdquo; in their dashboard, their card automatically appears here.
          </p>
        </div>
      ) : (
        <div
          className={
            side === 'both'
              ? 'grid grid-cols-1 gap-5 no-print'
              : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 no-print'
          }
        >
          {renderedCards.map((item) => {
            const isSelected = selectedIds.has(item.patient.id);
            const owner = ownerMap.get(item.patient.ownerId);
            const isAwaitingPayment =
              item.patient.cardStatus === 'pending_payment' && !item.patient.adminApprovedActive;
            const approvedAtText = item.patient.userCardApprovedAt
              ? new Date(item.patient.userCardApprovedAt).toLocaleString()
              : 'Approved';
            return (
              <div
                key={item.patient.id}
                className={`bg-white rounded-xl p-4 flex flex-col justify-between gap-3.5 shadow-sm transition-colors border ${
                  isSelected
                    ? 'border-[#354BFF] ring-2 ring-[#354BFF]/25 bg-indigo-50/15'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2.5 min-w-0 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectCard(item.patient.id)}
                        aria-label={`Select card for ${item.patient.fullName}`}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-[#354BFF] focus:ring-[#354BFF] cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          Patient: {item.patient.fullName}
                        </p>
                        {owner && (
                          <p className="text-[11px] font-medium text-indigo-700 truncate">
                            Account Owner: {owner.displayName || owner.email} ({owner.email})
                          </p>
                        )}
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {item.patient.cardSerial} · {item.templateName}
                        </p>
                      </div>
                    </label>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                        {side === 'both' ? 'FRONT + BACK' : side === 'front' ? 'FRONT' : 'BACK'}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                          isAwaitingPayment
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-blue-50 text-blue-800 border-blue-200'
                        }`}
                      >
                        {isAwaitingPayment ? 'Pre-Payment Approval Req' : 'Active / Paid'}
                      </span>
                    </div>
                  </div>

                  {side === 'both' ? (
                    <div
                      onClick={() => toggleSelectCard(item.patient.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleSelectCard(item.patient.id);
                        }
                      }}
                      title="Click to select or deselect card"
                      className="grid grid-cols-1 md:grid-cols-2 gap-4 cursor-pointer"
                    >
                      <div className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Front (85.60 × 53.98 mm)
                        </span>
                        <div
                          className="w-full aspect-[1011/638] overflow-hidden rounded-lg border border-indigo-200/80 bg-white [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                          dangerouslySetInnerHTML={{ __html: item.frontSvg }}
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Back (85.60 × 53.98 mm)
                        </span>
                        <div
                          className="w-full aspect-[1011/638] overflow-hidden rounded-lg border border-indigo-200/80 bg-white [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                          dangerouslySetInnerHTML={{ __html: item.backSvg }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div
                      onClick={() => toggleSelectCard(item.patient.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleSelectCard(item.patient.id);
                        }
                      }}
                      title="Click to select or deselect card"
                      className="w-full aspect-[1011/638] overflow-hidden rounded-lg border border-indigo-200/80 bg-white cursor-pointer [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                      dangerouslySetInnerHTML={{
                        __html: side === 'front' ? item.frontSvg : item.backSvg,
                      }}
                    />
                  )}

                  <p className="text-[11px] text-slate-500">
                    Approved: <span className="font-mono text-slate-700">{approvedAtText}</span>
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handlePrintCards([item.patient.id], 'SINGLE')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                  >
                    <Printer className="w-3 h-3" />
                    {side === 'both' ? 'Print Side-by-Side (CR80)' : 'Print CR80'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleDownloadSingleCr80Pdf(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
                  >
                    <FileText className="w-3 h-3" />
                    {side === 'both' ? 'Side-by-Side PDF' : 'PDF (85.6×54mm)'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleDownloadSinglePng(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg"
                  >
                    <Download className="w-3 h-3" />
                    {side === 'both' ? 'Side-by-Side PNG' : 'PNG (1013×638)'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleDownloadSingleSvg(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg"
                  >
                    <Download className="w-3 h-3" />
                    {side === 'both' ? 'Side-by-Side SVG' : 'SVG (CR80)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenInStudio(item.patient.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg ml-auto"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Studio
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Print-Only Exact CR80 Grid (cards only, no extra labels or size info) */}
      <div className="hidden print-only-sheet p-2">
        {side === 'both' ? (
          <div className="space-y-4">
            {cardsToPrint.map((item) => (
              <div key={`print-pair-${item.patient.id}`} className="cr80-print-pair">
                <div className="cr80-print-item">
                  <div
                    className="cr80-print-card"
                    dangerouslySetInnerHTML={{ __html: item.frontSvg }}
                  />
                </div>
                <div className="cr80-print-item">
                  <div
                    className="cr80-print-card"
                    dangerouslySetInnerHTML={{ __html: item.backSvg }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="cr80-print-grid">
            {cardsToPrint.map((item) => {
              const activeSvg = side === 'front' ? item.frontSvg : item.backSvg;
              return (
                <div key={`print-${item.patient.id}`} className="cr80-print-item">
                  <div
                    className="cr80-print-card"
                    dangerouslySetInnerHTML={{ __html: activeSvg }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
