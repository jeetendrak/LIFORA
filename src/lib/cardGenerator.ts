import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import type { CardFooterConfig, CardTemplate, PatientProfile } from '../types/lifora';

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function generateQrSvgString(url: string, color = '#11126B', watermarked = false): Promise<string> {
  const safeDark = color === '#10B981' || color === '#0EA5E9' ? '#11126B' : color;
  const rawSvg = await QRCode.toString(url, {
    type: 'svg',
    margin: 2,
    width: 360,
    color: {
      dark: safeDark,
      light: '#FFFFFF',
    },
    errorCorrectionLevel: 'H',
  });

  if (!watermarked) return rawSvg;

  return rawSvg.replace(
    '</svg>',
    `<g opacity="0.34" transform="rotate(-28 180 180)">
      <rect x="-40" y="155" width="440" height="48" fill="#11126B" />
      <text x="180" y="185" text-anchor="middle" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="700" letter-spacing="2">LIFORA PREVIEW</text>
    </g></svg>`
  );
}

export async function generateQrDataUrl(url: string, color = '#11126B'): Promise<string> {
  return QRCode.toDataURL(url, {
    margin: 2,
    width: 1024,
    color: {
      dark: color,
      light: '#FFFFFF',
    },
    errorCorrectionLevel: 'H',
  });
}

export async function generateCardFrontSvg(params: {
  patient: PatientProfile;
  template: CardTemplate;
  footer: CardFooterConfig;
  publicUrl: string;
  watermarked: boolean;
}): Promise<string> {
  const { patient, template, footer, publicUrl, watermarked } = params;
  const accent =
    template.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const secondary =
    template.secondaryColor && template.secondaryColor !== '#10B981' ? template.secondaryColor : '#11126B';

  const qrRaw = await QRCode.toString(publicUrl, {
    type: 'svg',
    margin: 1,
    width: 246,
    color: { dark: '#11126B', light: '#FFFFFF' },
    errorCorrectionLevel: 'H',
  });

  const qrInner = qrRaw
    .replace(/^<svg[^>]*>/, '')
    .replace(/<\/svg>$/, '');

  const qrViewBoxMatch = qrRaw.match(/viewBox="0 0 (\d+) (\d+)"/);
  const qrSize = qrViewBoxMatch ? Number(qrViewBoxMatch[1]) : 33;
  const qrScale = 246 / qrSize;

  const watermarkOverlay = watermarked
    ? `
      <g opacity="0.16" transform="rotate(-22 505 319)">
        <text x="505" y="140" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="34" font-weight="800" letter-spacing="6">LIFORA PREVIEW · NOT FOR PRODUCTION</text>
        <text x="505" y="319" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="38" font-weight="800" letter-spacing="6">LIFORA PREVIEW · NOT FOR PRODUCTION</text>
        <text x="505" y="495" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="34" font-weight="800" letter-spacing="6">LIFORA PREVIEW · NOT FOR PRODUCTION</text>
      </g>`
    : '';

  const footerItems: string[] = [];
  if (footer.footerVisible) {
    if (footer.websiteVisible && footer.websiteUrl) {
      footerItems.push(escapeXml(footer.websiteUrl));
    }
    if (footer.contactVisible && footer.contactNumber) {
      footerItems.push(escapeXml(footer.contactNumber));
    }
  }
  const footerContactLine = footerItems.join('   ·   ');
  const promoText = footer.footerVisible && footer.promoMessage
    ? escapeXml(footer.promoMessage)
    : 'SCAN QR CODE OR TAP ON PHONE / NFC READER FOR PATIENT RECORD';
  const fullName = patient.fullName || 'Patient Name';
  const hasPhoto = Boolean(patient.photoUrl && patient.photoUrl.trim().length > 0);
  const nameFontSize = hasPhoto
    ? fullName.length > 20
      ? 23
      : 27
    : fullName.length > 26
      ? 25
      : 31;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="1011" height="638">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="65%" stop-color="#F7F9FF" />
      <stop offset="100%" stop-color="#EEF2FF" />
    </linearGradient>
    <linearGradient id="sashGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="55%" stop-color="#2826A2" />
      <stop offset="100%" stop-color="${escapeXml(accent)}" />
    </linearGradient>
    <linearGradient id="cyanVioletGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="50%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="ribbonGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="58%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <clipPath id="cardClip">
      <rect x="0" y="0" width="1011" height="638" rx="34" />
    </clipPath>
    <clipPath id="photoClip">
      <rect x="498" y="182" width="112" height="112" rx="14" />
    </clipPath>
  </defs>

  <g clip-path="url(#cardClip)">
    <rect width="1011" height="638" fill="url(#bgGrad)" />

    ${template.showPlusPattern !== false ? `
    <g stroke="#9CAAF6" stroke-width="2" fill="none" opacity="0.38">
      <path d="M510 198 h14 v-14 h14 v14 h14 v14 h-14 v14 h-14 v-14 h-14 z" />
      <path d="M565 245 h10 v-10 h10 v10 h10 v10 h-10 v10 h-10 v-10 h-10 z" />
      <path d="M530 278 h12 v-12 h12 v12 h12 v12 h-12 v12 h-12 v-12 h-12 z" />
    </g>` : ''}

    ${template.showHexPattern !== false ? `
    <g stroke="#9CAAF6" stroke-width="1.6" fill="none" opacity="0.32">
      <polygon points="75,495 95,483 115,495 115,519 95,531 75,519" />
      <polygon points="115,495 135,483 155,495 155,519 135,531 115,519" />
      <polygon points="95,531 115,519 135,531 135,555 115,567 95,555" />
      <polygon points="155,495 175,483 195,495 195,519 175,531 155,519" />
    </g>` : ''}

    <!-- Signature Brand Diagonal Sash (Top-Right) -->
    <polygon points="485,0 515,0 450,144 420,144" fill="url(#cyanVioletGrad)" />
    <polygon points="515,0 1011,0 1011,144 450,144" fill="url(#sashGrad)" />
    <text x="955" y="66" text-anchor="end" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="27" font-weight="800" letter-spacing="1.5">EMERGENCY HEALTH ID</text>
    <text x="955" y="98" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="13" font-weight="700" letter-spacing="1.8">ENCRYPTED NFC · QR CREDENTIAL</text>

    <!-- Pure-White Top-Left Brand Mark & Full LIFORA Wordmark -->
    <g transform="translate(54, 34)">
      <path d="M20 8 a6 6 0 0 1 6 -6 h12 a6 6 0 0 1 6 6 v12 h12 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-12 v12 a6 6 0 0 1 -6 6 h-12 a6 6 0 0 1 -6 -6 v-12 h-12 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6 h12 z" fill="url(#sashGrad)" />
      <path d="M8 32 h12 l4 -11 l6 22 l5 -16 l3 5 h14" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M54 8 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.2" fill="none" stroke-linecap="round" />
      <path d="M54 1 a23 23 0 0 1 23 23" stroke="#56DFFF" stroke-width="2.8" fill="none" stroke-linecap="round" />
      <text x="86" y="46" font-family="Plus Jakarta Sans, sans-serif" font-size="42" font-weight="800" letter-spacing="1"><tspan fill="#11126B">LIF</tspan><tspan fill="url(#cyanVioletGrad)">O</tspan><tspan fill="#11126B">RA</tspan></text>
      <text x="252" y="22" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="11" font-weight="700">TM</text>
      <text x="86" y="72" fill="#3E56DF" font-family="DM Sans, sans-serif" font-size="13" font-weight="600">Tap to Access Medical Information</text>
    </g>

    <!-- Cardholder Identity Block -->
    <text x="56" y="188" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="12" font-weight="700" letter-spacing="1.6">CARDHOLDER</text>
    <text x="56" y="232" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="${nameFontSize}" font-weight="800">${escapeXml(fullName.slice(0, hasPhoto ? 24 : 32))}</text>

    <rect x="56" y="254" width="166" height="38" rx="8" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.5" />
    <text x="139" y="279" text-anchor="middle" fill="#B91C1C" font-family="JetBrains Mono, monospace" font-size="15.5" font-weight="700">BLOOD: ${escapeXml(patient.bloodGroup || 'O+')}</text>

    <rect x="234" y="254" width="188" height="38" rx="8" fill="#EEF2FF" stroke="#9CAAF6" stroke-width="1.5" />
    <text x="328" y="279" text-anchor="middle" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="13.5" font-weight="700">${patient.organDonor ? 'ORGAN DONOR: YES' : 'VERIFIED HEALTH ID'}</text>

    ${hasPhoto ? `
    <!-- Auto-Fitted Patient Photograph -->
    <rect x="495" y="179" width="118" height="118" rx="16" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <image href="${escapeXml(patient.photoUrl || '')}" x="498" y="182" width="112" height="112" preserveAspectRatio="xMidYMid slice" clip-path="url(#photoClip)" />
    ` : ''}

    <!-- Serial Ribbon with Cyan Glow Highlight -->
    <rect x="0" y="328" width="582" height="4" fill="url(#cyanVioletGrad)" />
    <polygon points="0,332 574,332 604,362 574,392 0,392" fill="url(#ribbonGrad)" />
    <text x="56" y="369" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="1.1">LIFORA ID: ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}</text>

    <!-- Scan / NFC Instruction -->
    <g transform="translate(56, 424)">
      <rect x="0" y="0" width="46" height="58" rx="8" fill="#EEF2FF" stroke="#11126B" stroke-width="2.2" />
      <path d="M12 18 h22 M12 29 h22 M12 40 h14" stroke="#354BFF" stroke-width="2.6" stroke-linecap="round" />
      <text x="64" y="23" fill="#050505" font-family="DM Sans, sans-serif" font-size="15" font-weight="700">${promoText.slice(0, 48)}</text>
      <text x="64" y="48" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600">NFC TAP + QR VERIFIED · ${escapeXml(patient.publicSlug)}</text>
    </g>

    <!-- High-Contrast QR Code Module -->
    <rect x="646" y="178" width="308" height="316" rx="22" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <path d="M646 212 v-14 a20 20 0 0 1 20 -20 h14" stroke="#354BFF" stroke-width="4" fill="none" stroke-linecap="round" />
    <path d="M920 178 h14 a20 20 0 0 1 20 20 v14" stroke="#8B3FF2" stroke-width="4" fill="none" stroke-linecap="round" />
    <g transform="translate(677, 194) scale(${qrScale.toFixed(4)})">
      ${qrInner}
    </g>
    <text x="800" y="476" text-anchor="middle" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="11.5" font-weight="700" letter-spacing="1.4">SCAN QR FOR MEDICAL RECORD</text>

    <!-- Caduceus Emblem -->
    ${template.showCaduceus !== false ? `
    <g transform="translate(918, 506)" stroke="#3E56DF" stroke-width="2.4" fill="none" opacity="0.88">
      <line x1="20" y1="0" x2="20" y2="54" />
      <circle cx="20" cy="4" r="4" fill="#3E56DF" />
      <path d="M4 12 Q20 22 36 12" />
      <path d="M10 22 Q20 28 30 22 Q12 34 28 42 Q15 48 20 52" />
    </g>` : ''}

    <!-- Configurable Card Footer Strip -->
    ${footer.footerVisible ? `
    <rect x="0" y="574" width="1011" height="64" fill="#11126B" />
    <rect x="0" y="574" width="1011" height="4" fill="url(#cyanVioletGrad)" />
    <text x="56" y="612" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="14" font-weight="500">${footerContactLine || 'https://lifora.health'}</text>
    <text x="955" y="612" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">EMERGENCY MEDICAL PASS</text>
    ` : ''}

    ${watermarkOverlay}
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
}

export async function generateCardBackSvg(params: {
  patient: PatientProfile;
  template: CardTemplate;
  footer: CardFooterConfig;
  watermarked: boolean;
}): Promise<string> {
  const { patient, template, footer, watermarked } = params;
  const accent =
    template.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const primaryContact = patient.emergencyContacts?.[0];

  const watermarkOverlay = watermarked
    ? `
      <g opacity="0.16" transform="rotate(-22 505 319)">
        <text x="505" y="170" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="34" font-weight="800" letter-spacing="6">LIFORA PREVIEW · NOT FOR PRODUCTION</text>
        <text x="505" y="330" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="38" font-weight="800" letter-spacing="6">LIFORA PREVIEW · NOT FOR PRODUCTION</text>
        <text x="505" y="490" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="34" font-weight="800" letter-spacing="6">LIFORA PREVIEW · NOT FOR PRODUCTION</text>
      </g>`
    : '';

  const footerItems: string[] = [];
  if (footer.footerVisible) {
    if (footer.websiteVisible && footer.websiteUrl) footerItems.push(escapeXml(footer.websiteUrl));
    if (footer.contactVisible && footer.contactNumber) footerItems.push(escapeXml(footer.contactNumber));
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="1011" height="638">
  <defs>
    <linearGradient id="backStripe" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="50%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <clipPath id="backClip">
      <rect x="0" y="0" width="1011" height="638" rx="34" />
    </clipPath>
  </defs>
  <g clip-path="url(#backClip)">
    <rect width="1011" height="638" fill="#FFFFFF" />
    <rect x="0" y="0" width="1011" height="92" fill="#11126B" />
    <rect x="0" y="88" width="1011" height="4" fill="url(#backStripe)" />
    <text x="56" y="57" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="24" font-weight="700" letter-spacing="1">LIFORA EMERGENCY MEDICAL SUMMARY</text>
    <text x="955" y="57" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${escapeXml(patient.cardSerial)}</text>

    <!-- Medical Summary Grid -->
    <text x="56" y="150" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">PATIENT</text>
    <text x="56" y="180" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="24" font-weight="700">${escapeXml(patient.fullName)}</text>

    <text x="640" y="150" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">BLOOD GROUP</text>
    <text x="640" y="182" fill="#DC2626" font-family="JetBrains Mono, monospace" font-size="28" font-weight="700">${escapeXml(patient.bloodGroup)}</text>

    <text x="820" y="150" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">ORGAN DONOR</text>
    <text x="820" y="180" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700">${patient.organDonor ? 'YES' : 'NO'}</text>

    <line x1="56" y1="212" x2="955" y2="212" stroke="#9CAAF6" stroke-width="1.5" />

    <text x="56" y="252" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">CRITICAL ALLERGIES</text>
    <text x="56" y="282" fill="#050505" font-family="DM Sans, sans-serif" font-size="18" font-weight="600">${escapeXml((patient.allergies || 'None reported').slice(0, 75))}</text>

    <text x="56" y="335" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">CHRONIC CONDITIONS &amp; MEDICATIONS</text>
    <text x="56" y="365" fill="#050505" font-family="DM Sans, sans-serif" font-size="17" font-weight="500">${escapeXml(((patient.conditions || 'None') + ' · ' + (patient.medications || 'None')).slice(0, 80))}</text>

    <line x1="56" y1="398" x2="955" y2="398" stroke="#9CAAF6" stroke-width="1.5" />

    <text x="56" y="438" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">EMERGENCY CONTACT</text>
    <text x="56" y="468" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700">${primaryContact ? escapeXml(`${primaryContact.name} (${primaryContact.relation}) — ${primaryContact.phone}`) : 'Not specified'}</text>

    <text x="56" y="514" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">PHYSICIAN / HOSPITAL</text>
    <text x="56" y="544" fill="#050505" font-family="DM Sans, sans-serif" font-size="17" font-weight="500">${escapeXml([patient.doctorName, patient.hospitalName, patient.ambulanceNumber].filter(Boolean).join(' · ') || 'Tap NFC or scan QR for live clinical contacts')}</text>

    ${footer.footerVisible ? `
    <rect x="0" y="578" width="1011" height="60" fill="#EEF2FF" />
    <text x="56" y="614" fill="#11126B" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600">${footerItems.join('   ·   ') || 'https://lifora.health'}</text>
    <text x="955" y="614" text-anchor="end" fill="${escapeXml(accent)}" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700">TAP OR SCAN FOR LIVE UPDATES</text>
    ` : ''}

    ${watermarkOverlay}
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function svgToPngBlob(svgString: string, width = 2022, height = 1276): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas 2D context unavailable'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode PNG'));
      }, 'image/png', 1.0);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to render SVG into image'));
    };
    img.src = url;
  });
}

export async function generatePrintReadyCardPdf(params: {
  frontSvg: string;
  backSvg: string;
  patient: PatientProfile;
}): Promise<Blob> {
  const [frontPng, backPng] = await Promise.all([
    svgToPngBlob(params.frontSvg, 1600, 1010),
    svgToPngBlob(params.backSvg, 1600, 1010),
  ]);

  const blobToDataUrl = (b: Blob) =>
    new Promise<string>((res) => {
      const r = new FileReader();
      r.onloadend = () => res(String(r.result));
      r.readAsDataURL(b);
    });

  const [frontData, backData] = await Promise.all([
    blobToDataUrl(frontPng),
    blobToDataUrl(backPng),
  ]);

  // CR80 standard print sheet (A4 portrait with front + back at exact 85.6mm x 54mm + crop guide)
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text(`LIFORA Production Print Sheet — ${params.patient.fullName}`, 18, 20);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.text(`Card Serial: ${params.patient.cardSerial}   |   Public Slug: ${params.patient.publicSlug}   |   CR80 Size: 85.6mm x 54.0mm`, 18, 27);

  // Front Card at 1.5x preview scale (128.4mm x 81mm) and exact CR80 reference
  pdf.setFontSize(10);
  pdf.text('FRONT ARTWORK (85.6mm × 54.0mm Print Scale)', 18, 40);
  pdf.addImage(frontData, 'PNG', 18, 44, 85.6, 54.0);
  pdf.rect(18, 44, 85.6, 54.0);

  pdf.text('BACK ARTWORK (85.6mm × 54.0mm Print Scale)', 18, 114);
  pdf.addImage(backData, 'PNG', 18, 118, 85.6, 54.0);
  pdf.rect(18, 118, 85.6, 54.0);

  // Proof magnification
  pdf.text('HIGH-RES PRODUCTION PROOF (1.4x)', 18, 188);
  pdf.addImage(frontData, 'PNG', 18, 192, 120, 75.7);

  return pdf.output('blob');
}
