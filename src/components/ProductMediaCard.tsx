import React, { useEffect, useMemo, useState } from 'react';
import { CreditCard, RotateCw, Tag } from 'lucide-react';
import { useSettings } from '../context/SettingsContext';
import { generateCardBackSvg, generateCardFrontSvg } from '../lib/cardGenerator';
import { hasDualSideMedia, isSmartTagProduct, resolveProductImage } from '../lib/shopProductAssets';
import {
  DEFAULT_CARD_TEMPLATES,
  DEFAULT_VISIBILITY_SETTINGS,
  type CardTemplate,
  type PatientProfile,
  type ProductItem,
} from '../types/lifora';

interface ProductMediaCardProps {
  product: Pick<
    ProductItem,
    'id' | 'name' | 'cardType' | 'category' | 'fulfillmentType' | 'imageUrl' | 'backImageUrl'
  >;
  className?: string;
  compact?: boolean;
}

const SAMPLE_PREVIEW_PATIENT: PatientProfile = {
  id: 'sample_preview',
  ownerId: 'sample_owner',
  publicSlug: 'LF-SAMPLE',
  cardSerial: 'LFR-2026-XXXXXX',
  fullName: 'Your Name',
  dateOfBirth: '1990-01-01',
  gender: 'Your Gender',
  bloodGroup: 'O+',
  photoUrl: '',
  allergies: 'Penicillin, Dust',
  conditions: 'Hypertension · Controlled',
  medications: 'Your Medications',
  medicalNotes: 'Verify allergy status before administering antibiotics.',
  organDonor: true,
  emergencyContacts: [
    { name: 'Emergency Contact', relation: 'Family', phone: '+91 XXXXXXXXXX' },
    { name: 'Your Physician', relation: 'Doctor', phone: '+91 XXXXXXXXXX' },
  ],
  doctorName: 'Your Physician',
  doctorPhone: '+91 XXXXXXXXXX',
  hospitalName: 'Primary Hospital',
  hospitalPhone: 'Emergency Helpline',
  ambulanceNumber: '108',
  address: 'Your City, India',
  publicVisible: true,
  cardStatus: 'active',
  visibilitySettings: DEFAULT_VISIBILITY_SETTINGS,
};

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const cardSvgPairCache = new Map<string, { front: string; back: string }>();

export function ProductMediaCard({ product, className = '', compact = false }: ProductMediaCardProps) {
  const { templates, cardFooter } = useSettings();
  const [isHovered, setIsHovered] = useState(false);
  const [tapFlipped, setTapFlipped] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [frontFailed, setFrontFailed] = useState(false);
  const [backFailed, setBackFailed] = useState(false);
  const [svgPair, setSvgPair] = useState<{ front: string; back: string } | null>(null);

  const isDualSide = hasDualSideMedia(product);
  const isTag = isSmartTagProduct(product);
  const showBack = isHovered || tapFlipped;

  useEffect(() => {
    setFrontFailed(false);
    setBackFailed(false);
    setTapFlipped(false);
  }, [product.id, product.imageUrl, product.backImageUrl]);

  const activeTemplate = useMemo<CardTemplate>(() => {
    const enabled = templates.filter((t) => t.enabled !== false);
    const preferred = enabled.find((t) => t.isDefault) || enabled[0] || DEFAULT_CARD_TEMPLATES[0];
    if (product.cardType === 'metal_nfc') {
      return {
        ...preferred,
        accentColor: '#354BFF',
        secondaryColor: '#050505',
      };
    }
    return preferred;
  }, [templates, product.cardType]);

  const needsGeneratedCardSvgs =
    isDualSide && (!product.imageUrl?.trim() || !product.backImageUrl?.trim());

  const cacheKey = useMemo(() => {
    return JSON.stringify({
      tplId: activeTemplate.id,
      accent: activeTemplate.accentColor,
      secondary: activeTemplate.secondaryColor,
      cardType: product.cardType,
      tagline: cardFooter.logoTagline || '',
      website: cardFooter.websiteUrl || '',
      promo: cardFooter.promoMessage || '',
      footerVisible: cardFooter.footerVisible,
      showNfcIcon: cardFooter.showNfcIcon,
      showTapOrScanText: cardFooter.showTapOrScanText,
      ct: activeTemplate.customTexts || null,
    });
  }, [activeTemplate, cardFooter, product.cardType]);

  useEffect(() => {
    if (!needsGeneratedCardSvgs) {
      setSvgPair(null);
      return;
    }

    const cached = cardSvgPairCache.get(cacheKey);
    if (cached) {
      setSvgPair(cached);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const publicUrl = `https://lifora-care.in/p/${SAMPLE_PREVIEW_PATIENT.publicSlug}`;
        const [frontSvg, backSvg] = await Promise.all([
          generateCardFrontSvg({
            patient: SAMPLE_PREVIEW_PATIENT,
            template: activeTemplate,
            footer: cardFooter,
            publicUrl,
            watermarked: false,
          }),
          generateCardBackSvg({
            patient: SAMPLE_PREVIEW_PATIENT,
            template: activeTemplate,
            footer: cardFooter,
            watermarked: false,
          }),
        ]);
        if (cancelled) return;
        const pair = {
          front: svgToDataUri(frontSvg),
          back: svgToDataUri(backSvg),
        };
        cardSvgPairCache.set(cacheKey, pair);
        setSvgPair(pair);
      } catch {
        // Fallback handled gracefully via default product photo
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [needsGeneratedCardSvgs, cacheKey, activeTemplate, cardFooter]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDualSide) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-py * 8).toFixed(2)),
      ry: Number((px * 9).toFixed(2)),
    });
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    setTilt({ rx: 0, ry: 0 });
  };

  const resolvedFrontSrc = product.imageUrl?.trim()
    ? product.imageUrl.trim()
    : isDualSide && svgPair?.front
      ? svgPair.front
      : resolveProductImage(product);

  const resolvedBackSrc = product.backImageUrl?.trim()
    ? product.backImageUrl.trim()
    : isDualSide && svgPair?.back
      ? svgPair.back
      : resolveProductImage(product);

  const renderFallbackCard = (label: string) => (
    <div className="w-full h-full bg-gradient-to-br from-[#11126B] via-[#2826A2] to-[#354BFF] flex flex-col items-center justify-center p-5 text-white text-center">
      {isTag ? <Tag className="w-9 h-9 text-[#56DFFF]" /> : <CreditCard className="w-9 h-9 text-[#56DFFF]" />}
      <p className="mt-2.5 text-xs font-bold leading-snug line-clamp-2">{label}</p>
    </div>
  );

  // Dual-sided Front & Back 3D Smooth Card Flip
  if (isDualSide) {
    const isCustomPair = Boolean(product.imageUrl?.trim() && product.backImageUrl?.trim());
    return (
      <div
        className={`relative aspect-[4/3] w-full overflow-hidden select-none bg-gradient-to-br from-[#EEF2FF] via-white to-[#E0E7FF]/70 border-b border-slate-100 ${className}`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={() => setTapFlipped((prev) => !prev)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setTapFlipped((prev) => !prev);
          }
        }}
        aria-label={`${product.name} — Front and Back interactive view`}
      >
        {/* Subtle studio glow */}
        <div
          className="pointer-events-none absolute inset-0 opacity-60 transition-opacity duration-500"
          style={{
            background: showBack
              ? 'radial-gradient(circle at 70% 35%, rgba(139, 63, 242, 0.14), transparent 62%)'
              : 'radial-gradient(circle at 30% 35%, rgba(86, 223, 255, 0.16), transparent 62%)',
          }}
        />

        {/* Perspective stage */}
        <div
          className={`relative w-full h-full flex items-center justify-center ${
            compact ? 'p-1.5' : isCustomPair ? 'p-3 sm:p-4' : 'p-4 sm:p-5'
          }`}
          style={{ perspective: '1400px' }}
        >
          {/* Family pack multi-card subtle stacked layer behind primary card */}
          {product.cardType === 'family_pack' && !isCustomPair && (
            <div
              className="pointer-events-none absolute inset-5 sm:inset-6 rounded-2xl bg-gradient-to-r from-[#2826A2]/20 to-[#8B3FF2]/20 border border-[#354BFF]/20 transition-transform duration-700"
              style={{
                transform: showBack
                  ? 'rotate(-3.5deg) translate(-6px, 5px) scale(0.95)'
                  : 'rotate(2.8deg) translate(6px, 5px) scale(0.95)',
              }}
            />
          )}

          {/* 3D Flipper Container */}
          <div
            className="relative w-full h-full"
            style={{
              transformStyle: 'preserve-3d',
              transform: showBack
                ? 'rotateY(180deg) scale(1.025)'
                : 'rotateY(0deg) scale(1)',
              transition: 'transform 700ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            {/* FRONT FACE */}
            <div
              className="absolute inset-0 flex items-center justify-center"
              style={{
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                transform: 'rotateY(0deg)',
              }}
            >
              {!frontFailed ? (
                <img
                  src={resolvedFrontSrc}
                  alt={`${product.name} — Front View`}
                  referrerPolicy="no-referrer"
                  onError={() => setFrontFailed(true)}
                  className={`w-full h-full ${
                    isCustomPair ? 'object-cover rounded-xl shadow-md' : 'object-contain drop-shadow-[0_12px_22px_rgba(17,18,107,0.18)]'
                  }`}
                />
              ) : (
                renderFallbackCard(`${product.name} (Front)`)
              )}
            </div>

            {/* BACK FACE */}
            <div
              className="absolute inset-0 flex items-center justify-center"
              style={{
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                transform: 'rotateY(180deg)',
              }}
            >
              {!backFailed ? (
                <img
                  src={resolvedBackSrc}
                  alt={`${product.name} — Back View`}
                  referrerPolicy="no-referrer"
                  onError={() => setBackFailed(true)}
                  className={`w-full h-full ${
                    isCustomPair ? 'object-cover rounded-xl shadow-md' : 'object-contain drop-shadow-[0_12px_22px_rgba(40,38,162,0.22)]'
                  }`}
                />
              ) : (
                renderFallbackCard(`${product.name} (Back)`)
              )}
            </div>
          </div>
        </div>

        {/* Clean micro-indicator for Front / Back state (no pill chrome) */}
        {!compact && (
          <div className="pointer-events-none absolute bottom-2 right-3 left-3 flex items-center justify-between text-[10px] font-semibold tracking-wide text-[#11126B]/70">
            <span className="transition-opacity duration-300">
              {showBack ? 'Back View' : 'Front View'}
            </span>
            <span className="inline-flex items-center gap-1 text-[#354BFF]/85">
              <RotateCw
                className="w-3 h-3 transition-transform duration-700"
                style={{ transform: showBack ? 'rotate(180deg)' : 'rotate(0deg)' }}
              />
              <span>{showBack ? 'Showing Back' : 'Hover to Flip'}</span>
            </span>
          </div>
        )}
      </div>
    );
  }

  // Single-Image Showcase with Interactive 3D Magnetic Tilt + Diagonal Shimmer Sweep + Cyan Depth Glow
  return (
    <div
      className={`relative aspect-[4/3] w-full overflow-hidden bg-[#11126B]/5 border-b border-slate-100 ${className}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <div
        className="w-full h-full"
        style={{
          perspective: '1000px',
        }}
      >
        <div
          className="w-full h-full"
          style={{
            transform: isHovered
              ? `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) scale(1.075)`
              : 'rotateX(0deg) rotateY(0deg) scale(1)',
            transition: isHovered
              ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
              : 'transform 550ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: 'transform',
          }}
        >
          {!frontFailed ? (
            <img
              src={resolvedFrontSrc}
              alt={product.name}
              referrerPolicy="no-referrer"
              onError={() => setFrontFailed(true)}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            renderFallbackCard(product.name)
          )}
        </div>
      </div>

      {/* Diagonal Specular Gloss Sweep across photo on mouse hover */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(115deg, transparent 28%, rgba(86, 223, 255, 0.16) 44%, rgba(255, 255, 255, 0.32) 50%, rgba(86, 223, 255, 0.14) 56%, transparent 72%)',
          transform: isHovered ? 'translateX(125%)' : 'translateX(-125%)',
          opacity: isHovered ? 1 : 0,
          transition: isHovered
            ? 'transform 780ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out'
            : 'transform 0ms linear 220ms, opacity 220ms ease-out',
        }}
      />

      {/* Subtle Ambient Bottom Contrast Scrim + Cyan Inner Highlight on hover */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{
          opacity: isHovered ? 1 : 0,
          boxShadow: 'inset 0 0 0 1.5px rgba(86, 223, 255, 0.45)',
          background:
            'linear-gradient(to top, rgba(17, 18, 107, 0.24) 0%, rgba(17, 18, 107, 0) 38%)',
        }}
      />
    </div>
  );
}
