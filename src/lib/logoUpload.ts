export const LOGO_UPLOAD_SPECS = {
  recommendedWidth: 512,
  recommendedHeight: 160,
  dimensionsLabel: '512 × 160 px (auto-fits any aspect ratio proportionally)',
  maxSizeBytes: 2 * 1024 * 1024,
  maxSizeLabel: '2 MB',
  supportedFormatsLabel: 'PNG, JPG / JPEG, WEBP, SVG',
  acceptAttr: '.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml',
} as const;

export interface AutoFittedLogoResult {
  dataUrl: string;
  originalWidth: number;
  originalHeight: number;
  fittedWidth: number;
  fittedHeight: number;
  sizeKb: number;
  format: string;
}

function detectLogoMime(file: File): string {
  const mime = (file.type || '').toLowerCase();
  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    mime === 'image/svg+xml'
  ) {
    return mime;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return '';
}

function sanitizeSvgMarkup(rawSvg: string): string {
  let svg = rawSvg
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/javascript:/gi, '');

  if (!/preserveAspectRatio\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg preserveAspectRatio="xMidYMid meet"');
  }
  return svg.trim();
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the uploaded logo image.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read uploaded file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read uploaded file.'));
    reader.readAsDataURL(file);
  });
}

function findNonTransparentBounds(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): { sx: number; sy: number; sw: number; sh: number } {
  try {
    const { data } = ctx.getImageData(0, 0, width, height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const alpha = data[rowOffset + x * 4 + 3];
        if (alpha > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX >= minX && maxY >= minY) {
      return {
        sx: minX,
        sy: minY,
        sw: maxX - minX + 1,
        sh: maxY - minY + 1,
      };
    }
  } catch {
    // Fallback to full canvas dimensions
  }
  return { sx: 0, sy: 0, sw: width, sh: height };
}

async function autoFitRasterDataUrl(
  srcDataUrl: string,
  mimeLabel: string
): Promise<AutoFittedLogoResult> {
  const img = await loadImageElement(srcDataUrl);
  const originalWidth = img.naturalWidth || LOGO_UPLOAD_SPECS.recommendedWidth;
  const originalHeight = img.naturalHeight || LOGO_UPLOAD_SPECS.recommendedHeight;

  const capScale = Math.min(1, 2048 / Math.max(originalWidth, originalHeight));
  const workW = Math.max(1, Math.round(originalWidth * capScale));
  const workH = Math.max(1, Math.round(originalHeight * capScale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const workCtx = workCanvas.getContext('2d');
  if (!workCtx) throw new Error('Canvas 2D context is not available.');
  workCtx.drawImage(img, 0, 0, workW, workH);

  const { sx, sy, sw, sh } = findNonTransparentBounds(workCtx, workW, workH);

  const scale = Math.min(
    LOGO_UPLOAD_SPECS.recommendedWidth / sw,
    LOGO_UPLOAD_SPECS.recommendedHeight / sh,
    2
  );
  const fittedWidth = Math.max(1, Math.round(sw * scale));
  const fittedHeight = Math.max(1, Math.round(sh * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = fittedWidth;
  outCanvas.height = fittedHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('Canvas 2D context is not available.');
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, fittedWidth, fittedHeight);

  let dataUrl = outCanvas.toDataURL('image/png');
  let format = mimeLabel === 'SVG' ? 'PNG (auto-fitted from SVG)' : 'PNG (auto-fit)';
  if (dataUrl.length > 260_000) {
    dataUrl = outCanvas.toDataURL('image/webp', 0.9);
    format = 'WEBP (auto-fit)';
  }

  return {
    dataUrl,
    originalWidth,
    originalHeight,
    fittedWidth,
    fittedHeight,
    sizeKb: Math.max(1, Math.round((dataUrl.length * 0.75) / 1024)),
    format,
  };
}

export async function autoFitBrandLogo(file: File): Promise<AutoFittedLogoResult> {
  if (!file || file.size === 0) {
    throw new Error('Please choose a non-empty logo file.');
  }

  const mime = detectLogoMime(file);
  if (!mime) {
    throw new Error(`Unsupported file format. Allowed formats: ${LOGO_UPLOAD_SPECS.supportedFormatsLabel}.`);
  }

  if (file.size > LOGO_UPLOAD_SPECS.maxSizeBytes) {
    throw new Error(
      `Logo file size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the ${LOGO_UPLOAD_SPECS.maxSizeLabel} limit.`
    );
  }

  if (mime === 'image/svg+xml') {
    const rawText = await file.text();
    if (!/<svg\b/i.test(rawText)) {
      throw new Error('Invalid SVG file: missing <svg> root element.');
    }
    const sanitized = sanitizeSvgMarkup(rawText);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitized)}`;

    if (svgDataUrl.length <= 220_000) {
      return {
        dataUrl: svgDataUrl,
        originalWidth: LOGO_UPLOAD_SPECS.recommendedWidth,
        originalHeight: LOGO_UPLOAD_SPECS.recommendedHeight,
        fittedWidth: LOGO_UPLOAD_SPECS.recommendedWidth,
        fittedHeight: LOGO_UPLOAD_SPECS.recommendedHeight,
        sizeKb: Math.max(1, Math.round(svgDataUrl.length / 1024)),
        format: 'SVG (auto-fit)',
      };
    }

    return autoFitRasterDataUrl(svgDataUrl, 'SVG');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const label = mime === 'image/jpeg' ? 'JPG' : mime === 'image/webp' ? 'WEBP' : 'PNG';
  return autoFitRasterDataUrl(rawDataUrl, label);
}
