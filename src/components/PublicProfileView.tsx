import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Download,
  Droplets,
  Eye,
  FileText,
  FolderOpen,
  Globe,
  HeartPulse,
  MapPin,
  Phone,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  X,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  fetchPatientForAdminPublicView,
  fetchPublicProfileBySerial,
  maskAadhaarNumber,
  maskPanNumber,
  upsertPatientProfile,
  type AdminPublicViewResult,
} from '../lib/firestoreApi';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  getProfileCategoryLabel,
  parseExpiryMs,
  type PublicIdentityDocSummary,
  type PublicProfileDoc,
  type PublicVaultFileSummary,
  type SupportedLanguage,
} from '../types/lifora';

interface PublicProfileViewProps {
  slug?: string;
  serial?: string;
  onNavigate: (path: string) => void;
}

function formatDobDdmmyyyy(raw?: string): string {
  const s = String(raw || '').trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  return s;
}

function stripRawUrlsFromPublicProfile(docData: PublicProfileDoc): PublicProfileDoc {
  return {
    ...docData,
    publicAadhaarDoc: docData.publicAadhaarDoc
      ? {
          fileId: docData.publicAadhaarDoc.fileId,
          fileName: docData.publicAadhaarDoc.fileName,
          mimeType: docData.publicAadhaarDoc.mimeType,
          storageBackend: docData.publicAadhaarDoc.storageBackend,
        }
      : docData.publicAadhaarDoc,
    publicPanDoc: docData.publicPanDoc
      ? {
          fileId: docData.publicPanDoc.fileId,
          fileName: docData.publicPanDoc.fileName,
          mimeType: docData.publicPanDoc.mimeType,
          storageBackend: docData.publicPanDoc.storageBackend,
        }
      : docData.publicPanDoc,
    publicVaultFiles: Array.isArray(docData.publicVaultFiles)
      ? docData.publicVaultFiles.map((f) => ({
          id: f.id,
          folderId: f.folderId,
          fileName: f.fileName,
          mimeType: f.mimeType,
          category: f.category,
          recordDate: f.recordDate,
          storageBackend: f.storageBackend,
        }))
      : docData.publicVaultFiles,
  };
}

function WatermarkedDocCanvas({
  src,
  alt,
  className = '',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!active || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const w = Math.max(400, img.naturalWidth || 800);
      const h = Math.max(300, img.naturalHeight || 600);
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      ctx.save();
      const fontSize = Math.max(18, Math.round(w / 24));
      ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.translate(w / 2, h / 2);
      ctx.rotate((-28 * Math.PI) / 180);

      const stepX = Math.max(260, fontSize * 12);
      const stepY = Math.max(110, fontSize * 4.5);
      for (let y = -h; y <= h; y += stepY) {
        for (let x = -w; x <= w; x += stepX) {
          ctx.fillStyle = 'rgba(17, 18, 107, 0.22)';
          ctx.fillText('FOR MEDICAL USE ONLY', x, y);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.lineWidth = 1;
          ctx.strokeText('FOR MEDICAL USE ONLY', x, y);
        }
      }
      ctx.restore();
    };
    img.onerror = () => {
      if (active) setFailed(true);
    };
    img.src = src;
    return () => {
      active = false;
    };
  }, [src]);

  if (failed) {
    return (
      <div className={`relative overflow-hidden select-none ${className}`} onContextMenu={(e) => e.preventDefault()}>
        <img
          src={src}
          alt={alt}
          draggable={false}
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 grid grid-cols-2 gap-4 items-center justify-items-center opacity-35 -rotate-12"
        >
          {Array.from({ length: 6 }).map((_, i) => (
            <span key={i} className="text-xs font-extrabold tracking-widest text-[#11126B] whitespace-nowrap">
              FOR MEDICAL USE ONLY
            </span>
          ))}
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-label={alt}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`select-none ${className}`}
    />
  );
}

export function PublicProfileView({ slug, serial, onNavigate }: PublicProfileViewProps) {
  const {
    firebaseUser,
    role,
    loading: authLoading,
    isAdmin,
    isSuperAdmin,
    hasPermission,
    getIdToken,
  } = useAuth();
  const { branding, cardFooter, t, language, setLanguage } = useSettings();
  const canAdminFullView =
    isSuperAdmin ||
    (isAdmin && (hasPermission('publicProfileManagement') || hasPermission('patientManagement')));
  const isRestrictedAdminViewer = isAdmin && !canAdminFullView;

  const backTarget = firebaseUser
    ? role === 'super_admin'
      ? '/super-admin'
      : role === 'admin'
        ? '/admin'
        : '/dashboard'
    : '/';
  const [profile, setProfile] = useState<PublicProfileDoc | null>(null);
  const [adminViewMeta, setAdminViewMeta] = useState<AdminPublicViewResult | null>(null);
  const [togglingPublicAccess, setTogglingPublicAccess] = useState(false);
  const [loading, setLoading] = useState(Boolean(slug || serial));
  const [error, setError] = useState<string | null>(null);
  const [lookupValue, setLookupValue] = useState(slug || serial || '');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [publicIdentityUrls, setPublicIdentityUrls] = useState<{
    aadhaar?: string;
    pan?: string;
  }>({});
  const [busyIdentityDoc, setBusyIdentityDoc] = useState<'aadhaar' | 'pan' | null>(null);
  const [identityDocError, setIdentityDocError] = useState<string | null>(null);
  const [protectedDocPreview, setProtectedDocPreview] = useState<{
    title: string;
    mimeType: string;
    url: string;
  } | null>(null);

  useEffect(() => {
    if (!protectedDocPreview || canAdminFullView) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.key === 'PrintScreen') {
        e.preventDefault();
        navigator.clipboard?.writeText('').catch(() => null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ['s', 'p', 'c', 'u', 'x', 'a'].includes(k)) {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [protectedDocPreview, canAdminFullView]);

  const formatUnavailableDocError = (raw?: string) => {
    const msg = String(raw || '').trim();
    if (!msg || /not found in server vault|binary not found/i.test(msg)) {
      return 'Document file is unavailable on the server. Please ask the profile owner to re-upload this document in their Medical Profile / Vault.';
    }
    return msg;
  };

  const resolvePublicIdentityUrl = async (
    docMeta: PublicIdentityDocSummary,
    docType: 'aadhaar' | 'pan',
    disposition: 'inline' | 'attachment'
  ): Promise<string> => {
    if (canAdminFullView && profile?.patientId) {
      if (
        docMeta.downloadUrl &&
        (docMeta.storageBackend === 'firebase_storage' || /^https?:\/\//i.test(docMeta.downloadUrl))
      ) {
        return docMeta.downloadUrl;
      }
      const token = await getIdToken();
      if (token) {
        const resp = await fetch('/api/vault/sign-read', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            patientId: profile.patientId,
            fileId: docMeta.fileId,
            docType,
            disposition,
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!resp.ok || !data.url) {
          throw new Error(formatUnavailableDocError(data.error));
        }
        return data.url;
      }
    }
    if (!profile?.slug) {
      throw new Error('Public profile slug missing.');
    }
    const resp = await fetch('/api/public/vault/sign-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: profile.slug,
        fileId: docMeta.fileId,
        docType,
        disposition: 'inline',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!resp.ok || !data.url) {
      throw new Error(formatUnavailableDocError(data.error));
    }
    return data.url;
  };

  const handleOpenPublicIdentityDoc = async (
    docMeta: PublicIdentityDocSummary,
    docType: 'aadhaar' | 'pan',
    disposition: 'inline' | 'attachment'
  ) => {
    if (!canAdminFullView && disposition === 'attachment') {
      return;
    }
    setBusyIdentityDoc(docType);
    setIdentityDocError(null);
    try {
      const url = await resolvePublicIdentityUrl(
        docMeta,
        docType,
        canAdminFullView ? disposition : 'inline'
      );
      if (!canAdminFullView) {
        setProtectedDocPreview({
          title: docMeta.fileName || `${docType.toUpperCase()} Document`,
          mimeType: docMeta.mimeType || 'application/octet-stream',
          url,
        });
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      if (disposition === 'attachment') {
        a.download = docMeta.fileName || `${docType}-card`;
      } else {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setIdentityDocError(
        formatUnavailableDocError(
          err instanceof Error ? err.message : 'Unable to access shared identity document.'
        )
      );
    } finally {
      setBusyIdentityDoc(null);
    }
  };

  const handleOpenSharedVaultFile = async (
    file: PublicVaultFileSummary,
    disposition: 'inline' | 'attachment'
  ) => {
    if (!profile?.slug) return;
    if (!canAdminFullView && disposition === 'attachment') return;
    setBusyFileId(file.id);
    setVaultError(null);
    try {
      let targetUrl = '';
      if (canAdminFullView) {
        if (
          file.downloadUrl &&
          (file.storageBackend === 'firebase_storage' || /^https?:\/\//i.test(file.downloadUrl))
        ) {
          targetUrl = file.downloadUrl;
        } else {
          const token = await getIdToken();
          if (!token) {
            throw new Error('Administrator authentication required to sign file access.');
          }
          const resp = await fetch('/api/vault/sign-read', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ fileId: file.id, disposition }),
          });
          const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
          if (!resp.ok || !data.url) {
            throw new Error(formatUnavailableDocError(data.error));
          }
          targetUrl = data.url;
        }
      } else {
        const resp = await fetch('/api/public/vault/sign-read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug: profile.slug, fileId: file.id, disposition: 'inline' }),
        });
        const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!resp.ok || !data.url) {
          throw new Error(formatUnavailableDocError(data.error));
        }
        targetUrl = data.url;
      }

      if (!canAdminFullView) {
        setProtectedDocPreview({
          title: file.fileName || 'Medical Document',
          mimeType: file.mimeType || 'application/octet-stream',
          url: targetUrl,
        });
        return;
      }

      const a = document.createElement('a');
      a.href = targetUrl;
      if (disposition === 'attachment') {
        a.download = file.fileName || 'medical-document';
      } else {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setVaultError(
        formatUnavailableDocError(
          err instanceof Error ? err.message : 'Unable to access shared document.'
        )
      );
    } finally {
      setBusyFileId(null);
    }
  };

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    let cleaned = lookupValue.trim();
    if (!cleaned) return;
    const pMatch = cleaned.match(/\/(?:p|public|profile|card)\/([^/?#]+)/i);
    const nfcMatch = cleaned.match(/\/(?:nfc|serial)\/([^/?#]+)/i);
    if (nfcMatch?.[1]) {
      onNavigate(`/nfc/${encodeURIComponent(nfcMatch[1])}`);
      return;
    }
    if (pMatch?.[1]) {
      onNavigate(`/p/${encodeURIComponent(pMatch[1])}`);
      return;
    }
    if (cleaned.toUpperCase().startsWith('LFR-')) {
      onNavigate(`/nfc/${encodeURIComponent(cleaned)}`);
    } else {
      onNavigate(`/p/${encodeURIComponent(cleaned)}`);
    }
  };

  useEffect(() => {
    setLookupValue(slug || serial || '');
    if (!slug && !serial) {
      setProfile(null);
      setAdminViewMeta(null);
      setError(null);
      setLoading(false);
      return;
    }

    if (authLoading) {
      setLoading(true);
      return;
    }

    let active = true;
    const applyProfileState = (rawDoc: PublicProfileDoc) => {
      const docData = canAdminFullView ? rawDoc : stripRawUrlsFromPublicProfile(rawDoc);
      const expMs = parseExpiryMs(docData.expiresAt);
      if (docData.isActive && expMs !== null && Date.now() >= expMs) {
        setProfile({
          ...docData,
          isActive: false,
          revokedReason:
            'Your 3-day LIFORA trial plan has expired. Purchase or renew a plan to re-enable access.',
        });
      } else {
        setProfile(docData);
      }
    };

    const load = async () => {
      setLoading(true);
      setError(null);
      setProfile(null);
      setAdminViewMeta(null);
      try {
        if (canAdminFullView) {
          const adminResult = await fetchPatientForAdminPublicView({
            slug,
            serial,
            canReadVaultDocs: true,
          });
          if (adminResult) {
            if (active) {
              setAdminViewMeta(adminResult);
              setProfile(adminResult.projection);
            }
            return;
          }
        }

        if (slug) {
          const resp = await fetch(`/api/public/patient/${encodeURIComponent(slug)}`).catch(() => null);
          if (resp?.status === 403) {
            const body = await resp.json().catch(() => ({}));
            if (active) {
              setProfile({
                slug,
                patientId: '',
                ownerId: '',
                isActive: false,
                revokedReason: body.revokedReason,
              });
            }
          } else if (resp?.ok) {
            const data = (await resp.json()) as PublicProfileDoc;
            if (active) applyProfileState(data);
          } else {
            const snap = await getDoc(doc(db, 'public_profiles', slug)).catch(() => null);
            if (snap && snap.exists()) {
              if (active) applyProfileState(snap.data() as PublicProfileDoc);
            } else if (active) {
              setError(
                'No active LIFORA emergency medical profile found for this credential (it may be disabled, expired, awaiting payment activation, or turned off by the owner).'
              );
            }
          }
        } else if (serial) {
          const resp = await fetch(`/api/public/serial/${encodeURIComponent(serial)}`).catch(() => null);
          if (resp?.status === 403) {
            const body = await resp.json().catch(() => ({}));
            if (active) {
              setProfile({
                slug: '',
                patientId: '',
                ownerId: '',
                isActive: false,
                revokedReason: body.revokedReason,
              });
            }
          } else if (resp?.ok) {
            const data = (await resp.json()) as PublicProfileDoc;
            if (active) applyProfileState(data);
          } else {
            const found = await fetchPublicProfileBySerial(serial);
            if (found) {
              if (active) applyProfileState(found);
            } else if (active) {
              setError(
                'No active LIFORA emergency medical profile matched that card serial number (the card may be disabled, expired, pending activation, or blocked).'
              );
            }
          }
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load public emergency profile.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [slug, serial, authLoading, canAdminFullView]);

  useEffect(() => {
    if (!profile?.isActive || !profile.slug) {
      setPublicIdentityUrls({});
      return;
    }
    let cancelled = false;
    const loadImagePreview = async (
      docType: 'aadhaar' | 'pan',
      docMeta?: PublicIdentityDocSummary | null
    ) => {
      if (!docMeta || !docMeta.mimeType?.startsWith('image/')) return;
      try {
        let url = '';
        if (canAdminFullView && profile.patientId) {
          if (
            docMeta.downloadUrl &&
            (docMeta.storageBackend === 'firebase_storage' || /^https?:\/\//i.test(docMeta.downloadUrl))
          ) {
            url = docMeta.downloadUrl;
          } else {
            const token = await getIdToken();
            if (token) {
              const resp = await fetch('/api/vault/sign-read', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  patientId: profile.patientId,
                  fileId: docMeta.fileId,
                  docType,
                  disposition: 'inline',
                }),
              });
              if (resp.ok) {
                const d = (await resp.json().catch(() => ({}))) as { url?: string };
                url = d.url || '';
              }
            }
          }
        } else {
          const resp = await fetch('/api/public/vault/sign-read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              slug: profile.slug,
              fileId: docMeta.fileId,
              docType,
              disposition: 'inline',
            }),
          });
          if (resp.ok) {
            const d = (await resp.json().catch(() => ({}))) as { url?: string };
            url = d.url || '';
          }
        }
        if (!cancelled && url) {
          setPublicIdentityUrls((prev) => ({ ...prev, [docType]: url }));
        }
      } catch {
        // Fallback button remains available if preview image fails
      }
    };
    setPublicIdentityUrls({});
    loadImagePreview('aadhaar', profile.publicAadhaarDoc);
    loadImagePreview('pan', profile.publicPanDoc);
    return () => {
      cancelled = true;
    };
  }, [
    profile?.isActive,
    profile?.slug,
    profile?.patientId,
    profile?.publicAadhaarDoc?.fileId,
    profile?.publicAadhaarDoc?.downloadUrl,
    profile?.publicPanDoc?.fileId,
    profile?.publicPanDoc?.downloadUrl,
    canAdminFullView,
  ]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-6 py-2.5">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate(backTarget)}
              className="p-2 rounded-lg hover:bg-slate-100 text-slate-600"
              aria-label={firebaseUser ? 'Back to Dashboard' : 'Back to LIFORA Home'}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <img
              src={branding.logoUrl || '/assets/aistudio/lifora-logo-tight.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-14 sm:h-16 w-auto object-contain"
            />
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-indigo-50 text-[#11126B] border border-indigo-200">
              <ShieldCheck className="w-3.5 h-3.5 text-[#354BFF]" />
              Public Emergency View · No Login Required
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-slate-400" />
            <select
              aria-label="Language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
              className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="mr">मराठी</option>
              <option value="es">Español</option>
              <option value="ar">العربية</option>
            </select>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10" dir={language === 'ar' ? 'rtl' : 'ltr'}>
        {!slug && !serial ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-xl mx-auto text-center">
            <ShieldCheck className="w-10 h-10 text-[#354BFF] mx-auto" />
            <h1 className="mt-4 text-xl font-bold text-slate-900">
              LIFORA Public Emergency Record Lookup
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              Enter a LIFORA Public Slug (e.g. LF-8492A1) or Card Serial (e.g. LFR-2026-104218). No sign-in required.
            </p>
            <form onSubmit={handleQuickSearch} className="mt-6 flex gap-2">
              <input
                type="text"
                value={lookupValue}
                onChange={(e) => setLookupValue(e.target.value)}
                placeholder="LF-8492A1 or LFR-2026-104218"
                className="flex-1 border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg whitespace-nowrap shrink-0"
              >
                Open Record
              </button>
            </form>
          </div>
        ) : loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-4">
            <div className="h-6 w-48 bg-slate-200 rounded animate-pulse" />
            <div className="h-4 w-72 bg-slate-100 rounded animate-pulse" />
            <div className="h-32 w-full bg-slate-100 rounded animate-pulse" />
          </div>
        ) : error ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <ShieldAlert className="w-10 h-10 text-amber-600 mx-auto" />
            <h1 className="mt-4 text-xl font-bold text-slate-900">Record Unavailable</h1>
            <p className="mt-2 text-sm text-slate-600 max-w-lg mx-auto">{error}</p>
            <form onSubmit={handleQuickSearch} className="mt-6 flex gap-2 max-w-md mx-auto">
              <input
                type="text"
                value={lookupValue}
                onChange={(e) => setLookupValue(e.target.value)}
                placeholder="Try another Slug or Serial (LFR-...)"
                className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
              >
                Lookup
              </button>
            </form>
            <button
              type="button"
              onClick={() => onNavigate(backTarget)}
              className="mt-4 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              {firebaseUser ? 'Return to Dashboard' : 'Return Home'}
            </button>
          </div>
        ) : profile && !profile.isActive ? (
          <div className="bg-white border border-red-200 rounded-xl p-8 text-center">
            <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
            <h1 className="mt-4 text-xl font-bold text-slate-900">{t('revokedTitle')}</h1>
            <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto">
              {profile.revokedReason || t('revokedDesc')}
            </p>
            {isRestrictedAdminViewer && (
              <p className="mt-4 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 max-w-lg mx-auto">
                Administrator Notice: Full admin preview of inactive or expired profiles requires
                <strong> Public Profile Management</strong> or <strong>Patient Management</strong> access
                to be enabled by a Super Admin in Role &amp; Permission Management.
              </p>
            )}
          </div>
        ) : profile ? (
          <div className="space-y-6">
            {adminViewMeta && (
              <div
                className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4 ${
                  adminViewMeta.publicIsActive
                    ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                    : 'bg-amber-50/90 border-amber-300 text-amber-950'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <ShieldCheck
                    className={`w-5 h-5 mt-0.5 shrink-0 ${
                      adminViewMeta.publicIsActive ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  />
                  <div className="text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">
                        {isSuperAdmin ? 'Super Admin Full Access View' : 'Admin Authorized Full View'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          adminViewMeta.publicIsActive
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : 'bg-red-100 text-red-800 border border-red-200'
                        }`}
                      >
                        {adminViewMeta.publicIsActive
                          ? 'Public Link: ACTIVE'
                          : 'Public Link: INACTIVE FOR VISITORS'}
                      </span>
                      {adminViewMeta.patient.activePlanName && (
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-medium text-slate-700">
                          Plan: {adminViewMeta.patient.activePlanName}
                        </span>
                      )}
                    </div>
                    {!adminViewMeta.publicIsActive && adminViewMeta.publicInactiveReason && (
                      <p className="text-amber-900 font-medium">
                        {adminViewMeta.publicInactiveReason} Showing full profile record via administrator override.
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(isSuperAdmin || hasPermission('publicProfileManagement')) && (
                    <button
                      type="button"
                      disabled={togglingPublicAccess}
                      onClick={async () => {
                        setTogglingPublicAccess(true);
                        try {
                          const updatedPatient = {
                            ...adminViewMeta.patient,
                            publicVisible: !adminViewMeta.patient.publicVisible,
                          };
                          await upsertPatientProfile(
                            updatedPatient,
                            false,
                            role,
                            'Admin toggled public access from public profile governance banner'
                          );
                          const refreshed = await fetchPatientForAdminPublicView({
                            slug,
                            serial,
                            canReadVaultDocs: true,
                          });
                          if (refreshed) {
                            setAdminViewMeta(refreshed);
                            setProfile(refreshed.projection);
                          }
                        } finally {
                          setTogglingPublicAccess(false);
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 disabled:opacity-50"
                    >
                      {adminViewMeta.patient.publicVisible
                        ? 'Turn Public Link OFF'
                        : 'Turn Public Link ON'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate(backTarget)}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#11126B] hover:bg-[#191b8f] text-white"
                  >
                    Back to Console
                  </button>
                </div>
              </div>
            )}

            {/* Patient / Category Header Banner */}
            {(() => {
              const cat = profile.profileCategory || 'adult';
              const isPet = cat === 'pet';
              const isHelmet = cat === 'helmet';
              const isKid = cat === 'kid';
              return (
                <>
                  <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-6">
                    <div className="flex items-center gap-5">
                      {profile.photoUrl ? (
                        <img
                          src={profile.photoUrl}
                          alt={profile.fullName || 'Profile'}
                          referrerPolicy="no-referrer"
                          className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl object-contain bg-slate-50 p-0.5 border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 font-bold text-xl shrink-0">
                          {(profile.fullName || 'L').slice(0, 1)}
                        </div>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4" />
                            {t('verifiedActive')}
                          </p>
                          <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-indigo-50 text-[#11126B] border border-indigo-200">
                            {getProfileCategoryLabel(cat)}
                          </span>
                        </div>
                        <h1 className="mt-1 text-2xl font-bold text-slate-950">{profile.fullName}</h1>
                        <p className="mt-1 text-xs font-mono text-slate-500">
                          {t('cardSerial')}: {profile.cardSerial}
                        </p>
                        {isPet && (profile.petType || profile.petBreed || profile.petColor || profile.petMicrochipOrId || profile.dateOfBirth) && (
                          <p className="mt-1 text-xs text-slate-600">
                            {[
                              profile.petType,
                              profile.petBreed,
                              profile.petColor ? `Color: ${profile.petColor}` : '',
                              profile.petMicrochipOrId ? `ID/Chip: ${profile.petMicrochipOrId}` : '',
                              profile.dateOfBirth ? `Age/DOB: ${formatDobDdmmyyyy(profile.dateOfBirth)}` : '',
                              profile.gender,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {!isPet && (profile.dateOfBirth || profile.gender || (isKid && profile.schoolName)) && (
                          <p className="mt-1 text-xs text-slate-600">
                            {[
                              profile.dateOfBirth
                                ? `${t('dateOfBirth')}: ${formatDobDdmmyyyy(profile.dateOfBirth)}`
                                : '',
                              profile.gender ? `${t('gender')}: ${profile.gender}` : '',
                              isKid && profile.schoolName ? `School: ${profile.schoolName}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {isHelmet && (profile.helmetBrand || profile.helmetType || profile.helmetColor || profile.helmetSerialNumber) && (
                          <p className="mt-1 text-xs text-slate-700 font-medium">
                            {[
                              profile.helmetBrand ? `Brand: ${profile.helmetBrand}` : '',
                              profile.helmetType ? `Type: ${profile.helmetType}` : '',
                              profile.helmetColor ? `Color: ${profile.helmetColor}` : '',
                              profile.helmetSerialNumber ? `Tag/Serial: ${profile.helmetSerialNumber}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>

                    {isPet ? (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-3 text-center">
                        <p className="text-xs font-semibold text-emerald-700">Pet Recovery Tag</p>
                        <p className="mt-0.5 text-xl font-bold text-emerald-900">
                          {profile.petType || 'Pet'}
                        </p>
                      </div>
                    ) : (
                      profile.bloodGroup && (
                        <div className="bg-red-50 border border-red-200 rounded-xl px-5 py-3 text-center">
                          <p className="text-xs font-semibold text-red-700 flex items-center justify-center gap-1">
                            <Droplets className="w-3.5 h-3.5" />
                            {t('bloodGroup')}
                          </p>
                          <p className="mt-0.5 text-2xl font-bold font-mono text-red-700">
                            {profile.bloodGroup}
                          </p>
                        </div>
                      )
                    )}
                  </div>

                  {/* Category-Specific Highlighted Callout for Pet Owner / Child Guardian / Helmet Rider */}
                  {isPet && (profile.ownerName || profile.mobileNumber || profile.guardianAltPhone) && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                          Found This Pet? Contact Owner Immediately
                        </p>
                        <p className="mt-1 text-lg font-bold text-slate-950">
                          {profile.ownerName || 'Pet Owner'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {profile.mobileNumber && (
                          <a
                            href={`tel:${profile.mobileNumber}`}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg font-mono"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Call Owner: {profile.mobileNumber}
                          </a>
                        )}
                        {profile.guardianAltPhone && (
                          <a
                            href={`tel:${profile.guardianAltPhone}`}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg font-mono"
                          >
                            Alt: {profile.guardianAltPhone}
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {isKid && (profile.guardianName || profile.guardianPhone || profile.guardianAltPhone) && (
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                          Parent / Guardian Contact
                        </p>
                        <p className="mt-1 text-lg font-bold text-slate-950">
                          {profile.guardianName || 'Guardian'}
                          {profile.guardianRelation ? ` (${profile.guardianRelation})` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {profile.guardianPhone && (
                          <a
                            href={`tel:${profile.guardianPhone}`}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg font-mono"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Call Guardian: {profile.guardianPhone}
                          </a>
                        )}
                        {profile.guardianAltPhone && (
                          <a
                            href={`tel:${profile.guardianAltPhone}`}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-blue-900 bg-white border border-blue-300 hover:bg-blue-100 rounded-lg font-mono"
                          >
                            Alt: {profile.guardianAltPhone}
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {isHelmet && (profile.emergencyInstructions || profile.mobileNumber) && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                          Rider Helmet Emergency Instructions
                        </p>
                        <p className="mt-1 text-sm font-semibold text-slate-950">
                          {profile.emergencyInstructions || 'Please call emergency ICE contacts below immediately.'}
                        </p>
                      </div>
                      {profile.mobileNumber && (
                        <a
                          href={`tel:${profile.mobileNumber}`}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg font-mono shrink-0"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          Rider Mobile: {profile.mobileNumber}
                        </a>
                      )}
                    </div>
                  )}

                  {/* Medical Details Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                      <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        {isPet ? 'Pet Health & Care Information' : isHelmet ? 'Rider Medical Summary' : t('emergencyRecord')}
                      </h2>

                      <div>
                        <p className="text-xs font-medium text-slate-500">{t('allergies')}</p>
                        <p className="mt-1 text-sm font-semibold text-slate-900">
                          {profile.allergies || t('noneReported')}
                        </p>
                      </div>

                      {isPet && profile.vaccinationDetails && (
                        <div>
                          <p className="text-xs font-medium text-slate-500">Vaccination Details</p>
                          <p className="mt-1 text-sm font-semibold text-emerald-800">
                            {profile.vaccinationDetails}
                          </p>
                        </div>
                      )}

                      <div>
                        <p className="text-xs font-medium text-slate-500">{t('conditions')}</p>
                        <p className="mt-1 text-sm text-slate-800">
                          {profile.conditions || t('noneReported')}
                        </p>
                      </div>

                      <div>
                        <p className="text-xs font-medium text-slate-500">{t('medications')}</p>
                        <p className="mt-1 text-sm text-slate-800">
                          {profile.medications || t('noneReported')}
                        </p>
                      </div>

                      {profile.medicalNotes && (
                        <div>
                          <p className="text-xs font-medium text-slate-500">
                            {isPet ? 'Additional Care Notes' : t('medicalNotes')}
                          </p>
                          <p className="mt-1 text-sm text-slate-800">{profile.medicalNotes}</p>
                        </div>
                      )}

                      {!isPet && !isHelmet && profile.organDonor && (
                        <p className="pt-2 text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                          <HeartPulse className="w-4 h-4" />
                          {t('organDonor')}: Yes
                        </p>
                      )}
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                      <div>
                        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                          <Phone className="w-4 h-4 text-blue-700" />
                          {isPet ? 'Owner & Emergency Contacts' : t('emergencyContacts')}
                        </h2>
                        <div className="mt-3 space-y-2.5">
                          {profile.emergencyContacts && profile.emergencyContacts.length > 0 ? (
                            profile.emergencyContacts.map((c, idx) => (
                              <div
                                key={idx}
                                className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-0"
                              >
                                <div>
                                  <p className="text-sm font-semibold text-slate-900">{c.name}</p>
                                  <p className="text-xs text-slate-500">{c.relation}</p>
                                </div>
                                <a
                                  href={`tel:${c.phone}`}
                                  className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg font-mono"
                                >
                                  {c.phone}
                                </a>
                              </div>
                            ))
                          ) : (
                            <p className="text-xs text-slate-500">{t('noneReported')}</p>
                          )}
                        </div>
                      </div>

                      <div className="pt-4 border-t border-slate-200 space-y-3 text-sm">
                        {isPet && (profile.vetName || profile.vetPhone) && (
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-xs text-slate-500 flex items-center gap-1.5">
                              <Stethoscope className="w-3.5 h-3.5" />
                              Veterinary Clinic / Vet
                            </span>
                            <span className="text-right font-medium text-slate-900">
                              {[profile.vetName, profile.vetPhone].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                        )}

                        {!isPet && !isHelmet && profile.doctorName && (
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-xs text-slate-500 flex items-center gap-1.5">
                              <Stethoscope className="w-3.5 h-3.5" />
                              {t('primaryDoctor')}
                            </span>
                            <span className="text-right font-medium text-slate-900">
                              {profile.doctorName}
                              {profile.doctorPhone ? ` · ${profile.doctorPhone}` : ''}
                            </span>
                          </div>
                        )}

                        {!isPet && !isHelmet && profile.hospitalName && (
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-xs text-slate-500 flex items-center gap-1.5">
                              <Building2 className="w-3.5 h-3.5" />
                              {t('preferredHospital')}
                            </span>
                            <span className="text-right font-medium text-slate-900">
                              {profile.hospitalName}
                              {profile.hospitalPhone ? ` · ${profile.hospitalPhone}` : ''}
                            </span>
                          </div>
                        )}

                        {!isPet && !isHelmet && profile.ambulanceNumber && (
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-xs text-slate-500">{t('ambulance')}</span>
                            <a href={`tel:${profile.ambulanceNumber}`} className="font-mono font-semibold text-red-700">
                              {profile.ambulanceNumber}
                            </a>
                          </div>
                        )}

                        {(profile.address || profile.city || profile.state || profile.pinCode) && (
                          <div className="flex items-start justify-between gap-3 pt-2 border-t border-slate-100">
                            <span className="text-xs text-slate-500 flex items-center gap-1.5 shrink-0">
                              <MapPin className="w-3.5 h-3.5" />
                              {t('address')}
                            </span>
                            <span className="text-right font-medium text-slate-900">
                              {[profile.address, profile.city, profile.state, profile.pinCode]
                                .filter(Boolean)
                                .join(', ')}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}

            {Array.isArray(profile.healthInsurances) && profile.healthInsurances.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-700" />
                  {t('healthInsurance')}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {profile.healthInsurances.map((ins, idx) => (
                    <div
                      key={ins.id || idx}
                      className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-medium text-emerald-700">
                            {t('insuranceCompany')}
                          </p>
                          <p className="text-sm font-bold text-slate-950">
                            {ins.insuranceCompany || 'Health Policy'}
                          </p>
                        </div>
                        {ins.expiryDate && (
                          <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-mono text-[11px] text-slate-700">
                            {t('expiryDate')}: {ins.expiryDate}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-emerald-200/60">
                        <div>
                          <p className="text-[11px] text-slate-500">{t('policyNumber')}</p>
                          <p className="font-mono font-semibold text-slate-900">
                            {ins.policyNumber || '—'}
                          </p>
                        </div>
                        {ins.memberId && (
                          <div>
                            <p className="text-[11px] text-slate-500">{t('memberId')}</p>
                            <p className="font-mono font-semibold text-slate-900">
                              {ins.memberId}
                            </p>
                          </div>
                        )}
                      </div>
                      {ins.agentContactNumber && (
                        <div className="pt-1 flex items-center justify-between gap-2 border-t border-emerald-200/60">
                          <span className="text-[11px] text-slate-600">{t('agentContact')}</span>
                          <a
                            href={`tel:${ins.agentContactNumber}`}
                            className="font-mono font-semibold text-blue-700 hover:underline"
                          >
                            {ins.agentContactNumber}
                          </a>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {profile.publicVaultEnabled &&
              Array.isArray(profile.publicVaultFolders) &&
              profile.publicVaultFolders.length > 0 && (
                <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-blue-700" />
                    {t('sharedDocuments')}
                  </h2>
                  {vaultError && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {vaultError}
                    </p>
                  )}
                  <div className="space-y-4">
                    {profile.publicVaultFolders.map((folder) => {
                      const folderFiles = (profile.publicVaultFiles || []).filter(
                        (f) => f.folderId === folder.id
                      );
                      return (
                        <div
                          key={folder.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                              <FolderOpen className="w-3.5 h-3.5 text-blue-700" />
                              {folder.name}
                            </p>
                            <span className="text-[11px] font-mono text-slate-500">
                              {folderFiles.length} file(s)
                            </span>
                          </div>
                          {folderFiles.length === 0 ? (
                            <p className="text-xs text-slate-500">No files in this folder yet.</p>
                          ) : (
                            <div className="divide-y divide-slate-200/80 bg-white rounded-lg border border-slate-200">
                              {folderFiles.map((file) => (
                                <div
                                  key={file.id}
                                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-slate-900 truncate">
                                        {file.fileName}
                                      </p>
                                      {file.recordDate && (
                                        <p className="text-[11px] font-mono text-slate-500">
                                          {file.recordDate}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      disabled={busyFileId === file.id}
                                      onClick={() => handleOpenSharedVaultFile(file, 'inline')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                                    >
                                      <Eye className="w-3 h-3" />
                                      {t('openDocument')}
                                    </button>
                                    {canAdminFullView && (
                                      <button
                                        type="button"
                                        disabled={busyFileId === file.id}
                                        onClick={() => handleOpenSharedVaultFile(file, 'attachment')}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                                      >
                                        <Download className="w-3 h-3" />
                                        Save
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

            {profile.profileCategory !== 'pet' &&
              profile.profileCategory !== 'helmet' &&
              (profile.maskedAadhaar ||
                profile.maskedPan ||
                profile.publicAadhaarDoc ||
                profile.publicPanDoc) && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700" />
                  {t('governmentIds')}
                </h2>
                {identityDocError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {identityDocError}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(profile.maskedAadhaar || profile.publicAadhaarDoc) && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-medium text-slate-500">{t('aadhaarCard')}</span>
                        {profile.maskedAadhaar && (
                          <span className="text-sm font-mono font-bold tracking-wider text-slate-900">
                            {maskAadhaarNumber(profile.maskedAadhaar)}
                          </span>
                        )}
                      </div>
                      {profile.publicAadhaarDoc && (
                        <div className="border-t border-slate-200 pt-3 space-y-2">
                          {publicIdentityUrls.aadhaar && (
                            canAdminFullView ? (
                              <img
                                src={publicIdentityUrls.aadhaar}
                                alt="Uploaded Aadhaar Card"
                                className="w-full max-h-48 object-contain rounded-lg border border-slate-200 bg-white p-1"
                              />
                            ) : (
                              <WatermarkedDocCanvas
                                src={publicIdentityUrls.aadhaar}
                                alt="Protected Aadhaar Preview"
                                className="w-full max-h-48 object-contain rounded-lg border border-slate-200 bg-white p-1"
                              />
                            )
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-slate-600 truncate max-w-[180px]">
                              {profile.publicAadhaarDoc.fileName}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyIdentityDoc === 'aadhaar'}
                                onClick={() =>
                                  handleOpenPublicIdentityDoc(
                                    profile.publicAadhaarDoc!,
                                    'aadhaar',
                                    'inline'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
                              >
                                <Eye className="w-3 h-3" />
                                View
                              </button>
                              {canAdminFullView && (
                                <button
                                  type="button"
                                  disabled={busyIdentityDoc === 'aadhaar'}
                                  onClick={() =>
                                    handleOpenPublicIdentityDoc(
                                      profile.publicAadhaarDoc!,
                                      'aadhaar',
                                      'attachment'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                                >
                                  <Download className="w-3 h-3" />
                                  Save
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {(profile.maskedPan || profile.publicPanDoc) && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-medium text-slate-500">{t('panCard')}</span>
                        {profile.maskedPan && (
                          <span className="text-sm font-mono font-bold tracking-wider text-slate-900">
                            {maskPanNumber(profile.maskedPan)}
                          </span>
                        )}
                      </div>
                      {profile.publicPanDoc && (
                        <div className="border-t border-slate-200 pt-3 space-y-2">
                          {publicIdentityUrls.pan && (
                            canAdminFullView ? (
                              <img
                                src={publicIdentityUrls.pan}
                                alt="Uploaded PAN Card"
                                className="w-full max-h-48 object-contain rounded-lg border border-slate-200 bg-white p-1"
                              />
                            ) : (
                              <WatermarkedDocCanvas
                                src={publicIdentityUrls.pan}
                                alt="Protected PAN Preview"
                                className="w-full max-h-48 object-contain rounded-lg border border-slate-200 bg-white p-1"
                              />
                            )
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-slate-600 truncate max-w-[180px]">
                              {profile.publicPanDoc.fileName}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyIdentityDoc === 'pan'}
                                onClick={() =>
                                  handleOpenPublicIdentityDoc(
                                    profile.publicPanDoc!,
                                    'pan',
                                    'inline'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
                              >
                                <Eye className="w-3 h-3" />
                                View
                              </button>
                              {canAdminFullView && (
                                <button
                                  type="button"
                                  disabled={busyIdentityDoc === 'pan'}
                                  onClick={() =>
                                    handleOpenPublicIdentityDoc(
                                      profile.publicPanDoc!,
                                      'pan',
                                      'attachment'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                                >
                                  <Download className="w-3 h-3" />
                                  Save
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {cardFooter.footerVisible !== false && (
              <>
                <hr className="border-t border-slate-300" />
                <footer className="pb-2 text-center text-xs sm:text-sm font-medium text-slate-600">
                  {cardFooter.publicProfileFooterText || 'Need a LIFORA Card? Get yours at:'}{' '}
                  {cardFooter.websiteVisible !== false && (
                    <a
                      href={cardFooter.websiteUrl || 'https://lifora-care.in'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-[#11126B] hover:text-[#354BFF] underline underline-offset-2"
                    >
                      {(cardFooter.websiteUrl || 'https://lifora-care.in')
                        .replace(/^https?:\/\//i, '')
                        .replace(/\/+$/, '')}
                    </a>
                  )}
                  {cardFooter.contactVisible === true && cardFooter.contactNumber?.trim() && (
                    <>
                      <span className="mx-2 text-slate-400">|</span>
                      <a
                        href={`tel:${cardFooter.contactNumber.trim().replace(/\s+/g, '')}`}
                        className="font-semibold text-slate-800 hover:text-[#354BFF]"
                      >
                        ☎ {cardFooter.contactNumber.trim()}
                      </a>
                    </>
                  )}
                </footer>
              </>
            )}
          </div>
        ) : null}
      </main>

      {/* Protected Watermarked Public Document Viewer Modal */}
      {protectedDocPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 select-none lifora-protected-doc-viewer"
          onContextMenu={(e) => e.preventDefault()}
          onCopy={(e) => e.preventDefault()}
          onCut={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
        >
          <style>{`@media print { .lifora-protected-doc-viewer { display: none !important; } }`}</style>
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {protectedDocPreview.title}
                </p>
                <p className="text-[11px] font-semibold text-amber-700">
                  Protected View · FOR MEDICAL USE ONLY · Downloading, right-click &amp; printing disabled
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProtectedDocPreview(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-200"
                aria-label="Close document preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className="relative flex-1 bg-slate-100 min-h-[60vh] overflow-auto flex items-center justify-center p-4"
              onContextMenu={(e) => e.preventDefault()}
            >
              {protectedDocPreview.mimeType.startsWith('image/') ? (
                <WatermarkedDocCanvas
                  src={protectedDocPreview.url}
                  alt={protectedDocPreview.title}
                  className="max-w-full max-h-[76vh] rounded-lg shadow bg-white"
                />
              ) : (
                <div className="relative w-full h-[74vh] bg-white rounded-lg overflow-hidden border border-slate-300">
                  <iframe
                    src={`${protectedDocPreview.url}#toolbar=0&navpanes=0&scrollbar=0`}
                    title={protectedDocPreview.title}
                    className="w-full h-full border-0"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 overflow-hidden grid grid-cols-2 sm:grid-cols-3 gap-12 items-center justify-items-center opacity-25 -rotate-12"
                  >
                    {Array.from({ length: 12 }).map((_, idx) => (
                      <span
                        key={idx}
                        className="text-sm sm:text-base font-extrabold tracking-widest text-[#11126B] whitespace-nowrap"
                      >
                        FOR MEDICAL USE ONLY
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
