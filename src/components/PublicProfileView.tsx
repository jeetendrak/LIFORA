import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Droplets,
  Globe,
  HeartPulse,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  fetchPublicProfileBySerial,
  maskAadhaarNumber,
  maskPanNumber,
} from '../lib/firestoreApi';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { parseExpiryMs, type PublicProfileDoc, type SupportedLanguage } from '../types/lifora';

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

export function PublicProfileView({ slug, serial, onNavigate }: PublicProfileViewProps) {
  const { firebaseUser, role } = useAuth();
  const { branding, cardFooter, t, language, setLanguage } = useSettings();
  const backTarget = firebaseUser
    ? role === 'super_admin'
      ? '/super-admin'
      : role === 'admin'
        ? '/admin'
        : '/dashboard'
    : '/';
  const [profile, setProfile] = useState<PublicProfileDoc | null>(null);
  const [loading, setLoading] = useState(Boolean(slug || serial));
  const [error, setError] = useState<string | null>(null);
  const [lookupValue, setLookupValue] = useState(slug || serial || '');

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
      setError(null);
      setLoading(false);
      return;
    }

    let active = true;
    const applyProfileState = (docData: PublicProfileDoc) => {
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
      try {
        if (slug) {
          // Try Firestore direct public get first, then backend REST (both work without login)
          const snap = await getDoc(doc(db, 'public_profiles', slug)).catch(() => null);
          if (snap && snap.exists()) {
            if (active) applyProfileState(snap.data() as PublicProfileDoc);
          } else {
            const resp = await fetch(`/api/public/patient/${encodeURIComponent(slug)}`);
            if (resp.status === 403) {
              const body = await resp.json();
              if (active) {
                setProfile({
                  slug,
                  patientId: '',
                  ownerId: '',
                  isActive: false,
                  revokedReason: body.revokedReason,
                });
              }
            } else if (resp.ok) {
              const data = (await resp.json()) as PublicProfileDoc;
              if (active) applyProfileState(data);
            } else {
              if (active) {
                setError(
                  'No active LIFORA emergency medical profile found for this credential (it may be disabled, expired, awaiting payment activation, or turned off by the owner).'
                );
              }
            }
          }
        } else if (serial) {
          const found = await fetchPublicProfileBySerial(serial);
          if (found) {
            if (active) applyProfileState(found);
          } else {
            if (active) {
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
  }, [slug, serial]);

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
              src={branding.logoUrl || '/assets/aistudio/lifora-logo_c905edd0.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-12 sm:h-14 w-auto object-contain"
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
          </div>
        ) : profile ? (
          <div className="space-y-6">
            {/* Patient Header Banner */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                {profile.photoUrl ? (
                  <img
                    src={profile.photoUrl}
                    alt={profile.fullName || 'Patient'}
                    referrerPolicy="no-referrer"
                    className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl object-contain bg-slate-50 p-0.5 border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 font-bold text-xl shrink-0">
                    {(profile.fullName || 'P').slice(0, 1)}
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    {t('verifiedActive')}
                  </p>
                  <h1 className="mt-1 text-2xl font-bold text-slate-950">{profile.fullName}</h1>
                  <p className="mt-1 text-xs font-mono text-slate-500">
                    {t('cardSerial')}: {profile.cardSerial}
                  </p>
                  {(profile.dateOfBirth || profile.gender) && (
                    <p className="mt-1 text-xs text-slate-600">
                      {[
                        profile.dateOfBirth
                          ? `${t('dateOfBirth')}: ${formatDobDdmmyyyy(profile.dateOfBirth)}`
                          : '',
                        profile.gender ? `${t('gender')}: ${profile.gender}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
              </div>

              <div className="bg-red-50 border border-red-200 rounded-xl px-5 py-3 text-center">
                <p className="text-xs font-semibold text-red-700 flex items-center justify-center gap-1">
                  <Droplets className="w-3.5 h-3.5" />
                  {t('bloodGroup')}
                </p>
                <p className="mt-0.5 text-2xl font-bold font-mono text-red-700">
                  {profile.bloodGroup || '—'}
                </p>
              </div>
            </div>

            {/* Medical Details Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  {t('emergencyRecord')}
                </h2>

                <div>
                  <p className="text-xs font-medium text-slate-500">{t('allergies')}</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">
                    {profile.allergies || t('noneReported')}
                  </p>
                </div>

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
                    <p className="text-xs font-medium text-slate-500">{t('medicalNotes')}</p>
                    <p className="mt-1 text-sm text-slate-800">{profile.medicalNotes}</p>
                  </div>
                )}

                {profile.organDonor && (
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
                    {t('emergencyContacts')}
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
                  {profile.doctorName && (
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

                  {profile.hospitalName && (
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

                  {profile.ambulanceNumber && (
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-xs text-slate-500">{t('ambulance')}</span>
                      <a href={`tel:${profile.ambulanceNumber}`} className="font-mono font-semibold text-red-700">
                        {profile.ambulanceNumber}
                      </a>
                    </div>
                  )}

                  {profile.address && (
                    <div className="flex items-start justify-between gap-3 pt-2 border-t border-slate-100">
                      <span className="text-xs text-slate-500 flex items-center gap-1.5 shrink-0">
                        <MapPin className="w-3.5 h-3.5" />
                        {t('address')}
                      </span>
                      <span className="text-right font-medium text-slate-900">
                        {profile.address}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {(profile.maskedAadhaar || profile.maskedPan) && (
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700" />
                  {t('governmentIds')}
                </h2>
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {profile.maskedAadhaar && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-slate-500">{t('aadhaarCard')}</span>
                      <span className="text-sm font-mono font-bold tracking-wider text-slate-900">
                        {maskAadhaarNumber(profile.maskedAadhaar)}
                      </span>
                    </div>
                  )}
                  {profile.maskedPan && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-slate-500">{t('panCard')}</span>
                      <span className="text-sm font-mono font-bold tracking-wider text-slate-900">
                        {maskPanNumber(profile.maskedPan)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <hr className="border-t border-slate-300" />
            <footer className="pb-2 text-center text-xs sm:text-sm font-medium text-slate-600">
              Need a LIFORA Card? Get yours at:{' '}
              <a
                href={cardFooter.websiteUrl || 'https://lifora-care.in'}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#11126B] hover:text-[#354BFF] underline underline-offset-2"
              >
                {(cardFooter.websiteUrl || 'https://lifora-care.in').replace(/^https?:\/\//i, '').replace(/\/+$/, '')}
              </a>
              <span className="mx-2 text-slate-400">|</span>
              <a
                href={`tel:${(cardFooter.contactNumber || '+91 84850 88836').replace(/\s+/g, '')}`}
                className="font-semibold text-slate-800 hover:text-[#354BFF]"
              >
                ☎ {cardFooter.contactNumber || '+91 84850 88836'}
              </a>
            </footer>
          </div>
        ) : null}
      </main>
    </div>
  );
}
