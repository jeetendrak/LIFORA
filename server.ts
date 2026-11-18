import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { importX509, jwtVerify } from 'jose';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';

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

  const firebaseClaim = (payload.firebase || {}) as { sign_in_second_factor?: string };
  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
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

  const assignment = await firestoreGetDoc(`role_assignments/${claims.uid}`, idToken).catch(() => null);
  const isStaleAssignment =
    assignment &&
    (claims.email.toLowerCase() === 'jeetendrakulkarniai@gmail.com' ||
      assignment.reason === 'Bootstrap Super Admin initialization');
  const role: UserRole =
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

  return {
    ...claims,
    role,
    status: assignment?.status || 'active',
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

async function buildServerCardFrontSvg(
  patient: Record<string, any>,
  footer: Record<string, any>,
  template: Record<string, any>,
  publicUrl: string
): Promise<string> {
  const accent =
    template?.accentColor && template.accentColor !== '#0EA5E9' ? template.accentColor : '#354BFF';
  const secondary =
    template?.secondaryColor && template.secondaryColor !== '#10B981' ? template.secondaryColor : '#11126B';
  const qrRaw = await QRCode.toString(publicUrl, {
    type: 'svg',
    margin: 1,
    width: 246,
    color: { dark: '#11126B', light: '#FFFFFF' },
    errorCorrectionLevel: 'H',
  });
  const qrInner = qrRaw.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const viewMatch = qrRaw.match(/viewBox="0 0 (\d+) (\d+)"/);
  const qrSize = viewMatch ? Number(viewMatch[1]) : 33;
  const scale = 246 / qrSize;

  const footerItems: string[] = [];
  if (footer?.footerVisible !== false) {
    if (footer?.websiteVisible !== false && footer?.websiteUrl) footerItems.push(escapeXml(footer.websiteUrl));
    if (footer?.contactVisible !== false && footer?.contactNumber) footerItems.push(escapeXml(footer.contactNumber));
  }
  const promo =
    footer?.footerVisible !== false && footer?.promoMessage
      ? escapeXml(footer.promoMessage)
      : 'SCAN QR CODE OR TAP ON PHONE / NFC READER FOR PATIENT RECORD';
  const fullName = String(patient.fullName || 'Patient Name');
  const nameSize = fullName.length > 26 ? 25 : 31;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="1011" height="638">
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
  </defs>
  <g clip-path="url(#srvCardClip)">
    <rect width="1011" height="638" fill="url(#srvBg)" />
    <polygon points="485,0 515,0 450,144 420,144" fill="url(#srvCyanViolet)" />
    <polygon points="515,0 1011,0 1011,144 450,144" fill="url(#srvHeader)" />
    <text x="955" y="66" text-anchor="end" fill="#FFFFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="27" font-weight="800" letter-spacing="1.5">EMERGENCY HEALTH ID</text>
    <text x="955" y="98" text-anchor="end" fill="#56DFFF" font-family="JetBrains Mono, monospace" font-size="13" font-weight="700" letter-spacing="1.8">ENCRYPTED NFC · QR CREDENTIAL</text>
    <g transform="translate(54, 34)">
      <path d="M20 8 a6 6 0 0 1 6 -6 h12 a6 6 0 0 1 6 6 v12 h12 a6 6 0 0 1 6 6 v12 a6 6 0 0 1 -6 6 h-12 v12 a6 6 0 0 1 -6 6 h-12 a6 6 0 0 1 -6 -6 v-12 h-12 a6 6 0 0 1 -6 -6 v-12 a6 6 0 0 1 6 -6 h12 z" fill="url(#srvHeader)" />
      <path d="M8 32 h12 l4 -11 l6 22 l5 -16 l3 5 h14" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
      <text x="80" y="45" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="42" font-weight="800" letter-spacing="1"><tspan fill="#11126B">LIF</tspan><tspan fill="url(#srvCyanViolet)">O</tspan><tspan fill="#11126B">RA</tspan></text>
      <text x="242" y="22" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="11" font-weight="700">TM</text>
      <text x="80" y="70" fill="#3E56DF" font-family="DM Sans, Arial, sans-serif" font-size="13" font-weight="600">Tap to Access Medical Information</text>
    </g>
    <text x="56" y="188" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1.6">CARDHOLDER</text>
    <text x="56" y="232" fill="#050505" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${nameSize}" font-weight="800">${escapeXml(fullName.slice(0, 32))}</text>
    <rect x="56" y="254" width="166" height="38" rx="8" fill="#FEF2F2" stroke="#FCA5A5" stroke-width="1.5" />
    <text x="139" y="279" text-anchor="middle" fill="#B91C1C" font-family="JetBrains Mono, monospace" font-size="15.5" font-weight="700">BLOOD: ${escapeXml(patient.bloodGroup || 'O+')}</text>
    <rect x="0" y="328" width="582" height="4" fill="url(#srvCyanViolet)" />
    <polygon points="0,332 574,332 604,362 574,392 0,392" fill="url(#srvHeader)" />
    <text x="56" y="369" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="1">LIFORA ID: ${escapeXml(patient.cardSerial)}</text>
    <text x="56" y="454" fill="#050505" font-family="DM Sans, Arial, sans-serif" font-size="15" font-weight="700">${promo.slice(0, 52)}</text>
    <text x="56" y="482" fill="#2826A2" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600">NFC TAP + QR · ${escapeXml(patient.publicSlug)}</text>
    <rect x="646" y="178" width="308" height="316" rx="22" fill="#FFFFFF" stroke="#9CAAF6" stroke-width="2" />
    <g transform="translate(677, 194) scale(${scale.toFixed(4)})">${qrInner}</g>
    <text x="800" y="476" text-anchor="middle" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="11.5" font-weight="700" letter-spacing="1.4">SCAN QR FOR MEDICAL RECORD</text>
    <rect x="0" y="574" width="1011" height="64" fill="#11126B" />
    <rect x="0" y="574" width="1011" height="4" fill="url(#srvCyanViolet)" />
    <text x="56" y="612" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="14">${footerItems.length > 0 ? footerItems.join('   ·   ') : 'https://lifora.health'}</text>
    <text x="955" y="612" text-anchor="end" fill="#56DFFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">EMERGENCY MEDICAL PASS</text>
    <rect x="1" y="1" width="1009" height="636" rx="34" fill="none" stroke="#9CAAF6" stroke-width="2" />
  </g>
</svg>`;
}

async function buildServerCardBackSvg(
  patient: Record<string, any>,
  footer: Record<string, any>
): Promise<string> {
  const contact = Array.isArray(patient.emergencyContacts) ? patient.emergencyContacts[0] : null;
  const footerItems: string[] = [];
  if (footer?.footerVisible !== false) {
    if (footer?.websiteVisible !== false && footer?.websiteUrl) footerItems.push(escapeXml(footer.websiteUrl));
    if (footer?.contactVisible !== false && footer?.contactNumber) footerItems.push(escapeXml(footer.contactNumber));
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1011 638" width="1011" height="638">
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
    <text x="56" y="150" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">PATIENT</text>
    <text x="56" y="180" fill="#050505" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="25" font-weight="700">${escapeXml(patient.fullName)}</text>
    <text x="640" y="150" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">BLOOD GROUP</text>
    <text x="640" y="182" fill="#DC2626" font-family="JetBrains Mono, monospace" font-size="28" font-weight="700">${escapeXml(patient.bloodGroup)}</text>
    <line x1="56" y1="212" x2="955" y2="212" stroke="#9CAAF6" stroke-width="1.5" />
    <text x="56" y="252" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">CRITICAL ALLERGIES</text>
    <text x="56" y="282" fill="#050505" font-family="DM Sans, Arial, sans-serif" font-size="18" font-weight="600">${escapeXml(patient.allergies || 'None reported')}</text>
    <text x="56" y="335" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">CONDITIONS &amp; MEDICATIONS</text>
    <text x="56" y="365" fill="#050505" font-family="DM Sans, Arial, sans-serif" font-size="17">${escapeXml([patient.conditions, patient.medications].filter(Boolean).join(' · ') || 'None')}</text>
    <line x1="56" y1="398" x2="955" y2="398" stroke="#9CAAF6" stroke-width="1.5" />
    <text x="56" y="438" fill="#2826A2" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">EMERGENCY CONTACT</text>
    <text x="56" y="468" fill="#050505" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="20" font-weight="700">${contact ? escapeXml(`${contact.name} (${contact.relation}) — ${contact.phone}`) : 'Not specified'}</text>
    <rect x="0" y="578" width="1011" height="60" fill="#EEF2FF" />
    <text x="56" y="614" fill="#11126B" font-family="JetBrains Mono, monospace" font-size="13" font-weight="600">${footerItems.length > 0 ? footerItems.join('   ·   ') : 'https://lifora.health'}</text>
    <text x="955" y="614" text-anchor="end" fill="#354BFF" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="13" font-weight="700">TAP OR SCAN FOR LIVE UPDATES</text>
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

interface VaultReadPayload {
  filePath: string;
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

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
        const footer = footerSetting?.payload || {};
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
          content = await buildServerCardBackSvg(patient, footer);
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
      const { fileId, patientId, fileName, mimeType, base64Data } = req.body as {
        fileId?: string;
        patientId?: string;
        fileName?: string;
        mimeType?: string;
        base64Data?: string;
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
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, buf);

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
      const { fileId, disposition } = req.body as {
        fileId?: string;
        disposition?: 'inline' | 'attachment';
      };
      if (!fileId || !/^[a-zA-Z0-9_\-]+$/.test(fileId)) {
        res.status(400).json({ error: 'Invalid fileId' });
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
      if (!fs.existsSync(diskPath)) {
        res.status(404).json({ error: 'Medical file binary not found in server vault' });
        return;
      }

      const nonce = crypto.randomBytes(16).toString('hex');
      const expiresAt = Date.now() + 120_000;
      vaultReadTokens.set(nonce, {
        filePath: diskPath,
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
    if (!meta || !fs.existsSync(meta.filePath)) {
      res.status(404).json({ error: 'Medical file token expired or file missing' });
      return;
    }
    const safeName = meta.fileName.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader('Content-Disposition', `${meta.disposition}; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(meta.filePath).pipe(res);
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
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete vault file' });
    }
  });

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
      if (!profile.isActive) {
        res.status(403).json({
          isActive: false,
          revokedReason: profile.revokedReason || 'Profile is deactivated or card credential was revoked.',
        });
        return;
      }
      res.json(profile);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lookup error' });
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
      if (!profile) {
        res.status(404).json({ error: 'Active public medical profile not found for this card serial' });
        return;
      }
      res.json(profile);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Serial lookup error' });
    }
  });

  // Vite / Static Frontend Serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LIFORA server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LIFORA server:', err);
  process.exit(1);
});
