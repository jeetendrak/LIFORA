import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crop,
  Maximize2,
  Minimize2,
  RotateCcw,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface TemplateArtworkCropModalProps {
  isOpen: boolean;
  sideLabel: 'Front' | 'Back';
  initialImageUrl?: string;
  onClose: () => void;
  onSave: (compressedDataUrl: string) => Promise<void> | void;
}

const CARD_W = 1011;
const CARD_H = 638;
const PREVIEW_W = 506;
const PREVIEW_H = Math.round((PREVIEW_W * CARD_H) / CARD_W); // 319 px exact CR80 aspect

const BACKDROP_PRESETS = ['#FFFFFF', '#F6F9FF', '#0C236B', '#0F172A'];

export function TemplateArtworkCropModal({
  isOpen,
  sideLabel,
  initialImageUrl,
  onClose,
  onSave,
}: TemplateArtworkCropModalProps) {
  const [sourceUrl, setSourceUrl] = useState<string>(initialImageUrl || '');
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [bgColor, setBgColor] = useState<string>('#FFFFFF');
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSourceUrl(initialImageUrl || '');
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
    setBgColor('#FFFFFF');
    setErrorMsg(null);
    setSaving(false);
  }, [isOpen, initialImageUrl]);

  useEffect(() => {
    if (!isOpen || !sourceUrl) {
      setLoadedImg(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    if (!sourceUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (cancelled) return;
      setLoadedImg(img);
      setErrorMsg(null);
    };
    img.onerror = () => {
      if (cancelled) return;
      setLoadedImg(null);
      setErrorMsg('Unable to load artwork image. Please upload a PNG, JPG, WebP, or SVG file below.');
    };
    img.src = sourceUrl;
    return () => {
      cancelled = true;
    };
  }, [isOpen, sourceUrl]);

  const drawFrame = (
    ctx: CanvasRenderingContext2D,
    targetW: number,
    targetH: number,
    img: HTMLImageElement,
    scaleMultiplier: number,
    dxPreview: number,
    dyPreview: number,
    backdrop: string
  ) => {
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, targetW, targetH);
    const ratio = targetW / PREVIEW_W;
    // Zoom = 1 corresponds to Auto-Fit (Contain) inside CR80 1011x638 frame
    const baseScale = Math.min(targetW / img.width, targetH / img.height);
    const drawW = img.width * baseScale * scaleMultiplier;
    const drawH = img.height * baseScale * scaleMultiplier;
    const x = (targetW - drawW) / 2 + dxPreview * ratio;
    const y = (targetH - drawH) / 2 + dyPreview * ratio;
    ctx.drawImage(img, x, y, drawW, drawH);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);

    if (loadedImg) {
      drawFrame(ctx, PREVIEW_W, PREVIEW_H, loadedImg, zoom, offsetX, offsetY, bgColor);
    } else {
      ctx.fillStyle = '#64748B';
      ctx.font = '600 13px Plus Jakarta Sans, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Upload ${sideLabel} Card Artwork to adjust`, PREVIEW_W / 2, PREVIEW_H / 2);
    }
  }, [loadedImg, zoom, offsetX, offsetY, bgColor, sideLabel]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const mime = (file.type || '').toLowerCase();
    const isImage = mime.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/i.test(file.name || '');
    if (!isImage) {
      setErrorMsg('Please select a PNG, JPG, WebP, or SVG artwork file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('Template artwork file must be under 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSourceUrl(String(reader.result || ''));
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setErrorMsg(null);
    };
    reader.onerror = () => {
      setErrorMsg('Failed to read selected artwork file.');
    };
    reader.readAsDataURL(file);
  };

  const handleAutoFitContain = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
  };

  const handleFillCover = () => {
    if (!loadedImg) return;
    const containScale = Math.min(PREVIEW_W / loadedImg.width, PREVIEW_H / loadedImg.height);
    const coverScale = Math.max(PREVIEW_W / loadedImg.width, PREVIEW_H / loadedImg.height);
    const factor = containScale > 0 ? coverScale / containScale : 1;
    setZoom(Number(Math.min(3.5, Math.max(1, factor)).toFixed(2)));
    setOffsetX(0);
    setOffsetY(0);
  };

  const handleReset = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
    setBgColor('#FFFFFF');
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!loadedImg) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      origX: offsetX,
      origY: offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffsetX(Math.max(-520, Math.min(520, Math.round(dragStartRef.current.origX + dx))));
    setOffsetY(Math.max(-360, Math.min(360, Math.round(dragStartRef.current.origY + dy))));
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleSave = async () => {
    if (!loadedImg) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const attempts = [
        { w: 1011, h: 638, q: 0.88 },
        { w: 1011, h: 638, q: 0.74 },
        { w: 856, h: 540, q: 0.74 },
        { w: 720, h: 454, q: 0.66 },
      ];

      for (const { w, h, q } of attempts) {
        const outCanvas = document.createElement('canvas');
        outCanvas.width = w;
        outCanvas.height = h;
        const ctx = outCanvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        drawFrame(ctx, w, h, loadedImg, zoom, offsetX, offsetY, bgColor);

        const webp = outCanvas.toDataURL('image/webp', q);
        if (webp.length <= 350000) {
          await onSave(webp);
          return;
        }
        const jpeg = outCanvas.toDataURL('image/jpeg', q);
        if (jpeg.length <= 350000) {
          await onSave(jpeg);
          return;
        }
      }
      setErrorMsg('Image exceeds storage size limit even after compression. Try a slightly lower-resolution source image.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export adjusted artwork.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/65 backdrop-blur-[2px] flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={`Adjust ${sideLabel} Template Artwork`}
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden max-h-[94vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Crop className="w-4 h-4 text-[#354BFF]" />
              Adjust {sideLabel} Card Artwork (85.60 × 53.98 mm · CR80)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              This image will render strictly on the <strong className="text-slate-700">{sideLabel} side</strong> of the card. Drag freely or use Auto-Fit, Fill, Resize, and Move controls.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close artwork adjuster"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Interactive CR80 Drag Stage */}
          <div className="lg:col-span-7 flex flex-col items-center space-y-2.5">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ aspectRatio: '1011 / 638' }}
              className={`relative w-full max-w-[506px] bg-slate-100 border-2 border-[#354BFF]/65 rounded-[17px] overflow-hidden select-none touch-none shadow-sm ${
                loadedImg ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''
              }`}
              title={`Drag to move ${sideLabel.toLowerCase()} card artwork`}
            >
              <canvas
                ref={canvasRef}
                width={PREVIEW_W}
                height={PREVIEW_H}
                className="w-full h-full block"
              />
              {/* Subtle safe-zone dashed inner frame */}
              <div className="pointer-events-none absolute inset-3 rounded-xl border border-dashed border-slate-400/55" />
            </div>
            <div className="flex flex-wrap items-center justify-between w-full max-w-[506px] text-[11px] text-slate-500 gap-2">
              <span>Drag artwork inside frame to reposition</span>
              <span className="font-mono tabular-nums">
                Zoom {Math.round(zoom * 100)}% · X:{offsetX}px Y:{offsetY}px
              </span>
            </div>
            {errorMsg && (
              <p className="w-full max-w-[506px] text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {errorMsg}
              </p>
            )}
          </div>

          {/* Fit, Resize, Move & Background Controls */}
          <div className="lg:col-span-5 space-y-4">
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                1. Fit &amp; Resize
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={handleAutoFitContain}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 rounded-lg text-slate-800 whitespace-nowrap"
                  title="Scale entire image to fit inside the card without cropping"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-[#354BFF]" />
                  Auto-Fit Whole Image
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={handleFillCover}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 rounded-lg text-slate-800 whitespace-nowrap"
                  title="Scale to cover edge-to-edge across the entire card"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-[#354BFF]" />
                  Fill Card Edges
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Scale / Zoom</span>
                <span className="font-mono text-slate-500 tabular-nums">{Math.round(zoom * 100)}%</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.1).toFixed(2))))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  aria-label="Zoom out artwork"
                >
                  <ZoomOut className="w-3.5 h-3.5 text-slate-700" />
                </button>
                <input
                  type="range"
                  min={0.3}
                  max={3.5}
                  step={0.05}
                  value={zoom}
                  disabled={!loadedImg}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="flex-1 accent-[#354BFF]"
                />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.1).toFixed(2))))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  aria-label="Zoom in artwork"
                >
                  <ZoomIn className="w-3.5 h-3.5 text-slate-700" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                2. Move / Nudge Position
              </span>
              <div className="grid grid-cols-3 gap-1.5 w-44">
                <div />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetY((y) => Math.max(-360, y - 10))}
                  className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-40"
                  title="Move Up"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <div />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetX((x) => Math.max(-520, x - 10))}
                  className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-40"
                  title="Move Left"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => {
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 disabled:opacity-40"
                  title="Center artwork"
                >
                  Center
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetX((x) => Math.min(520, x + 10))}
                  className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-40"
                  title="Move Right"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <div />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetY((y) => Math.min(360, y + 10))}
                  className="p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-40"
                  title="Move Down"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <div />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                3. Margin Fill Color (When Auto-Fitted)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {BACKDROP_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setBgColor(hex)}
                    className={`w-7 h-7 rounded-lg border-2 ${
                      bgColor.toUpperCase() === hex ? 'border-[#354BFF] ring-2 ring-[#354BFF]/25' : 'border-slate-300'
                    }`}
                    style={{ backgroundColor: hex }}
                    title={`Background ${hex}`}
                    aria-label={`Set margin background ${hex}`}
                  />
                ))}
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  className="h-7 w-10 rounded border border-slate-300 cursor-pointer"
                  aria-label="Custom background fill color"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {sourceUrl ? 'Replace Image' : `Upload ${sideLabel} Image`}
              </button>
              <button
                type="button"
                disabled={!loadedImg}
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-40 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!loadedImg || saving}
            onClick={handleSave}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
          >
            {saving ? 'Applying Artwork...' : `Apply ${sideLabel} Artwork`}
          </button>
        </div>
      </div>
    </div>
  );
}
