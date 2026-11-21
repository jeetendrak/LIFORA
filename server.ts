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
  crypto.createHash('sha256').update(`${PROJECT_ID}:${DATABASE_ID}:lifora-rbac`).digest('hex');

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

function buildServerTapOrScanBadgeSvg(
  centerX: number,
  y: number,
  showNfcIcon: boolean,
  showTapOrScanText: boolean
): string {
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
    const w = 224;
    const x = centerX - w / 2;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="40" rx="20" fill="#FFFFFF" stroke="url(#srvCyanViolet)" stroke-width="2.4" />
        ${nfcWaveSvg(x + 24, y + 9)}
        <text x="${x + 56}" y="${y + 26}" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16" font-weight="800" letter-spacing="0.8">TAP OR SCAN</text>
      </g>
    `;
  }
  if (showNfcIcon) {
    const w = 78;
    const x = centerX - w / 2;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="40" rx="20" fill="#FFFFFF" stroke="url(#srvCyanViolet)" stroke-width="2.4" />
        ${nfcWaveSvg(centerX - 11, y + 9)}
      </g>
    `;
  }
  const w = 182;
  const x = centerX - w / 2;
  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="40" rx="20" fill="#FFFFFF" stroke="url(#srvCyanViolet)" stroke-width="2.4" />
      <text x="${centerX}" y="${y + 26}" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16" font-weight="800" letter-spacing="0.8">TAP OR SCAN</text>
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
  const isSignatureTemplate =
    template?.backgroundStyle !== 'clean_pearl' || patient.templateId === 'tpl_lifora_signature';
  const customFrontUrl = String(template?.frontImageUrl || '').trim();
  const showNfcIcon = footer?.showNfcIcon !== false;
  const showTapOrScanText = footer?.showTapOrScanText !== false;

  const qrRenderSize = isSignatureTemplate ? 210 : 230;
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
  const fullName = String(patient.fullName || 'Patient Name');
  const hasPhoto = Boolean(patient.photoUrl && String(patient.photoUrl).trim().length > 0);
  const contacts = Array.isArray(patient.emergencyContacts) ? patient.emergencyContacts : [];
  const primaryContact = contacts.find((c: any) => c?.phone?.trim() || c?.name?.trim());
  const emergencyPhone = String(primaryContact?.phone || '').trim() || 'Not Added';
  const rawRel = String(primaryContact?.relation || '').trim();
  const cleanRel = rawRel && rawRel !== 'Emergency Contact' ? rawRel : '';
  const emergencyLabel = primaryContact?.name?.trim()
    ? `${primaryContact.name.trim()}${cleanRel ? ` (${cleanRel})` : ''}`
    : 'Primary Emergency Contact';

  if (isSignatureTemplate) {
    const sigNameSize = fullName.length > 22 ? 24 : fullName.length > 16 ? 28 : 34;
    const emergencyPhoneSize = emergencyPhone.length > 16 ? 21 : 26;
    const allergyDisplay = String(patient.allergies || 'None reported').trim().slice(0, 24);
    const sigWebsite =
      footer?.websiteVisible !== false && footer?.websiteUrl
        ? escapeXml(String(footer.websiteUrl).replace(/^https?:\/\//, ''))
        : '';
    const sigPhone =
      footer?.contactVisible === true && footer?.contactNumber ? escapeXml(String(footer.contactNumber)) : '';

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
    <clipPath id="srvCircleClip"><circle cx="158" cy="272" r="85" /></clipPath>
  </defs>
  <g clip-path="url(#srvCardClip)">
    <rect width="1011" height="638" fill="url(#srvSigBg)" />
    ${customFrontUrl ? `
    <image href="${escapeXml(customFrontUrl)}" xlink:href="${escapeXml(customFrontUrl)}" x="0" y="0" width="1011" height="638" preserveAspectRatio="xMidYMid slice" />
    <rect x="28" y="138" width="955" height="414" rx="24" fill="#FFFFFF" opacity="0.72" />
    ` : `
    <polygon points="552,0 606,0 526,136 472,136" fill="url(#srvCyanViolet)" opacity="0.88" />
    <polygon points="606,0 1011,0 1011,136 526,136" fill="url(#srvSigNavy)" />
    <g transform="translate(642, 34)">
      <path d="M24 2 L44 10 V27 C44 41 35 51 24 56 C13 51 4 41 4 27 V10 Z" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linejoin="round" />
      <path d="M21 16 h6 v9 h9 v6 h-9 v9 h-6 v-9 h-9 v-6 h9 z" fill="#FFFFFF" />
    </g>
    <text x="704" y="61" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="25" font-weight="800" letter-spacing="1.2">EMERGENCY</text>
    <text x="704" y="95" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="27" font-weight="800" letter-spacing="1.4">HEALTH ID</text>
    `}
    <g transform="translate(42, 22)">
      <path d="M22 10 a6 6 0 0 1 6 -6 h14 a6 6 0 0 1 6 6 v14 h14 a6 6 0 0 1 6 6 v14 a6 6 0 0 1 -6 6 h-14 v14 a6 6 0 0 1 -6 6 h-14 a6 6 0 0 1 -6 -6 v-14 h-14 a6 6 0 0 1 -6 -6 v-14 a6 6 0 0 1 6 -6 h14 z" fill="url(#srvSigNavy)" />
      <path d="M8 37 h14 l5 -13 l6 26 l6 -18 l4 5 h17" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M58 10 a16 16 0 0 1 16 16" stroke="#354BFF" stroke-width="3.4" fill="none" stroke-linecap="round" />
      <path d="M58 2 a24 24 0 0 1 24 24" stroke="#56DFFF" stroke-width="3" fill="none" stroke-linecap="round" />
      <text x="84" y="48" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="44" font-weight="800" letter-spacing="1.2"><tspan fill="#0C1B4D">LIF</tspan><tspan fill="url(#srvCyanViolet)">O</tspan><tspan fill="#0C1B4D">RA</tspan></text>
      <text x="258" y="23" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="800">TM</text>
      <text x="84" y="79" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18" font-weight="800">Tap or Scan to Access Medical Information</text>
    </g>
    <circle cx="158" cy="272" r="91" fill="#FFFFFF" stroke="url(#srvSigRing)" stroke-width="6" />
    <circle cx="158" cy="272" r="85" fill="${hasPhoto ? '#FFFFFF' : '#F1F5FF'}" />
    ${hasPhoto ? `
    <image href="${escapeXml(patient.photoUrl || '')}" xlink:href="${escapeXml(patient.photoUrl || '')}" x="73" y="187" width="170" height="170" preserveAspectRatio="xMidYMid meet" clip-path="url(#srvCircleClip)" />
    ` : `
    <text x="158" y="286" text-anchor="middle" fill="#11126B" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="46" font-weight="800">${escapeXml(getInitials(fullName))}</text>
    `}
    <text x="274" y="218" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${sigNameSize}" font-weight="800">${escapeXml(fullName.slice(0, 26))}</text>
    <rect x="274" y="230" width="275" height="3.5" rx="1.75" fill="url(#srvSigLine)" />
    <g transform="translate(274, 250)">
      <path d="M12 2 C12 2 3 13 3 19 a9 9 0 0 0 18 0 C21 13 12 2 12 2 Z" fill="none" stroke="#DC2626" stroke-width="2.4" />
      <text x="32" y="22" fill="#0F172A" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18" font-weight="700">Blood Group:</text>
      <rect x="156" y="1" width="64" height="29" rx="14" fill="#EDE9FE" />
      <text x="188" y="21" text-anchor="middle" fill="#354BFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18" font-weight="800">${escapeXml(patient.bloodGroup || 'O+')}</text>
    </g>
    <g transform="translate(274, 298)">
      <circle cx="12" cy="14" r="10" fill="none" stroke="#DC2626" stroke-width="2.2" />
      <line x1="5" y1="7" x2="19" y2="21" stroke="#DC2626" stroke-width="2.2" />
      <text x="32" y="20" fill="#0F172A" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="18" font-weight="700">Allergy:</text>
      <rect x="108" y="0" width="${Math.min(244, Math.max(118, allergyDisplay.length * 10.5 + 32))}" height="29" rx="14" fill="#FFE4E6" />
      <text x="122" y="20" fill="#DC2626" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16" font-weight="800">${escapeXml(allergyDisplay)}</text>
    </g>
    <text x="274" y="356" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="12.5" font-weight="700">ID: ${escapeXml(patient.cardSerial || 'LFR-2026-000001')}${patient.organDonor ? '  ·  ORGAN DONOR' : ''}</text>
    <rect x="48" y="394" width="574" height="68" rx="34" fill="url(#srvSigBar)" />
    <text x="122" y="423" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13.5" font-weight="800" letter-spacing="0.8">EMERGENCY</text>
    <text x="122" y="443" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13.5" font-weight="800" letter-spacing="0.8">CONTACT</text>
    <line x1="238" y1="410" x2="238" y2="446" stroke="#FFFFFF" stroke-width="2" opacity="0.65" />
    <text x="256" y="432" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${emergencyPhoneSize}" font-weight="800">${escapeXml(emergencyPhone)}</text>
    <text x="256" y="451" fill="#E0E7FF" font-family="DM Sans, Arial, sans-serif" font-size="11.5" font-weight="600">${escapeXml(emergencyLabel.slice(0, 42))}</text>
    <line x1="650" y1="176" x2="650" y2="494" stroke="#CBD5E1" stroke-width="1.6" />
    <rect x="695" y="176" width="210" height="210" rx="14" fill="#FFFFFF" />
    <g transform="translate(695, 176) scale(${scale.toFixed(4)})">${qrInner}</g>
    <path d="M684 218 v-32 a22 22 0 0 1 22 -22 h32" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
    <path d="M862 164 h32 a22 22 0 0 1 22 22 v32" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />
    <path d="M684 352 v32 a22 22 0 0 0 22 22 h32" stroke="#2563EB" stroke-width="6" fill="none" stroke-linecap="round" />
    <path d="M862 406 h32 a22 22 0 0 0 22 -22 v-32" stroke="#8B3FF2" stroke-width="6" fill="none" stroke-linecap="round" />
    <text x="800" y="426" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="14" font-weight="800" letter-spacing="0.5">SCAN FOR</text>
    <text x="800" y="445" text-anchor="middle" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="14" font-weight="800" letter-spacing="0.5">MEDICAL INFORMATION</text>
    ${buildServerTapOrScanBadgeSvg(800, 458, showNfcIcon, showTapOrScanText)}
    ${footer?.footerVisible !== false ? `
    <rect x="0" y="572" width="1011" height="66" fill="#0C236B" />
    <text x="74" y="611" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">Need a LIFORA Card? Get yours at: <tspan fill="#56DFFF" font-weight="800">${sigWebsite || 'lifora-care.in'}</tspan>${sigPhone ? `   |   ☎ ${sigPhone}` : ''}</text>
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
  const isSignatureTemplate =
    template?.backgroundStyle !== 'clean_pearl' || patient.templateId === 'tpl_lifora_signature';
  const customBackUrl = String(template?.backImageUrl || '').trim();
  const dobLine = buildServerBackDobLine(patient);

  if (isSignatureTemplate) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="85.60mm" height="53.98mm">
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
    <clipPath id="srvBackClip"><rect x="0" y="0" width="1011" height="638" rx="34" /></clipPath>
  </defs>
  <g clip-path="url(#srvBackClip)">
    <rect width="1011" height="638" fill="url(#srvSigBackBg)" />
    ${customBackUrl ? `
    <image href="${escapeXml(customBackUrl)}" xlink:href="${escapeXml(customBackUrl)}" x="0" y="0" width="1011" height="638" preserveAspectRatio="xMidYMid slice" />
    ` : ''}
    <rect x="0" y="0" width="1011" height="92" fill="${escapeXml(secondary)}" opacity="${customBackUrl ? '0.88' : '1'}" />
    <rect x="0" y="88" width="1011" height="5" fill="url(#srvBackStripe)" />
    <text x="56" y="55" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="24" font-weight="800">LIFORA™ SIGNATURE MEDICAL SUMMARY</text>
    <text x="955" y="55" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${escapeXml(patient.cardSerial)}</text>
    <rect x="48" y="114" width="915" height="96" rx="16" fill="#FFFFFF" stroke="#BFDBFE" stroke-width="1.5" />
    <text x="72" y="144" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="800">CARDHOLDER FULL NAME</text>
    <text x="72" y="182" fill="#0C1B4D" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="26" font-weight="800">${escapeXml(patient.fullName)}</text>
    <text x="640" y="144" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="800">BLOOD GROUP</text>
    <text x="640" y="182" fill="#354BFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="24" font-weight="800">${escapeXml(patient.bloodGroup)}</text>
    <rect x="48" y="226" width="445" height="122" rx="16" fill="#FFFFFF" stroke="#FECACA" stroke-width="1.5" />
    <text x="72" y="254" fill="#DC2626" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="800">CRITICAL ALLERGIES</text>
    <text x="72" y="286" fill="#0F172A" font-family="DM Sans, Arial, sans-serif" font-size="18" font-weight="700">${escapeXml(String(patient.allergies || 'None reported').slice(0, 36))}</text>
    <text x="72" y="324" fill="#475569" font-family="DM Sans, Arial, sans-serif" font-size="13.5" font-weight="600">${escapeXml(dobLine)}</text>
    <rect x="512" y="226" width="451" height="122" rx="16" fill="#FFFFFF" stroke="#BFDBFE" stroke-width="1.5" />
    <text x="536" y="254" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="800">CONDITIONS &amp; MEDICATIONS</text>
    <text x="536" y="286" fill="#0F172A" font-family="DM Sans, Arial, sans-serif" font-size="16" font-weight="700">${escapeXml(String(patient.conditions || 'No chronic conditions').slice(0, 38))}</text>
    <text x="536" y="320" fill="#334155" font-family="DM Sans, Arial, sans-serif" font-size="14.5" font-weight="600">Meds: ${escapeXml(String(patient.medications || 'None listed').slice(0, 38))}</text>
    <rect x="48" y="366" width="915" height="74" rx="22" fill="#0C236B" />
    <text x="74" y="394" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="800">PRIMARY EMERGENCY CONTACT</text>
    <text x="74" y="423" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="21" font-weight="800">${contact ? escapeXml(`${contact.name}${contact.relation?.trim() && contact.relation.trim() !== 'Emergency Contact' ? ` (${contact.relation.trim()})` : ''} — ${contact.phone}`) : 'Not specified'}</text>
    <rect x="0" y="572" width="1011" height="66" fill="#0C236B" />
    <text x="56" y="611" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="13.5" font-weight="600">${footerItems.length > 0 ? footerItems.join('   ·   ') : 'https://lifora-care.in'}</text>
    <text x="955" y="611" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12.5" font-weight="800">TAP OR SCAN TO KNOW PATIENT MEDICAL DETAILS</text>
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
          caller.permissions.patientManagement === true;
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
          const restored = await hydrateVaultFileFromFirestore(fileId, diskPath, caller.idToken);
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
        caller.permissions.patientManagement === true;
      if (!isAuthorized) {
        res.status(403).json({ error: 'Forbidden: Access denied for this medical record' });
        return;
      }

      const diskPath = safeVaultResolve(fileDoc.ownerId, fileDoc.patientId, fileId);
      let hydratedBuffer: Buffer | undefined;
      if (!fs.existsSync(diskPath)) {
        const restored = await hydrateVaultFileFromFirestore(fileId, diskPath, caller.idToken);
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
    res.setHeader('Cache-Control', 'no-store');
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

  app.post('/api/payments/razorpay/create-order', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { amount, currency, receipt, notes, fallbackKeyId } = req.body as {
        amount?: number;
        currency?: string;
        receipt?: string;
        notes?: Record<string, string>;
        fallbackKeyId?: string;
      };
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({ error: 'Valid positive payment amount is required' });
        return;
      }
      const creds = readServerRazorpayCreds();
      const activeKeyId = creds.keyId || String(fallbackKeyId || '').trim();
      if (!activeKeyId) {
        res.status(400).json({ error: 'Razorpay Key ID is not configured by the administrator.' });
        return;
      }
      if (!creds.keySecret) {
        // Key ID configured without server Key Secret -> allow client-only Razorpay Checkout mode
        res.json({
          mode: 'client_only',
          keyId: activeKeyId,
          orderId: null,
          amountPaise: Math.round(amount * 100),
          currency: (currency || 'INR').toUpperCase(),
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
          amount: Math.round(amount * 100),
          currency: (currency || 'INR').toUpperCase(),
          receipt: (receipt || `lifora_${Date.now()}`).slice(0, 40),
          notes: notes || {},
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
        amountPaise: rzpBody.amount || Math.round(amount * 100),
        currency: rzpBody.currency || (currency || 'INR').toUpperCase(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Razorpay order error' });
    }
  });

  app.post('/api/payments/razorpay/verify', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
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
        amount,
        currency,
        patientId,
        productName,
        customerName,
        customerEmail,
        customerPhone,
        fallbackAppId,
        fallbackEnvironment,
      } = req.body as {
        orderId?: string;
        amount?: number;
        currency?: string;
        patientId?: string;
        productName?: string;
        customerName?: string;
        customerEmail?: string;
        customerPhone?: string;
        fallbackAppId?: string;
        fallbackEnvironment?: string;
      };

      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        res.status(400).json({ error: 'Valid positive payment amount is required' });
        return;
      }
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
          order_amount: Number(amount.toFixed(2)),
          order_currency: String(currency || 'INR').toUpperCase().slice(0, 5),
          customer_details: {
            customer_id: caller.uid.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 50) || 'lifora_user',
            customer_email: String(customerEmail || caller.email || 'patient@lifora-care.in').slice(0, 120),
            customer_phone: cleanPhone,
            customer_name: String(customerName || 'LIFORA Customer').slice(0, 80),
          },
          order_meta: {
            return_url: `${safeReturnOrigin}/dashboard?cashfree_order_id={order_id}`,
          },
          order_note: `${String(productName || 'LIFORA Health ID').slice(0, 120)} (${String(patientId || '').slice(0, 50)})`,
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
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Cashfree order creation error' });
    }
  });

  app.post('/api/payments/cashfree/verify', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { orderId } = req.body as { orderId?: string };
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
      res.json(profile);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lookup error' });
    }
  });

  // Public Emergency Profile Shared Medical Vault & Identity Doc Read Signer
  app.post('/api/public/vault/sign-read', async (req, res) => {
    try {
      pruneVaultReadTokens();
      const { slug, fileId, docType, disposition } = req.body as {
        slug?: string;
        fileId?: string;
        docType?: 'aadhaar' | 'pan';
        disposition?: 'inline' | 'attachment';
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

      if (docType === 'aadhaar' || docType === 'pan') {
        const docMeta = docType === 'aadhaar' ? profile.publicAadhaarDoc : profile.publicPanDoc;
        if (!docMeta || docMeta.fileId !== fileId) {
          res.status(403).json({ error: 'Requested identity document is not shared on this public profile' });
          return;
        }
        resolvedName = String(docMeta.fileName || `${docType}-card`);
        resolvedMime = String(docMeta.mimeType || 'application/octet-stream');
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
      }

      const diskPath = safeVaultResolve(profile.ownerId, profile.patientId, fileId);
      let hydratedBuffer: Buffer | undefined;
      if (!fs.existsSync(diskPath)) {
        const restored = await hydrateVaultFileFromFirestore(fileId, diskPath);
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
      const expiresAt = Date.now() + 120_000;
      vaultReadTokens.set(nonce, {
        filePath: diskPath,
        buffer: hydratedBuffer,
        fileName: resolvedName,
        mimeType: resolvedMime,
        disposition: disposition === 'attachment' ? 'attachment' : 'inline',
        expiresAt,
      });
      const token = signTokenPayload(nonce, expiresAt);
      res.json({
        url: `/api/vault/file?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(expiresAt).toISOString(),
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
      res.json(profile);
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
