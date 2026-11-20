import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Crop,
  Maximize2,
  Minimize2,
  RotateCcw,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface CardPhotoEditorModalProps {
  isOpen: boolean;
  initialPhotoUrl?: string;
  frameShape?: 'circle' | 'rounded';
  saving?: boolean;
  onClose: () => void;
  onSave: (croppedDataUrl: string) => Promise<void> | void;
}

const PREVIEW_SIZE = 280;
const EXPORT_SIZE = 380;

export function CardPhotoEditorModal({
  isOpen,
  initialPhotoUrl,
  frameShape = 'circle',
  saving = false,
  onClose,
  onSave,
}: CardPhotoEditorModalProps) {
  const [sourceUrl, setSourceUrl] = useState<string>(initialPhotoUrl || '');
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [dragging, setDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSourceUrl(initialPhotoUrl || '');
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
    setErrorMsg(null);
  }, [isOpen, initialPhotoUrl]);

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
      if (!cancelled) {
        setLoadedImg(img);
        setErrorMsg(null);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        setLoadedImg(null);
        setErrorMsg('Unable to load image for editing. Upload a fresh photo file below.');
      }
    };
    img.src = sourceUrl;
    return () => {
      cancelled = true;
    };
  }, [isOpen, sourceUrl]);

  const drawFrame = (
    ctx: CanvasRenderingContext2D,
    size: number,
    img: HTMLImageElement,
    scaleMultiplier: number,
    dxPreview: number,
    dyPreview: number
  ) => {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    const ratio = size / PREVIEW_SIZE;
    const baseScale = Math.min(size / img.width, size / img.height);
    const drawW = img.width * baseScale * scaleMultiplier;
    const drawH = img.height * baseScale * scaleMultiplier;
    const x = (size - drawW) / 2 + dxPreview * ratio;
    const y = (size - drawH) / 2 + dyPreview * ratio;
    ctx.drawImage(img, x, y, drawW, drawH);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#F8FAFF';
    ctx.fillRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);

    if (loadedImg) {
      drawFrame(ctx, PREVIEW_SIZE, loadedImg, zoom, offsetX, offsetY);
    } else {
      ctx.fillStyle = '#64748B';
      ctx.font = '600 13px Plus Jakarta Sans, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Upload a photo to edit', PREVIEW_SIZE / 2, PREVIEW_SIZE / 2);
    }
  }, [loadedImg, zoom, offsetX, offsetY]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setSourceUrl(String(reader.result));
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
    };
    reader.readAsDataURL(file);
  };

  const handleFitCover = () => {
    if (!loadedImg) return;
    const coverFactor = Math.max(loadedImg.width, loadedImg.height) / Math.min(loadedImg.width, loadedImg.height);
    setZoom(Number(Math.min(3.5, Math.max(1, coverFactor)).toFixed(2)));
    setOffsetX(0);
    setOffsetY(0);
  };

  const handleAutoFit = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
  };

  const handleReset = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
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
    setOffsetX(Math.max(-320, Math.min(320, Math.round(dragStartRef.current.origX + dx))));
    setOffsetY(Math.max(-320, Math.min(320, Math.round(dragStartRef.current.origY + dy))));
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleSave = async () => {
    if (!loadedImg) return;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = EXPORT_SIZE;
    outCanvas.height = EXPORT_SIZE;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return;
    drawFrame(ctx, EXPORT_SIZE, loadedImg, zoom, offsetX, offsetY);

    let dataUrl = outCanvas.toDataURL('image/jpeg', 0.9);
    if (dataUrl.length > 180000) {
      dataUrl = outCanvas.toDataURL('image/jpeg', 0.78);
    }
    await onSave(dataUrl);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Card Photo"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Crop className="w-4 h-4 text-[#354BFF]" />
              Edit &amp; Crop Card Photo
            </h3>
            <p className="text-xs text-slate-500">
              Drag the image freely or use the controls below to resize, crop, and position.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close photo editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
          {/* Interactive Free-Flow Drag Viewport */}
          <div className="md:col-span-6 flex flex-col items-center space-y-2.5">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={`relative w-[280px] h-[280px] bg-slate-100 border-2 border-[#354BFF]/60 overflow-hidden select-none touch-none ${
                frameShape === 'circle' ? 'rounded-full' : 'rounded-2xl'
              } ${loadedImg ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
              title="Drag to move photo freely"
            >
              <canvas ref={canvasRef} width={PREVIEW_SIZE} height={PREVIEW_SIZE} className="w-full h-full block" />
              <div
                className={`pointer-events-none absolute inset-0 border border-dashed border-white/70 ${
                  frameShape === 'circle' ? 'rounded-full' : 'rounded-2xl'
                }`}
              />
            </div>
            <p className="text-[11px] text-slate-500 text-center">
              Drag directly inside the {frameShape === 'circle' ? 'circle' : 'frame'} to reposition
            </p>
          </div>

          {/* Controls: Zoom, Move, Fit/Crop, Upload */}
          <div className="md:col-span-6 space-y-4">
            {/* Size / Zoom */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span>Photo Size / Zoom</span>
                <span className="font-mono tabular-nums text-[#354BFF]">{Math.round(zoom * 100)}%</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setZoom((z) => Number(Math.max(0.3, z - 0.1).toFixed(2)))}
                  className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40"
                  title="Decrease Size"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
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
                  onClick={() => setZoom((z) => Number(Math.min(3.5, z + 0.1).toFixed(2)))}
                  className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40"
                  title="Increase Size"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={handleAutoFit}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 rounded-md"
                >
                  Auto-Fit
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={handleFitCover}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-50 text-[#354BFF] border border-indigo-200 hover:bg-indigo-100 rounded-md"
                >
                  <Crop className="w-3 h-3" />
                  Crop / Fill Frame
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setZoom((z) => Number(Math.min(3.5, z + 0.15).toFixed(2)))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                  title="Zoom In"
                >
                  <Maximize2 className="w-3 h-3" />
                  +
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setZoom((z) => Number(Math.max(0.3, z - 0.15).toFixed(2)))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                  title="Zoom Out"
                >
                  <Minimize2 className="w-3 h-3" />
                  -
                </button>
              </div>
            </div>

            {/* Position / Move Controls */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span>Move (Top / Bottom / Left / Right)</span>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5 max-w-[196px] mx-auto">
                <div />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetY((y) => Math.max(-320, y - 10))}
                  className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-700"
                  title="Move Top"
                >
                  <ArrowUp className="w-3 h-3" />
                  Top
                </button>
                <div />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetX((x) => Math.max(-320, x - 10))}
                  className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-700"
                  title="Move Left"
                >
                  <ArrowLeft className="w-3 h-3" />
                  Left
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => {
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-[10px] font-bold text-slate-700"
                  title="Center"
                >
                  Center
                </button>
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetX((x) => Math.min(320, x + 10))}
                  className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-700"
                  title="Move Right"
                >
                  Right
                  <ArrowRight className="w-3 h-3" />
                </button>
                <div />
                <button
                  type="button"
                  disabled={!loadedImg}
                  onClick={() => setOffsetY((y) => Math.min(320, y + 10))}
                  className="px-2 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 flex items-center justify-center gap-1 text-[10px] font-semibold text-slate-700"
                  title="Move Bottom"
                >
                  <ArrowDown className="w-3 h-3" />
                  Bottom
                </button>
                <div />
              </div>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Different Photo
              </button>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="mx-5 mb-3 px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
            {errorMsg}
          </div>
        )}

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!loadedImg || saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] disabled:opacity-50 rounded-lg"
          >
            <Check className="w-3.5 h-3.5" />
            {saving ? 'Saving Photo...' : 'Apply & Save Photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
