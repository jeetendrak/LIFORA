import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { importX509, jwtVerify } from 'jose';
import QRCode from 'qrcode';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
  firestoreDatabaseId: string;
};

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId;
const BOOTSTRAP_SUPER_ADMIN_EMAILS = new Set([
  'jeetendrakulkarni05@gmail.com',
]);
const SIGNING_SECRET =
  process.env.LIFORA_SIGNING_SECRET ||
  (process.env.NODE_ENV === 'production'
    ? ''
    : crypto.createHash('sha256').update(`${PROJECT_ID}:${DATABASE_ID}:lifora-rbac`).digest('hex'));

if (!SIGNING_SECRET) {
  throw new Error('LIFORA_SIGNING_SECRET must be configured in production.');
}

type UserRole = 'customer' | 'admin' | 'super_admin';

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: UserRole;
  status: string;
  permissions: Record<string, boolean>;
  mfaVerified: boolean;
  idToken: string;
}

const DEFAULT_ADMIN_PERMS: Record<string, boolean> = {
  userManagement: true,
  patientManagement: true,
  paymentManagement: true,
  cardManagement: true,
  cardProduction: true,
  publicProfileManagement: true,
  productManagement: true,
  websiteManagement: true,
  brandingManagement: true,
  translationManagement: true,
  reports: true,
  support: true,
  systemSettings: false,
  securityManagement: false,
  adminManagement: false,
};

const ALL_TRUE_PERMS: Record<string, boolean> = Object.fromEntries(
  Object.keys(DEFAULT_ADMIN_PERMS).map((k) => [k, true])
);

const ALL_FALSE_PERMS: Record<string, boolean> = Object.fromEntries(
  Object.keys(DEFAULT_ADMIN_PERMS).map((k) => [k, false])
);

// ---------------------------------------------------------------------------
// Google Firebase Auth Public Certs Cache & JWT Verification
// ---------------------------------------------------------------------------

let certCache: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certCache.expiresAt && Object.keys(certCache.certs).length > 0) {
    return certCache.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Google securetoken certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  certCache = {
    certs,
    expiresAt: Date.now() + maxAgeSec * 1000,
  };
  return certs;
}

async function verifyFirebaseIdToken(idToken: string) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as {
    kid?: string;
    alg?: string;
  };
  if (!header.kid) throw new Error('Missing JWT kid');

  const certs = await getFirebasePublicCerts();
  const pem = certs[header.kid];
  if (!pem) throw new Error('Unknown JWT signing key');

  const key = await importX509(pem, 'RS256');
  const { payload } = await jwtVerify(idToken, key, {
    issuer: `https://securetoken.google.com/${PROJECT_ID}`,
    audience: PROJECT_ID,
  });

  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Missing subject UID');
  }

  const firebaseClaim = (payload.firebase || {}) as {
    sign_in_second_factor?: string;
    sign_in_provider?: string;
  };
  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
    signInProvider: firebaseClaim.sign_in_provider || '',
    mfaVerified: Boolean(firebaseClaim.sign_in_second_factor),
  };
}

// ---------------------------------------------------------------------------
// Firestore REST Helpers
// ---------------------------------------------------------------------------

function decodeFirestoreValue(val: any): any {
  if (val === null || val === undefined) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function encodeFirestoreValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function firestoreGetDoc(docPath: string, idToken?: string): Promise<Record<string, any> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${docPath}`;
  const headers: Record<string, string> = {};
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const resp = await fetch(url, { headers });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Firestore GET ${docPath} failed (${resp.status}): ${errText}`);
  }
  const data = (await resp.json()) as { fields?: Record<string, any> };
  return decodeFirestoreValue({ mapValue: { fields: data.fields || {} } });
}

async function firestoreQueryActivePublicProfileBySerial(
  serial: string
): Promise<Record<string, any> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents:runQuery`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'public_profiles' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'cardSerial' },
                  op: 'EQUAL',
                  value: { stringValue: serial },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'isActive' },
                  op: 'EQUAL',
                  value: { booleanValue: true },
                },
              },
            ],
          },
        },
        limit: 1,
      },
    }),
  });
  if (!resp.ok) {
    return null;
  }
  const rows = (await resp.json()) as Array<{ document?: { fields?: Record<string, any> } }>;
  const firstDoc = rows.find((r) => r.document?.fields);
  if (!firstDoc?.document?.fields) return null;
  return decodeFirestoreValue({ mapValue: { fields: firstDoc.document.fields } });
}

async function firestorePatchDoc(
  docPath: string,
  fieldsObj: Record<string, any>,
  idToken: string,
  updateMask?: string[]
): Promise<void> {
  const maskParams = updateMask
    ? `?${updateMask.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&')}`
    : '';
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${docPath}${maskParams}`;
  const encoded = encodeFirestoreValue(fieldsObj).mapValue;
  const resp = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(encoded),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Firestore PATCH ${docPath} failed (${resp.status}): ${text}`);
  }
}

async function firestoreCreateAuditLog(
  caller: VerifiedCaller,
  entry: {
    action: string;
    category: string;
    resourceId: string;
    previousValue?: string;
    updatedValue?: string;
    reason?: string;
  }
): Promise<void> {
  const id = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const payload = {
    fields: {
      id: { stringValue: id },
      actorId: { stringValue: caller.uid },
      actorEmail: { stringValue: caller.email },
      actorRole: { stringValue: caller.role },
      action: { stringValue: entry.action.slice(0, 100) },
      category: { stringValue: entry.category.slice(0, 64) },
      resourceId: { stringValue: entry.resourceId.slice(0, 128) },
      previousValue: { stringValue: (entry.previousValue || '').slice(0, 2000) },
      updatedValue: { stringValue: (entry.updatedValue || '').slice(0, 2000) },
      reason: { stringValue: (entry.reason || '').slice(0, 300) },
      createdAt: { timestampValue: nowIso },
    },
  };
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/audit_logs?documentId=${id}`;
  await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${caller.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  }).catch((e) => console.warn('Audit log write notice:', e));
}

// ---------------------------------------------------------------------------
// RBAC Middleware
// ---------------------------------------------------------------------------

async function resolveVerifiedCaller(req: Request): Promise<VerifiedCaller> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHENTICATED: Missing Bearer token');
  }
  const idToken = authHeader.slice(7).trim();
  const claims = await verifyFirebaseIdToken(idToken);

  if (claims.emailVerified && BOOTSTRAP_SUPER_ADMIN_EMAILS.has(claims.email.toLowerCase())) {
    return {
      ...claims,
      role: 'super_admin',
      status: 'active',
      permissions: { ...ALL_TRUE_PERMS },
      idToken,
    };
  }

  const [assignment, userDoc] = await Promise.all([
    firestoreGetDoc(`role_assignments/${claims.uid}`, idToken).catch(() => null),
    firestoreGetDoc(`users/${claims.uid}`, idToken).catch(() => null),
  ]);
  const isStaleAssignment =
    assignment &&
    (claims.email.toLowerCase() === 'jeetendrakulkarniai@gmail.com' ||
      assignment.reason === 'Bootstrap Super Admin initialization');
  const role: UserRole =
    claims.emailVerified &&
    assignment &&
    !isStaleAssignment &&
    assignment.status === 'active' &&
    ['customer', 'admin', 'super_admin'].includes(assignment.role)
      ? assignment.role
      : 'customer';

  let permissions = { ...ALL_FALSE_PERMS };
  if (role === 'super_admin') {
    permissions = { ...ALL_TRUE_PERMS };
  } else if (role === 'admin') {
    permissions = {
      ...DEFAULT_ADMIN_PERMS,
      ...(assignment?.permissions && typeof assignment.permissions === 'object' ? assignment.permissions : {}),
      adminManagement: false,
      systemSettings: false,
    };
  }

  const effectiveStatus =
    userDoc?.status && userDoc.status !== 'active'
      ? String(userDoc.status)
      : assignment?.status && assignment.status !== 'active'
        ? String(assignment.status)
        : 'active';

  return {
    ...claims,
    role,
    status: effectiveStatus,
    permissions,
    idToken,
  };
}

interface AuthedRequest extends Request {
  caller?: VerifiedCaller;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  resolveVerifiedCaller(req)
    .then((caller) => {
      if (caller.status !== 'active') {
        res.status(403).json({ error: 'Account is suspended or inactive' });
        return;
      }
      req.caller = caller;
      next();
    })
    .catch((err) => {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
    });
}

function requireRole(allowedRoles: UserRole[], requiredPermission?: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const caller = req.caller;
    if (!caller) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(caller.role)) {
      res.status(403).json({
        error: `Forbidden: Role '${caller.role}' is not authorized for this resource`,
      });
      return;
    }
    if (
      requiredPermission &&
      caller.role !== 'super_admin' &&
      caller.permissions[requiredPermission] !== true
    ) {
      res.status(403).json({
        error: `Forbidden: Missing required permission '${requiredPermission}'`,
      });
      return;
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// Short-Lived Signed Download Store (TTL 120 seconds)
// ---------------------------------------------------------------------------

interface SignedAssetPayload {
  nonce: string;
  uid: string;
  role: UserRole;
  patientId: string;
  assetType: 'qr-svg' | 'qr-png' | 'card-front-svg' | 'card-back-svg' | 'patient-record-json';
  filename: string;
  contentType: string;
  content: Buffer | string;
  expiresAt: number;
}

const downloadVault = new Map<string, SignedAssetPayload>();

function pruneDownloadVault() {
  const now = Date.now();
  for (const [k, v] of downloadVault.entries()) {
    if (v.expiresAt <= now) downloadVault.delete(k);
  }
}

function signTokenPayload(nonce: string, expiresAt: number): string {
  const msg = `${nonce}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(msg).digest('base64url');
  return `${msg}.${sig}`;
}

function verifySignedToken(token: string): { nonce: string; expiresAt: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [nonce, expStr, sig] = parts;
  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
  const expected = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(`${nonce}.${expStr}`)
    .digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return { nonce, expiresAt };
}

function escapeXml(str: string): string {
  return String(str || '')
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

function getServerFieldTransform(template: Record<string, any>, key: string): string {
  const off = template?.fieldOffsets?.[key];
  const dx = Number(off?.dx || 0);
  const dy = Number(off?.dy || 0);
  if (!dx && !dy) return '';
  return ` transform="translate(${dx}, ${dy})"`;
}

function resolveServerTemplateTexts(template: Record<string, any>) {
  const ct = template?.customTexts || {};
  return {
    brandTitle: String(ct.brandTitle ?? 'LIFORA').trim(),
    brandSup: String(ct.brandSup ?? 'TM').trim(),
    brandTagline: String(ct.brandTagline ?? 'Tap or Scan to Access Medical Information').trim(),
    sashLine1: String(ct.sashLine1 ?? 'EMERGENCY').trim(),
    sashLine2: String(ct.sashLine2 ?? 'HEALTH ID').trim(),
    bloodGroupLabel: String(ct.bloodGroupLabel ?? 'Blood Group:').trim(),
    allergyLabel: String(ct.allergyLabel ?? 'Allergy:').trim(),
    serialPrefix: String(ct.serialPrefix ?? 'ID:').trim(),
    organDonorLabel: String(ct.organDonorLabel ?? 'ORGAN DONOR').trim(),
    emergencyLine1: String(ct.emergencyLine1 ?? 'EMERGENCY').trim(),
    emergencyLine2: String(ct.emergencyLine2 ?? 'CONTACT').trim(),
    scanLine1: String(ct.scanLine1 ?? 'SCAN FOR').trim(),
    scanLine2: String(ct.scanLine2 ?? 'MEDICAL INFORMATION').trim(),
    tapOrScanText: String(ct.tapOrScanText ?? 'TAP OR SCAN').trim(),
    footerPromptText: String(ct.footerPromptText ?? 'Need a LIFORA Card? Get yours at:').trim(),
    backHeaderTitle: String(ct.backHeaderTitle ?? 'LIFORA™ SIGNATURE MEDICAL SUMMARY').trim(),
    backNameLabel: String(ct.backNameLabel ?? 'CARDHOLDER FULL NAME').trim(),
    backBloodLabel: String(ct.backBloodLabel ?? 'BLOOD GROUP').trim(),
    backOrganDonorLabel: String(ct.backOrganDonorLabel ?? 'ORGAN DONOR').trim(),
    backAllergiesTitle: String(ct.backAllergiesTitle ?? 'CRITICAL ALLERGIES').trim(),
    backConditionsTitle: String(ct.backConditionsTitle ?? 'CONDITIONS & MEDICATIONS').trim(),
    backMedsPrefix: String(ct.backMedsPrefix ?? 'Meds:').trim(),
    backEmergencyTitle: String(ct.backEmergencyTitle ?? 'PRIMARY EMERGENCY CONTACT').trim(),
    backClinicalTitle: String(ct.backClinicalTitle ?? 'PHYSICIAN / HOSPITAL / AMBULANCE').trim(),
    backFooterRightText: String(ct.backFooterRightText ?? 'TAP OR SCAN TO KNOW PATIENT MEDICAL DETAILS').trim(),
  };
}

function resolveServerLayoutOptions(template: Record<string, any>) {
  const lo = template?.layoutOptions || {};
  return {
    showBuiltInHeaderLogo: lo.showBuiltInHeaderLogo !== false,
    showTopRightSash: lo.showTopRightSash !== false,
    showEcgLine: lo.showEcgLine !== false,
    showFooterBar: lo.showFooterBar !== false,
    frontBackdropOpacity:
      typeof lo.frontBackdropOpacity === 'number'
        ? Math.max(0, Math.min(0.95, lo.frontBackdropOpacity))
        : 0.3,
    backBackdropOpacity:
      typeof lo.backBackdropOpacity === 'number'
        ? Math.max(0, Math.min(0.98, lo.backBackdropOpacity))
        : 0.92,
  };
}

function buildServerTapOrScanBadgeSvg(
  centerX: number,
  y: number,
  showNfcIcon: boolean,
  showTapOrScanText: boolean,
  tapOrScanText = 'TAP OR SCAN'
): string {
  const labelText = (tapOrScanText || 'TAP OR SCAN').slice(0, 22);
  if (!showNfcIcon && !showTapOrScanText) return '';
  const nfcWaveSvg = (offsetX: number, offsetY: number) => `
    <g transform="translate(${offsetX}, ${offsetY})" stroke="#11126B" stroke-width="2.5" fill="none" stroke-linecap="round">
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
        <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#srvCyanViolet)" stroke-width="2.6" />
        ${nfcWaveSvg(x + 22, y + 10.5)}
        <text x="${x + 56}" y="${y + 30}" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${labelText.length > 14 ? 16 : 19.5}" font-weight="800" letter-spacing="0.8">${escapeXml(labelText)}</text>
      </g>
    `;
  }
  if (showNfcIcon) {
    const w = 88;
    const x = centerX - w / 2;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#srvCyanViolet)" stroke-width="2.6" />
        ${nfcWaveSvg(centerX - 11, y + 10.5)}
      </g>
    `;
  }
  const w = Math.max(190, Math.min(280, Math.round(labelText.length * 14 + 54)));
  const x = centerX - w / 2;
  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="46" rx="23" fill="#FFFFFF" stroke="url(#srvCyanViolet)" stroke-width="2.6" />
      <text x="${centerX}" y="${y + 30}" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${labelText.length > 14 ? 16 : 19.5}" font-weight="800" letter-spacing="0.8">${escapeXml(labelText)}</text>
    </g>
  `;
}

async function buildServerCardFrontSvg(
  patient: Record<string, any>,
  footer: Record<string, any>,
  template: Record<string, any>,
  publicUrl: string
): Promise<string> {
  const accent =
    template?.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const secondary =
    template?.secondaryColor && template.secondaryColor !== '#10B981' ? template.secondaryColor : '#0C236B';
  const customFrontUrl = String(template?.frontImageUrl || '').trim();
  const customBackUrl = String(template?.backImageUrl || '').trim();
  const isSignatureTemplate =
    template?.backgroundStyle !== 'clean_pearl' ||
    patient.templateId === 'tpl_lifora_signature' ||
    Boolean(customFrontUrl || customBackUrl || template?.customTexts || template?.fieldOffsets || template?.layoutOptions);
  const profileCategory: 'adult' | 'kid' | 'pet' | 'helmet' =
    patient.profileCategory === 'kid' ||
    patient.profileCategory === 'pet' ||
    patient.profileCategory === 'helmet' ||
    patient.profileCategory === 'adult'
      ? patient.profileCategory
      : patient.templateId === 'tpl_lifora_pet'
        ? 'pet'
        : patient.templateId === 'tpl_lifora_helmet'
          ? 'helmet'
          : patient.templateId === 'tpl_lifora_kids'
            ? 'kid'
            : 'adult';

  const ctBase = resolveServerTemplateTexts(template);
  const ct = {
    ...ctBase,
    sashLine1:
      profileCategory === 'pet' && !template?.customTexts?.sashLine1
        ? 'PET RECOVERY'
        : profileCategory === 'helmet' && !template?.customTexts?.sashLine1
          ? 'HELMET SAFETY'
          : profileCategory === 'kid' && !template?.customTexts?.sashLine1
            ? 'KIDS HEALTH ID'
            : ctBase.sashLine1,
    sashLine2:
      profileCategory === 'pet' && !template?.customTexts?.sashLine2
        ? 'SCAN IF FOUND'
        : profileCategory === 'helmet' && !template?.customTexts?.sashLine2
          ? 'RIDER ICE TAG'
          : profileCategory === 'kid' && !template?.customTexts?.sashLine2
            ? 'CHILD SAFETY'
            : ctBase.sashLine2,
    bloodGroupLabel:
      profileCategory === 'pet' && !template?.customTexts?.bloodGroupLabel
        ? 'Pet Type:'
        : ctBase.bloodGroupLabel,
    emergencyLine1:
      profileCategory === 'pet' && !template?.customTexts?.emergencyLine1
        ? 'OWNER'
        : ctBase.emergencyLine1,
    emergencyLine2:
      profileCategory === 'pet' && !template?.customTexts?.emergencyLine2
        ? 'CONTACT'
        : ctBase.emergencyLine2,
    scanLine1:
      profileCategory === 'pet' && !template?.customTexts?.scanLine1
        ? 'SCAN IF PET FOUND'
        : profileCategory === 'helmet' && !template?.customTexts?.scanLine1
          ? 'SCAN FOR RIDER'
          : ctBase.scanLine1,
    scanLine2:
      profileCategory === 'pet' && !template?.customTexts?.scanLine2
        ? 'OWNER & CARE DETAILS'
        : profileCategory === 'helmet' && !template?.customTexts?.scanLine2
          ? 'ICE & MEDICAL INFO'
          : ctBase.scanLine2,
  };
  const lo = resolveServerLayoutOptions(template);
  const showNfcIcon = footer?.showNfcIcon !== false;
  const showTapOrScanText = footer?.showTapOrScanText !== false;

  const qrRenderSize = isSignatureTemplate ? 196 : 230;
  const qrRaw = await QRCode.toString(publicUrl, {
    type: 'svg',
    margin: 1,
    width: qrRenderSize,
    color: { dark: isSignatureTemplate ? '#050505' : '#11126B', light: '#FFFFFF' },
    errorCorrectionLevel: 'H',
  });
  const qrInner = qrRaw.replace(/^<svg[^>]*>/i, '').replace(/<\/svg>\s*$/i, '');
  const viewMatch = qrRaw.match(/viewBox="0 0 (\d+) (\d+)"/);
  const qrSize = viewMatch ? Number(viewMatch[1]) : 33;
  const scale = qrRenderSize / qrSize;

  const footerItems: string[] = [];
  if (footer?.footerVisible !== false) {
    if (footer?.websiteVisible !== false && footer?.websiteUrl) footerItems.push(escapeXml(footer.websiteUrl));
    if (footer?.contactVisible === true && footer?.contactNumber) footerItems.push(escapeXml(footer.contactNumber));
  }
  const rawPromo =
    footer?.footerVisible !== false && footer?.promoMessage
      ? String(footer.promoMessage)
      : 'SCAN QR CODE OR TAP ON PHONE / NFC READER FOR PATIENT RECORD';
  const cleanPromo = rawPromo.trim().slice(0, 72);
  const promo = escapeXml(cleanPromo);
  const fullName = String(patient.fullName || (profileCategory === 'pet' ? 'Pet Name' : 'Your Name'));
  const hasPhoto = Boolean(patient.photoUrl && String(patient.photoUrl).trim().length > 0);
  const contacts = Array.isArray(patient.emergencyContacts) ? patient.emergencyContacts : [];
  const primaryContact = contacts.find((c: any) => c?.phone?.trim() || c?.name?.trim());
  const emergencyPhone =
    profileCategory === 'pet'
      ? String(patient.mobileNumber || primaryContact?.phone || '').trim() || 'Not Added'
      : profileCategory === 'kid'
        ? String(primaryContact?.phone || patient.guardianPhone || patient.mobileNumber || '').trim() || 'Not Added'
        : String(primaryContact?.phone || patient.mobileNumber || '').trim() || 'Not Added';
  const rawRel = String(primaryContact?.relation || '').trim();
  const cleanRel = rawRel && rawRel !== 'Emergency Contact' ? rawRel : '';
  const emergencyLabel =
    profileCategory === 'pet'
      ? String(patient.ownerName || primaryContact?.name || 'Pet Owner').trim()
      : primaryContact?.name?.trim()
        ? `${primaryContact.name.trim()}${cleanRel ? ` (${cleanRel})` : ''}`
        : profileCategory === 'kid' && patient.guardianName
          ? `${patient.guardianName}${patient.guardianRelation ? ` (${patient.guardianRelation})` : ''}`
          : 'Primary Emergency Contact';

  if (isSignatureTemplate) {
    const sigNameSize = fullName.length > 22 ? 27 : fullName.length > 16 ? 32 : 36;
    const emergencyPhoneSize = emergencyPhone.length > 14 ? 26 : 30;
    const rawAllergy = String(patient.allergies || 'None reported').trim();
    const allergyDisplay = rawAllergy.length > 24 ? `${rawAllergy.slice(0, 23).trim()}…` : rawAllergy;
    const allergyFontSize = allergyDisplay.length > 19 ? 17.5 : allergyDisplay.length > 14 ? 19 : 21;
    const allergyPillWidth = Math.min(
      264,
      Math.max(126, Math.round(allergyDisplay.length * (allergyFontSize * 0.58) + 36))
    );
    const sigSerialFontSize = patient.organDonor && (profileCategory === 'adult' || profileCategory === 'kid') ? 16.5 : 19.5;
    const petBadgeText =
      [patient.petType || 'Pet', patient.petBreed].filter(Boolean).join(' · ').slice(0, 22) || 'Pet';
    const primaryStatPillText =
      profileCategory === 'pet' ? petBadgeText : String(patient.bloodGroup || (profileCategory === 'helmet' ? 'N/A' : 'O+'));
    const primaryStatWidth = profileCategory === 'pet' ? Math.max(110, Math.min(240, Math.round(primaryStatPillText.length * 13 + 32))) : 80;
    const sigWebsite =
      footer?.websiteVisible !== false && footer?.websiteUrl
        ? escapeXml(String(footer.websiteUrl).replace(/^https?:\/\//, ''))
        : '';
    const sigPhone =
      footer?.contactVisible === true && footer?.contactNumber ? escapeXml(String(footer.contactNumber)) : '';
    const allergyLabelWidth = Math.max(82, Math.round(ct.allergyLabel.length * 11.8 + 40));
    const bloodLabelWidth = Math.max(134, Math.round(ct.bloodGroupLabel.length * 12.2 + 40));
    const brandWordmarkXml =
      ct.brandTitle.toUpperCase() === 'LIFORA'
        ? `<tspan fill="#0C1B4D">LIF</tspan><tspan fill="url(#srvCyanViolet)">O</tspan><tspan fill="#0C1B4D">RA</tspan>`
        : `<tspan fill="#0C1B4D">${escapeXml(ct.brandTitle)}</tspan>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="85.60mm" height="53.98mm">
  <defs>
    <linearGradient id="srvSigBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="55%" stop-color="#F6F9FF" />
      <stop offset="100%" stop-color="#E7F1FF" />
    </linearGradient>
    <linearGradient id="srvSigNavy" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="100%" stop-color="#17389A" />
    </linearGradient>
    <linearGradient id="srvCyanViolet" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="52%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="srvSigBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="52%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#903DF2" />
    </linearGradient>
    <linearGradient id="srvSigRing" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1D4ED8" />
      <stop offset="55%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#56DFFF" />
    </linearGradient>
    <linearGradient id="srvSigLine" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38BDF8" />
      <stop offset="55%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#354BFF" stop-opacity="0" />
    </linearGradient>
    <clipPath id="srvCardClip"><rect x="0" y="0" width="1011" height="638" rx="34" /></clipPath>
    <clipPath id="srvCircleClip"><circle cx="138" cy="256" r="78" /></clipPath>
  </defs>
  <g clip-path="url(#srvCardClip)">
    <rect width="1011" height="638" fill="url(#srvSigBg)" />
    ${customFrontUrl ? `
    <image href="${escapeXml(customFrontUrl)}" xlink:href="${escapeXml(customFrontUrl)}" x="0" y="0" width="1011" height="638" preserveAspectRatio="xMidYMid slice" />
    ${lo.frontBackdropOpacity > 0 ? `<rect x="28" y="138" width="955" height="414" rx="24" fill="#FFFFFF" opacity="${lo.frontBackdropOpacity.toFixed(2)}" />` : ''}
    ` : ''}
    ${lo.showTopRightSash ? `
    <polygon points="552,0 606,0 526,134 472,134" fill="url(#srvCyanViolet)" opacity="0.88" />
    <polygon points="606,0 1011,0 1011,134 526,134" fill="url(#srvSigNavy)" />
    <g transform="translate(642, 33)">
      <path d="M24 2 L44 10 V27 C44 41 35 51 24 56 C13 51 4 41 4 27 V10 Z" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linejoin="round" />
      <path d="M21 16 h6 v9 h9 v6 h-9 v9 h-6 v-9 h-9 v-6 h9 z" fill="#FFFFFF" />
    </g>
    <text x="704" y="60" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="26" font-weight="800" letter-spacing="1.2">${escapeXml(ct.sashLine1)}</text>
    <text x="704" y="95" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="28" font-weight="800" letter-spacing="1.4">${escapeXml(ct.sashLine2)}</text>
    ` : ''}
    ${lo.showBuiltInHeaderLogo ? `
    <g transform="translate(42, 22)">
      <path d="M22 10 a6 6 0 0 1 6 -6 h14 a6 6 0 0 1 6 6 v14 h14 a6 6 0 0 1 6 6 v14 a6 6 0 0 1 -6 6 h-14 v14 a6 6 0 0 1 -6 6 h-14 a6 6 0 0 1 -6 -6 v-14 h-14 a6 6 0 0 1 -6 -6 v-14 a6 6 0 0 1 6 -6 h14 z" fill="url(#srvSigNavy)" />
      <path d="M8 37 h14 l5 -13 l6 26 l6 -18 l4 5 h17" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M58 10 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.4" fill="none" stroke-linecap="round" />
      <path d="M58 2 a24 24 0 0 1 24 24" stroke="#56DFFF" stroke-width="3" fill="none" stroke-linecap="round" />
      <text x="84" y="48" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="44" font-weight="800" letter-spacing="1.2">${brandWordmarkXml}${ct.brandSup ? `<tspan fill="#0C1B4D" font-size="13" baseline-shift="22" font-weight="800">${escapeXml(ct.brandSup)}</tspan>` : ''}</text>
      <text x="84" y="79" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18" font-weight="800">${escapeXml(ct.brandTagline)}</text>
    </g>
    ` : ''}
    <g data-movable-id="frontPhoto"${getServerFieldTransform(template, 'frontPhoto')}>
      <circle cx="138" cy="256" r="84" fill="#FFFFFF" stroke="url(#srvSigRing)" stroke-width="6" />
      <circle cx="138" cy="256" r="78" fill="${hasPhoto ? '#FFFFFF' : '#F1F5FF'}" />
      ${hasPhoto ? `
      <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="60" y="178" width="156" height="156" preserveAspectRatio="xMidYMid meet" clip-path="url(#srvCircleClip)" />
      ` : `
      <text x="138" y="272" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="46" font-weight="800">${escapeXml(getInitials(fullName))}</text>
      `}
    </g>
    <g data-movable-id="frontName"${getServerFieldTransform(template, 'frontName')}>
      <text x="244" y="192" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${sigNameSize}" font-weight="800">${escapeXml(fullName.slice(0, 26))}</text>
      <rect x="244" y="205" width="320" height="3.5" rx="1.75" fill="url(#srvSigLine)" />
    </g>
    <g data-movable-id="frontBloodGroup"${getServerFieldTransform(template, 'frontBloodGroup')}>
      <g transform="translate(244, 222)">
        <path d="M12 2 C12 2 3 13 3 19 a9 9 0 0 0 18 0 C21 13 12 2 12 2 Z" fill="none" stroke="${profileCategory === 'pet' ? '#059669' : '#DC2626'}" stroke-width="2.6" />
        <text x="30" y="24" fill="#0F172A" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="22.5" font-weight="800">${escapeXml(ct.bloodGroupLabel)}</text>
        <rect x="${bloodLabelWidth}" y="0" width="${primaryStatWidth}" height="34" rx="17" fill="${profileCategory === 'pet' ? '#ECFDF5' : '#EDE9FE'}" />
        <text x="${bloodLabelWidth + primaryStatWidth / 2}" y="24" text-anchor="middle" fill="${profileCategory === 'pet' ? '#047857' : '#354BFF'}" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${primaryStatPillText.length > 12 ? 17 : 23}" font-weight="800">${escapeXml(primaryStatPillText)}</text>
      </g>
    </g>
    <g data-movable-id="frontAllergy"${getServerFieldTransform(template, 'frontAllergy')}>
      <g transform="translate(244, 270)">
        <circle cx="12" cy="17" r="10.5" fill="none" stroke="#DC2626" stroke-width="2.4" />
        <line x1="5" y1="10" x2="19" y2="24" stroke="#DC2626" stroke-width="2.4" />
        <text x="30" y="24" fill="#0F172A" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="22" font-weight="800">${escapeXml(ct.allergyLabel)}</text>
        <rect x="${allergyLabelWidth}" y="0" width="${allergyPillWidth}" height="35" rx="17.5" fill="#FFE4E6" />
        <text x="${allergyLabelWidth + allergyPillWidth / 2}" y="24" text-anchor="middle" fill="#DC2626" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${allergyFontSize}" font-weight="800">${escapeXml(allergyDisplay)}</text>
      </g>
    </g>
    <g data-movable-id="frontSerial"${getServerFieldTransform(template, 'frontSerial')}>
      <text x="244" y="340" fill="#1E3A8A" font-family="JetBrains Mono, monospace" font-size="${sigSerialFontSize}" font-weight="800">${escapeXml(ct.serialPrefix)} ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}${patient.organDonor && (profileCategory === 'adult' || profileCategory === 'kid') ? ` · ${escapeXml(ct.organDonorLabel)}` : ''}</text>
    </g>
    <g data-movable-id="frontEmergencyBar"${getServerFieldTransform(template, 'frontEmergencyBar')}>
      <rect x="42" y="382" width="584" height="82" rx="41" fill="url(#srvSigBar)" />
      <text x="112" y="418" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.emergencyLine1)}</text>
      <text x="112" y="440" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16.5" font-weight="800" letter-spacing="0.8">${escapeXml(ct.emergencyLine2)}</text>
      <line x1="234" y1="400" x2="234" y2="448" stroke="#FFFFFF" stroke-width="2.2" opacity="0.68" />
      <text x="252" y="424" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${emergencyPhoneSize}" font-weight="800" letter-spacing="0.4">${escapeXml(emergencyPhone)}</text>
      <text x="252" y="451" fill="#E0E7FF" font-family="DM Sans, Arial, sans-serif" font-size="17" font-weight="700">${escapeXml(emergencyLabel.slice(0, 32))}</text>
    </g>
    ${!customFrontUrl ? `<line x1="640" y1="158" x2="640" y2="492" stroke="#CBD5E1" stroke-width="1.8" />` : ''}
    <g data-movable-id="frontQrBlock"${getServerFieldTransform(template, 'frontQrBlock')}>
      <rect x="718" y="156" width="196" height="196" rx="14" fill="#FFFFFF" />
      <g transform="translate(718, 156) scale(${scale.toFixed(4)})">${qrInner}</g>
      <path d="M706 196 v-30 a22 22 0 0 1 22 -22 h30" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M874 144 h30 a22 22 0 0 1 22 22 v30" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M706 318 v30 a22 22 0 0 0 22 22 h30" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
      <path d="M874 370 h30 a22 22 0 0 0 22 -22 v-30" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />
      <text x="816" y="402" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18.5" font-weight="800" letter-spacing="0.4">${escapeXml(ct.scanLine1)}</text>
      <text x="816" y="426" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18.5" font-weight="800" letter-spacing="0.4">${escapeXml(ct.scanLine2)}</text>
      ${buildServerTapOrScanBadgeSvg(816, 444, showNfcIcon, showTapOrScanText, ct.tapOrScanText)}
    </g>
    ${footer?.footerVisible !== false && lo.showFooterBar ? `
    <rect x="0" y="564" width="1011" height="74" fill="#0C236B" />
    <text x="92" y="610" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="21" font-weight="700" fill="#FFFFFF">${escapeXml(ct.footerPromptText)} <tspan fill="#56DFFF" font-weight="800">${sigWebsite || 'lifora-care.in'}</tspan>${sigPhone ? `   |   ☎ ${sigPhone}` : ''}</text>
    ` : ''}
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
  }

  const nameSize = hasPhoto ? (fullName.length > 20 ? 23 : 27) : fullName.length > 26 ? 25 : 31;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="85.60mm" height="53.98mm">
  <defs>
    <linearGradient id="srvBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="65%" stop-color="#F7F9FF" />
      <stop offset="100%" stop-color="#EEF2FF" />
    </linearGradient>
    <linearGradient id="srvHeader" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="55%" stop-color="#2826A2" />
      <stop offset="100%" stop-color="${escapeXml(accent)}" />
    </linearGradient>
    <linearGradient id="srvCyanViolet" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="50%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <clipPath id="srvCardClip"><rect x="0" y="0" width="1011" height="638" rx="34" /></clipPath>
    <clipPath id="srvPhotoClip"><rect x="498" y="176" width="112" height="112" rx="14" /></clipPath>
  </defs>
  <g clip-path="url(#srvCardClip)">
    <rect width="1011" height="638" fill="url(#srvBg)" />
    <polygon points="535,0 565,0 500,144 470,144" fill="url(#srvCyanViolet)" />
    <polygon points="565,0 1011,0 1011,144 500,144" fill="url(#srvHeader)" />
    <text x="955" y="66" text-anchor="end" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="25" font-weight="800" letter-spacing="1.4">EMERGENCY HEALTH ID</text>
    <text x="955" y="98" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="13" font-weight="700" letter-spacing="1.5">ENCRYPTED NFC · QR CREDENTIAL</text>
    <g transform="translate(44, 24)">
      <path d="M20 8 a6 6 0 0 1 6 -6 h12 a6 6 0 0 1 6 6 v12 h12 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-12 v12 a6 6 0 0 1 -6 6 h-12 a6 6 0 0 1 -6 -6 v-12 h-12 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6 h12 z" fill="url(#srvHeader)" />
      <path d="M8 32 h12 l4 -11 l6 22 l5 -16 l3 5 h14" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <text x="80" y="45" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="42" font-weight="800" letter-spacing="1"><tspan fill="#11126B">LIF</tspan><tspan fill="url(#srvCyanViolet)">O</tspan><tspan fill="#11126B">RA</tspan></text>
      <text x="246" y="22" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="11" font-weight="700">TM</text>
      <text x="80" y="77" fill="#1E3A8A" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18" font-weight="800">Tap or Scan to Access Medical Information</text>
    </g>
    <text x="56" y="182" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1.6">CARDHOLDER</text>
    <text x="56" y="224" fill="#050505" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${nameSize}" font-weight="800">${escapeXml(fullName.slice(0, hasPhoto ? 24 : 32))}</text>
    <rect x="56" y="244" width="166" height="36" rx="8" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.5" />
    <text x="139" y="268" text-anchor="middle" fill="#B91C1C" font-family="JetBrains Mono, monospace" font-size="15.5" font-weight="700">BLOOD: ${escapeXml(patient.bloodGroup || 'O+')}</text>
    ${hasPhoto ? `
    <rect x="495" y="173" width="118" height="118" rx="16" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="498" y="176" width="112" height="112" preserveAspectRatio="xMidYMid meet" clip-path="url(#srvPhotoClip)" />
    ` : ''}
    <rect x="0" y="312" width="582" height="4" fill="url(#srvCyanViolet)" />
    <polygon points="0,316 574,316 604,344 574,372 0,372" fill="url(#srvHeader)" />
    <text x="56" y="351" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="19" font-weight="700" letter-spacing="1">LIFORA ID: ${escapeXml(patient.cardSerial)}</text>
    <rect x="54" y="394" width="554" height="68" rx="16" fill="url(#srvHeader)" />
    <text x="116" y="423" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="11.5" font-weight="800" letter-spacing="1.2">EMERGENCY CONTACT</text>
    <text x="116" y="446" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="19" font-weight="800">${escapeXml(emergencyPhone)} · ${escapeXml(emergencyLabel.slice(0, 26))}</text>
    <text x="56" y="492" fill="#050505" font-family="DM Sans, Arial, sans-serif" font-size="${cleanPromo.length > 62 ? '11.5' : '12.5'}" font-weight="700">${promo}</text>
    <text x="56" y="516" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="12.5" font-weight="600">NFC TAP + QR · ${escapeXml(patient.publicSlug)}</text>
    <rect x="646" y="168" width="308" height="292" rx="22" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <g transform="translate(685, 182) scale(${scale.toFixed(4)})">${qrInner}</g>
    <text x="800" y="442" text-anchor="middle" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="11.5" font-weight="800" letter-spacing="1.2">SCAN QR FOR MEDICAL RECORD</text>
    ${buildServerTapOrScanBadgeSvg(800, 472, showNfcIcon, showTapOrScanText)}
    <rect x="0" y="574" width="1011" height="64" fill="#11126B" />
    <rect x="0" y="574" width="1011" height="4" fill="url(#srvCyanViolet)" />
    <text x="56" y="612" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="14">${footerItems.length > 0 ? footerItems.join('   ·   ') : 'https://lifora-care.in'}</text>
    <text x="955" y="612" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">EMERGENCY MEDICAL PASS</text>
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
}

function formatServerDobDdmmyyyy(raw?: string): string {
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

function buildServerBackDobLine(patient: Record<string, any>): string {
  const vis = patient.visibilitySettings || {};
  const forced = patient.forcedVisibility || {};
  const canShowDob = vis.showDateOfBirth !== false && forced.dateOfBirth !== 'force_off';
  const formattedDob = formatServerDobDdmmyyyy(patient.dateOfBirth);
  if (!canShowDob || !formattedDob) {
    return 'DOB: Prefer not to say';
  }
  const canShowGender = vis.showGender !== false && forced.gender !== 'force_off';
  const genderText = String(patient.gender || '').trim();
  const hasMeaningfulGender =
    canShowGender && Boolean(genderText) && genderText.toLowerCase() !== 'prefer not to say';
  return hasMeaningfulGender ? `DOB: ${formattedDob} · ${genderText}` : `DOB: ${formattedDob}`;
}

async function buildServerCardBackSvg(
  patient: Record<string, any>,
  footer: Record<string, any>,
  template: Record<string, any> = {}
): Promise<string> {
  const contact = Array.isArray(patient.emergencyContacts) ? patient.emergencyContacts[0] : null;
  const footerItems: string[] = [];
  if (footer?.footerVisible !== false) {
    if (footer?.websiteVisible !== false && footer?.websiteUrl) footerItems.push(escapeXml(footer.websiteUrl));
    if (footer?.contactVisible === true && footer?.contactNumber) footerItems.push(escapeXml(footer.contactNumber));
  }
  const secondary =
    template?.secondaryColor && template.secondaryColor !== '#10B981' ? template.secondaryColor : '#0C236B';
  const accent =
    template?.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const customFrontUrl = String(template?.frontImageUrl || '').trim();
  const customBackUrl = String(template?.backImageUrl || '').trim();
  const isSignatureTemplate =
    template?.backgroundStyle !== 'clean_pearl' ||
    patient.templateId === 'tpl_lifora_signature' ||
    Boolean(customFrontUrl || customBackUrl || template?.customTexts || template?.fieldOffsets || template?.layoutOptions);
  const profileCategory: 'adult' | 'kid' | 'pet' | 'helmet' =
    patient.profileCategory === 'kid' ||
    patient.profileCategory === 'pet' ||
    patient.profileCategory === 'helmet' ||
    patient.profileCategory === 'adult'
      ? patient.profileCategory
      : patient.templateId === 'tpl_lifora_pet'
        ? 'pet'
        : patient.templateId === 'tpl_lifora_helmet'
          ? 'helmet'
          : patient.templateId === 'tpl_lifora_kids'
            ? 'kid'
            : 'adult';

  const ctBase = resolveServerTemplateTexts(template);
  const ct = {
    ...ctBase,
    backHeaderTitle:
      profileCategory === 'pet' && !template?.customTexts?.backHeaderTitle
        ? 'LIFORA™ PET RECOVERY & CARE SUMMARY'
        : profileCategory === 'helmet' && !template?.customTexts?.backHeaderTitle
          ? 'LIFORA™ HELMET RIDER EMERGENCY SUMMARY'
          : profileCategory === 'kid' && !template?.customTexts?.backHeaderTitle
            ? 'LIFORA™ KIDS HEALTH & GUARDIAN SUMMARY'
            : ctBase.backHeaderTitle,
    backNameLabel:
      profileCategory === 'pet' && !template?.customTexts?.backNameLabel
        ? 'PET NAME'
        : profileCategory === 'helmet' && !template?.customTexts?.backNameLabel
          ? 'RIDER / OWNER NAME'
          : profileCategory === 'kid' && !template?.customTexts?.backNameLabel
            ? 'CHILD FULL NAME'
            : ctBase.backNameLabel,
    backBloodLabel:
      profileCategory === 'pet' && !template?.customTexts?.backBloodLabel
        ? 'PET TYPE'
        : ctBase.backBloodLabel,
    backOrganDonorLabel:
      profileCategory === 'pet'
        ? 'COLOUR / ID'
        : profileCategory === 'helmet'
          ? 'HELMET COLOUR'
          : ctBase.backOrganDonorLabel,
    backConditionsTitle:
      profileCategory === 'pet'
        ? 'VACCINATION & CARE CONDITIONS'
        : profileCategory === 'helmet'
          ? 'MEDICAL & EMERGENCY INSTRUCTIONS'
          : ctBase.backConditionsTitle,
    backEmergencyTitle:
      profileCategory === 'pet'
        ? 'OWNER PRIMARY CONTACT'
        : profileCategory === 'kid'
          ? 'PARENT / GUARDIAN EMERGENCY CONTACT'
          : ctBase.backEmergencyTitle,
    backClinicalTitle:
      profileCategory === 'pet'
        ? 'VETERINARIAN / CLINIC & MICROCHIP'
        : profileCategory === 'helmet'
          ? 'HELMET BRAND / TYPE / SERIAL'
          : ctBase.backClinicalTitle,
  };
  const lo = resolveServerLayoutOptions(template);
  const dobLine =
    profileCategory === 'pet'
      ? [patient.petBreed ? `Breed: ${patient.petBreed}` : '', patient.dateOfBirth ? `Age/DOB: ${patient.dateOfBirth}` : '']
          .filter(Boolean)
          .join(' · ') || 'Pet Identification Profile'
      : profileCategory === 'helmet'
        ? [patient.helmetType ? `Type: ${patient.helmetType}` : '', patient.mobileNumber ? `Rider: ${patient.mobileNumber}` : '']
            .filter(Boolean)
            .join(' · ') || 'Rider Safety Sticker'
        : buildServerBackDobLine(patient);
  const cardBoxOpacity = customBackUrl ? lo.backBackdropOpacity.toFixed(2) : '1';
  const hasTopBandSplit = Boolean(
    template?.fieldOffsets?.backName?.dx ||
      template?.fieldOffsets?.backName?.dy ||
      template?.fieldOffsets?.backBloodGroup?.dx ||
      template?.fieldOffsets?.backBloodGroup?.dy ||
      template?.fieldOffsets?.backOrganDonor?.dx ||
      template?.fieldOffsets?.backOrganDonor?.dy
  );

  const rightStatTop =
    profileCategory === 'pet' ? String(patient.petType || 'Pet') : String(patient.bloodGroup || (profileCategory === 'helmet' ? 'N/A' : 'O+'));
  const thirdStatValue =
    profileCategory === 'pet'
      ? String(patient.petColor || patient.petMicrochipOrId || 'Not Listed').slice(0, 18)
      : profileCategory === 'helmet'
        ? String(patient.helmetColor || patient.helmetType || 'Rider ID').slice(0, 18)
        : patient.organDonor
          ? 'YES (REGISTERED)'
          : 'NO';
  const backConditionsMain =
    profileCategory === 'pet'
      ? String(patient.vaccinationDetails || patient.conditions || 'Vaccinations up to date').slice(0, 38)
      : profileCategory === 'helmet'
        ? String(patient.emergencyInstructions || patient.conditions || 'Contact ICE immediately').slice(0, 38)
        : String(patient.conditions || 'No chronic conditions').slice(0, 38);
  const backClinicalText =
    profileCategory === 'pet'
      ? [
          patient.vetName,
          patient.vetPhone,
          patient.petMicrochipOrId ? `ID: ${patient.petMicrochipOrId}` : '',
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 78) || 'Scan QR or tap NFC tag for owner & veterinary details'
      : profileCategory === 'helmet'
        ? [
            patient.helmetBrand,
            patient.helmetType,
            patient.helmetSerialNumber ? `ID: ${patient.helmetSerialNumber}` : '',
            patient.city,
          ]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 78) || 'Scan QR or tap NFC tag for full rider emergency instructions'
        : [patient.doctorName, patient.doctorPhone, patient.hospitalName, patient.ambulanceNumber ? `Ambulance: ${patient.ambulanceNumber}` : '']
            .filter(Boolean)
            .join(' · ')
            .slice(0, 78) || 'Tap NFC or scan QR for live clinical & hospital details';
  const backEmergencyDisplay =
    profileCategory === 'pet'
      ? `${patient.ownerName || contact?.name || 'Owner'} — ${patient.mobileNumber || contact?.phone || 'Not specified'}`
      : contact
        ? `${contact.name}${contact.relation?.trim() && contact.relation.trim() !== 'Emergency Contact' ? ` (${contact.relation.trim()})` : ''} — ${contact.phone}`
        : profileCategory === 'kid' && patient.guardianPhone
          ? `${patient.guardianName || 'Guardian'} — ${patient.guardianPhone}`
          : 'Not specified';

  if (isSignatureTemplate) {
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1011 638" width="85.60mm" height="53.98mm">
  <defs>
    <linearGradient id="srvSigBackBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="60%" stop-color="#F6F9FF" />
      <stop offset="100%" stop-color="#E7F1FF" />
    </linearGradient>
    <linearGradient id="srvBackStripe" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="50%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <linearGradient id="srvSigBackBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${escapeXml(secondary)}" />
      <stop offset="55%" stop-color="${escapeXml(accent)}" />
      <stop offset="100%" stop-color="#903DF2" />
    </linearGradient>
    <clipPath id="srvBackClip"><rect x="0" y="0" width="1011" height="638" rx="34" /></clipPath>
  </defs>
  <g clip-path="url(#srvBackClip)">
    <rect width="1011" height="638" fill="url(#srvSigBackBg)" />
    ${customBackUrl ? `
    <image href="${escapeXml(customBackUrl)}" xlink:href="${escapeXml(customBackUrl)}" x="0" y="0" width="1011" height="638" preserveAspectRatio="xMidYMid slice" />
    ` : ''}
    ${!customBackUrl || lo.showTopRightSash ? `
    <rect x="0" y="0" width="1011" height="84" fill="${escapeXml(secondary)}" opacity="${customBackUrl ? '0.88' : '1'}" />
    <rect x="0" y="80" width="1011" height="5" fill="url(#srvBackStripe)" />
    <text x="46" y="52" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="25" font-weight="800" letter-spacing="1">${escapeXml(ct.backHeaderTitle)}</text>
    <text x="965" y="52" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="21" font-weight="800">${escapeXml(patient.cardSerial)}</text>
    ` : ''}
    ${!hasTopBandSplit ? `<rect x="42" y="96" width="927" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
    <g data-movable-id="backName"${getServerFieldTransform(template, 'backName')}>
      ${hasTopBandSplit ? `<rect x="42" y="96" width="554" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
      <text x="66" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="15.5" font-weight="800">${escapeXml(ct.backNameLabel)}</text>
      <text x="66" y="166" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="26" font-weight="800">${escapeXml(String(patient.fullName || '').slice(0, 32))}</text>
    </g>
    <g data-movable-id="backBloodGroup"${getServerFieldTransform(template, 'backBloodGroup')}>
      ${hasTopBandSplit ? `<rect x="602" y="96" width="152" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
      <text x="616" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="15.5" font-weight="800">${escapeXml(ct.backBloodLabel)}</text>
      <rect x="616" y="138" width="104" height="40" rx="20" fill="#EDE9FE" />
      <text x="668" y="166" text-anchor="middle" fill="#354BFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${rightStatTop.length > 5 ? 18 : 25}" font-weight="800">${escapeXml(rightStatTop)}</text>
    </g>
    <g data-movable-id="backOrganDonor"${getServerFieldTransform(template, 'backOrganDonor')}>
      ${hasTopBandSplit ? `<rect x="760" y="96" width="209" height="94" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />` : ''}
      <text x="772" y="126" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="15.5" font-weight="800">${escapeXml(ct.backOrganDonorLabel)}</text>
      <text x="772" y="166" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${thirdStatValue.length > 10 ? 17.5 : 22}" font-weight="800">${escapeXml(thirdStatValue)}</text>
    </g>
    <g data-movable-id="backAllergies"${getServerFieldTransform(template, 'backAllergies')}>
      <rect x="42" y="202" width="452" height="146" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#FECACA" stroke-width="1.6" />
      <text x="66" y="232" fill="#DC2626" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16" font-weight="800">${escapeXml(ct.backAllergiesTitle)}</text>
      <text x="66" y="274" fill="#0F172A" font-family="DM Sans, Arial, sans-serif" font-size="21" font-weight="800">${escapeXml(String(patient.allergies || 'None reported').slice(0, 36))}</text>
      <text x="66" y="330" fill="#334155" font-family="DM Sans, Arial, sans-serif" font-size="17" font-weight="700">${escapeXml(dobLine)}</text>
    </g>
    <g data-movable-id="backConditions"${getServerFieldTransform(template, 'backConditions')}>
      <rect x="510" y="202" width="459" height="146" rx="16" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" stroke="#BFDBFE" stroke-width="1.6" />
      <text x="534" y="232" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16" font-weight="800">${escapeXml(ct.backConditionsTitle)}</text>
      <text x="534" y="274" fill="#0F172A" font-family="DM Sans, Arial, sans-serif" font-size="19.5" font-weight="700">${escapeXml(backConditionsMain)}</text>
      <text x="534" y="330" fill="#1E293B" font-family="DM Sans, Arial, sans-serif" font-size="17" font-weight="700">${escapeXml(`${ct.backMedsPrefix} ${String(patient.medications || 'None listed').slice(0, 34)}`)}</text>
    </g>
    <g data-movable-id="backEmergencyBar"${getServerFieldTransform(template, 'backEmergencyBar')}>
      <rect x="42" y="362" width="927" height="84" rx="22" fill="url(#srvSigBackBar)" />
      <text x="68" y="391" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="15.5" font-weight="800">${escapeXml(ct.backEmergencyTitle)}</text>
      <text x="68" y="427" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="22" font-weight="800">${escapeXml(backEmergencyDisplay)}</text>
    </g>
    <g data-movable-id="backClinical"${getServerFieldTransform(template, 'backClinical')}>
      ${customBackUrl ? `<rect x="42" y="454" width="927" height="96" rx="14" fill="#FFFFFF" fill-opacity="${cardBoxOpacity}" />` : ''}
      <text x="48" y="476" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="15.5" font-weight="800">${escapeXml(ct.backClinicalTitle)}</text>
      <text x="48" y="508" fill="#0F172A" font-family="DM Sans, Arial, sans-serif" font-size="19.5" font-weight="700">${escapeXml(backClinicalText)}</text>
    </g>
    ${footer?.footerVisible !== false && lo.showFooterBar ? `
    <rect x="0" y="564" width="1011" height="74" fill="#0C236B" />
    <rect x="0" y="564" width="1011" height="4" fill="url(#srvBackStripe)" />
    <text x="46" y="610" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="19" font-weight="700">${footerItems.length > 0 ? footerItems.join('   ·   ') : 'https://lifora-care.in'}</text>
    <text x="965" y="610" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="17.5" font-weight="800">${escapeXml(ct.backFooterRightText)}</text>
    ` : ''}
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="85.60mm" height="53.98mm">
  <defs>
    <linearGradient id="srvBackStripe" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#56DFFF" />
      <stop offset="50%" stop-color="#354BFF" />
      <stop offset="100%" stop-color="#8B3FF2" />
    </linearGradient>
    <clipPath id="srvBackClip"><rect x="0" y="0" width="1011" height="638" rx="34" /></clipPath>
  </defs>
  <g clip-path="url(#srvBackClip)">
    <rect width="1011" height="638" fill="#FFFFFF" />
    <rect x="0" y="0" width="1011" height="92" fill="#11126B" />
    <rect x="0" y="88" width="1011" height="4" fill="url(#srvBackStripe)" />
    <text x="56" y="57" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="24" font-weight="700">LIFORA EMERGENCY MEDICAL SUMMARY</text>
    <text x="955" y="57" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${escapeXml(patient.cardSerial)}</text>
    <text x="56" y="144" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">PATIENT</text>
    <text x="56" y="174" fill="#050505" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="24" font-weight="700">${escapeXml(patient.fullName)}</text>
    <text x="56" y="198" fill="#475569" font-family="DM Sans, Arial, sans-serif" font-size="13.5" font-weight="600">${escapeXml(dobLine)}</text>
    <text x="640" y="144" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">BLOOD GROUP</text>
    <text x="640" y="178" fill="#DC2626" font-family="JetBrains Mono, monospace" font-size="28" font-weight="700">${escapeXml(patient.bloodGroup)}</text>
    <line x1="56" y1="214" x2="955" y2="214" stroke="#9CAAF6" stroke-width="1.5" />
    <text x="56" y="252" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">CRITICAL ALLERGIES</text>
    <text x="56" y="282" fill="#050505" font-family="DM Sans, Arial, sans-serif" font-size="18" font-weight="600">${escapeXml(patient.allergies || 'None reported')}</text>
    <text x="56" y="335" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">CONDITIONS &amp; MEDICATIONS</text>
    <text x="56" y="365" fill="#050505" font-family="DM Sans, Arial, sans-serif" font-size="17">${escapeXml([patient.conditions, patient.medications].filter(Boolean).join(' · ') || 'None')}</text>
    <line x1="56" y1="398" x2="955" y2="398" stroke="#9CAAF6" stroke-width="1.5" />
    <text x="56" y="438" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">EMERGENCY CONTACT</text>
    <text x="56" y="468" fill="#050505" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="20" font-weight="700">${contact ? escapeXml(`${contact.name}${contact.relation?.trim() && contact.relation.trim() !== 'Emergency Contact' ? ` (${contact.relation.trim()})` : ''} — ${contact.phone}`) : 'Not specified'}</text>
    <rect x="0" y="578" width="1011" height="60" fill="#EEF2FF" />
    <text x="56" y="614" fill="#11126B" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600">${footerItems.length > 0 ? footerItems.join('   ·   ') : 'https://lifora-care.in'}</text>
    <text x="955" y="614" text-anchor="end" fill="#354BFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12.5" font-weight="700">TAP OR SCAN TO KNOW PATIENT MEDICAL DETAILS</text>
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
}

// ---------------------------------------------------------------------------
// Express App Setup
// ---------------------------------------------------------------------------

const VAULT_ROOT = path.resolve(__dirname, '.lifora_vault');
fs.mkdirSync(VAULT_ROOT, { recursive: true });
const MAX_VAULT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const VAULT_CHUNK_CHAR_SIZE = 700_000;

interface VaultReadPayload {
  filePath: string;
  buffer?: Buffer;
  fileName: string;
  mimeType: string;
  disposition: 'inline' | 'attachment';
  expiresAt: number;
}

const vaultReadTokens = new Map<string, VaultReadPayload>();

function pruneVaultReadTokens() {
  const now = Date.now();
  for (const [k, v] of vaultReadTokens.entries()) {
    if (v.expiresAt <= now) vaultReadTokens.delete(k);
  }
}

function isAllowedVaultMime(mimeType: string): boolean {
  const lower = mimeType.toLowerCase();
  return (
    lower.startsWith('image/') ||
    lower === 'application/pdf' ||
    lower === 'text/plain' ||
    lower === 'application/msword' ||
    lower === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}

function safeVaultResolve(ownerId: string, patientId: string, fileId: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_\-]/g, '');
  const o = clean(ownerId);
  const p = clean(patientId);
  const f = clean(fileId);
  if (!o || !p || !f) throw new Error('Invalid vault path segment');
  const resolved = path.resolve(VAULT_ROOT, o, p, f);
  if (!resolved.startsWith(VAULT_ROOT + path.sep)) {
    throw new Error('Path traversal blocked');
  }
  return resolved;
}

async function persistVaultChunksToFirestore(params: {
  fileId: string;
  ownerId: string;
  patientId: string;
  publicSlug: string;
  docKind: 'vault' | 'aadhaar' | 'pan';
  mimeType: string;
  fileName: string;
  buf: Buffer;
  idToken: string;
}): Promise<void> {
  const b64 = params.buf.toString('base64');
  const chunkCount = Math.max(1, Math.ceil(b64.length / VAULT_CHUNK_CHAR_SIZE));
  if (chunkCount > 20) {
    throw new Error('File exceeds persistent chunk limit');
  }
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents:commit`;
  const writes: Array<Record<string, any>> = [];
  for (let idx = 0; idx < chunkCount; idx += 1) {
    const chunkId = `${params.fileId}__${idx}`;
    const chunkData = b64.slice(idx * VAULT_CHUNK_CHAR_SIZE, (idx + 1) * VAULT_CHUNK_CHAR_SIZE);
    writes.push({
      update: {
        name: `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/vault_blobs/${chunkId}`,
        fields: {
          id: { stringValue: chunkId },
          fileId: { stringValue: params.fileId },
          ownerId: { stringValue: params.ownerId },
          patientId: { stringValue: params.patientId },
          publicSlug: { stringValue: params.publicSlug },
          docKind: { stringValue: params.docKind },
          chunkIndex: { integerValue: String(idx) },
          chunkCount: { integerValue: String(chunkCount) },
          mimeType: { stringValue: params.mimeType.slice(0, 100) },
          fileName: { stringValue: params.fileName.slice(0, 180) },
          data: { stringValue: chunkData },
        },
      },
      updateTransforms: [
        {
          fieldPath: 'createdAt',
          setToServerValue: 'REQUEST_TIME',
        },
      ],
    });
  }

  for (let i = 0; i < writes.length; i += 5) {
    const batch = writes.slice(i, i + 5);
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: batch }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Firestore vault blob commit failed (${resp.status}): ${errText}`);
    }
  }
}

async function hydrateVaultFileFromFirestore(
  fileId: string,
  diskPath?: string,
  idToken?: string
): Promise<Buffer | null> {
  const firstChunk = await firestoreGetDoc(`vault_blobs/${fileId}__0`, idToken).catch(() => null);
  if (!firstChunk || typeof firstChunk.data !== 'string' || !firstChunk.data) {
    return null;
  }
  const chunkCount = Math.max(1, Number(firstChunk.chunkCount || 1));
  if (chunkCount > 20) return null;

  const chunks: string[] = [firstChunk.data];
  if (chunkCount > 1) {
    const rest = await Promise.all(
      Array.from({ length: chunkCount - 1 }, (_, i) =>
        firestoreGetDoc(`vault_blobs/${fileId}__${i + 1}`, idToken).catch(() => null)
      )
    );
    for (const chunk of rest) {
      if (!chunk || typeof chunk.data !== 'string' || !chunk.data) {
        return null;
      }
      chunks.push(chunk.data);
    }
  }

  const buf = Buffer.from(chunks.join(''), 'base64');
  if (buf.length === 0) return null;
  if (diskPath) {
    try {
      fs.mkdirSync(path.dirname(diskPath), { recursive: true });
      fs.writeFileSync(diskPath, buf);
    } catch {
      // Best-effort disk cache
    }
  }
  return buf;
}

async function deleteVaultChunksFromFirestore(fileId: string, idToken: string): Promise<void> {
  const firstChunk = await firestoreGetDoc(`vault_blobs/${fileId}__0`, idToken).catch(() => null);
  if (!firstChunk) return;
  const chunkCount = Math.max(1, Math.min(20, Number(firstChunk.chunkCount || 1)));
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents:commit`;
  const writes = Array.from({ length: chunkCount }, (_, idx) => ({
    delete: `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/vault_blobs/${fileId}__${idx}`,
  }));
  await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  }).catch(() => null);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'lifora-rbac-server',
      projectId: PROJECT_ID,
      databaseId: DATABASE_ID,
      timestamp: new Date().toISOString(),
    });
  });

  // Verify Firebase ID Token & return trusted server-resolved role & redirect route
  app.post('/api/auth/session', requireAuth, (req: AuthedRequest, res) => {
    const caller = req.caller!;
    const redirectMap: Record<UserRole, string> = {
      customer: '/dashboard',
      admin: '/admin',
      super_admin: '/super-admin',
    };
    res.json({
      uid: caller.uid,
      email: caller.email,
      emailVerified: caller.emailVerified,
      role: caller.role,
      status: caller.status,
      permissions: caller.permissions,
      mfaVerified: caller.mfaVerified,
      redirectTo: redirectMap[caller.role],
    });
  });

  // Protected Admin / Super Admin Production Asset Signing Endpoint
  // Explicitly blocks Customers (HTTP 403) and generates short-lived 120s signed download URLs
  app.post(
    '/api/production/sign-download',
    requireAuth,
    requireRole(['admin', 'super_admin'], 'cardProduction'),
    async (req: AuthedRequest, res) => {
      try {
        pruneDownloadVault();
        const caller = req.caller!;
        const { patientId, assetType, origin } = req.body as {
          patientId?: string;
          assetType?: SignedAssetPayload['assetType'];
          origin?: string;
        };

        if (!patientId || !assetType) {
          res.status(400).json({ error: 'Missing patientId or assetType' });
          return;
        }

        if (assetType === 'patient-record-json' && caller.role !== 'super_admin' && !caller.permissions.patientManagement) {
          res.status(403).json({ error: 'Forbidden: Missing patientManagement permission for record export' });
          return;
        }

        const patient = await firestoreGetDoc(`patients/${patientId}`, caller.idToken);
        if (!patient) {
          res.status(404).json({ error: 'Patient record not found' });
          return;
        }

        const footerSetting = await firestoreGetDoc('app_settings/card_footer', caller.idToken).catch(() => null);
        const rawFooter = (footerSetting?.payload || {}) as Record<string, any>;
        const rawContactStr = String(rawFooter.contactNumber || '').trim();
        const sanitizedContact =
          !rawContactStr ||
          rawContactStr === '+91 1800-543-6721' ||
          rawContactStr.replace(/\s+/g, '') === '+918485088836'
            ? ''
            : rawContactStr;
        const footer = {
          ...rawFooter,
          websiteUrl:
            !rawFooter.websiteUrl || /^https?:\/\/(www\.)?lifora\.health\/?$/i.test(String(rawFooter.websiteUrl).trim())
              ? 'https://lifora-care.in'
              : rawFooter.websiteUrl,
          contactNumber: sanitizedContact,
          contactVisible: rawFooter.contactVisible === true && Boolean(sanitizedContact),
        };
        const template =
          (patient.templateId
            ? await firestoreGetDoc(`card_templates/${patient.templateId}`, caller.idToken).catch(() => null)
            : null) || {};

        const baseOrigin = origin || process.env.APP_URL || 'http://localhost:3000';
        const publicUrl = `${baseOrigin.replace(/\/$/, '')}/p/${patient.publicSlug}`;

        let content: Buffer | string;
        let contentType = 'application/octet-stream';
        let filename = `lifora-${patient.cardSerial}`;

        if (assetType === 'qr-svg') {
          content = await QRCode.toString(publicUrl, {
            type: 'svg',
            margin: 2,
            width: 512,
            color: { dark: '#11126B', light: '#FFFFFF' },
            errorCorrectionLevel: 'H',
          });
          contentType = 'image/svg+xml; charset=utf-8';
          filename = `${patient.cardSerial}-qr.svg`;
        } else if (assetType === 'qr-png') {
          content = await QRCode.toBuffer(publicUrl, {
            margin: 2,
            width: 1024,
            color: { dark: '#11126B', light: '#FFFFFF' },
            errorCorrectionLevel: 'H',
          });
          contentType = 'image/png';
          filename = `${patient.cardSerial}-qr.png`;
        } else if (assetType === 'card-front-svg') {
          content = await buildServerCardFrontSvg(patient, footer, template, publicUrl);
          contentType = 'image/svg+xml; charset=utf-8';
          filename = `${patient.cardSerial}-front.svg`;
        } else if (assetType === 'card-back-svg') {
          content = await buildServerCardBackSvg(patient, footer, template);
          contentType = 'image/svg+xml; charset=utf-8';
          filename = `${patient.cardSerial}-back.svg`;
        } else if (assetType === 'patient-record-json') {
          content = JSON.stringify(
            {
              exportedBy: caller.email,
              exportedRole: caller.role,
              exportedAt: new Date().toISOString(),
              patient,
              publicUrl,
            },
            null,
            2
          );
          contentType = 'application/json; charset=utf-8';
          filename = `${patient.cardSerial}-patient-record.json`;
        } else {
          res.status(400).json({ error: 'Unsupported assetType' });
          return;
        }

        const nonce = crypto.randomBytes(16).toString('hex');
        const expiresAt = Date.now() + 120_000;
        downloadVault.set(nonce, {
          nonce,
          uid: caller.uid,
          role: caller.role,
          patientId,
          assetType,
          filename,
          contentType,
          content,
          expiresAt,
        });

        await firestoreCreateAuditLog(caller, {
          action: `PRODUCTION_EXPORT_${assetType.toUpperCase()}`,
          category: 'cardProduction',
          resourceId: patientId,
          updatedValue: filename,
          reason: 'Authorized administrative production asset retrieval',
        });

        const token = signTokenPayload(nonce, expiresAt);
        res.json({
          downloadUrl: `/api/production/download?token=${encodeURIComponent(token)}`,
          expiresAt: new Date(expiresAt).toISOString(),
          filename,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sign production download' });
      }
    }
  );

  // Short-lived signed download endpoint
  app.get('/api/production/download', (req, res) => {
    pruneDownloadVault();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const verified = verifySignedToken(token);
    if (!verified) {
      res.status(403).json({ error: 'Invalid or expired production download token' });
      return;
    }
    const asset = downloadVault.get(verified.nonce);
    if (!asset) {
      res.status(404).json({ error: 'Signed production asset expired or already consumed' });
      return;
    }
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${asset.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(asset.content);
  });

  // Super Admin ONLY: Trusted Role & Permission Assignment Endpoint
  app.post(
    '/api/admin/roles/update',
    requireAuth,
    requireRole(['super_admin'], 'adminManagement'),
    async (req: AuthedRequest, res) => {
      try {
        const caller = req.caller!;
        const { targetUid, targetEmail, role, status, permissions, reason } = req.body as {
          targetUid?: string;
          targetEmail?: string;
          role?: UserRole;
          status?: 'active' | 'inactive' | 'suspended';
          permissions?: Record<string, boolean>;
          reason?: string;
        };

        if (!targetUid || !role || !['customer', 'admin', 'super_admin'].includes(role)) {
          res.status(400).json({ error: 'Valid targetUid and role required' });
          return;
        }
        if (targetEmail && BOOTSTRAP_SUPER_ADMIN_EMAILS.has(targetEmail.toLowerCase()) && role !== 'super_admin') {
          res.status(403).json({ error: 'Cannot demote bootstrap Super Admin' });
          return;
        }

        const existing = await firestoreGetDoc(`role_assignments/${targetUid}`, caller.idToken).catch(() => null);
        const nowIso = new Date().toISOString();
        const nextPermissions =
          role === 'super_admin'
            ? ALL_TRUE_PERMS
            : role === 'customer'
              ? ALL_FALSE_PERMS
              : { ...DEFAULT_ADMIN_PERMS, ...(permissions || {}) };

        await firestorePatchDoc(
          `role_assignments/${targetUid}`,
          {
            uid: targetUid,
            email: targetEmail || existing?.email || '',
            role,
            status: status || 'active',
            permissions: nextPermissions,
            assignedBy: caller.uid,
            reason: reason || 'Super Admin role update',
            createdAt: existing?.createdAt || nowIso,
            updatedAt: nowIso,
          },
          caller.idToken
        );

        await firestorePatchDoc(
          `users/${targetUid}`,
          {
            role,
            status: status || 'active',
            updatedAt: nowIso,
          },
          caller.idToken,
          ['role', 'status', 'updatedAt']
        ).catch(() => null);

        await firestoreCreateAuditLog(caller, {
          action: 'ROLE_ASSIGNMENT_UPDATED',
          category: 'adminManagement',
          resourceId: targetUid,
          previousValue: existing ? `${existing.role}:${existing.status}` : 'none',
          updatedValue: `${role}:${status || 'active'}`,
          reason: reason || 'Super Admin RBAC update',
        });

        res.json({ ok: true, uid: targetUid, role, status: status || 'active', permissions: nextPermissions });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update role' });
      }
    }
  );

  // Super Admin Portal Reset: purge local server_vault files while keeping gateway config dotfiles
  app.post(
    '/api/super-admin/vault/purge',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthedRequest, res) => {
      try {
        const { mode, ownerId, preserveOwnerIds } = req.body as {
          mode?: 'user' | 'portal';
          ownerId?: string;
          preserveOwnerIds?: string[];
        };

        if (mode === 'user') {
          const cleanOwnerId = String(ownerId || '').trim();
          if (!cleanOwnerId || !/^[a-zA-Z0-9_\-]+$/.test(cleanOwnerId)) {
            res.status(400).json({ error: 'Invalid ownerId for vault purge' });
            return;
          }
          const ownerDir = path.resolve(VAULT_ROOT, cleanOwnerId);
          if (!ownerDir.startsWith(VAULT_ROOT + path.sep)) {
            res.status(400).json({ error: 'Invalid vault path' });
            return;
          }
          if (fs.existsSync(ownerDir)) {
            fs.rmSync(ownerDir, { recursive: true, force: true });
          }
          res.json({ ok: true, purged: 1 });
          return;
        }

        if (mode === 'portal') {
          const preserveSet = new Set(
            Array.isArray(preserveOwnerIds)
              ? preserveOwnerIds.map((id) => String(id || '').trim()).filter(Boolean)
              : []
          );
          let purged = 0;
          if (fs.existsSync(VAULT_ROOT)) {
            const entries = fs.readdirSync(VAULT_ROOT, { withFileTypes: true });
            for (const entry of entries) {
              if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
              if (preserveSet.has(entry.name)) continue;
              const targetDir = path.resolve(VAULT_ROOT, entry.name);
              if (targetDir.startsWith(VAULT_ROOT + path.sep)) {
                fs.rmSync(targetDir, { recursive: true, force: true });
                purged += 1;
              }
            }
          }
          res.json({ ok: true, purged });
          return;
        }

        res.status(400).json({ error: 'Unsupported purge mode' });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Vault purge failed' });
      }
    }
  );

  // Authorized CSV Report Generation
  app.post(
    '/api/reports/export',
    requireAuth,
    requireRole(['admin', 'super_admin'], 'reports'),
    async (req: AuthedRequest, res) => {
      try {
        const caller = req.caller!;
        const { rows, reportName } = req.body as {
          rows?: Record<string, unknown>[];
          reportName?: string;
        };
        if (!Array.isArray(rows) || rows.length === 0) {
          res.status(400).json({ error: 'No report rows provided' });
          return;
        }
        const headers = Object.keys(rows[0]);
        const escapeCsv = (v: unknown) => {
          const s = String(v ?? '');
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const csvLines = [
          headers.map(escapeCsv).join(','),
          ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
        ];
        await firestoreCreateAuditLog(caller, {
          action: 'REPORT_EXPORTED_CSV',
          category: 'reports',
          resourceId: reportName || 'lifora-report',
          updatedValue: `${rows.length} rows`,
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${reportName || 'lifora-report'}.csv"`);
        res.send(csvLines.join('\n'));
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'CSV export failed' });
      }
    }
  );

  // Medical History Vault: Authenticated 5 MB Upload, Signed Read & Delete
  app.post('/api/vault/upload', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      const { fileId, patientId, fileName, mimeType, base64Data, docKind } = req.body as {
        fileId?: string;
        patientId?: string;
        fileName?: string;
        mimeType?: string;
        base64Data?: string;
        docKind?: 'vault' | 'aadhaar' | 'pan';
      };

      if (!fileId || !patientId || !fileName || !mimeType || !base64Data) {
        res.status(400).json({ error: 'Missing required vault upload fields' });
        return;
      }
      if (!/^[a-zA-Z0-9_\-]+$/.test(fileId) || !/^[a-zA-Z0-9_\-]+$/.test(patientId)) {
        res.status(400).json({ error: 'Invalid fileId or patientId format' });
        return;
      }
      if (!isAllowedVaultMime(mimeType)) {
        res.status(400).json({ error: 'Unsupported file type. Upload images, PDF, TXT, or DOC/DOCX.' });
        return;
      }

      const patient = await firestoreGetDoc(`patients/${patientId}`, caller.idToken).catch(() => null);
      if (!patient) {
        res.status(404).json({ error: 'Patient profile not found' });
        return;
      }

      const isAuthorized =
        patient.ownerId === caller.uid ||
        caller.role === 'super_admin' ||
        caller.permissions.patientManagement === true;
      if (!isAuthorized) {
        res.status(403).json({ error: 'Forbidden: You cannot upload files to this patient profile' });
        return;
      }

      const rawBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.length === 0) {
        res.status(400).json({ error: 'Uploaded file is empty' });
        return;
      }
      if (buf.length > MAX_VAULT_FILE_BYTES) {
        res.status(413).json({
          error: `File exceeds the maximum allowed size of 5 MB (${MAX_VAULT_FILE_BYTES} bytes).`,
        });
        return;
      }

      const targetPath = safeVaultResolve(patient.ownerId, patientId, fileId);
      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, buf);
      } catch {
        // Best-effort local disk cache
      }

      const resolvedDocKind: 'vault' | 'aadhaar' | 'pan' =
        docKind === 'aadhaar' || docKind === 'pan' ? docKind : 'vault';

      await persistVaultChunksToFirestore({
        fileId,
        ownerId: String(patient.ownerId),
        patientId,
        publicSlug: String(patient.publicSlug || ''),
        docKind: resolvedDocKind,
        mimeType,
        fileName,
        buf,
        idToken: caller.idToken,
      });

      const storagePath = `server_vault/${patient.ownerId}/${patientId}/${fileId}`;
      res.json({
        ok: true,
        storagePath,
        fileSize: buf.length,
        storageBackend: 'server_vault',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Vault upload failed' });
    }
  });

  async function fetchFirebaseStorageBuffer(downloadUrl?: string): Promise<Buffer | null> {
    const clean = String(downloadUrl || '').trim();
    if (
      !clean ||
      (!clean.startsWith('https://firebasestorage.googleapis.com/') &&
        !clean.startsWith('https://storage.googleapis.com/'))
    ) {
      return null;
    }
    try {
      const resp = await fetch(clean);
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > MAX_VAULT_FILE_BYTES) return null;
      return Buffer.from(arr);
    } catch {
      return null;
    }
  }

  app.post('/api/vault/sign-read', requireAuth, async (req: AuthedRequest, res) => {
    try {
      pruneVaultReadTokens();
      const caller = req.caller!;
      const { fileId, disposition, patientId, docType } = req.body as {
        fileId?: string;
        disposition?: 'inline' | 'attachment';
        patientId?: string;
        docType?: 'aadhaar' | 'pan';
      };
      if (!fileId || !/^[a-zA-Z0-9_\-]+$/.test(fileId)) {
        res.status(400).json({ error: 'Invalid fileId' });
        return;
      }

      if (docType === 'aadhaar' || docType === 'pan') {
        if (!patientId || !/^[a-zA-Z0-9_\-]+$/.test(patientId)) {
          res.status(400).json({ error: 'Invalid patientId for identity document' });
          return;
        }
        const patient = await firestoreGetDoc(`patients/${patientId}`, caller.idToken).catch(() => null);
        if (!patient) {
          res.status(404).json({ error: 'Patient record not found' });
          return;
        }
        const isAuthorized =
          patient.ownerId === caller.uid ||
          caller.role === 'super_admin' ||
          caller.permissions.patientManagement === true ||
          caller.permissions.publicProfileManagement === true;
        if (!isAuthorized) {
          res.status(403).json({ error: 'Forbidden: Access denied for identity document' });
          return;
        }
        const docMeta = docType === 'aadhaar' ? patient.aadhaarDoc : patient.panDoc;
        if (!docMeta || docMeta.fileId !== fileId) {
          res.status(404).json({ error: 'Identity document metadata not found' });
          return;
        }
        const diskPath = safeVaultResolve(patient.ownerId, patientId, fileId);
        let hydratedBuffer: Buffer | undefined;
        if (!fs.existsSync(diskPath)) {
          const restored =
            (await hydrateVaultFileFromFirestore(fileId, diskPath, caller.idToken)) ||
            (await fetchFirebaseStorageBuffer(docMeta.downloadUrl));
          if (!restored) {
            res.status(404).json({
              error: 'Document file is unavailable. Please re-upload this document to save a permanent copy.',
            });
            return;
          }
          hydratedBuffer = restored;
        }
        const nonce = crypto.randomBytes(16).toString('hex');
        const expiresAt = Date.now() + 120_000;
        vaultReadTokens.set(nonce, {
          filePath: diskPath,
          buffer: hydratedBuffer,
          fileName: String(docMeta.fileName || `${docType}-card`),
          mimeType: String(docMeta.mimeType || 'application/octet-stream'),
          disposition: disposition === 'attachment' ? 'attachment' : 'inline',
          expiresAt,
        });
        const token = signTokenPayload(nonce, expiresAt);
        res.json({
          url: `/api/vault/file?token=${encodeURIComponent(token)}`,
          expiresAt: new Date(expiresAt).toISOString(),
        });
        return;
      }

      const fileDoc = await firestoreGetDoc(`medical_files/${fileId}`, caller.idToken).catch(() => null);
      if (!fileDoc) {
        res.status(404).json({ error: 'Medical file metadata not found' });
        return;
      }

      const isAuthorized =
        fileDoc.ownerId === caller.uid ||
        caller.role === 'super_admin' ||
        caller.permissions.patientManagement === true ||
        caller.permissions.publicProfileManagement === true;
      if (!isAuthorized) {
        res.status(403).json({ error: 'Forbidden: Access denied for this medical record' });
        return;
      }

      const diskPath = safeVaultResolve(fileDoc.ownerId, fileDoc.patientId, fileId);
      let hydratedBuffer: Buffer | undefined;
      if (!fs.existsSync(diskPath)) {
        const restored =
          (await hydrateVaultFileFromFirestore(fileId, diskPath, caller.idToken)) ||
          (await fetchFirebaseStorageBuffer(fileDoc.downloadUrl));
        if (!restored) {
          res.status(404).json({
            error: 'Document file is unavailable. Please re-upload this document to save a permanent copy.',
          });
          return;
        }
        hydratedBuffer = restored;
      }

      const nonce = crypto.randomBytes(16).toString('hex');
      const expiresAt = Date.now() + 120_000;
      vaultReadTokens.set(nonce, {
        filePath: diskPath,
        buffer: hydratedBuffer,
        fileName: String(fileDoc.fileName || 'medical-record'),
        mimeType: String(fileDoc.mimeType || 'application/octet-stream'),
        disposition: disposition === 'attachment' ? 'attachment' : 'inline',
        expiresAt,
      });

      const token = signTokenPayload(nonce, expiresAt);
      res.json({
        url: `/api/vault/file?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(expiresAt).toISOString(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sign vault read' });
    }
  });

  app.get('/api/vault/file', (req, res) => {
    pruneVaultReadTokens();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const verified = verifySignedToken(token);
    if (!verified) {
      res.status(403).json({ error: 'Invalid or expired medical file access token' });
      return;
    }
    const meta = vaultReadTokens.get(verified.nonce);
    if (!meta || (!meta.buffer && !fs.existsSync(meta.filePath))) {
      res.status(404).json({ error: 'Medical file token expired or file unavailable' });
      return;
    }
    const safeName = meta.fileName.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader('Content-Disposition', `${meta.disposition}; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, noarchive');
    if (meta.buffer) {
      res.send(meta.buffer);
    } else {
      fs.createReadStream(meta.filePath).pipe(res);
    }
  });

  app.delete('/api/vault/file/:fileId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      const fileId = req.params.fileId;
      const { ownerId, patientId } = req.body as { ownerId?: string; patientId?: string };
      if (!fileId || !ownerId || !patientId) {
        res.status(400).json({ error: 'Missing fileId, ownerId, or patientId' });
        return;
      }
      const isAuthorized =
        ownerId === caller.uid ||
        caller.role === 'super_admin' ||
        caller.permissions.patientManagement === true;
      if (!isAuthorized) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const diskPath = safeVaultResolve(ownerId, patientId, fileId);
      if (fs.existsSync(diskPath)) {
        fs.unlinkSync(diskPath);
      }
      await deleteVaultChunksFromFirestore(fileId, caller.idToken);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete vault file' });
    }
  });

  // ---------------------------------------------------------------------------
  // Payment Gateway Configuration & Razorpay Live Checkout APIs
  // ---------------------------------------------------------------------------
  const RAZORPAY_SECRET_FILE = path.join(VAULT_ROOT, '.razorpay_gateway.enc.json');

  function encryptSecretText(plain: string): string {
    const key = crypto.createHash('sha256').update(`${SIGNING_SECRET}:razorpay`).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      iv: iv.toString('base64url'),
      tag: tag.toString('base64url'),
      data: enc.toString('base64url'),
    });
  }

  function decryptSecretText(blob: string): string {
    const parsed = JSON.parse(blob) as { iv: string; tag: string; data: string };
    const key = crypto.createHash('sha256').update(`${SIGNING_SECRET}:razorpay`).digest();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  function readServerRazorpayCreds(): { keyId: string; keySecret: string } {
    let fileCreds = { keyId: '', keySecret: '' };
    try {
      if (fs.existsSync(RAZORPAY_SECRET_FILE)) {
        const raw = JSON.parse(fs.readFileSync(RAZORPAY_SECRET_FILE, 'utf8')) as {
          keyId?: string;
          encSecret?: string;
        };
        fileCreds = {
          keyId: String(raw.keyId || '').trim(),
          keySecret: raw.encSecret ? decryptSecretText(raw.encSecret) : '',
        };
      }
    } catch {
      fileCreds = { keyId: '', keySecret: '' };
    }
    return {
      keyId: fileCreds.keyId || String(process.env.RAZORPAY_KEY_ID || '').trim(),
      keySecret: fileCreds.keySecret || String(process.env.RAZORPAY_KEY_SECRET || '').trim(),
    };
  }

  app.get('/api/admin/payments/razorpay-status', requireAuth, async (req: AuthedRequest, res) => {
    const caller = req.caller!;
    if (caller.role !== 'super_admin' && !caller.permissions.paymentManagement) {
      res.status(403).json({ error: 'Forbidden: paymentManagement permission required' });
      return;
    }
    const creds = readServerRazorpayCreds();
    res.json({
      keyId: creds.keyId,
      keySecretSet: Boolean(creds.keySecret),
      keySecretMasked: creds.keySecret
        ? `${'•'.repeat(Math.max(4, creds.keySecret.length - 4))}${creds.keySecret.slice(-4)}`
        : '',
    });
  });

  app.post('/api/admin/payments/razorpay-secret', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      if (caller.role !== 'super_admin' && !caller.permissions.paymentManagement) {
        res.status(403).json({ error: 'Forbidden: paymentManagement permission required' });
        return;
      }
      const { keyId, keySecret, clearSecret } = req.body as {
        keyId?: string;
        keySecret?: string;
        clearSecret?: boolean;
      };
      const existing = readServerRazorpayCreds();
      const nextKeyId = typeof keyId === 'string' ? keyId.trim().slice(0, 120) : existing.keyId;
      let nextKeySecret = existing.keySecret;
      if (clearSecret) {
        nextKeySecret = '';
      } else if (typeof keySecret === 'string' && keySecret.trim()) {
        nextKeySecret = keySecret.trim().slice(0, 160);
      }

      fs.mkdirSync(VAULT_ROOT, { recursive: true });
      fs.writeFileSync(
        RAZORPAY_SECRET_FILE,
        JSON.stringify(
          {
            keyId: nextKeyId,
            encSecret: nextKeySecret ? encryptSecretText(nextKeySecret) : '',
            updatedBy: caller.uid,
            updatedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );

      res.json({
        ok: true,
        keyId: nextKeyId,
        keySecretSet: Boolean(nextKeySecret),
        keySecretMasked: nextKeySecret
          ? `${'•'.repeat(Math.max(4, nextKeySecret.length - 4))}${nextKeySecret.slice(-4)}`
          : '',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store Razorpay settings' });
    }
  });

  async function resolveAuthoritativeProductForOrder(params: {
    caller: VerifiedCaller;
    productId: string;
    patientId: string;
  }) {
    const cleanProductId = String(params.productId || '').trim();
    const cleanPatientId = String(params.patientId || '').trim();
    if (!cleanProductId || !/^[a-zA-Z0-9_\-]{1,64}$/.test(cleanProductId)) {
      throw new Error('400:Valid productId is required for server-side price validation');
    }
    if (!cleanPatientId || !/^[a-zA-Z0-9_\-]{1,128}$/.test(cleanPatientId)) {
      throw new Error('400:Valid patientId is required for payment order validation');
    }

    const [product, patient] = await Promise.all([
      firestoreGetDoc(`products/${cleanProductId}`, params.caller.idToken).catch(() => null),
      firestoreGetDoc(`patients/${cleanPatientId}`, params.caller.idToken).catch(() => null),
    ]);

    if (!patient) {
      throw new Error('404:Selected patient profile was not found');
    }
    const canPayForPatient =
      patient.ownerId === params.caller.uid ||
      params.caller.role === 'super_admin' ||
      params.caller.permissions.paymentManagement === true;
    if (!canPayForPatient) {
      throw new Error('403:Forbidden: You are not authorized to initiate payment for this profile');
    }

    if (!product) {
      throw new Error('404:Selected product was not found');
    }
    if (product.active === false || product.legacyOnly === true || product.cardType === 'find_owner_tag') {
      throw new Error('400:Selected product is disabled or unavailable for new purchases');
    }

    const patientCategory = String(patient.profileCategory || 'adult');
    if (
      Array.isArray(product.compatibleProfileCategories) &&
      product.compatibleProfileCategories.length > 0 &&
      !product.compatibleProfileCategories.includes('all') &&
      !product.compatibleProfileCategories.includes(patientCategory)
    ) {
      throw new Error(
        `400:Product "${product.name}" is not compatible with ${patientCategory} profiles`
      );
    }

    const authoritativeAmount = Number(product.price);
    if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0 || authoritativeAmount > 1000000) {
      throw new Error('400:Selected product must have a positive payable price for online gateway checkout');
    }

    return {
      product,
      patient,
      patientCategory,
      amount: Number(authoritativeAmount.toFixed(2)),
      currency: String(product.currency || 'INR').toUpperCase().slice(0, 5),
    };
  }

  async function recordServerVerifiedOrderGatewayProof(params: {
    caller: VerifiedCaller;
    firestoreOrderId?: string;
    gatewayOrderId: string;
    gatewayPaymentId: string;
  }): Promise<void> {
    const cleanOrderId = String(params.firestoreOrderId || '').trim();
    if (!cleanOrderId || !/^[a-zA-Z0-9_\-]{1,128}$/.test(cleanOrderId)) return;
    const existing = await firestoreGetDoc(`orders/${cleanOrderId}`, params.caller.idToken).catch(() => null);
    if (!existing) return;
    const canModify =
      existing.userId === params.caller.uid ||
      params.caller.role === 'super_admin' ||
      params.caller.permissions.paymentManagement === true;
    if (!canModify) return;
    if (existing.status !== 'pending' && existing.status !== 'payment_failed') return;

    const commitUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents:commit`;
    await fetch(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/orders/${cleanOrderId}`,
              fields: {
                ...encodeFirestoreValue({
                  ...existing,
                  status: 'pending',
                  fulfillmentStage: 'pending_approval',
                  transactionRef: params.gatewayPaymentId.slice(0, 120),
                  gatewayOrderId: params.gatewayOrderId.slice(0, 120),
                  gatewayPaymentId: params.gatewayPaymentId.slice(0, 120),
                  gatewayVerified: true,
                }).mapValue.fields,
              },
            },
            updateTransforms: [
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    }).catch(() => null);
  }

  app.post('/api/payments/razorpay/create-order', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      const { productId, patientId, receipt, notes, fallbackKeyId } = req.body as {
        productId?: string;
        patientId?: string;
        receipt?: string;
        notes?: Record<string, string>;
        fallbackKeyId?: string;
      };

      const resolved = await resolveAuthoritativeProductForOrder({
        caller,
        productId: String(productId || ''),
        patientId: String(patientId || ''),
      });

      const creds = readServerRazorpayCreds();
      const activeKeyId = creds.keyId || String(fallbackKeyId || '').trim();
      if (!activeKeyId) {
        res.status(400).json({ error: 'Razorpay Key ID is not configured by the administrator.' });
        return;
      }

      const amountPaise = Math.round(resolved.amount * 100);
      if (!creds.keySecret) {
        res.json({
          mode: 'client_only',
          keyId: activeKeyId,
          orderId: null,
          amountPaise,
          amount: resolved.amount,
          currency: resolved.currency,
          productId: resolved.product.id,
          productName: resolved.product.name,
          productType: resolved.product.cardType,
          profileCategory: resolved.patientCategory,
          productPrice: resolved.amount,
        });
        return;
      }

      const authHeader = Buffer.from(`${activeKeyId}:${creds.keySecret}`).toString('base64');
      const rzpResp = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: resolved.currency,
          receipt: (receipt || `lifora_${Date.now()}`).slice(0, 40),
          notes: {
            ...(notes || {}),
            productId: String(resolved.product.id),
            patientId: String(resolved.patient.id),
            profileCategory: resolved.patientCategory,
          },
        }),
      });
      const rzpBody = (await rzpResp.json().catch(() => ({}))) as {
        id?: string;
        amount?: number;
        currency?: string;
        error?: { description?: string };
      };
      if (!rzpResp.ok || !rzpBody.id) {
        res.status(502).json({
          error: rzpBody.error?.description || `Razorpay order creation failed (${rzpResp.status})`,
        });
        return;
      }
      res.json({
        mode: 'server_order',
        keyId: activeKeyId,
        orderId: rzpBody.id,
        amountPaise: rzpBody.amount || amountPaise,
        amount: resolved.amount,
        currency: rzpBody.currency || resolved.currency,
        productId: resolved.product.id,
        productName: resolved.product.name,
        productType: resolved.product.cardType,
        profileCategory: resolved.patientCategory,
        productPrice: resolved.amount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Razorpay order error';
      const match = msg.match(/^(\d{3}):(.*)$/);
      if (match) {
        res.status(Number(match[1])).json({ error: match[2] });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/payments/razorpay/verify', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature, firestoreOrderId } = req.body as {
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
        firestoreOrderId?: string;
      };
      if (!razorpay_payment_id) {
        res.status(400).json({ error: 'Missing razorpay_payment_id' });
        return;
      }
      const creds = readServerRazorpayCreds();
      if (!creds.keySecret || !razorpay_order_id || !razorpay_signature) {
        res.json({ verified: false, paymentId: razorpay_payment_id });
        return;
      }
      const expectedSig = crypto
        .createHmac('sha256', creds.keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');
      const verified =
        expectedSig.length === razorpay_signature.length &&
        crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(razorpay_signature));
      if (!verified) {
        res.status(400).json({ verified: false, error: 'Invalid Razorpay payment signature' });
        return;
      }

      await recordServerVerifiedOrderGatewayProof({
        caller,
        firestoreOrderId,
        gatewayOrderId: razorpay_order_id,
        gatewayPaymentId: razorpay_payment_id,
      });
      await firestoreCreateAuditLog(caller, {
        action: 'RAZORPAY_PAYMENT_VERIFIED',
        category: 'paymentManagement',
        resourceId: firestoreOrderId || razorpay_order_id,
        updatedValue: `paymentId:${razorpay_payment_id}`,
      });

      res.json({ verified: true, paymentId: razorpay_payment_id, orderId: razorpay_order_id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Razorpay verification failed' });
    }
  });

  // ---------------------------------------------------------------------------
  // Cashfree Payment Gateway v3 Configuration & Live Checkout APIs
  // ---------------------------------------------------------------------------
  const CASHFREE_SECRET_FILE = path.join(VAULT_ROOT, '.cashfree_gateway.enc.json');
  const CASHFREE_API_VERSION = '2023-08-01';

  function getCashfreeBaseUrl(env: 'sandbox' | 'production'): string {
    return env === 'production'
      ? 'https://api.cashfree.com/pg'
      : 'https://sandbox.cashfree.com/pg';
  }

  function normalizeCashfreeEnv(raw: unknown): 'sandbox' | 'production' {
    return String(raw || '').toLowerCase() === 'production' ? 'production' : 'sandbox';
  }

  function readServerCashfreeCreds(): {
    appId: string;
    secretKey: string;
    environment: 'sandbox' | 'production';
  } {
    let fileCreds = {
      appId: '',
      secretKey: '',
      environment: 'sandbox' as 'sandbox' | 'production',
    };
    try {
      if (fs.existsSync(CASHFREE_SECRET_FILE)) {
        const raw = JSON.parse(fs.readFileSync(CASHFREE_SECRET_FILE, 'utf8')) as {
          appId?: string;
          encSecret?: string;
          environment?: string;
        };
        fileCreds = {
          appId: String(raw.appId || '').trim(),
          secretKey: raw.encSecret ? decryptSecretText(raw.encSecret) : '',
          environment: normalizeCashfreeEnv(raw.environment),
        };
      }
    } catch {
      fileCreds = { appId: '', secretKey: '', environment: 'sandbox' };
    }
    const envAppId = String(process.env.CASHFREE_APP_ID || '').trim();
    const envSecret = String(process.env.CASHFREE_SECRET_KEY || '').trim();
    const envMode = process.env.CASHFREE_ENV ? normalizeCashfreeEnv(process.env.CASHFREE_ENV) : undefined;
    return {
      appId: fileCreds.appId || envAppId,
      secretKey: fileCreds.secretKey || envSecret,
      environment: fileCreds.appId ? fileCreds.environment : envMode || 'sandbox',
    };
  }

  app.get('/api/admin/payments/cashfree-status', requireAuth, async (req: AuthedRequest, res) => {
    const caller = req.caller!;
    if (caller.role !== 'super_admin' && !caller.permissions.paymentManagement) {
      res.status(403).json({ error: 'Forbidden: paymentManagement permission required' });
      return;
    }
    const creds = readServerCashfreeCreds();
    res.json({
      appId: creds.appId,
      environment: creds.environment,
      secretSet: Boolean(creds.secretKey),
      secretMasked: creds.secretKey
        ? `${'•'.repeat(Math.max(4, creds.secretKey.length - 4))}${creds.secretKey.slice(-4)}`
        : '',
    });
  });

  app.post('/api/admin/payments/cashfree-secret', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      if (caller.role !== 'super_admin' && !caller.permissions.paymentManagement) {
        res.status(403).json({ error: 'Forbidden: paymentManagement permission required' });
        return;
      }
      const { appId, secretKey, environment, clearSecret } = req.body as {
        appId?: string;
        secretKey?: string;
        environment?: string;
        clearSecret?: boolean;
      };
      const existing = readServerCashfreeCreds();
      const nextAppId = typeof appId === 'string' ? appId.trim().slice(0, 120) : existing.appId;
      const nextEnv =
        typeof environment === 'string' ? normalizeCashfreeEnv(environment) : existing.environment;
      let nextSecretKey = existing.secretKey;
      if (clearSecret) {
        nextSecretKey = '';
      } else if (typeof secretKey === 'string' && secretKey.trim()) {
        nextSecretKey = secretKey.trim().slice(0, 200);
      }

      fs.mkdirSync(VAULT_ROOT, { recursive: true });
      fs.writeFileSync(
        CASHFREE_SECRET_FILE,
        JSON.stringify(
          {
            appId: nextAppId,
            environment: nextEnv,
            encSecret: nextSecretKey ? encryptSecretText(nextSecretKey) : '',
            updatedBy: caller.uid,
            updatedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );

      res.json({
        ok: true,
        appId: nextAppId,
        environment: nextEnv,
        secretSet: Boolean(nextSecretKey),
        secretMasked: nextSecretKey
          ? `${'•'.repeat(Math.max(4, nextSecretKey.length - 4))}${nextSecretKey.slice(-4)}`
          : '',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store Cashfree settings' });
    }
  });

  app.post('/api/payments/cashfree/create-order', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      const {
        orderId,
        productId,
        patientId,
        customerName,
        customerEmail,
        customerPhone,
        fallbackAppId,
        fallbackEnvironment,
      } = req.body as {
        orderId?: string;
        productId?: string;
        patientId?: string;
        customerName?: string;
        customerEmail?: string;
        customerPhone?: string;
        fallbackAppId?: string;
        fallbackEnvironment?: string;
      };

      const resolved = await resolveAuthoritativeProductForOrder({
        caller,
        productId: String(productId || ''),
        patientId: String(patientId || ''),
      });

      const rawOrderId = String(orderId || `cf_${Date.now()}`).trim();
      if (!/^[a-zA-Z0-9_\-]{3,50}$/.test(rawOrderId)) {
        res.status(400).json({ error: 'Invalid Cashfree order ID format' });
        return;
      }

      const creds = readServerCashfreeCreds();
      const activeAppId = creds.appId || String(fallbackAppId || '').trim();
      const activeEnv = creds.appId
        ? creds.environment
        : normalizeCashfreeEnv(fallbackEnvironment || creds.environment);
      if (!activeAppId || !creds.secretKey) {
        res.status(400).json({
          error:
            'Cashfree App ID and Secret Key must be saved by an Administrator in Payment Settings before processing online Cashfree checkout.',
        });
        return;
      }

      const digitsOnlyPhone = String(customerPhone || '').replace(/\D/g, '').slice(-10);
      const cleanPhone = digitsOnlyPhone.length === 10 ? digitsOnlyPhone : '9999999999';
      const reqOrigin = String(req.headers.origin || process.env.APP_URL || '').trim();
      const safeReturnOrigin =
        /^https:\/\/[a-zA-Z0-9.\-:]+$/.test(reqOrigin) ||
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(reqOrigin)
          ? reqOrigin
          : 'https://lifora-care.in';

      const cfBase = getCashfreeBaseUrl(activeEnv);
      const cfResp = await fetch(`${cfBase}/orders`, {
        method: 'POST',
        headers: {
          'x-client-id': activeAppId,
          'x-client-secret': creds.secretKey,
          'x-api-version': CASHFREE_API_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          order_id: rawOrderId,
          order_amount: resolved.amount,
          order_currency: resolved.currency,
          customer_details: {
            customer_id: caller.uid.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 50) || 'lifora_user',
            customer_email: String(customerEmail || caller.email || 'patient@lifora-care.in').slice(0, 120),
            customer_phone: cleanPhone,
            customer_name: String(customerName || 'LIFORA Customer').slice(0, 80),
          },
          order_meta: {
            return_url: `${safeReturnOrigin}/dashboard?cashfree_order_id={order_id}`,
          },
          order_note: `${String(resolved.product.name || 'LIFORA Health ID').slice(0, 120)} (${String(resolved.patient.id).slice(0, 50)})`,
        }),
      });

      const cfBody = (await cfResp.json().catch(() => ({}))) as {
        cf_order_id?: string | number;
        order_id?: string;
        payment_session_id?: string;
        order_status?: string;
        message?: string;
      };

      if (!cfResp.ok || !cfBody.payment_session_id) {
        res.status(502).json({
          error: cfBody.message || `Cashfree order creation failed (${cfResp.status})`,
        });
        return;
      }

      res.json({
        orderId: cfBody.order_id || rawOrderId,
        cfOrderId: cfBody.cf_order_id ? String(cfBody.cf_order_id) : '',
        paymentSessionId: cfBody.payment_session_id,
        environment: activeEnv,
        amount: resolved.amount,
        currency: resolved.currency,
        productId: resolved.product.id,
        productName: resolved.product.name,
        productType: resolved.product.cardType,
        profileCategory: resolved.patientCategory,
        productPrice: resolved.amount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cashfree order creation error';
      const match = msg.match(/^(\d{3}):(.*)$/);
      if (match) {
        res.status(Number(match[1])).json({ error: match[2] });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/payments/cashfree/verify', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const caller = req.caller!;
      const { orderId, firestoreOrderId } = req.body as {
        orderId?: string;
        firestoreOrderId?: string;
      };
      const rawOrderId = String(orderId || '').trim();
      if (!/^[a-zA-Z0-9_\-]{3,50}$/.test(rawOrderId)) {
        res.status(400).json({ error: 'Valid Cashfree orderId is required' });
        return;
      }

      const creds = readServerCashfreeCreds();
      if (!creds.appId || !creds.secretKey) {
        res.status(400).json({ error: 'Cashfree gateway credentials are not configured on server.' });
        return;
      }

      const cfBase = getCashfreeBaseUrl(creds.environment);
      const cfHeaders = {
        'x-client-id': creds.appId,
        'x-client-secret': creds.secretKey,
        'x-api-version': CASHFREE_API_VERSION,
      };

      const orderResp = await fetch(`${cfBase}/orders/${encodeURIComponent(rawOrderId)}`, {
        method: 'GET',
        headers: cfHeaders,
      });
      const orderData = (await orderResp.json().catch(() => ({}))) as {
        order_id?: string;
        cf_order_id?: string | number;
        order_status?: string;
        message?: string;
      };
      if (!orderResp.ok) {
        res.status(502).json({
          verified: false,
          error: orderData.message || `Cashfree status lookup failed (${orderResp.status})`,
        });
        return;
      }

      const orderStatus = String(orderData.order_status || '').toUpperCase();
      let paymentId = '';
      if (orderStatus === 'PAID') {
        const payResp = await fetch(`${cfBase}/orders/${encodeURIComponent(rawOrderId)}/payments`, {
          method: 'GET',
          headers: cfHeaders,
        }).catch(() => null);
        if (payResp && payResp.ok) {
          const paymentsList = (await payResp.json().catch(() => [])) as Array<{
            cf_payment_id?: string | number;
            payment_status?: string;
            bank_reference?: string;
          }>;
          if (Array.isArray(paymentsList)) {
            const successPay =
              paymentsList.find((p) => String(p.payment_status || '').toUpperCase() === 'SUCCESS') ||
              paymentsList[0];
            if (successPay?.cf_payment_id) {
              paymentId = String(successPay.cf_payment_id);
            } else if (successPay?.bank_reference) {
              paymentId = String(successPay.bank_reference);
            }
          }
        }
        await recordServerVerifiedOrderGatewayProof({
          caller,
          firestoreOrderId,
          gatewayOrderId: orderData.order_id || rawOrderId,
          gatewayPaymentId: paymentId || rawOrderId,
        });
        await firestoreCreateAuditLog(caller, {
          action: 'CASHFREE_PAYMENT_VERIFIED',
          category: 'paymentManagement',
          resourceId: firestoreOrderId || rawOrderId,
          updatedValue: `paymentId:${paymentId || rawOrderId}`,
        });
      }

      res.json({
        verified: orderStatus === 'PAID',
        orderStatus,
        orderId: orderData.order_id || rawOrderId,
        cfOrderId: orderData.cf_order_id ? String(orderData.cf_order_id) : '',
        paymentId: paymentId || rawOrderId,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Cashfree verification failed' });
    }
  });

  const isExpiredTimestamp = (expiresAt?: unknown): boolean => {
    if (typeof expiresAt !== 'string' || !expiresAt.trim()) return false;
    const trimmed = expiresAt.trim();
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? Date.parse(`${trimmed}T23:59:59.999Z`)
      : Date.parse(trimmed);
    return !Number.isNaN(ms) && Date.now() >= ms;
  };

  function sanitizePublicProfileForVisitor(profile: Record<string, any>): Record<string, any> {
    const contacts = Array.isArray(profile.emergencyContacts)
      ? profile.emergencyContacts.slice(0, 5).map((contact: Record<string, any>) => ({
          name: String(contact?.name || '').slice(0, 120),
          relation: String(contact?.relation || '').slice(0, 60),
          phone: String(contact?.phone || '').slice(0, 30),
        }))
      : [];

    // Never spread the Firestore document into an unauthenticated response.
    // Keep this allowlist aligned with syncPublicProfileProjection in firestoreApi.ts.
    return {
      slug: String(profile.slug || ''),
      patientId: String(profile.patientId || ''),
      ownerId: String(profile.ownerId || ''),
      isActive: profile.isActive === true,
      revokedReason: String(profile.revokedReason || '').slice(0, 300),
      profileCategory: ['adult', 'kid', 'pet', 'helmet'].includes(profile.profileCategory)
        ? profile.profileCategory
        : 'adult',
      fullName: String(profile.fullName || '').slice(0, 120),
      cardSerial: String(profile.cardSerial || '').slice(0, 64),
      photoUrl: String(profile.photoUrl || ''),
      bloodGroup: String(profile.bloodGroup || '').slice(0, 16),
      allergies: String(profile.allergies || '').slice(0, 1000),
      conditions: String(profile.conditions || '').slice(0, 1000),
      medications: String(profile.medications || '').slice(0, 1000),
      emergencyInstructions: String(profile.emergencyInstructions || '').slice(0, 1000),
      emergencyContacts: contacts,
      petType: String(profile.petType || '').slice(0, 40),
      petBreed: String(profile.petBreed || '').slice(0, 80),
      petColor: String(profile.petColor || '').slice(0, 60),
      vaccinationDetails: String(profile.vaccinationDetails || '').slice(0, 500),
      helmetType: String(profile.helmetType || '').slice(0, 80),
      helmetBrand: String(profile.helmetBrand || '').slice(0, 80),
      helmetColor: String(profile.helmetColor || '').slice(0, 60),
      expiresAt: String(profile.expiresAt || '').slice(0, 40),
      updatedAt: profile.updatedAt,
    };
  }

  // Public Emergency Profile REST Lookup (for /p/:slug without auth)
  app.get('/api/public/patient/:slug', async (req, res) => {
    try {
      const slug = req.params.slug;
      if (!/^[a-zA-Z0-9_\-]+$/.test(slug)) {
        res.status(400).json({ error: 'Invalid profile slug' });
        return;
      }
      const profile = await firestoreGetDoc(`public_profiles/${slug}`).catch(() => null);
      if (!profile) {
        res.status(404).json({ error: 'Public medical profile not found' });
        return;
      }
      if (!profile.isActive || isExpiredTimestamp(profile.expiresAt)) {
        res.status(403).json({
          isActive: false,
          revokedReason: isExpiredTimestamp(profile.expiresAt)
            ? 'Your 3-day LIFORA trial plan has expired. Purchase or renew a plan to re-enable access.'
            : profile.revokedReason || 'Profile is disabled, expired, or card credential was revoked.',
        });
        return;
      }
      res.json(sanitizePublicProfileForVisitor(profile));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lookup error' });
    }
  });

  // Public Emergency Profile Shared Medical Vault & Identity Doc Read Signer (strict inline only)
  app.post('/api/public/vault/sign-read', async (req, res) => {
    try {
      pruneVaultReadTokens();
      const { slug, fileId, docType } = req.body as {
        slug?: string;
        fileId?: string;
        docType?: 'aadhaar' | 'pan';
      };
      if (!slug || !/^[a-zA-Z0-9_\-]+$/.test(slug) || !fileId || !/^[a-zA-Z0-9_\-]+$/.test(fileId)) {
        res.status(400).json({ error: 'Invalid slug or fileId' });
        return;
      }
      const profile = await firestoreGetDoc(`public_profiles/${slug}`).catch(() => null);
      if (!profile || profile.isActive !== true || isExpiredTimestamp(profile.expiresAt)) {
        res.status(403).json({ error: 'Public medical profile is inactive or expired' });
        return;
      }

      let resolvedName = 'medical-record';
      let resolvedMime = 'application/octet-stream';
      let resolvedDownloadUrl = '';

      if (docType === 'aadhaar' || docType === 'pan') {
        const docMeta = docType === 'aadhaar' ? profile.publicAadhaarDoc : profile.publicPanDoc;
        if (!docMeta || docMeta.fileId !== fileId) {
          res.status(403).json({ error: 'Requested identity document is not shared on this public profile' });
          return;
        }
        resolvedName = String(docMeta.fileName || `${docType}-card`);
        resolvedMime = String(docMeta.mimeType || 'application/octet-stream');
        resolvedDownloadUrl = String(docMeta.downloadUrl || '');
      } else {
        if (profile.publicVaultEnabled !== true || !Array.isArray(profile.publicVaultFiles)) {
          res.status(403).json({ error: 'Shared Medical Vault is not enabled on this public profile' });
          return;
        }
        const sharedFile = profile.publicVaultFiles.find((f: any) => f && f.id === fileId);
        if (!sharedFile) {
          res.status(403).json({ error: 'Requested file is not shared on this public profile' });
          return;
        }
        resolvedName = String(sharedFile.fileName || 'medical-record');
        resolvedMime = String(sharedFile.mimeType || 'application/octet-stream');
        resolvedDownloadUrl = String(sharedFile.downloadUrl || '');
      }

      const diskPath = safeVaultResolve(profile.ownerId, profile.patientId, fileId);
      let hydratedBuffer: Buffer | undefined;
      if (!fs.existsSync(diskPath)) {
        const restored =
          (await hydrateVaultFileFromFirestore(fileId, diskPath)) ||
          (await fetchFirebaseStorageBuffer(resolvedDownloadUrl));
        if (!restored) {
          res.status(404).json({
            error:
              'Document file is unavailable on the server. Please ask the profile owner to re-upload this document in their Medical Profile / Vault.',
          });
          return;
        }
        hydratedBuffer = restored;
      }
      const nonce = crypto.randomBytes(16).toString('hex');
      const expiresAt = Date.now() + 90_000;
      vaultReadTokens.set(nonce, {
        filePath: diskPath,
        buffer: hydratedBuffer,
        fileName: resolvedName,
        mimeType: resolvedMime,
        disposition: 'inline',
        expiresAt,
      });
      const token = signTokenPayload(nonce, expiresAt);
      res.json({
        url: `/api/vault/file?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(expiresAt).toISOString(),
        watermarked: true,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sign public vault read' });
    }
  });

  // Public Emergency Profile REST Lookup by Card Serial (for /nfc/:serial without auth)
  app.get('/api/public/serial/:serial', async (req, res) => {
    try {
      const serial = String(req.params.serial || '').trim();
      if (!/^[a-zA-Z0-9_\-]+$/.test(serial)) {
        res.status(400).json({ error: 'Invalid card serial format' });
        return;
      }
      const profile = await firestoreQueryActivePublicProfileBySerial(serial).catch(() => null);
      if (!profile || isExpiredTimestamp(profile.expiresAt)) {
        res.status(404).json({ error: 'Active public medical profile not found or trial expired for this card serial' });
        return;
      }
      res.json(sanitizePublicProfileForVisitor(profile));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Serial lookup error' });
    }
  });

  // Vite / Static Frontend Serving
  const isCompiledServerJs = path.basename(fileURLToPath(import.meta.url)) === 'server.js';
  const distPath = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distPath, 'index.html');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (isCompiledServerJs && fs.existsSync(distIndex));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (!fs.existsSync(distIndex)) {
      console.error('Missing dist/index.html in production mode. Run "npm run build" before starting the server.');
    }
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(distIndex)) {
        res.status(500).send('Application build missing. Run "npm run build" before starting the server.');
        return;
      }
      res.sendFile(distIndex);
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LIFORA server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LIFORA server:', err);
  process.exit(1);
});
