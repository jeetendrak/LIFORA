import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import {
  DEFAULT_CARD_VISIBILITY_SETTINGS,
  DEFAULT_TEMPLATE_CUSTOM_TEXTS,
  DEFAULT_TEMPLATE_LAYOUT_OPTIONS,
  type CardFooterConfig,
  type CardTemplate,
  type CardVisibilitySettings,
  type PatientProfile,
  type TemplateFieldKey,
  type TemplateFieldOffsets,
} from '../types/lifora';

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getInitials(name: string): string {
  const parts = String(name || 'LF')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'LF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function wrapCardText(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxCharsPerLine) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (last.length > maxCharsPerLine - 1) {
      lines[maxLines - 1] = `${last.slice(0, Math.max(4, maxCharsPerLine - 1)).trim()}…`;
    } else if (words.join(' ').length > lines.join(' ').length) {
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function formatDobDdmmyyyy(raw?: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
  }
  const slashMatch = value.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (slashMatch) {
    return `${slashMatch[1]}-${slashMatch[2]}-${slashMatch[3]}`;
  }
  return value;
}

function resolveCardVisibility(patient: PatientProfile): CardVisibilitySettings {
  return {
    ...DEFAULT_CARD_VISIBILITY_SETTINGS,
    ...(patient.cardVisibilitySettings || {}),
  };
}

function applyCardCustomContext(
  rawPatient: PatientProfile,
  rawTemplate: CardTemplate
): { patient: PatientProfile; template: CardTemplate; cv: CardVisibilitySettings } {
  const cd = rawPatient.cardCustomData;
  const cv = resolveCardVisibility(rawPatient);
  if (!cd) {
    return { patient: rawPatient, template: rawTemplate, cv };
  }

  const baseContacts = rawPatient.emergencyContacts ? [...rawPatient.emergencyContacts] : [];
  const p0 = baseContacts[0] || { name: '', relation: '', phone: '' };
  const p1 = baseContacts[1] || { name: '', relation: '', phone: '' };
  const nextContacts = [
    {
      name: cd.emergencyName !== undefined ? cd.emergencyName : p0.name,
      relation: cd.emergencyRelation !== undefined ? cd.emergencyRelation : p0.relation,
      phone: cd.emergencyPhone !== undefined ? cd.emergencyPhone : p0.phone,
    },
    ...(cd.secondaryEmergencyPhone !== undefined || cd.secondaryEmergencyName !== undefined || baseContacts[1]
      ? [
          {
            name: cd.secondaryEmergencyName !== undefined ? cd.secondaryEmergencyName : p1.name,
            relation: p1.relation || 'Secondary',
            phone: cd.secondaryEmergencyPhone !== undefined ? cd.secondaryEmergencyPhone : p1.phone,
          },
        ]
      : []),
  ].filter((c) => c.name?.trim() || c.phone?.trim());

  const patient: PatientProfile = {
    ...rawPatient,
    fullName: cd.fullName !== undefined ? cd.fullName : rawPatient.fullName,
    bloodGroup: cd.bloodGroup !== undefined ? cd.bloodGroup : rawPatient.bloodGroup,
    allergies: cd.allergies !== undefined ? cd.allergies : rawPatient.allergies,
    organDonor: cd.organDonor !== undefined ? cd.organDonor : rawPatient.organDonor,
    dateOfBirth: cd.dateOfBirth !== undefined ? cd.dateOfBirth : rawPatient.dateOfBirth,
    gender: cd.gender !== undefined ? cd.gender : rawPatient.gender,
    conditions: cd.conditions !== undefined ? cd.conditions : rawPatient.conditions,
    medications: cd.medications !== undefined ? cd.medications : rawPatient.medications,
    doctorName: cd.doctorName !== undefined ? cd.doctorName : rawPatient.doctorName,
    doctorPhone: cd.doctorPhone !== undefined ? cd.doctorPhone : rawPatient.doctorPhone,
    hospitalName: cd.hospitalName !== undefined ? cd.hospitalName : rawPatient.hospitalName,
    ambulanceNumber: cd.ambulanceNumber !== undefined ? cd.ambulanceNumber : rawPatient.ambulanceNumber,
    medicalNotes: cd.medicalNotes !== undefined ? cd.medicalNotes : rawPatient.medicalNotes,
    address: cd.address !== undefined ? cd.address : rawPatient.address,
    emergencyContacts: nextContacts,
  };

  const mergedOffsets: TemplateFieldOffsets = { ...(rawTemplate.fieldOffsets || {}) };
  if (cd.fieldOffsets) {
    (Object.keys(cd.fieldOffsets) as TemplateFieldKey[]).forEach((k) => {
      const base = rawTemplate.fieldOffsets?.[k];
      const delta = cd.fieldOffsets?.[k];
      if (!delta) return;
      mergedOffsets[k] = {
        dx: Number(base?.dx || 0) + Number(delta.dx || 0),
        dy: Number(base?.dy || 0) + Number(delta.dy || 0),
      };
    });
  }

  const template: CardTemplate = {
    ...rawTemplate,
    accentColor: cd.accentColor?.trim() || rawTemplate.accentColor,
    secondaryColor: cd.secondaryColor?.trim() || rawTemplate.secondaryColor,
    customTexts: {
      ...(rawTemplate.customTexts || {}),
      ...(cd.sashLine1 !== undefined ? { sashLine1: cd.sashLine1 } : {}),
      ...(cd.sashLine2 !== undefined ? { sashLine2: cd.sashLine2 } : {}),
      ...(cd.scanLine1 !== undefined ? { scanLine1: cd.scanLine1 } : {}),
      ...(cd.scanLine2 !== undefined ? { scanLine2: cd.scanLine2 } : {}),
      ...(cd.tapOrScanText !== undefined ? { tapOrScanText: cd.tapOrScanText } : {}),
      ...(cd.backHeaderTitle !== undefined ? { backHeaderTitle: cd.backHeaderTitle } : {}),
    },
    fieldOffsets: mergedOffsets,
  };

  return { patient, template, cv };
}

function resolveProfileCategory(patient: PatientProfile, template: CardTemplate): 'adult' | 'kid' | 'pet' | 'helmet' {
  if (
    patient.profileCategory === 'adult' ||
    patient.profileCategory === 'kid' ||
    patient.profileCategory === 'pet' ||
    patient.profileCategory === 'helmet'
  ) {
    return patient.profileCategory;
  }
  if (
    template.profileCategory === 'kid' ||
    template.profileCategory === 'pet' ||
    template.profileCategory === 'helmet'
  ) {
    return template.profileCategory;
  }
  if (template.id === 'tpl_lifora_pet' || patient.templateId === 'tpl_lifora_pet') return 'pet';
  if (template.id === 'tpl_lifora_helmet' || patient.templateId === 'tpl_lifora_helmet') return 'helmet';
  if (template.id === 'tpl_lifora_kids' || patient.templateId === 'tpl_lifora_kids') return 'kid';
  return 'adult';
}

function buildBackDobLine(patient: PatientProfile, cv?: CardVisibilitySettings): string {
  const canShowDob = cv ? cv.showDateOfBirth !== false : patient.visibilitySettings?.showDateOfBirth !== false;
  const canShowGender = cv ? cv.showGender !== false : patient.visibilitySettings?.showGender !== false;
  const formattedDob = formatDobDdmmyyyy(patient.dateOfBirth);
  const genderText = String(patient.gender || '').trim();
  const hasMeaningfulGender =
    canShowGender && Boolean(genderText) && genderText.toLowerCase() !== 'prefer not to say';

  if (canShowDob && formattedDob) {
    return hasMeaningfulGender ? `DOB: ${formattedDob} · ${genderText}` : `DOB: ${formattedDob}`;
  }
  if (hasMeaningfulGender) {
    return `Gender: ${genderText}`;
  }
  return '';
}

function getFieldTransform(template: CardTemplate, key: TemplateFieldKey): string {
  const off = template.fieldOffsets?.[key];
  const dx = Number(off?.dx || 0);
  const dy = Number(off?.dy || 0);
  if (!dx && !dy) return '';
  return ` transform="translate(${dx}, ${dy})"`;
}

function resolveTemplateTexts(
  template: CardTemplate,
  footer?: CardFooterConfig,
  category: 'adult' | 'kid' | 'pet' | 'helmet' = 'adult'
) {
  const ct = template.customTexts || {};
  const hasTemplateCustomTagline =
    ct.brandTagline !== undefined &&
    ct.brandTagline.trim() !== DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTagline;
  const resolvedBrandTagline = hasTemplateCustomTagline
    ? ct.brandTagline!.trim()
    : footer?.logoTagline !== undefined
      ? footer.logoTagline.trim()
      : (ct.brandTagline ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTagline).trim();

  const pick = (customVal: string | undefined, catFallback: string, defaultVal: string) => {
    const trimmed = customVal?.trim();
    if (trimmed && trimmed !== defaultVal) return trimmed;
    return catFallback;
  };

  const catDefaults =
    category === 'pet'
      ? {
          sashLine1: 'PET RECOVERY',
          sashLine2: 'SCAN IF FOUND',
          bloodGroupLabel: 'Pet Type:',
          emergencyLine1: 'OWNER',
          emergencyLine2: 'CONTACT',
          scanLine1: 'SCAN IF PET FOUND',
          scanLine2: 'OWNER & CARE DETAILS',
          backHeaderTitle: 'LIFORA™ PET RECOVERY & CARE SUMMARY',
          backNameLabel: 'PET NAME',
          backBloodLabel: 'PET TYPE',
          backOrganDonorLabel: 'MICROCHIP / ID',
          backAllergiesTitle: 'PET ALLERGIES & AGE',
          backConditionsTitle: 'VACCINATIONS & CARE',
          backEmergencyTitle: 'PRIMARY OWNER CONTACT',
          backClinicalTitle: 'VETERINARIAN / ADDRESS',
        }
      : category === 'helmet'
        ? {
            sashLine1: 'HELMET SAFETY',
            sashLine2: 'RIDER ICE TAG',
            bloodGroupLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.bloodGroupLabel,
            emergencyLine1: 'RIDER ICE',
            emergencyLine2: 'CONTACT',
            scanLine1: 'SCAN FOR RIDER',
            scanLine2: 'ICE & MEDICAL INFO',
            backHeaderTitle: 'LIFORA™ RIDER HELMET SAFETY SUMMARY',
            backNameLabel: 'RIDER / OWNER NAME',
            backBloodLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backBloodLabel,
            backOrganDonorLabel: 'HELMET BRAND / TYPE',
            backAllergiesTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backAllergiesTitle,
            backConditionsTitle: 'CONDITIONS & INSTRUCTIONS',
            backEmergencyTitle: 'EMERGENCY ICE CONTACT',
            backClinicalTitle: 'HELMET DETAILS & ADDRESS',
          }
        : category === 'kid'
          ? {
              sashLine1: 'KIDS HEALTH ID',
              sashLine2: 'CHILD SAFETY',
              bloodGroupLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.bloodGroupLabel,
              emergencyLine1: 'GUARDIAN',
              emergencyLine2: 'CONTACT',
              scanLine1: 'SCAN FOR CHILD',
              scanLine2: 'MEDICAL & GUARDIAN',
              backHeaderTitle: 'LIFORA™ KIDS MEDICAL & GUARDIAN SUMMARY',
              backNameLabel: 'CHILD FULL NAME',
              backBloodLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backBloodLabel,
              backOrganDonorLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backOrganDonorLabel,
              backAllergiesTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backAllergiesTitle,
              backConditionsTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backConditionsTitle,
              backEmergencyTitle: 'PARENT / GUARDIAN CONTACT',
              backClinicalTitle: 'DOCTOR / HOSPITAL / SCHOOL',
            }
          : {
              sashLine1: DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine1,
              sashLine2: DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine2,
              bloodGroupLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.bloodGroupLabel,
              emergencyLine1: DEFAULT_TEMPLATE_CUSTOM_TEXTS.emergencyLine1,
              emergencyLine2: DEFAULT_TEMPLATE_CUSTOM_TEXTS.emergencyLine2,
              scanLine1: DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine1,
              scanLine2: DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine2,
              backHeaderTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backHeaderTitle,
              backNameLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backNameLabel,
              backBloodLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backBloodLabel,
              backOrganDonorLabel: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backOrganDonorLabel,
              backAllergiesTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backAllergiesTitle,
              backConditionsTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backConditionsTitle,
              backEmergencyTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backEmergencyTitle,
              backClinicalTitle: DEFAULT_TEMPLATE_CUSTOM_TEXTS.backClinicalTitle,
            };

  return {
    brandTitle: (ct.brandTitle ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandTitle).trim(),
    brandSup: (ct.brandSup ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.brandSup).trim(),
    brandTagline: resolvedBrandTagline,
    sashLine1: pick(ct.sashLine1, catDefaults.sashLine1, DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine1),
    sashLine2: pick(ct.sashLine2, catDefaults.sashLine2, DEFAULT_TEMPLATE_CUSTOM_TEXTS.sashLine2),
    bloodGroupLabel: pick(ct.bloodGroupLabel, catDefaults.bloodGroupLabel, DEFAULT_TEMPLATE_CUSTOM_TEXTS.bloodGroupLabel),
    allergyLabel: (ct.allergyLabel ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.allergyLabel).trim(),
    serialPrefix: (ct.serialPrefix ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.serialPrefix).trim(),
    organDonorLabel: (ct.organDonorLabel ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.organDonorLabel).trim(),
    emergencyLine1: pick(ct.emergencyLine1, catDefaults.emergencyLine1, DEFAULT_TEMPLATE_CUSTOM_TEXTS.emergencyLine1),
    emergencyLine2: pick(ct.emergencyLine2, catDefaults.emergencyLine2, DEFAULT_TEMPLATE_CUSTOM_TEXTS.emergencyLine2),
    scanLine1: pick(ct.scanLine1, catDefaults.scanLine1, DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine1),
    scanLine2: pick(ct.scanLine2, catDefaults.scanLine2, DEFAULT_TEMPLATE_CUSTOM_TEXTS.scanLine2),
    tapOrScanText: (ct.tapOrScanText ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.tapOrScanText).trim(),
    footerPromptText: (ct.footerPromptText ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.footerPromptText).trim(),
    backHeaderTitle: pick(ct.backHeaderTitle, catDefaults.backHeaderTitle, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backHeaderTitle),
    backNameLabel: pick(ct.backNameLabel, catDefaults.backNameLabel, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backNameLabel),
    backBloodLabel: pick(ct.backBloodLabel, catDefaults.backBloodLabel, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backBloodLabel),
    backOrganDonorLabel: pick(ct.backOrganDonorLabel, catDefaults.backOrganDonorLabel, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backOrganDonorLabel),
    backAllergiesTitle: pick(ct.backAllergiesTitle, catDefaults.backAllergiesTitle, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backAllergiesTitle),
    backConditionsTitle: pick(ct.backConditionsTitle, catDefaults.backConditionsTitle, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backConditionsTitle),
    backMedsPrefix: (ct.backMedsPrefix ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.backMedsPrefix).trim(),
    backEmergencyTitle: pick(ct.backEmergencyTitle, catDefaults.backEmergencyTitle, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backEmergencyTitle),
    backClinicalTitle: pick(ct.backClinicalTitle, catDefaults.backClinicalTitle, DEFAULT_TEMPLATE_CUSTOM_TEXTS.backClinicalTitle),
    backFooterRightText: (ct.backFooterRightText ?? DEFAULT_TEMPLATE_CUSTOM_TEXTS.backFooterRightText).trim(),
  };
}

function resolveLayoutOptions(template: CardTemplate) {
  const lo = template.layoutOptions || {};
  return {
    showBuiltInHeaderLogo: lo.showBuiltInHeaderLogo ?? DEFAULT_TEMPLATE_LAYOUT_OPTIONS.showBuiltInHeaderLogo,
    showTopRightSash: lo.showTopRightSash ?? DEFAULT_TEMPLATE_LAYOUT_OPTIONS.showTopRightSash,
    showEcgLine: lo.showEcgLine ?? DEFAULT_TEMPLATE_LAYOUT_OPTIONS.showEcgLine,
    showFooterBar: lo.showFooterBar ?? DEFAULT_TEMPLATE_LAYOUT_OPTIONS.showFooterBar,
    frontBackdropOpacity:
      typeof lo.frontBackdropOpacity === 'number'
        ? Math.max(0, Math.min(0.95, lo.frontBackdropOpacity))
        : DEFAULT_TEMPLATE_LAYOUT_OPTIONS.frontBackdropOpacity,
    backBackdropOpacity:
      typeof lo.backBackdropOpacity === 'number'
        ? Math.max(0, Math.min(0.98, lo.backBackdropOpacity))
        : DEFAULT_TEMPLATE_LAYOUT_OPTIONS.backBackdropOpacity,
  };
}

function buildTapOrScanBadgeSvg(params: {
  centerX: number;
  y: number;
  showNfcIcon: boolean;
  showTapOrScanText: boolean;
  tapOrScanText?: string;
}): string {
  const { centerX, y, showNfcIcon, showTapOrScanText } = params;
  const labelText = (params.tapOrScanText || 'TAP OR SCAN').slice(0, 22);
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
    const w = Math.max(220, Math.min(300, Math.round(labelText.length * 14 + 98)));
    const x = centerX - w / 2;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#cyanVioletGrad)" stroke-width="2.6" />
        ${nfcWaveSvg(x + 22, y + 10.5)}
        <text x="${x + 56}" y="${y + 30}" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${labelText.length > 14 ? 16 : 19.5}" font-weight="800" letter-spacing="0.8">${escapeXml(labelText)}</text>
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

  const w = Math.max(190, Math.min(280, Math.round(labelText.length * 14 + 54)));
  const x = centerX - w / 2;
  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#cyanVioletGrad)" stroke-width="2.6" />
      <text x="${centerX}" y="${y + 30}" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${labelText.length > 14 ? 16 : 19.5}" font-weight="800" letter-spacing="0.8">${escapeXml(labelText)}</text>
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
  const { footer, publicUrl, watermarked } = params;
  const { patient, template, cv } = applyCardCustomContext(params.patient, params.template);
  const profileCategory = resolveProfileCategory(patient, template);
  const accent =
    template.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const secondary =
    template.secondaryColor && template.secondaryColor !== '#10B981' ? template.secondaryColor : '#0C236B';
  const customFrontUrl = (template.frontImageUrl || '').trim();
  const customBackUrl = (template.backImageUrl || '').trim();
  const isSignatureTemplate =
    template.backgroundStyle !== 'clean_pearl' ||
    template.id === 'tpl_lifora_signature' ||
    Boolean(customFrontUrl || customBackUrl || template.customTexts || template.fieldOffsets || template.layoutOptions);
  const ct = resolveTemplateTexts(template, footer, profileCategory);
  const lo = resolveLayoutOptions(template);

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
  const fullName = patient.fullName || (profileCategory === 'pet' ? 'Pet Name' : 'Your Name');
  const hasPhoto = Boolean(patient.photoUrl && patient.photoUrl.trim().length > 0);
  const primaryContact = patient.emergencyContacts?.find((c) => c.phone?.trim() || c.name?.trim());
  const emergencyPhone =
    profileCategory === 'pet'
      ? (patient.mobileNumber || primaryContact?.phone || '').trim() || 'Not Added'
      : profileCategory === 'kid'
        ? (primaryContact?.phone || patient.guardianPhone || patient.mobileNumber || '').trim() || 'Not Added'
        : (primaryContact?.phone || patient.mobileNumber || '').trim() || 'Not Added';
  const rawRelation = primaryContact?.relation?.trim() || '';
  const cleanRelation = rawRelation && rawRelation !== 'Emergency Contact' ? rawRelation : '';
  const emergencyLabel =
    profileCategory === 'pet'
      ? (patient.ownerName || primaryContact?.name || 'Pet Owner').trim()
      : primaryContact?.name?.trim()
        ? `${primaryContact.name.trim()}${cleanRelation ? ` (${cleanRelation})` : ''}`
        : profileCategory === 'kid' && patient.guardianName
          ? `${patient.guardianName}${patient.guardianRelation ? ` (${patient.guardianRelation})` : ''}`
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
    const showOrganDonorFlag = Boolean(patient.organDonor) && (profileCategory === 'adult' || profileCategory === 'kid');
    const sigSerialFontSize = showOrganDonorFlag ? 16.5 : 19.5;
    const petBadgeText =
      [patient.petType || 'Pet', patient.petBreed].filter(Boolean).join(' · ').slice(0, 22) || 'Pet';
    const primaryStatPillText =
      profileCategory === 'pet'
        ? petBadgeText
        : patient.bloodGroup || (profileCategory === 'helmet' ? 'N/A' : 'O+');
    const primaryStatWidth =
      profileCategory === 'pet'
        ? Math.max(110, Math.min(240, Math.round(primaryStatPillText.length * 12.5 + 34)))
        : 80;
    const sigWebsite = footer.websiteVisible && footer.websiteUrl ? escapeXml(footer.websiteUrl.replace(/^https?:\/\//, '')) : '';
    const sigPhone = footer.contactVisible && footer.contactNumber ? escapeXml(footer.contactNumber) : '';
    const allergyLabelWidth = Math.max(82, Math.round(ct.allergyLabel.length * 11.8 + 40));
    const bloodLabelWidth = Math.max(134, Math.round(ct.bloodGroupLabel.length * 12.2 + 40));
    const brandWordmarkXml =
      ct.brandTitle.toUpperCase() === 'LIFORA'
        ? `<tspan fill="#0C1B4D">LIF</tspan><tspan fill="url(#cyanVioletGrad)">O</tspan><tspan fill="#0C1B4D">RA</tspan>`
        : `<tspan fill="#0C1B4D">${escapeXml(ct.brandTitle)}</tspan>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="1011" height="638">
  <defs>
    <linearGradient id="sigBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="55%" stop-color="#F6F9FF" />
      <stop offset="100%" stop-color="#E7F1FF" />
    </linearGradient>
    <linearGradient id="sigNavy" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="100%" stop-color="#17389A" />
    </linearGradient>
    <linearGradient id="cyanVioletGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="52%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="sigEmergencyBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="52%" stop-color="${escapeXml(accent)}" />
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
    ${customFrontUrl ? `
    <image href="${escapeXml(customFrontUrl)}" xlink:href="${escapeXml(customFrontUrl)}" x="0" y="0" width="1011" height="638" preserveAspectRatio="xMidYMid slice" />
    ${lo.frontBackdropOpacity > 0 ? `<rect x="28" y="138" width="955" height="414" rx="24" fill="#FFFFFF" opacity="${lo.frontBackdropOpacity.toFixed(2)}" />` : ''}
    ` : ''}

    ${lo.showTopRightSash ? `
    <!-- Top-Right Navy & Cyan Diagonal Sash -->
    <polygon points="552,0 606,0 526,134 472,134" fill="url(#cyanVioletGrad)" opacity="0.88" />
    <polygon points="606,0 1011,0 1011,134 526,134" fill="url(#sigNavy)" />
    <polygon points="1011,48 1011,98 948,134 910,134" fill="#38BDF8" opacity="0.35" />

    <g transform="translate(642, 33)">
      <path d="M24 2 L44 10 V27 C44 41 35 51 24 56 C13 51 4 41 4 27 V10 Z" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linejoin="round" />
      <path d="M21 16 h6 v9 h9 v6 h-9 v9 h-6 v-9 h-9 v-6 h9 z" fill="#FFFFFF" />
    </g>
    <text x="704" y="60" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="26" font-weight="800" letter-spacing="1.2">${escapeXml(ct.sashLine1)}</text>
    <text x="704" y="95" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="28" font-weight="800" letter-spacing="1.4">${escapeXml(ct.sashLine2)}</text>
    ` : ''}

    ${lo.showBuiltInHeaderLogo ? `
    <!-- Top-Left Brand Logo & Tagline -->
    <g transform="translate(42, 22)">
      <path d="M22 10 a6 6 0 0 1 6 -6 h14 a6 6 0 0 1 6 6 v14 h14 a6 6 0 0 1 6 6 v14 a6 6 0 0 1 -6 6 h-14 v14 a6 6 0 0 1 -6 6 h-14 a6 6 0 0 1 -6 -6 v-14 h-14 a6 6 0 0 1 -6 -6 v-14 a6 6 0 0 1 6 -6 h14 z" fill="url(#sigNavy)" />
      <path d="M8 37 h14 l5 -13 l6 26 l6 -18 l4 5 h17" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M58 10 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.4" fill="none" stroke-linecap="round" />
      <path d="M58 2 a24 24 0 0 1 24 24" stroke="#56DFFF" stroke-width="3" fill="none" stroke-linecap="round" />
      <text x="84" y="48" font-family="Plus Jakarta Sans, sans-serif" font-size="44" font-weight="800" letter-spacing="1.2">${brandWordmarkXml}${ct.brandSup ? `<tspan fill="#0C1B4D" font-size="13" baseline-shift="22" font-weight="800">${escapeXml(ct.brandSup)}</tspan>` : ''}</text>
      <text x="84" y="79" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="18" font-weight="800">${escapeXml(ct.brandTagline)}</text>
    </g>
    ` : ''}

    ${cv.showPhoto !== false ? `
    <!-- Movable: Circular Blue-Ringed Patient Photo -->
    <g data-movable-id="frontPhoto"${getFieldTransform(template, 'frontPhoto')}>
      <circle cx="138" cy="256" r="84" fill="#FFFFFF" stroke="url(#sigPhotoRing)" stroke-width="6" />
      <circle cx="138" cy="256" r="78" fill="${hasPhoto ? '#FFFFFF' : '#F1F5FF'}" />
      ${hasPhoto ? `
      <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="60" y="178" width="156" height="156" preserveAspectRatio="xMidYMid meet" clip-path="url(#sigCirclePhotoClip)" />
      ` : patient.id === 'sample_preview' || patient.id === 'pat_template_preview' || fullName.trim().toLowerCase() === 'your name' ? `
      <g fill="#94A3B8">
        <circle cx="138" cy="232" r="24" />
        <path d="M92 308 C92 280 112 264 138 264 C164 264 184 280 184 308 Z" clip-path="url(#sigCirclePhotoClip)" />
      </g>
      ` : `
      <text x="138" y="272" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, sans-serif" font-size="46" font-weight="800">${escapeXml(getInitials(fullName))}</text>
      `}
    </g>
    ` : ''}

    ${cv.showFullName !== false ? `
    <!-- Movable: Patient Name -->
    <g data-movable-id="frontName"${getFieldTransform(template, 'frontName')}>
      <text x="244" y="192" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigNameFontSize}" font-weight="800">${escapeXml(fullName.slice(0, 26))}</text>
      <rect x="244" y="205" width="320" height="3.5" rx="1.75" fill="url(#sigAccentLine)" />
    </g>
    ` : ''}

    ${cv.showBloodGroup !== false ? `
    <!-- Movable: Blood Group / Pet Type Row -->
    <g data-movable-id="frontBloodGroup"${getFieldTransform(template, 'frontBloodGroup')}>
      <g transform="translate(244, 222)">
        <path d="M12 2 C12 2 3 13 3 19 a9 9 0 0 0 18 0 C21 13 12 2 12 2 Z" fill="none" stroke="${profileCategory === 'pet' ? '#059669' : '#DC2626'}" stroke-width="2.6" />
        <text x="30" y="24" fill="#0F172A" font-family="Plus Jakarta Sans, sans-serif" font-size="22.5" font-weight="800">${escapeXml(ct.bloodGroupLabel)}</text>
        <rect x="${bloodLabelWidth}" y="0" width="${primaryStatWidth}" height="34" rx="17" fill="${profileCategory === 'pet' ? '#ECFDF5' : '#EDE9FE'}" />
        <text x="${bloodLabelWidth + primaryStatWidth / 2}" y="24" text-anchor="middle" fill="${profileCategory === 'pet' ? '#047857' : '#354BFF'}" font-family="Plus Jakarta Sans, sans-serif" font-size="${primaryStatPillText.length > 12 ? 17 : 23}" font-weight="800">${escapeXml(primaryStatPillText)}</text>
      </g>
    </g>
    ` : ''}

    ${cv.showAllergies !== false ? `
    <!-- Movable: Allergy Row -->
    <g data-movable-id="frontAllergy"${getFieldTransform(template, 'frontAllergy')}>
      <g transform="translate(244, 270)">
        <circle cx="12" cy="17" r="10.5" fill="none" stroke="#DC2626" stroke-width="2.4" />
        <line x1="5" y1="10" x2="19" y2="24" stroke="#DC2626" stroke-width="2.4" />
        <text x="30" y="24" fill="#0F172A" font-family="Plus Jakarta Sans, sans-serif" font-size="22" font-weight="800">${escapeXml(ct.allergyLabel)}</text>
        <rect x="${allergyLabelWidth}" y="0" width="${allergyPillWidth}" height="35" rx="17.5" fill="#FFE4E6" />
        <text x="${allergyLabelWidth + allergyPillWidth / 2}" y="24" text-anchor="middle" fill="#DC2626" font-family="Plus Jakarta Sans, sans-serif" font-size="${allergyFontSize}" font-weight="800">${escapeXml(allergyDisplay)}</text>
      </g>
    </g>
    ` : ''}

    ${(cv.showSerial !== false || (showOrganDonorFlag && cv.showOrganDonor !== false)) ? (() => {
      const parts: string[] = [];
      if (cv.showSerial !== false) {
        parts.push(`${escapeXml(ct.serialPrefix)} ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}`);
      }
      if (showOrganDonorFlag && cv.showOrganDonor !== false) {
        parts.push(escapeXml(ct.organDonorLabel));
      }
      return `
    <!-- Movable: Serial & Organ Donor Tag -->
    <g data-movable-id="frontSerial"${getFieldTransform(template, 'frontSerial')}>
      <text x="244" y="340" fill="#1E3A8A" font-family="JetBrains Mono, monospace" font-size="${sigSerialFontSize}" font-weight="800">${parts.join(' · ')}</text>
    </g>`;
    })() : ''}

    ${cv.showEmergencyContacts !== false ? `
    <!-- Movable: Prominent Emergency Contact Gradient Pill Bar -->
    <g data-movable-id="frontEmergencyBar"${getFieldTransform(template, 'frontEmergencyBar')}>
      <rect x="42" y="382" width="584" height="82" rx="41" fill="url(#sigEmergencyBar)" />
      <g transform="translate(66, 407)">
        <path d="M5 4 h6 l3 7 l-3.5 3 a19 19 0 0 0 8.5 8.5 l3 -3.5 l7 3 v6 a2 2 0 0 1 -2 2 C12.5 28 3 18.5 3 6 a2 2 0 0 1 2 -2 Z" fill="#FFFFFF" />
        <path d="M18 4 a9 9 0 0 1 9 9" stroke="#56DFFF" stroke-width="2.4" fill="none" stroke-linecap="round" />
      </g>
      <text x="112" y="418" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="16.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.emergencyLine1)}</text>
      <text x="112" y="440" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="16.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.emergencyLine2)}</text>
      <line x1="234" y1="400" x2="234" y2="448" stroke="#FFFFFF" stroke-width="2.2" opacity="0.68" />
      <text x="252" y="424" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="${emergencyPhoneSize}" font-weight="800" letter-spacing="0.4">${escapeXml(emergencyPhone)}</text>
      <text x="252" y="451" fill="#E0E7FF" font-family="DM Sans, sans-serif" font-size="17" font-weight="700">${escapeXml(emergencyLabel.slice(0, 32))}</text>
    </g>
    ` : ''}

    <!-- Vertical Divider -->
    ${!customFrontUrl && cv.showQrCode !== false ? `<line x1="640" y1="158" x2="640" y2="492" stroke="#CBD5E1" stroke-width="1.8" />` : ''}

    <!-- Right-Side Plus Patterns -->
    ${template.showPlusPattern !== false ? `
    <g stroke="#38BDF8" stroke-width="2" fill="none" opacity="0.7">
      <path d="M944 162 h10 v-10 h10 v10 h10 v10 h-10 v10 h-10 v-10 h-10 z" />
      <path d="M926 210 h8 v-8 h8 v8 h8 v8 h-8 v8 h-8 v-8 h-8 z" />
      <path d="M946 244 h11 v-11 h11 v11 h11 v11 h-11 v11 h-11 v-11 h-11 z" />
    </g>` : ''}

    ${cv.showQrCode !== false ? `
    <!-- Movable: QR Module + Scan Caption + TAP OR SCAN Badge -->
    <g data-movable-id="frontQrBlock"${getFieldTransform(template, 'frontQrBlock')}>
      <rect x="718" y="156" width="196" height="196" rx="14" fill="#FFFFFF" />
      <g transform="translate(718, 156) scale(${qrScale.toFixed(4)})">
        ${qrInner}
      </g>
      <path d="M706 196 v-30 a22 22 0 0 1 22 -22 h30" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M874 144 h30 a22 22 0 0 1 22 22 v30" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M706 318 v30 a22 22 0 0 0 22 22 h30" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M874 370 h30 a22 22 0 0 0 22 -22 v-30" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />

      <text x="816" y="402" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="18.5" font-weight="800" letter-spacing="0.4">${escapeXml(ct.scanLine1)}</text>
      <text x="816" y="426" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="18.5" font-weight="800" letter-spacing="0.4">${escapeXml(ct.scanLine2)}</text>

      ${buildTapOrScanBadgeSvg({
        centerX: 816,
        y: 444,
        showNfcIcon,
        showTapOrScanText,
        tapOrScanText: ct.tapOrScanText,
      })}
    </g>
    ` : ''}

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
    ${lo.showEcgLine ? `
    <g stroke="#60A5FA" stroke-width="2" fill="none" opacity="0.85">
      <line x1="250" y1="526" x2="395" y2="526" opacity="0.55" />
      <path d="M395 526 h14 l7 -22 l8 40 l8 -26 l5 8 h14" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M460 514 c-6 -12 -22 -4 -14 10 c5 8 14 14 14 14 s9 -6 14 -14 c8 -14 -8 -22 -14 -10 z" fill="none" stroke-width="2" />
      <path d="M474 526 h22 l6 -18 l8 36 l7 -24 l5 6 h18" stroke-linecap="round" stroke-linejoin="round" />
      <line x1="540" y1="526" x2="685" y2="526" opacity="0.55" />
    </g>` : ''}

    <!-- Bottom-Right Caduceus -->
    ${template.showCaduceus !== false ? `
    <g transform="translate(926, 496)" stroke="#3B82F6" stroke-width="2.2" fill="none" opacity="0.82">
      <line x1="22" y1="2" x2="22" y2="54" />
      <circle cx="22" cy="4" r="3.5" fill="#3B82F6" />
      <path d="M3 13 Q22 24 41 13" />
      <path d="M10 22 Q22 29 34 22 Q11 35 32 43 Q15 50 22 52" />
    </g>` : ''}

    <!-- Navy Bottom Footer Bar -->
    ${footer.footerVisible && lo.showFooterBar ? (() => {
      const displaySite = sigWebsite || 'lifora-care.in';
      const footerPlainText = `${ct.footerPromptText} ${displaySite}${sigPhone ? `  |  ☎ ${sigPhone}` : ''}`;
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
    <text x="92" y="610" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigFooterFontSize}" font-weight="700" fill="#FFFFFF">${escapeXml(ct.footerPromptText)} <tspan fill="#56DFFF" font-weight="800">${displaySite}</tspan>${sigPhone ? `<tspan fill="#93C5FD" font-weight="700">&#160;&#160;|&#160;&#160;</tspan><tspan fill="#FFFFFF" font-weight="800">☎ ${sigPhone}</tspan>` : ''}</text>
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
    <polygon points="535,0 565,0 500,144 470,144" fill="url(#cyanVioletGrad)" />
    <polygon points="565,0 1011,0 1011,144 500,144" fill="url(#sashGrad)" />
    <text x="955" y="64" text-anchor="end" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="25" font-weight="800" letter-spacing="1.4">EMERGENCY HEALTH ID</text>
    <text x="955" y="100" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="15" font-weight="700" letter-spacing="1.2">ENCRYPTED NFC · QR CREDENTIAL</text>

    <!-- Pure-White Top-Left Brand Mark & Full LIFORA Wordmark -->
    <g transform="translate(44, 24)">
      <path d="M20 8 a6 6 0 0 1 6 -6 h12 a6 6 0 0 1 6 6 v12 h12 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-12 v12 a6 6 0 0 1 -6 6 h-12 a6 6 0 0 1 -6 -6 v-12 h-12 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6 h12 z" fill="url(#sashGrad)" />
      <path d="M8 32 h12 l4 -11 l6 22 l5 -16 l3 5 h14" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M54 8 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.2" fill="none" stroke-linecap="round" />
      <path d="M54 1 a23 23 0 0 1 23 23" stroke="#56DFFF" stroke-width="2.8" fill="none" stroke-linecap="round" />
      <text x="80" y="46" font-family="Plus Jakarta Sans, sans-serif" font-size="42" font-weight="800" letter-spacing="1"><tspan fill="#11126B">LIF</tspan><tspan fill="url(#cyanVioletGrad)">O</tspan><tspan fill="#11126B">RA</tspan></text>
      <text x="246" y="22" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="12.5" font-weight="700">${escapeXml(ct.brandSup || 'TM')}</text>
      <text x="80" y="77" fill="#1E3A8A" font-family="Plus Jakarta Sans, sans-serif" font-size="18" font-weight="800">${escapeXml(ct.brandTagline)}</text>
    </g>

    <!-- Cardholder Identity Block -->
    ${cv.showFullName !== false ? `
    <text x="56" y="180" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15" font-weight="800" letter-spacing="1.4">CARDHOLDER</text>
    <text x="56" y="222" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="${nameFontSize}" font-weight="800">${escapeXml(fullName.slice(0, hasPhoto ? 24 : 32))}</text>
    ` : ''}

    ${cv.showBloodGroup !== false ? `
    <rect x="56" y="242" width="194" height="40" rx="10" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.6" />
    <text x="153" y="269" text-anchor="middle" fill="#B91C1C" font-family="JetBrains Mono, monospace" font-size="19" font-weight="800">BLOOD: ${escapeXml(patient.bloodGroup || 'O+')}</text>
    ` : ''}

    ${cv.showOrganDonor !== false ? `
    <rect x="${cv.showBloodGroup !== false ? 262 : 56}" y="242" width="214" height="40" rx="10" fill="#EEF2FF" stroke="#9CAAF6" stroke-width="1.6" />
    <text x="${cv.showBloodGroup !== false ? 369 : 163}" y="269" text-anchor="middle" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="16" font-weight="800">${patient.organDonor ? 'ORGAN DONOR: YES' : 'VERIFIED HEALTH ID'}</text>
    ` : ''}

    ${hasPhoto && cv.showPhoto !== false ? `
    <!-- Auto-Fitted Patient Photograph -->
    <rect x="495" y="173" width="118" height="118" rx="16" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="498" y="176" width="112" height="112" preserveAspectRatio="xMidYMid meet" clip-path="url(#photoClip)" />
    ` : ''}

    ${cv.showSerial !== false ? `
    <!-- Serial Ribbon with Cyan Glow Highlight -->
    <rect x="0" y="308" width="582" height="4" fill="url(#cyanVioletGrad)" />
    <polygon points="0,312 574,312 604,342 574,372 0,372" fill="url(#ribbonGrad)" />
    <text x="56" y="350" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800" letter-spacing="1">LIFORA ID: ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}</text>
    ` : ''}

    ${cv.showEmergencyContacts !== false ? `
    <!-- Prominent Emergency Contact Bar on Card Front -->
    <rect x="52" y="390" width="564" height="74" rx="16" fill="url(#sashGrad)" />
    <g transform="translate(72, 412)">
      <path d="M5 4 h6 l3 7 l-3.5 3 a19 19 0 0 0 8.5 8.5 l3 -3.5 l7 3 v6 a2 2 0 0 1 -2 2 C12.5 28 3 18.5 3 6 a2 2 0 0 1 2 -2 Z" fill="#FFFFFF" />
      <path d="M18 4 a9 9 0 0 1 9 9" stroke="#56DFFF" stroke-width="2.2" fill="none" stroke-linecap="round" />
    </g>
    <text x="114" y="418" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="14.5" font-weight="800" letter-spacing="1.1">EMERGENCY CONTACT</text>
    <text x="114" y="446" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="21.5" font-weight="800">${escapeXml(emergencyPhone)} · ${escapeXml(emergencyLabel.slice(0, 26))}</text>
    ` : ''}

    <!-- Scan / NFC Instruction -->
    <text x="56" y="494" fill="#050505" font-family="DM Sans, sans-serif" font-size="${cleanPromo.length > 52 ? '14.5' : '16'}" font-weight="700">${promoText}</text>
    <text x="56" y="522" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">NFC TAP + QR VERIFIED · ${escapeXml(patient.publicSlug)}</text>

    ${cv.showQrCode !== false ? `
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
    ` : ''}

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
    <text x="54" y="612" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700">${footerItems.join(' · ') || 'https://lifora-care.in'}</text>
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
  const { footer, watermarked } = params;
  const { patient, template, cv } = applyCardCustomContext(params.patient, params.template);
  const profileCategory = resolveProfileCategory(patient, template);
  const accent =
    template.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const secondary =
    template.secondaryColor && template.secondaryColor !== '#10B981' ? template.secondaryColor : '#0C236B';
  const customFrontUrl = (template.frontImageUrl || '').trim();
  const customBackUrl = (template.backImageUrl || '').trim();
  const isSignatureTemplate =
    template.backgroundStyle !== 'clean_pearl' ||
    template.id === 'tpl_lifora_signature' ||
    Boolean(customFrontUrl || customBackUrl || template.customTexts || template.fieldOffsets || template.layoutOptions);
  const ct = resolveTemplateTexts(template, footer, profileCategory);
  const lo = resolveLayoutOptions(template);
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
  const backFooterLeft = footerItems.join(' · ') || 'https://lifora-care.in';

  const primaryContactText =
    profileCategory === 'pet'
      ? `${patient.ownerName || primaryContact?.name || 'Pet Owner'} — ${patient.mobileNumber || primaryContact?.phone || 'No phone'}`
      : primaryContact
        ? `${primaryContact.name || (profileCategory === 'kid' ? patient.guardianName || 'Guardian' : 'Emergency Contact')}${
            primaryContact.relation?.trim() && primaryContact.relation.trim() !== 'Emergency Contact'
              ? ` (${primaryContact.relation.trim()})`
              : ''
          } — ${primaryContact.phone || patient.guardianPhone || patient.mobileNumber || 'No phone'}`
        : profileCategory === 'kid' && (patient.guardianName || patient.guardianPhone)
          ? `${patient.guardianName || 'Guardian'}${patient.guardianRelation ? ` (${patient.guardianRelation})` : ''} — ${patient.guardianPhone || 'No phone'}`
          : 'Not specified — update in Medical Profile';

  const normalizedDoctorLabel = patient.doctorName?.trim()
    ? /^dr\.?\s/i.test(patient.doctorName.trim())
      ? patient.doctorName.trim()
      : `Dr. ${patient.doctorName.trim()}`
    : '';

  const clinicalSummaryText =
    profileCategory === 'pet'
      ? [
          patient.vetName ? `Vet: ${patient.vetName}` : '',
          patient.vetPhone || '',
          cv.showAddress !== false ? patient.address : '',
        ]
          .filter(Boolean)
          .join(' · ') || 'Scan QR for full pet recovery, owner & veterinary details'
      : profileCategory === 'helmet'
        ? [
            patient.helmetBrand ? `Helmet: ${patient.helmetBrand}` : '',
            patient.helmetType || '',
            patient.helmetColor || '',
            patient.helmetSerialNumber ? `ID: ${patient.helmetSerialNumber}` : '',
            cv.showAddress !== false ? patient.address : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Scan QR for live rider emergency & medical details'
        : [
            cv.showDoctor !== false ? normalizedDoctorLabel : '',
            cv.showDoctor !== false ? patient.doctorPhone : '',
            cv.showHospital !== false ? patient.hospitalName : '',
            cv.showAmbulance !== false && patient.ambulanceNumber ? `Ambulance: ${patient.ambulanceNumber}` : '',
            profileCategory === 'kid' && patient.schoolName ? `School: ${patient.schoolName}` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Tap NFC or scan QR for live clinical & hospital details';

  const notesOrAddressText =
    profileCategory === 'pet' || profileCategory === 'helmet'
      ? cv.showMedicalNotes !== false
        ? (patient.medicalNotes || '').trim()
        : ''
      : [
          cv.showMedicalNotes !== false ? (patient.medicalNotes || '').trim() : '',
          cv.showAddress !== false ? (patient.address || '').trim() : '',
        ]
          .filter(Boolean)
          .join(' · ');

  if (isSignatureTemplate) {
    const allergyLines = cv.showAllergies !== false ? wrapCardText(patient.allergies || 'None reported', 28, 2) : [];
    const condRaw =
      profileCategory === 'pet'
        ? (patient.vaccinationDetails || patient.conditions || 'Vaccinations up to date').trim()
        : (patient.conditions || 'No chronic conditions').trim();
    const condLines = cv.showConditions !== false ? wrapCardText(condRaw, 29, 2) : [];
    const medsRaw =
      profileCategory === 'helmet' && patient.emergencyInstructions?.trim()
        ? `ICE Note: ${patient.emergencyInstructions.trim()}`
        : `${ct.backMedsPrefix} ${(patient.medications || 'None listed').trim()}`;
    const medsDisplay = medsRaw.length > 36 ? `${medsRaw.slice(0, 35).trim()}…` : medsRaw;
    const dobLine =
      profileCategory === 'pet'
        ? [
            patient.petColor ? `Color: ${patient.petColor}` : '',
            formatDobDdmmyyyy(patient.dateOfBirth) ? `Age/DOB: ${formatDobDdmmyyyy(patient.dateOfBirth)}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : buildBackDobLine(patient, cv);
    const showTopRowBand = cv.showFullName !== false || cv.showBloodGroup !== false || cv.showOrganDonor !== false;
    const showBackAllergyBlock = cv.showAllergies !== false || Boolean(dobLine);
    const showBackCondBlock = cv.showConditions !== false || cv.showMedications !== false;
    const showBackClinicalBlock =
      profileCategory === 'pet' ||
      profileCategory === 'helmet' ||
      cv.showDoctor !== false ||
      cv.showHospital !== false ||
      cv.showAmbulance !== false ||
      cv.showMedicalNotes !== false ||
      cv.showAddress !== false;

    const sigBackNameSize = patient.fullName.length > 26 ? 24 : 28;
    const altPhoneText =
      secondaryContact?.phone ||
      ((profileCategory === 'kid' || profileCategory === 'pet' || profileCategory === 'helmet') &&
      patient.guardianAltPhone?.trim()
        ? patient.guardianAltPhone.trim()
        : '');
    const sigContactSize = altPhoneText
      ? primaryContactText.length > 36
        ? 19.5
        : 22.5
      : primaryContactText.length > 46
        ? 21
        : 24.5;

    const clinicalLines = notesOrAddressText
      ? wrapCardText(clinicalSummaryText, 76, 1)
      : wrapCardText(clinicalSummaryText, 60, 2);

    const cardBoxOpacity = customBackUrl ? lo.backBackdropOpacity.toFixed(2) : '1';
    const hasTopBandSplit = Boolean(
      template.fieldOffsets?.backName?.dx ||
        template.fieldOffsets?.backName?.dy ||
        template.fieldOffsets?.backBloodGroup?.dx ||
        template.fieldOffsets?.backBloodGroup?.dy ||
        template.fieldOffsets?.backOrganDonor?.dx ||
        template.fieldOffsets?.backOrganDonor?.dy
    );
    const backTopStatVal =
      profileCategory === 'pet'
        ? [patient.petType || 'Pet', patient.petBreed].filter(Boolean).join(' ')
        : patient.bloodGroup || (profileCategory === 'helmet' ? 'N/A' : 'O+');
    const backRightBoxVal =
      profileCategory === 'pet'
        ? (patient.petMicrochipOrId || patient.petColor || 'VERIFIED PET').slice(0, 18)
        : profileCategory === 'helmet'
          ? ([patient.helmetBrand, patient.helmetType].filter(Boolean).join(' ') || 'RIDER TAG').slice(0, 18)
          : patient.organDonor
            ? 'YES (REGISTERED)'
            : 'NO';

    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="1011" height="638">
  <defs>
    <linearGradient id="sigBackBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="60%" stop-color="#F6F9FF" />
      <stop offset="100%" stop-color="#E7F1FF" />
    </linearGradient>
    <linearGradient id="sigBackStripe" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="52%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="sigBackBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="55%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#903DF2" />
    </linearGradient>
    <clipPath id="backClip">
      <rect x="0" y="0" width="1011" height="638" rx="34" />
    </clipPath>
  </defs>
  <g clip-path="url(#backClip)">
    <rect width="1011" height="638" fill="url(#sigBackBg)" />
    ${customBackUrl ? `
    <image href="${escapeXml(customBackUrl)}" xlink:href="${escapeXml(customBackUrl)}" x="0" y="0" width="1011" height="638" preserveAspectRatio="xMidYMid slice" />
    ` : ''}
    ${!customBackUrl || lo.showTopRightSash ? `
    <rect x="0" y="0" width="1011" height="84" fill="${escapeXml(secondary)}" opacity="${customBackUrl ? '0.88' : '1'}" />
    <rect x="0" y="80" width="1011" height="5" fill="url(#sigBackStripe)" />
    <text x="46" y="52" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="25" font-weight="800" letter-spacing="1">${escapeXml(ct.backHeaderTitle)}</text>
    ${cv.showSerial !== false ? `<text x="965" y="52" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800">${escapeXml(patient.cardSerial)}</text>` : ''}
    ` : ''}

    <!-- Top Identity Band -->
    ${showTopRowBand && !hasTopBandSplit ? `<rect x="42" y="96" width="927" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}

    ${cv.showFullName !== false ? `
    <g data-movable-id="backName"${getFieldTransform(template, 'backName')}>
      ${hasTopBandSplit ? `<rect x="42" y="96" width="554" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
      <text x="66" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.backNameLabel)}</text>
      <text x="66" y="166" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigBackNameSize}" font-weight="800">${escapeXml(patient.fullName.slice(0, 32))}</text>
    </g>
    ` : ''}

    ${cv.showBloodGroup !== false ? `
    <g data-movable-id="backBloodGroup"${getFieldTransform(template, 'backBloodGroup')}>
      ${hasTopBandSplit ? `<rect x="602" y="96" width="152" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
      <text x="616" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.backBloodLabel)}</text>
      <rect x="616" y="138" width="${profileCategory === 'pet' ? 132 : 104}" height="40" rx="20" fill="${profileCategory === 'pet' ? '#ECFDF5' : '#EDE9FE'}" />
      <text x="${profileCategory === 'pet' ? 682 : 668}" y="166" text-anchor="middle" fill="${profileCategory === 'pet' ? '#047857' : '#354BFF'}" font-family="Plus Jakarta Sans, sans-serif" font-size="${backTopStatVal.length > 6 ? 17 : 25}" font-weight="800">${escapeXml(backTopStatVal.slice(0, 12))}</text>
    </g>
    ` : ''}

    ${(cv.showOrganDonor !== false || profileCategory === 'pet' || profileCategory === 'helmet') ? `
    <g data-movable-id="backOrganDonor"${getFieldTransform(template, 'backOrganDonor')}>
      ${hasTopBandSplit ? `<rect x="760" y="96" width="209" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
      <text x="772" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.backOrganDonorLabel)}</text>
      <text x="772" y="166" fill="#0C1B4D" font-family="Plus Jakarta Sans, sans-serif" font-size="${backRightBoxVal.length > 10 ? 18 : 22}" font-weight="800">${escapeXml(backRightBoxVal)}</text>
    </g>
    ` : ''}

    ${showBackAllergyBlock ? `
    <!-- Movable: Critical Clinical Details (Allergies) -->
    <g data-movable-id="backAllergies"${getFieldTransform(template, 'backAllergies')}>
      <rect x="42" y="202" width="452" height="146" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#FECACA" stroke-width="1.6" />
      <text x="66" y="232" fill="#DC2626" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800" letter-spacing="0.8">${escapeXml(cv.showAllergies !== false ? ct.backAllergiesTitle : 'PERSONAL DETAILS')}</text>
      ${
        cv.showAllergies !== false
          ? allergyLines.length <= 1
            ? `<text x="66" y="274" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="22.5" font-weight="800">${escapeXml(allergyLines[0] || 'None reported')}</text>`
            : `<text x="66" y="264" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="19.5" font-weight="700">${escapeXml(allergyLines[0])}</text>
               <text x="66" y="290" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="19.5" font-weight="700">${escapeXml(allergyLines[1])}</text>`
          : ''
      }
      ${dobLine ? `<text x="66" y="${cv.showAllergies !== false ? 330 : 282}" fill="#334155" font-family="DM Sans, sans-serif" font-size="18.5" font-weight="700">${escapeXml(dobLine)}</text>` : ''}
    </g>
    ` : ''}

    ${showBackCondBlock ? `
    <!-- Movable: Conditions & Medications -->
    <g data-movable-id="backConditions"${getFieldTransform(template, 'backConditions')}>
      <rect x="510" y="202" width="459" height="146" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />
      <text x="534" y="232" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800" letter-spacing="0.8">${escapeXml(
        cv.showConditions !== false && cv.showMedications !== false
          ? ct.backConditionsTitle
          : cv.showConditions !== false
            ? 'MEDICAL CONDITIONS'
            : 'CURRENT MEDICATIONS'
      )}</text>
      ${
        cv.showConditions !== false
          ? condLines.length <= 1
            ? `<text x="534" y="274" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="21.5" font-weight="800">${escapeXml(condLines[0] || 'No chronic conditions')}</text>`
            : `<text x="534" y="264" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="18.5" font-weight="700">${escapeXml(condLines[0])}</text>
               <text x="534" y="289" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="18.5" font-weight="700">${escapeXml(condLines[1])}</text>`
          : ''
      }
      ${
        cv.showMedications !== false
          ? `<text x="534" y="${cv.showConditions !== false ? 330 : 278}" fill="#1E293B" font-family="DM Sans, sans-serif" font-size="${medsDisplay.length > 32 ? 17 : 19}" font-weight="700">${escapeXml(medsDisplay)}</text>`
          : ''
      }
    </g>
    ` : ''}

    ${cv.showEmergencyContacts !== false ? `
    <!-- Movable: Highlighted Emergency Contact Strip -->
    <g data-movable-id="backEmergencyBar"${getFieldTransform(template, 'backEmergencyBar')}>
      <rect x="42" y="362" width="927" height="84" rx="22" fill="url(#sigBackBar)" />
      <text x="68" y="391" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="1">${escapeXml(ct.backEmergencyTitle)}</text>
      <text x="68" y="427" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="${sigContactSize}" font-weight="800">${escapeXml(altPhoneText ? primaryContactText.slice(0, 44) : primaryContactText.slice(0, 56))}</text>
      ${altPhoneText ? `<text x="945" y="427" text-anchor="end" fill="#E0E7FF" font-family="JetBrains Mono, monospace" font-size="19" font-weight="800">Alt: ${escapeXml(altPhoneText)}</text>` : ''}
    </g>
    ` : ''}

    ${showBackClinicalBlock ? `
    <!-- Movable: Physician & Hospital -->
    <g data-movable-id="backClinical"${getFieldTransform(template, 'backClinical')}>
      ${customBackUrl ? `<rect x="42" y="454" width="927" height="96" rx="14" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" />` : ''}
      <text x="48" y="476" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.backClinicalTitle)}</text>
      ${
        clinicalLines.length <= 1
          ? `<text x="48" y="508" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="${clinicalSummaryText.length > 62 ? 19.5 : 21.5}" font-weight="700">${escapeXml(clinicalLines[0] || clinicalSummaryText)}</text>`
          : `<text x="48" y="506" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="20.5" font-weight="700">${escapeXml(clinicalLines[0])}</text>
             <text x="48" y="536" fill="#0F172A" font-family="DM Sans, sans-serif" font-size="20.5" font-weight="700">${escapeXml(clinicalLines[1])}</text>`
      }
      ${notesOrAddressText ? `<text x="48" y="538" fill="#334155" font-family="DM Sans, sans-serif" font-size="17.5" font-weight="600">${escapeXml(notesOrAddressText.slice(0, 80))}</text>` : ''}
    </g>
    ` : ''}

    ${footer.footerVisible && lo.showFooterBar ? `
    <rect x="0" y="564" width="1011" height="74" fill="#0C236B" />
    <rect x="0" y="564" width="1011" height="4" fill="url(#sigBackStripe)" />
    <text x="46" y="610" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="19" font-weight="700">${backFooterLeft}</text>
    <text x="965" y="610" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="17.5" font-weight="800">${escapeXml(ct.backFooterRightText)}</text>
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
    <text x="48" y="54" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-size="25" font-weight="800" letter-spacing="1">${escapeXml(ct.backHeaderTitle)}</text>
    ${cv.showSerial !== false ? `<text x="963" y="54" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800">${escapeXml(patient.cardSerial)}</text>` : ''}

    <!-- Medical Summary Grid -->
    ${(cv.showFullName !== false || buildBackDobLine(patient, cv)) ? `
    <text x="48" y="128" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800">PATIENT</text>
    ${cv.showFullName !== false ? `<text x="48" y="164" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="27" font-weight="800">${escapeXml(patient.fullName.slice(0, 32))}</text>` : ''}
    ${buildBackDobLine(patient, cv) ? `<text x="48" y="194" fill="#334155" font-family="DM Sans, sans-serif" font-size="18" font-weight="700">${escapeXml(buildBackDobLine(patient, cv))}</text>` : ''}
    ` : ''}

    ${cv.showBloodGroup !== false ? `
    <text x="630" y="128" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800">BLOOD GROUP</text>
    <text x="630" y="168" fill="#DC2626" font-family="JetBrains Mono, monospace" font-size="30" font-weight="800">${escapeXml(patient.bloodGroup)}</text>
    ` : ''}

    ${cv.showOrganDonor !== false ? `
    <text x="815" y="128" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="15.5" font-weight="800">ORGAN DONOR</text>
    <text x="815" y="166" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="24" font-weight="800">${patient.organDonor ? 'YES' : 'NO'}</text>
    ` : ''}

    <line x1="48" y1="210" x2="963" y2="210" stroke="#9CAAF6" stroke-width="1.6" />

    ${cv.showAllergies !== false ? `
    <text x="48" y="246" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">CRITICAL ALLERGIES</text>
    <text x="48" y="280" fill="#050505" font-family="DM Sans, sans-serif" font-size="21.5" font-weight="700">${escapeXml((patient.allergies || 'None reported').slice(0, 62))}</text>
    ` : ''}

    ${(cv.showConditions !== false || cv.showMedications !== false) ? (() => {
      const cText = cv.showConditions !== false ? (patient.conditions || 'None') : '';
      const mText = cv.showMedications !== false ? (patient.medications || 'None') : '';
      const title =
        cv.showConditions !== false && cv.showMedications !== false
          ? 'CHRONIC CONDITIONS & MEDICATIONS'
          : cv.showConditions !== false
            ? 'CHRONIC CONDITIONS'
            : 'CURRENT MEDICATIONS';
      const val = [cText, mText].filter(Boolean).join(' · ');
      return `
    <text x="48" y="328" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">${title}</text>
    <text x="48" y="362" fill="#050505" font-family="DM Sans, sans-serif" font-size="20" font-weight="700">${escapeXml(val.slice(0, 68))}</text>
    `;
    })() : ''}

    <line x1="48" y1="388" x2="963" y2="388" stroke="#9CAAF6" stroke-width="1.6" />

    ${cv.showEmergencyContacts !== false ? `
    <text x="48" y="424" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">EMERGENCY CONTACT</text>
    <text x="48" y="458" fill="#050505" font-family="Plus Jakarta Sans, sans-serif" font-size="23" font-weight="800">${escapeXml(primaryContact ? primaryContactText.slice(0, 56) : 'Not specified')}</text>
    ` : ''}

    ${(cv.showDoctor !== false || cv.showHospital !== false || cv.showAmbulance !== false) ? `
    <text x="48" y="502" fill="#2826A2" font-family="Plus Jakarta Sans, sans-serif" font-size="16" font-weight="800">PHYSICIAN / HOSPITAL / AMBULANCE</text>
    <text x="48" y="534" fill="#050505" font-family="DM Sans, sans-serif" font-size="20" font-weight="700">${escapeXml(clinicalSummaryText.slice(0, 74))}</text>
    ` : ''}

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

  // CR80 side-by-side cards on A4 with zero extra labels or size text
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const marginLeft = 14;
  const gapX = 10.8;
  const xBack = marginLeft + CR80_CARD_SPEC.widthMm + gapX;
  const yCard = 20;

  pdf.addImage(frontData, 'PNG', marginLeft, yCard, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);
  pdf.addImage(backData, 'PNG', xBack, yCard, CR80_CARD_SPEC.widthMm, CR80_CARD_SPEC.heightMm);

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
  const marginTop = 18;
  const gapX = 10.8; // 14 + 85.60 + 10.8 + 85.60 + 14 = 210mm exact A4 width
  const gapY = 12;

  if (params.side === 'both') {
    const rowsPerPage = 4;

    for (let i = 0; i < params.cards.length; i++) {
      const row = i % rowsPerPage;
      if (i > 0 && row === 0) {
        pdf.addPage('a4', 'portrait');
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
    }

    return pdf.output('blob');
  }

  const cols = 2;
  const rows = 4;
  const perPage = cols * rows;

  for (let i = 0; i < params.cards.length; i++) {
    const idxOnPage = i % perPage;
    if (i > 0 && idxOnPage === 0) {
      pdf.addPage('a4', 'portrait');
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
  }

  return pdf.output('blob');
}
