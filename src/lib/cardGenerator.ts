import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import type { CardFooterConfig, CardTemplate, PatientProfile } from '../types/lifora';

function escapeXml(unsafe: string): string {
  return String(unsafe || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getInitials(name: string): string {
  const parts = String(name || 'LF').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'LF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDobDdmmyyyy(raw?: string): string {
  const s = String(raw || '').trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  return s;
}

function buildBackDobLine(patient: PatientProfile): string {
  const forcedDob = patient.adminForcedVisibility?.showDateOfBirth;
  const userDob = patient.visibilitySettings?.showDateOfBirth !== false;
  const showDob = forcedDob === 'force_on' || (forcedDob !== 'force_off' && userDob);

  const forcedGender = patient.adminForcedVisibility?.showGender;
  const userGender = patient.visibilitySettings?.showGender !== false;
  const showGender = forcedGender === 'force_on' || (forcedGender !== 'force_off' && userGender);

  if (showDob && patient.dateOfBirth && patient.dateOfBirth.trim()) {
    const formattedDob = formatDobDdmmyyyy(patient.dateOfBirth);
    const genderVal = (patient.gender || '').trim();
    const shouldAppendGender = showGender && genderVal && genderVal !== 'Prefer not to say';
    return `DOB: ${formattedDob}${shouldAppendGender ? ` · ${genderVal}` : ''}`;
  }
  return 'DOB: Prefer not to say';
}

function wrapCardText(raw: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!current) {
      if (word.length <= maxCharsPerLine) {
        current = word;
      } else {
        current = word.slice(0, Math.max(1, maxCharsPerLine - 1)) + '…';
      }
      continue;
    }

    if (current.length + 1 + word.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        const lastIdx = lines.length - 1;
        lines[lastIdx] =
          lines[lastIdx].length >= maxCharsPerLine
            ? `${lines[lastIdx].slice(0, maxCharsPerLine - 1)}…`
            : `${lines[lastIdx]}…`;
        return lines;
      }
      current =
        word.length <= maxCharsPerLine
          ? word
          : `${word.slice(0, Math.max(1, maxCharsPerLine - 1))}…`;
    }
  }

  if (current) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function buildTapOrScanBadgeSvg(params: {
  centerX: number;
  y: number;
  showNfcIcon: boolean;
  showTapOrScanText: boolean;
}): string {
  const { centerX, y, showNfcIcon, showTapOrScanText } = params;
  if (!showNfcIcon && !showTapOrScanText) return '';

  const nfcWaveSvg = (offsetX: number, offsetY: number) => `
    <g transform="translate(${offsetX}, ${offsetY}) scale(1.15)" stroke="#11126B" stroke-width="2.6" fill="none" stroke-linecap="round">
      <circle cx="2" cy="11" r="1.8" fill="#11126B" stroke="none" />
      <path d="M7 6.5 a7 7 0 0 1 0 9" />
      <path d="M12 3.5 a11 11 0 0 1 0 15" />
      <path d="M17 0.5 a15 15 0 0 1 0 21" />
    </g>
  `;

  if (showNfcIcon && showTapOrScanText) {
    const w = 262;
    const x = centerX - w / 2;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#cyanVioletGrad)" stroke-width="2.6" />
        ${nfcWaveSvg(x + 24, y + 10.5)}
        <text x="${x + 60}" y="${y + 30}" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="19.5" font-weight="800" letter-spacing="0.8">TAP OR SCAN</text>
      </g>
    `;
  }

  if (showNfcIcon) {
    const w = 88;
    const x = centerX - w / 2;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#cyanVioletGrad)" stroke-width="2.6" />
        ${nfcWaveSvg(centerX - 13, y + 10.5)}
      </g>
    `;
  }

  const w = 216;
  const x = centerX - w / 2;
  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#cyanVioletGrad)" stroke-width="2.6" />
      <text x="${centerX}" y="${y + 30}" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="19.5" font-weight="800" letter-spacing="0.8">TAP OR SCAN</text>
    </g>
  `;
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
  const isSignatureTemplate =
    template.backgroundStyle === 'signature_emergency' || template.id === 'tpl_lifora_signature';

  const showNfcIcon = footer.showNfcIcon !== false;
  const showTapOrScanText = footer.showTapOrScanText !== false;

  const qrRenderSize = isSignatureTemplate ? 196 : 226;
  const qrRaw = await QRCode.toString(publicUrl, {
    type: 'svg',
    margin: 1,
    width: qrRenderSize,
    color: { dark: isSignatureTemplate ? '#050505' : '#11126B', light: '#FFFFFF' },
    errorCorrectionLevel: 'H',
  });

  const qrInner = qrRaw
    .replace(/^<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '');

  const qrViewBoxMatch = qrRaw.match(/viewBox="0 0 (\d+) (\d+)"/);
  const qrSize = qrViewBoxMatch ? Number(qrViewBoxMatch[1]) : 33;
  const qrScale = qrRenderSize / qrSize;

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
  const rawPromo =
    footer.footerVisible && footer.promoMessage
      ? footer.promoMessage
      : 'SCAN QR CODE OR TAP ON PHONE / NFC READER FOR PATIENT RECORD';
  const cleanPromo = rawPromo.trim().slice(0, 72);
  const promoText = escapeXml(cleanPromo);
  const fullName = patient.fullName || 'Patient Name';
  const hasPhoto = Boolean(patient.photoUrl && patient.photoUrl.trim().length > 0);
  const primaryContact = patient.emergencyContacts?.find((c) => c.phone?.trim() || c.name?.trim());
  const emergencyPhone = primaryContact?.phone?.trim() || 'Not Added';
  const rawRelation = primaryContact?.relation?.trim() || '';
  const cleanRelation = rawRelation && rawRelation !== 'Emergency Contact' ? rawRelation : '';
  const emergencyLabel = primaryContact?.name?.trim()
    ? `${primaryContact.name.trim()}${cleanRelation ? ` (${cleanRelation})` : ''}`
    : 'Primary Emergency Contact';

  if (isSignatureTemplate) {
    const sigNameFontSize = fullName.length > 22 ? 27 : fullName.length > 16 ? 32 : 36;
    const emergencyPhoneSize = emergencyPhone.length > 14 ? 26 : 30;
    const rawAllergy = (patient.allergies || 'None reported').trim();
    const allergyDisplay = rawAllergy.length > 24 ? `${rawAllergy.slice(0, 23).trim()}…` : rawAllergy;
    const allergyFontSize = allergyDisplay.length > 19 ? 17.5 : allergyDisplay.length > 14 ? 19 : 21;
    const allergyPillWidth = Math.min(
      264,
      Math.max(126, Math.round(allergyDisplay.length * (allergyFontSize * 0.58) + 36))
    );
    const sigSerialFontSize = patient.organDonor ? 16.5 : 19.5;
    const sigWebsite = footer.websiteVisible && footer.websiteUrl ? escapeXml(footer.websiteUrl.replace(/^https?:\/\//, '')) : '';
    const sigPhone = footer.contactVisible && footer.contactNumber ? escapeXml(footer.contactNumber) : '';

    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="1011" height="638">
  <defs>
    <linearGradient id="sigBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="55%" stop-color="#F6F9FF" />
      <stop offset="100%" stop-color="#E7F1FF" />
    </linearGradient>
    <linearGradient id="sigNavy" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0C236B" />
      <stop offset="100%" stop-color="#17389A" />
    </linearGradient>
    <linearGradient id="cyanVioletGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="52%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="sigEmergencyBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#0C236B" />
      <stop offset="52%" stop-color="#2948EC" />
      <stop offset="100%" stop-color="#903DF2" />
    </linearGradient>
    <linearGradient id="sigPhotoRing" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1D4ED8" />
      <stop offset="55%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#56DFFF" />
    </linearGradient>
    <linearGradient id="sigAccentLine" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38BDF8" />
      <stop offset="55%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#354BFF" stop-opacity="0" />
    </linearGradient>
    <clipPath id="cardClip">
      <rect x="0" y="0" width="1011" height="638" rx="34" />
    </clipPath>
    <clipPath id="sigCirclePhotoClip">
      <circle cx="138" cy="256" r="78" />
    </clipPath>
  </defs>

  <g clip-path="url(#cardClip)">
    <rect width="1011" height="638" fill="url(#sigBg)" />

    <!-- Top-Right Navy & Cyan Diagonal Sash -->
    <polygon points="552,0 606,0 526,134 472,134" fill="url(#cyanVioletGrad)" opacity="0.88" />
    <polygon points="606,0 1011,0 1011,134 526,134" fill="url(#sigNavy)" />
    <polygon points="1011,48 1011,98 948,134 910,134" fill="#38BDF8" opacity="0.35" />

    <!-- Shield with Cross Icon in Sash -->
    <g transform="translate(642, 33)">
      <path d="M24 2 L44 10 V27 C44 41 35 51 24 56 C13 51 4 41 4 27 V10 Z" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linejoin="round" />
      <path d="M21 16 h6 v9 h9 v6 h-9 v9 h-6 v-9 h-9 v-6 h9 z" fill="#FFFFFF" />
    </g>
    <text x="704" y="60" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="26" font-weight="800" letter-spacing="1.2">EMERGENCY</text>
    <text x="704" y="95" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="28" font-weight="800" letter-spacing="1.4">HEALTH ID</text>

    <!-- Top-Left LIFORA Logo & Tagline -->
    <g transform="translate(50, 24)">
      <path d="M22 10 a6 6 0 0 1 6 -6 h14 a6 6 0 0 1 6 6 v14 h14 a6 6 0 0 1 6 6 v14 a6 6 0 0 1 -6 6 h-14 v14 a6 6 0 0 1 -6 6 h-14 a6 6 0 0 1 -6 -6 v-14 h-14 a6 6 0 0 1 -6 -6 v-14 a6 6 0 0 1 6 -6 h14 z" fill="url(#sigNavy)" />
      <path d="M8 37 h14 l5 -13 l6 26 l6 -18 l4 5 h17" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M58 10 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.4" fill="none" stroke-linecap="round" />
      <path d="M58 2 a24 24 0 0 1 24 24" stroke="#56DFFF" stroke-width="3" fill="none" stroke-linecap="round" />
      <text x="92" y="50" font-family="Plus Jakarta Sans, sans-serif" font-size="44" font-weight="800" letter-spacing="1.2"><tspan fill="#0C1B4D">LIF</tspan><tspan fill="url(#cyanVioletGrad)">O</tspan><tspan fill="#0C1B4D">RA</tspan></text>
      <text x="266" y="25" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="800">TM</text>
      <text x="92" y="76" fill="#1E293B" font-family="DM Sans, sans-serif" font-size="15.5" font-weight="700">Tap to Access Medical Information</text>
    </g>

    <!-- Circular Blue-Ringed Patient Photo (Auto-Fitted) -->
    <circle cx="138" cy="256" r="84" fill="#FFFFFF" stroke="url(#sigPhotoRing)" stroke-width="6" />
    <circle cx="138" cy="256" r="78" fill="${hasPhoto ? '#FFFFFF' : '#F1F5FF'}" />
    ${hasPhoto ? `
    <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="60" y="178" width="156" height="156" preserveAspectRatio="xMidYMid meet" clip-path="url(#sigCirclePhotoClip)" />
    ` : `
    <text x="138" y="272" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="46" font-weight="800">${escapeXml(getInitials(fullName))}</text>
    `}

    <!-- Patient Name, Blood Group & Allergy Badges -->
    <text x="244" y="192" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigNameFontSize}" font-weight="800">${escapeXml(fullName.slice(0, 26))}</text>
    <rect x="244" y="205" width="320" height="3.5" rx="1.75" fill="url(#sigAccentLine)" />

    <!-- Blood Group Row -->
    <g transform="translate(244, 222)">
      <path d="M12 2 C12 2 3 13 3 19 a9 9 0 0 0 18 0 C21 13 12 2 12 2 Z" fill="none" stroke="#DC2626" stroke-width="2.6" />
      <text x="30" y="24" fill="#0F172A" font-family="Plus Jakarta Sans, sans-serif" font-size="22.5" font-weight="800">Blood Group:</text>
      <rect x="178" y="0" width="80" height="34" rx="17" fill="#EDE9FE" />
      <text x="218" y="24" text-anchor="middle" fill="#354BFF" font-family="Plus Jakarta Sans, sans-serif" font-size="23" font-weight="800">${escapeXml(patient.bloodGroup || 'O+')}</text>
    </g>

    <!-- Allergy Row -->
    <g transform="translate(244, 270)">
      <circle cx="12" cy="17" r="10.5" fill="none" stroke="#DC2626" stroke-width="2.4" />
      <line x1="5" y1="10" x2="19" y2="24" stroke="#DC2626" stroke-width="2.4" />
      <text x="30" y="24" fill="#0F172A" font-family="Plus Jakarta Sans, sans-serif" font-size="22" font-weight="800">Allergy:</text>
      <rect x="124" y="0" width="${allergyPillWidth}" height="35" rx="17.5" fill="#FFE4E6" />
      <text x="${124 + allergyPillWidth / 2}" y="24" text-anchor="middle" fill="#DC2626" font-family="Plus Jakarta Sans, sans-serif" font-size="${allergyFontSize}" font-weight="800">${escapeXml(allergyDisplay)}</text>
    </g>

    <!-- Serial & Organ Donor Tag -->
    <text x="244" y="340" fill="#1E3A8A" font-family="JetBrains Mono, monospace" font-size="${sigSerialFontSize}" font-weight="800">ID: ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}${patient.organDonor ? ' · ORGAN DONOR' : ''}</text>

    <!-- Prominent Emergency Contact Gradient Pill Bar -->
    <rect x="42" y="382" width="584" height="82" rx="41" fill="url(#sigEmergencyBar)" />
    <g transform="translate(66, 407)">
      <path d="M5 4 h6 l3 7 l-3.5 3 a19 19 0 0 0 8.5 8.5 l3 -3.5 l7 3 v6 a2 2 0 0 1 -2 2 C12.5 28 3 18.5 3 6 a2 2 0 0 1 2 -2 Z" fill="#FFFFFF" />
      <path d="M18 4 a9 9 0 0 1 9 9" stroke="#56DFFF" stroke-width="2.4" fill="none" stroke-linecap="round" />
    </g>
    <text x="112" y="418" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="16.5" font-weight="800" letter-spacing="0.8">EMERGENCY</text>
    <text x="112" y="440" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="16.5" font-weight="800" letter-spacing="0.8">CONTACT</text>
    <line x1="234" y1="400" x2="234" y2="448" stroke="#FFFFFF" stroke-width="2.2" opacity="0.68" />
    <text x="252" y="424" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="${emergencyPhoneSize}" font-weight="800" letter-spacing="0.4">${escapeXml(emergencyPhone)}</text>
    <text x="252" y="451" fill="#E0E7FF" font-family="DM Sans, sans-serif" font-size="17" font-weight="700">${escapeXml(emergencyLabel.slice(0, 32))}</text>

    <!-- Vertical Divider -->
    <line x1="640" y1="158" x2="640" y2="492" stroke="#CBD5E1" stroke-width="1.8" />

    <!-- Right-Side Plus Patterns -->
    ${template.showPlusPattern !== false ? `
    <g stroke="#38BDF8" stroke-width="2" fill="none" opacity="0.7">
      <path d="M944 162 h10 v-10 h10 v10 h10 v10 h-10 v10 h-10 v-10 h-10 z" />
      <path d="M926 210 h8 v-8 h8 v8 h8 v8 h-8 v8 h-8 v-8 h-8 z" />
      <path d="M946 244 h11 v-11 h11 v11 h11 v11 h-11 v11 h-11 v-11 h-11 z" />
    </g>` : ''}

    <!-- QR Module with Rounded Gradient Corner Brackets -->
    <rect x="718" y="156" width="196" height="196" rx="14" fill="#FFFFFF" />
    <g transform="translate(718, 156) scale(${qrScale.toFixed(4)})">
      ${qrInner}
    </g>
    <path d="M706 196 v-30 a22 22 0 0 1 22 -22 h30" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
    <path d="M874 144 h30 a22 22 0 0 1 22 22 v30" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />
    <path d="M706 318 v30 a22 22 0 0 0 22 22 h30" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
    <path d="M874 370 h30 a22 22 0 0 0 22 -22 v-30" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />

    <text x="816" y="402" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="18.5" font-weight="800" letter-spacing="0.4">SCAN FOR</text>
    <text x="816" y="426" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="18.5" font-weight="800" letter-spacing="0.4">MEDICAL INFORMATION</text>

    <!-- Selective NFC Icon + TAP OR SCAN Badge -->
    ${buildTapOrScanBadgeSvg({
      centerX: 816,
      y: 444,
      showNfcIcon,
      showTapOrScanText,
    })}

    <!-- Bottom-Left Hex Mesh -->
    ${template.showHexPattern !== false ? `
    <g stroke="#38BDF8" stroke-width="1.6" fill="none" opacity="0.65">
      <polygon points="36,486 54,475 72,486 72,507 54,518 36,507" />
      <polygon points="72,486 90,475 108,486 108,507 90,518 72,507" />
      <polygon points="108,486 126,475 144,486 144,507 126,518 108,507" />
      <polygon points="54,518 72,507 90,518 90,539 72,550 54,539" />
      <polygon points="90,518 108,507 126,518 126,539 108,550 90,539" />
      <polygon points="126,518 144,507 162,518 162,539 144,550 126,539" />
      <polygon points="162,518 180,507 198,518 198,539 180,550 162,539" />
    </g>` : ''}

    <!-- Bottom-Center ECG Heartbeat Line -->
    <g stroke="#60A5FA" stroke-width="2" fill="none" opacity="0.85">
      <line x1="250" y1="526" x2="395" y2="526" opacity="0.55" />
      <path d="M395 526 h14 l7 -22 l8 40 l8 -26 l5 8 h14" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M460 514 c-6 -12 -22 -4 -14 10 c5 8 14 14 14 14 s9 -6 14 -14 c8 -14 -8 -22 -14 -10 z" fill="none" stroke-width="2" />
      <path d="M474 526 h22 l6 -18 l8 36 l7 -24 l5 6 h18" stroke-linecap="round" stroke-linejoin="round" />
      <line x1="540" y1="526" x2="685" y2="526" opacity="0.55" />
    </g>

    <!-- Bottom-Right Caduceus -->
    ${template.showCaduceus !== false ? `
    <g transform="translate(926, 496)" stroke="#3B82F6" stroke-width="2.2" fill="none" opacity="0.82">
      <line x1="22" y1="2" x2="22" y2="54" />
      <circle cx="22" cy="4" r="3.5" fill="#3B82F6" />
      <path d="M3 13 Q22 24 41 13" />
      <path d="M10 22 Q22 29 34 22 Q11 35 32 43 Q15 50 22 52" />
    </g>` : ''}

    <!-- Navy Bottom Footer Bar -->
    ${footer.footerVisible ? (() => {
      const displaySite = sigWebsite || 'lifora.health';
      const footerPlainText = `Need a LIFORA Card? Get yours at: ${displaySite}${sigPhone ? `  |  ☎ ${sigPhone}` : ''}`;
      const sigFooterFontSize = footerPlainText.length > 80 ? 19 : footerPlainText.length > 72 ? 21 : 22.5;
      return `
    <rect x="0" y="564" width="1011" height="74" fill="#0C236B" />
    <polygon points="0,564 42,564 18,638 0,638" fill="#38BDF8" opacity="0.72" />
    <polygon points="972,564 1011,564 1011,638 944,638" fill="#38BDF8" opacity="0.78" />
    <g transform="translate(54, 588)" stroke="#56DFFF" stroke-width="2.2" fill="none">
      <circle cx="13" cy="13" r="12" />
      <ellipse cx="13" cy="13" rx="5.5" ry="12" />
      <line x1="1" y1="13" x2="25" y2="13" />
    </g>
    <text x="92" y="610" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigFooterFontSize}" font-weight="700" fill="#FFFFFF">Need a LIFORA Card? Get yours at: <tspan fill="#56DFFF" font-weight="800">${displaySite}</tspan>${sigPhone ? `<tspan fill="#93C5FD" font-weight="700">&#160;&#160;|&#160;&#160;</tspan><tspan fill="#FFFFFF" font-weight="800">☎ ${sigPhone}</tspan>` : ''}</text>
    `;
    })() : ''}

    ${watermarkOverlay}
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
  }

  // Classic Brand Layout (clean_pearl / clinical_white) with Prominent Front Emergency Contact & Selective NFC/TapOrScan
  const nameFontSize = hasPhoto
    ? fullName.length > 20
      ? 25
      : 30
    : fullName.length > 26
      ? 28
      : 34;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="1011" height="638">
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
      <rect x="498" y="176" width="112" height="112" rx="14" />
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
    <text x="955" y="64" text-anchor="end" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="28" font-weight="800" letter-spacing="1.5">EMERGENCY HEALTH ID</text>
    <text x="955" y="100" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.4">ENCRYPTED NFC · QR CREDENTIAL</text>

    <!-- Pure-White Top-Left Brand Mark & Full LIFORA Wordmark -->
    <g transform="translate(54, 32)">
      <path d="M20 8 a6 6 0 0 1 6 -6 h12 a6 6 0 0 1 6 6 v12 h12 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-12 v12 a6 6 0 0 1 -6 6 h-12 a6 6 0 0 1 -6 -6 v-12 h-12 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6 h12 z" fill="url(#sashGrad)" />
      <path d="M8 32 h12 l4 -11 l6 22 l5 -16 l3 5 h14" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M54 8 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.2" fill="none" stroke-linecap="round" />
      <path d="M54 1 a23 23 0 0 1 23 23" stroke="#56DFFF" stroke-width="2.8" fill="none" stroke-linecap="round" />
      <text x="86" y="46" font-family="Plus Jakarta Sans, sans-serif" font-size="42" font-weight="800" letter-spacing="1"><tspan fill="#11126B">LIF</tspan><tspan fill="url(#cyanVioletGrad)">O</tspan><tspan fill="#11126B">RA</tspan></text>
      <text x="252" y="22" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="12.5" font-weight="700">TM</text>
      <text x="86" y="74" fill="#3E56DF" font-family="DM Sans, sans-serif" font-size="15.5" font-weight="700">Tap to Access Medical Information</text>
    </g>

    <!-- Cardholder Identity Block -->
    <text x="56" y="180" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15" font-weight="800" letter-spacing="1.4">CARDHOLDER</text>
    <text x="56" y="222" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="${nameFontSize}" font-weight="800">${escapeXml(fullName.slice(0, hasPhoto ? 24 : 32))}</text>

    <rect x="56" y="242" width="194" height="40" rx="10" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.6" />
    <text x="153" y="269" text-anchor="middle" fill="#B91C1C" font-family="JetBrains Mono, monospace" font-size="19" font-weight="800">BLOOD: ${escapeXml(patient.bloodGroup || 'O+')}</text>

    <rect x="262" y="242" width="214" height="40" rx="10" fill="#EEF2FF" stroke="#9CAAF6" stroke-width="1.6" />
    <text x="369" y="269" text-anchor="middle" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="16" font-weight="800">${patient.organDonor ? 'ORGAN DONOR: YES' : 'VERIFIED HEALTH ID'}</text>

    ${hasPhoto ? `
    <!-- Auto-Fitted Patient Photograph -->
    <rect x="495" y="173" width="118" height="118" rx="16" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="498" y="176" width="112" height="112" preserveAspectRatio="xMidYMid meet" clip-path="url(#photoClip)" />
    ` : ''}

    <!-- Serial Ribbon with Cyan Glow Highlight -->
    <rect x="0" y="308" width="582" height="4" fill="url(#cyanVioletGrad)" />
    <polygon points="0,312 574,312 604,342 574,372 0,372" fill="url(#ribbonGrad)" />
    <text x="56" y="350" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800" letter-spacing="1">LIFORA ID: ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}</text>

    <!-- Prominent Emergency Contact Bar on Card Front -->
    <rect x="52" y="390" width="564" height="74" rx="16" fill="url(#sashGrad)" />
    <g transform="translate(72, 412)">
      <path d="M5 4 h6 l3 7 l-3.5 3 a19 19 0 0 0 8.5 8.5 l3 -3.5 l7 3 v6 a2 2 0 0 1 -2 2 C12.5 28 3 18.5 3 6 a2 2 0 0 1 2 -2 Z" fill="#FFFFFF" />
      <path d="M18 4 a9 9 0 0 1 9 9" stroke="#56DFFF" stroke-width="2.2" fill="none" stroke-linecap="round" />
    </g>
    <text x="114" y="418" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="14.5" font-weight="800" letter-spacing="1.1">EMERGENCY CONTACT</text>
    <text x="114" y="446" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="21.5" font-weight="800">${escapeXml(emergencyPhone)} · ${escapeXml(emergencyLabel.slice(0, 26))}</text>

    <!-- Scan / NFC Instruction -->
    <text x="56" y="494" fill="#050505" font-family="DM Sans, sans-serif" font-size="${cleanPromo.length > 52 ? '14.5' : '16'}" font-weight="700">${promoText}</text>
    <text x="56" y="522" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">NFC TAP + QR VERIFIED · ${escapeXml(patient.publicSlug)}</text>

    <!-- High-Contrast QR Code Module -->
    <rect x="646" y="160" width="308" height="298" rx="22" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <path d="M646 194 v-14 a20 20 0 0 1 20 -20 h14" stroke="#354BFF" stroke-width="4" fill="none" stroke-linecap="round" />
    <path d="M920 160 h14 a20 20 0 0 1 20 20 v14" stroke="#8B3FF2" stroke-width="4" fill="none" stroke-linecap="round" />
    <g transform="translate(687, 174) scale(${qrScale.toFixed(4)})">
      ${qrInner}
    </g>
    <text x="800" y="438" text-anchor="middle" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">SCAN QR FOR MEDICAL RECORD</text>

    <!-- Selective NFC Icon + TAP OR SCAN Badge below QR -->
    ${buildTapOrScanBadgeSvg({
      centerX: 800,
      y: 468,
      showNfcIcon,
      showTapOrScanText,
    })}

    <!-- Caduceus Emblem -->
    ${template.showCaduceus !== false ? `
    <g transform="translate(926, 500)" stroke="#3E56DF" stroke-width="2.2" fill="none" opacity="0.88">
      <line x1="18" y1="0" x2="18" y2="50" />
      <circle cx="18" cy="4" r="3.6" fill="#3E56DF" />
      <path d="M4 12 Q18 20 32 12" />
      <path d="M9 20 Q18 26 27 20 Q11 32 25 39 Q14 45 18 48" />
    </g>` : ''}

    <!-- Configurable Card Footer Strip -->
    ${footer.footerVisible ? `
    <rect x="0" y="568" width="1011" height="70" fill="#11126B" />
    <rect x="0" y="568" width="1011" height="4" fill="url(#cyanVioletGrad)" />
    <text x="54" y="612" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700">${footerItems.join(' · ') || 'https://lifora.health'}</text>
    <text x="957" y="612" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="17.5" font-weight="800">EMERGENCY MEDICAL PASS</text>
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
  const isSignatureTemplate =
    template.backgroundStyle === 'signature_emergency' || template.id === 'tpl_lifora_signature';
  const primaryContact = patient.emergencyContacts?.find((c) => c.phone?.trim() || c.name?.trim());
  const secondaryContact = patient.emergencyContacts?.[1];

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
  const backFooterLeft = footerItems.join(' · ') || 'https://lifora.health';

  const primaryContactText = primaryContact
    ? `${primaryContact.name || 'Emergency Contact'}${
        primaryContact.relation?.trim() && primaryContact.relation.trim() !== 'Emergency Contact'
          ? ` (${primaryContact.relation.trim()})`
          : ''
      } — ${primaryContact.phone || 'No phone'}`
    : 'Not specified — update in Medical Profile';

  const clinicalSummaryText =
    [
      patient.doctorName ? `Dr. ${patient.doctorName}` : '',
      patient.doctorPhone,
      patient.hospitalName,
      patient.ambulanceNumber ? `Ambulance: ${patient.ambulanceNumber}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Tap NFC or scan QR for live clinical & hospital details';

  const notesOrAddressText = (patient.medicalNotes || patient.address || '').trim();

  if (isSignatureTemplate) {
    const allergyLines = wrapCardText(patient.allergies || 'None reported', 28, 2);
    const condRaw = (patient.conditions || 'No chronic conditions').trim();
    const condLines = wrapCardText(condRaw, 29, 2);
    const medsRaw = `Meds: ${(patient.medications || 'None listed').trim()}`;
    const medsDisplay = medsRaw.length > 36 ? `${medsRaw.slice(0, 35).trim()}…` : medsRaw;

    const sigBackNameSize = patient.fullName.length > 26 ? 24 : 28;
    const sigContactSize = secondaryContact?.phone
      ? primaryContactText.length > 36
        ? 19.5
        : 22.5
      : primaryContactText.length > 46
        ? 21
        : 24.5;

    const clinicalLines = notesOrAddressText
      ? wrapCardText(clinicalSummaryText, 76, 1)
      : wrapCardText(clinicalSummaryText, 60, 2);

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="1011" height="638">
  <defs>
    <linearGradient id="sigBackBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="60%" stop-color="#F6F9FF" />
      <stop offset="100%" stop-color="#E7F1FF" />
    </linearGradient>
    <linearGradient id="sigBackStripe" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="52%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="sigBackBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#0C236B" />
      <stop offset="55%" stop-color="#2948EC" />
      <stop offset="100%" stop-color="#903DF2" />
    </linearGradient>
    <clipPath id="backClip">
      <rect x="0" y="0" width="1011" height="638" rx="34" />
    </clipPath>
  </defs>
  <g clip-path="url(#backClip)">
    <rect width="1011" height="638" fill="url(#sigBackBg)" />
    <rect x="0" y="0" width="1011" height="84" fill="#0C236B" />
    <rect x="0" y="80" width="1011" height="5" fill="url(#sigBackStripe)" />
    <text x="46" y="52" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="25" font-weight="800" letter-spacing="1">LIFORA™ SIGNATURE MEDICAL SUMMARY</text>
    <text x="965" y="52" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800">${escapeXml(patient.cardSerial)}</text>

    <!-- Top Identity Band -->
    <rect x="42" y="96" width="927" height="94" rx="16" fill="#FFFFFF" stroke="#BFDBFE" stroke-width="1.6" />
    <text x="66" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">CARDHOLDER FULL NAME</text>
    <text x="66" y="166" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigBackNameSize}" font-weight="800">${escapeXml(patient.fullName.slice(0, 32))}</text>

    <text x="616" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">BLOOD GROUP</text>
    <rect x="616" y="138" width="104" height="40" rx="20" fill="#EDE9FE" />
    <text x="668" y="166" text-anchor="middle" fill="#354BFF" font-family="Plus Jakarta Sans, sans-serif" font-size="25" font-weight="800">${escapeXml(patient.bloodGroup || 'O+')}</text>

    <text x="772" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">ORGAN DONOR</text>
    <text x="772" y="166" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${patient.organDonor ? 18.5 : 24}" font-weight="800">${patient.organDonor ? 'YES (REGISTERED)' : 'NO'}</text>

    <!-- Critical Clinical Details -->
    <rect x="42" y="202" width="452" height="146" rx="16" fill="#FFFFFF" stroke="#FECACA" stroke-width="1.6" />
    <text x="66" y="232" fill="#DC2626" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800" letter-spacing="0.8">CRITICAL ALLERGIES</text>
    ${
      allergyLines.length <= 1
        ? `<text x="66" y="274" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="22.5" font-weight="800">${escapeXml(allergyLines[0] || 'None reported')}</text>`
        : `<text x="66" y="264" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="19.5" font-weight="700">${escapeXml(allergyLines[0])}</text>
           <text x="66" y="290" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="19.5" font-weight="700">${escapeXml(allergyLines[1])}</text>`
    }
    <text x="66" y="330" fill="#334155" font-family="DM Sans, sans-serif" font-size="18.5" font-weight="700">${escapeXml(buildBackDobLine(patient))}</text>

    <rect x="510" y="202" width="459" height="146" rx="16" fill="#FFFFFF" stroke="#BFDBFE" stroke-width="1.6" />
    <text x="534" y="232" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800" letter-spacing="0.8">CONDITIONS &amp; MEDICATIONS</text>
    ${
      condLines.length <= 1
        ? `<text x="534" y="274" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="21.5" font-weight="800">${escapeXml(condLines[0] || 'No chronic conditions')}</text>`
        : `<text x="534" y="264" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="18.5" font-weight="700">${escapeXml(condLines[0])}</text>
           <text x="534" y="289" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="18.5" font-weight="700">${escapeXml(condLines[1])}</text>`
    }
    <text x="534" y="330" fill="#1E293B" font-family="DM Sans, sans-serif" font-size="${medsDisplay.length > 32 ? 17 : 19}" font-weight="700">${escapeXml(medsDisplay)}</text>

    <!-- Highlighted Emergency Contact Strip -->
    <rect x="42" y="362" width="927" height="84" rx="22" fill="url(#sigBackBar)" />
    <text x="68" y="391" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="1">PRIMARY EMERGENCY CONTACT</text>
    <text x="68" y="427" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigContactSize}" font-weight="800">${escapeXml(secondaryContact?.phone ? primaryContactText.slice(0, 44) : primaryContactText.slice(0, 56))}</text>
    ${secondaryContact?.phone ? `<text x="945" y="427" text-anchor="end" fill="#E0E7FF" font-family="JetBrains Mono, monospace" font-size="19" font-weight="800">Alt: ${escapeXml(secondaryContact.phone)}</text>` : ''}

    <!-- Physician & Hospital -->
    <text x="48" y="476" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">PHYSICIAN / HOSPITAL / AMBULANCE</text>
    ${
      clinicalLines.length <= 1
        ? `<text x="48" y="508" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="${clinicalSummaryText.length > 62 ? 19.5 : 21.5}" font-weight="700">${escapeXml(clinicalLines[0] || clinicalSummaryText)}</text>`
        : `<text x="48" y="506" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="20.5" font-weight="700">${escapeXml(clinicalLines[0])}</text>
           <text x="48" y="536" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="20.5" font-weight="700">${escapeXml(clinicalLines[1])}</text>`
    }
    ${notesOrAddressText ? `<text x="48" y="538" fill="#334155" font-family="DM Sans, sans-serif" font-size="17.5" font-weight="600">${escapeXml(notesOrAddressText.slice(0, 80))}</text>` : ''}

    ${footer.footerVisible ? `
    <rect x="0" y="564" width="1011" height="74" fill="#0C236B" />
    <rect x="0" y="564" width="1011" height="4" fill="url(#sigBackStripe)" />
    <text x="46" y="610" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="19" font-weight="700">${backFooterLeft}</text>
    <text x="965" y="610" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="17.5" font-weight="800">TAP OR SCAN TO KNOW PATIENT MEDICAL DETAILS</text>
    ` : ''}

    ${watermarkOverlay}
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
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
    <rect x="0" y="0" width="1011" height="86" fill="#11126B" />
    <rect x="0" y="82" width="1011" height="4" fill="url(#backStripe)" />
    <text x="48" y="54" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="25" font-weight="800" letter-spacing="1">LIFORA EMERGENCY MEDICAL SUMMARY</text>
    <text x="963" y="54" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800">${escapeXml(patient.cardSerial)}</text>

    <!-- Medical Summary Grid -->
    <text x="48" y="128" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800">PATIENT</text>
    <text x="48" y="164" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="27" font-weight="800">${escapeXml(patient.fullName.slice(0, 32))}</text>
    <text x="48" y="194" fill="#334155" font-family="DM Sans, sans-serif" font-size="18" font-weight="700">${escapeXml(buildBackDobLine(patient))}</text>

    <text x="630" y="128" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800">BLOOD GROUP</text>
    <text x="630" y="168" fill="#DC2626" font-family="JetBrains Mono, monospace" font-size="30" font-weight="800">${escapeXml(patient.bloodGroup)}</text>

    <text x="815" y="128" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800">ORGAN DONOR</text>
    <text x="815" y="166" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="24" font-weight="800">${patient.organDonor ? 'YES' : 'NO'}</text>

    <line x1="48" y1="210" x2="963" y2="210" stroke="#9CAAF6" stroke-width="1.6" />

    <text x="48" y="246" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">CRITICAL ALLERGIES</text>
    <text x="48" y="280" fill="#050505" font-family="DM Sans, sans-serif" font-size="21.5" font-weight="700">${escapeXml((patient.allergies || 'None reported').slice(0, 62))}</text>

    <text x="48" y="328" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">CHRONIC CONDITIONS &amp; MEDICATIONS</text>
    <text x="48" y="362" fill="#050505" font-family="DM Sans, sans-serif" font-size="20" font-weight="700">${escapeXml(((patient.conditions || 'None') + ' · ' + (patient.medications || 'None')).slice(0, 68))}</text>

    <line x1="48" y1="388" x2="963" y2="388" stroke="#9CAAF6" stroke-width="1.6" />

    <text x="48" y="424" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">EMERGENCY CONTACT</text>
    <text x="48" y="458" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="23" font-weight="800">${escapeXml(primaryContact ? primaryContactText.slice(0, 56) : 'Not specified')}</text>

    <text x="48" y="502" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">PHYSICIAN / HOSPITAL / AMBULANCE</text>
    <text x="48" y="534" fill="#050505" font-family="DM Sans, sans-serif" font-size="20" font-weight="700">${escapeXml(clinicalSummaryText.slice(0, 74))}</text>

    ${footer.footerVisible ? `
    <rect x="0" y="568" width="1011" height="70" fill="#EEF2FF" />
    <text x="48" y="611" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="18.5" font-weight="700">${backFooterLeft}</text>
    <text x="963" y="611" text-anchor="end" fill="${escapeXml(accent)}" font-family="Plus Jakarta Sans, sans-serif" font-size="17" font-weight="800">TAP OR SCAN TO KNOW PATIENT MEDICAL DETAILS</text>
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

export const CR80_CARD_SPEC = {
  widthIn: 3.375,
  heightIn: 2.125,
  isoWidthIn: 3.370,
  isoHeightIn: 2.125,
  widthMm: 85.60,
  heightMm: 53.98,
  widthCm: 8.56,
  heightCm: 5.40,
  pxWidth300Dpi: 1013,
  pxHeight300Dpi: 638,
} as const;

export function toExactCr80Svg(svgString: string): string {
  return svgString
    .replace(/\bwidth="[^"]*"/i, `width="${CR80_CARD_SPEC.widthMm.toFixed(2)}mm"`)
    .replace(/\bheight="[^"]*"/i, `height="${CR80_CARD_SPEC.heightMm.toFixed(2)}mm"`);
}

export async function svgToPngBlob(
  svgString: string,
  width: number = CR80_CARD_SPEC.pxWidth300Dpi,
  height: number = CR80_CARD_SPEC.pxHeight300Dpi
): Promise<Blob> {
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

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res) => {
    const r = new FileReader();
    r.onloadend = () => res(String(r.result));
    r.readAsDataURL(blob);
  });
}

export async function generatePrintReadyCardPdf(params: {
  frontSvg: string;
  backSvg: string;
  patient: PatientProfile;
}): Promise<Blob> {
  const [frontPng, backPng] = await Promise.all([
    svgToPngBlob(params.frontSvg, CR80_CARD_SPEC.pxWidth300Dpi, CR80_CARD_SPEC.pxHeight300Dpi),
    svgToPngBlob(params.backSvg, CR80_CARD_SPEC.pxWidth300Dpi, CR80_CARD_SPEC.pxHeight300Dpi),
  ]);

  const [frontData, backData] = await Promise.all([
    blobToDataUrl(frontPng),
    blobToDataUrl(backPng),
  ]);

  // CR80 side-by-side print sheet (A4 portrait with Front + Back side by side at exact 85.60mm x 53.98mm each)
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const marginLeft = 14;
  const gapX = 10.8;
  const xBack = marginLeft + CR80_CARD_SPEC.widthMm + gapX;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text(`LIFORA Production Print Sheet — ${params.patient.fullName}`, marginLeft, 20);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.text(
    `Card Serial: ${params.patient.cardSerial}   |   ISO/IEC 7810 ID-1: 85.60 × 53.98 mm (3.375 × 2.125 in · 1013 × 638 px @ 300 DPI)`,
    marginLeft,
    27
  );

  pdf.setFontSize(9.5);
  pdf.text('FRONT ARTWORK (85.60 × 53.98 mm)', marginLeft, 40);
  pdf.addImage(frontData, 'PNG', marginLeft, 44, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);
  pdf.rect(marginLeft, 44, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);

  pdf.text('BACK ARTWORK (85.60 × 53.98 mm)', xBack, 40);
  pdf.addImage(backData, 'PNG', xBack, 44, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);
  pdf.rect(xBack, 44, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);

  // Proof magnification (side by side)
  pdf.text('HIGH-RES SIDE-BY-SIDE PROOF', marginLeft, 118);
  pdf.addImage(frontData, 'PNG', marginLeft, 122, 88, 55.49);
  pdf.addImage(backData, 'PNG', marginLeft + 94, 122, 88, 55.49);

  return pdf.output('blob');
}

export async function generateExactCr80CardPdf(params: {
  svgs: { svg: string }[];
}): Promise<Blob> {
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm],
  });

  for (let i = 0; i < params.svgs.length; i++) {
    if (i > 0) {
      pdf.addPage([CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm], 'landscape');
    }
    const png = await svgToPngBlob(
      params.svgs[i].svg,
      CR80_CARD_SPEC.pxWidth300Dpi,
      CR80_CARD_SPEC.pxHeight300Dpi
    );
    const dataUrl = await blobToDataUrl(png);
    pdf.addImage(dataUrl, 'PNG', 0, 0, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);
  }

  return pdf.output('blob');
}

export function namespaceSvgIds(svg: string, prefix: string): string {
  const ids = Array.from(svg.matchAll(/\bid="([^"]+)"/g)).map((m) => m[1]);
  let out = svg;
  for (const id of new Set(ids)) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out
      .replace(new RegExp(`id="${escaped}"`, 'g'), `id="${prefix}${id}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${prefix}${id})`)
      .replace(new RegExp(`href="#${escaped}"`, 'g'), `href="#${prefix}${id}"`);
  }
  return out;
}

export function toSideBySideCr80Svg(params: {
  frontSvg: string;
  backSvg: string;
  gapMm?: number;
}): string {
  const gapMm = params.gapMm ?? 6;
  const pxPerMm = 1011 / CR80_CARD_SPEC.widthMm;
  const gapPx = Math.round(gapMm * pxPerMm);
  const totalWidthPx = 1011 * 2 + gapPx;
  const totalWidthMm = (CR80_CARD_SPEC.widthMm * 2 + gapMm).toFixed(2);
  const heightMm = CR80_CARD_SPEC.heightMm.toFixed(2);

  const frontClean = namespaceSvgIds(params.frontSvg, 'f_')
    .replace(/^<svg[^>]*>/i, `<svg x="0" y="0" width="1011" height="638" viewBox="0 0 1011 638">`);
  const backClean = namespaceSvgIds(params.backSvg, 'b_')
    .replace(/^<svg[^>]*>/i, `<svg x="${1011 + gapPx}" y="0" width="1011" height="638" viewBox="0 0 1011 638">`);

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${totalWidthPx} 638" width="${totalWidthMm}mm" height="${heightMm}mm">
  ${frontClean}
  ${backClean}
</svg>`;
}

export async function generateSideBySidePngBlob(params: {
  frontSvg: string;
  backSvg: string;
  gapPx?: number;
}): Promise<Blob> {
  const gapPx = params.gapPx ?? 40;
  const cardW = CR80_CARD_SPEC.pxWidth300Dpi; // 1013 px
  const cardH = CR80_CARD_SPEC.pxHeight300Dpi; // 638 px
  const [frontBlob, backBlob] = await Promise.all([
    svgToPngBlob(params.frontSvg, cardW, cardH),
    svgToPngBlob(params.backSvg, cardW, cardH),
  ]);

  const loadBlobImage = (blob: Blob) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to load rendered PNG'));
      };
      img.src = url;
    });

  const [frontImg, backImg] = await Promise.all([
    loadBlobImage(frontBlob),
    loadBlobImage(backBlob),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = cardW * 2 + gapPx;
  canvas.height = cardH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(frontImg, 0, 0, cardW, cardH);
  ctx.drawImage(backImg, cardW + gapPx, 0, cardW, cardH);

  // Subtle cut guide line in center gap
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(cardW + gapPx / 2, 16);
  ctx.lineTo(cardW + gapPx / 2, cardH - 16);
  ctx.stroke();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode side-by-side PNG'));
    }, 'image/png', 1.0);
  });
}

export async function generateApprovedCardsSheetPdf(params: {
  cards: { serial: string; fullName: string; svg: string; backSvg?: string }[];
  side: 'front' | 'back' | 'both';
}): Promise<Blob> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cardW = CR80_CARD_SPEC.widthMm; // 85.60 mm
  const cardH = CR80_CARD_SPEC.heightMm; // 53.98 mm
  const marginLeft = 14;
  const marginTop = 26;
  const gapX = 10.8; // 14 + 85.60 + 10.8 + 85.60 + 14 = 210mm exact A4 width
  const gapY = 10;

  const sideLabel =
    params.side === 'both'
      ? 'FRONT & BACK (SIDE BY SIDE)'
      : params.side.toUpperCase();

  const drawPageHeader = (pageIndex: number, totalPages: number) => {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.text(
      `LIFORA Approved ${sideLabel} Cards — CR80 Production Sheet`,
      marginLeft,
      14
    );
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.text(
      `ISO/IEC 7810 ID-1 Exact Scale: 85.60 × 53.98 mm (3.375 × 2.125 in | 8.56 × 5.40 cm | 1013 × 638 px @ 300 DPI) · Page ${pageIndex + 1} of ${totalPages}`,
      marginLeft,
      20
    );
  };

  if (params.side === 'both') {
    const rowsPerPage = 4;
    const totalPages = Math.max(1, Math.ceil(params.cards.length / rowsPerPage));
    drawPageHeader(0, totalPages);

    for (let i = 0; i < params.cards.length; i++) {
      const pageIdx = Math.floor(i / rowsPerPage);
      const row = i % rowsPerPage;
      if (i > 0 && row === 0) {
        pdf.addPage('a4', 'portrait');
        drawPageHeader(pageIdx, totalPages);
      }

      const xFront = marginLeft;
      const xBack = marginLeft + cardW + gapX;
      const y = marginTop + row * (cardH + gapY);

      const [frontPng, backPng] = await Promise.all([
        svgToPngBlob(
          params.cards[i].svg,
          CR80_CARD_SPEC.pxWidth300Dpi,
          CR80_CARD_SPEC.pxHeight300Dpi
        ),
        svgToPngBlob(
          params.cards[i].backSvg || params.cards[i].svg,
          CR80_CARD_SPEC.pxWidth300Dpi,
          CR80_CARD_SPEC.pxHeight300Dpi
        ),
      ]);
      const [frontData, backData] = await Promise.all([
        blobToDataUrl(frontPng),
        blobToDataUrl(backPng),
      ]);

      pdf.addImage(frontData, 'PNG', xFront, y, cardW, cardH);
      pdf.addImage(backData, 'PNG', xBack, y, cardW, cardH);
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.2);
      pdf.rect(xFront, y, cardW, cardH);
      pdf.rect(xBack, y, cardW, cardH);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7);
      pdf.text(`${params.cards[i].fullName} · ${params.cards[i].serial} — FRONT`, xFront, y + cardH + 3.5);
      pdf.text(`${params.cards[i].fullName} · ${params.cards[i].serial} — BACK`, xBack, y + cardH + 3.5);
    }

    return pdf.output('blob');
  }

  const cols = 2;
  const rows = 4;
  const perPage = cols * rows;
  const totalPages = Math.max(1, Math.ceil(params.cards.length / perPage));
  drawPageHeader(0, totalPages);

  for (let i = 0; i < params.cards.length; i++) {
    const pageIdx = Math.floor(i / perPage);
    const idxOnPage = i % perPage;
    if (i > 0 && idxOnPage === 0) {
      pdf.addPage('a4', 'portrait');
      drawPageHeader(pageIdx, totalPages);
    }

    const col = idxOnPage % cols;
    const row = Math.floor(idxOnPage / cols);
    const x = marginLeft + col * (cardW + gapX);
    const y = marginTop + row * (cardH + gapY);

    const png = await svgToPngBlob(
      params.cards[i].svg,
      CR80_CARD_SPEC.pxWidth300Dpi,
      CR80_CARD_SPEC.pxHeight300Dpi
    );
    const dataUrl = await blobToDataUrl(png);
    pdf.addImage(dataUrl, 'PNG', x, y, cardW, cardH);
    pdf.setDrawColor(148, 163, 184);
    pdf.setLineWidth(0.2);
    pdf.rect(x, y, cardW, cardH);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.text(`${params.cards[i].fullName} · ${params.cards[i].serial}`, x, y + cardH + 3.5);
  }

  return pdf.output('blob');
}
