import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  CreditCard,
  Eye,
  FileHeart,
  HelpCircle,
  HeartPulse,
  PhoneCall,
  Printer,
  QrCode,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  formatProductTypeLabel,
  isSmartTagProduct,
  PRODUCT_ASSET_FALLBACKS,
} from '../lib/shopProductAssets';
import type { ProductItem } from '../types/lifora';
import { AuthPanel } from './AuthModal';
import { ProductMediaCard } from './ProductMediaCard';

export type CatalogPageType = 'products' | 'our-story' | 'faqs' | 'shop';

interface SiteCatalogPageProps {
  page: CatalogPageType;
  onNavigate: (path: string) => void;
}

const LIFORA_EXTENDED_FAQS = [
  {
    q: 'What is a LIFORA Smart Tag and Health ID Card?',
    a: 'LIFORA is a Made-in-India emergency safety and recovery platform pairing weatherproof QR + NFC Smart Tags (Helmet Tag, Pet Tag, Patient Tag, Kids Tag, Find My Owner Tag) and CR80 Health ID Cards with an instant online profile on lifora-care.in.',
  },
  {
    q: 'How does the One-Step Process work in an emergency or lost-item situation?',
    a: 'Anyone near your helmet, pet collar, kid’s bag, luggage, or wallet simply scans the LIFORA QR code with their phone camera or taps with NFC. If they cannot scan, they can visit lifora-care.in and enter your Tag Serial / Public Slug to view authorized emergency contacts or owner details immediately.',
  },
  {
    q: 'What is the difference between the ₹499 Self-Print plan and Printed & Dispatched items?',
    a: 'With the ₹499 Self-Print plan, your high-resolution CR80 front/back artwork and public QR profile unlock right away for home or print-shop printing. With all Smart Tags (Helmet, Pet, Patient, Kids, Find My Owner) and PVC/Metal cards, LIFORA prints, encodes NFC, and dispatches them straight to your registered address.',
  },
  {
    q: 'Does a responder or finder need an app or login to scan my tag?',
    a: 'No app and no login are needed. Any iOS or Android camera scans the QR code or reads the NFC chip to load your authorized LIFORA page instantly.',
  },
  {
    q: 'Can I hide or update phone numbers, medical details, or Medical Vault documents anytime?',
    a: 'Yes. Log in to your LIFORA Customer Portal at lifora-care.in anytime to update emergency phone numbers, allergies, medications, Health Insurance policies, or Medical Vault folder permissions without reprinting your physical tag.',
  },
  {
    q: 'Are LIFORA tags and cards manufactured and supported in India?',
    a: 'Yes. LIFORA Health ID cards, weatherproof smart tags, and healthcare infrastructure are proudly designed and Made in India.',
  },
];

type ShopCategoryTab =
  | 'all'
  | 'tags'
  | 'helmet_tag'
  | 'pet_tag'
  | 'patient_tag'
  | 'kids_tag'
  | 'find_owner_tag'
  | 'cards'
  | 'self_print';

const CHECKOUT_PREFILL_KEY = 'lifora_preferred_product_id';

export function SiteCatalogPage({ page, onNavigate }: SiteCatalogPageProps) {
  const { firebaseUser, role } = useAuth();
  const { branding, products, websiteContent } = useSettings();
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [shopFilter, setShopFilter] = useState<ShopCategoryTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailProduct, setDetailProduct] = useState<ProductItem | null>(null);

  useEffect(() => {
    setShopFilter('all');
    setSearchQuery('');
  }, [page]);

  const homePath = firebaseUser ? '/?site=1' : '/';
  const workspaceTarget =
    role === 'super_admin' ? '/super-admin' : role === 'admin' ? '/admin' : '/dashboard';

  const handleOpenPortal = (preferredProductId?: string) => {
    if (preferredProductId) {
      try {
        sessionStorage.setItem(CHECKOUT_PREFILL_KEY, preferredProductId);
      } catch {
        // Ignore storage restrictions
      }
    }
    if (firebaseUser) {
      onNavigate(workspaceTarget);
    } else {
      setShowAuthModal(true);
    }
  };

  // For /shop, enforce BOTH active !== false AND showOnShop !== false.
  // For /products, show active !== false products.
  const activeProducts = useMemo(
    () => products.filter((p) => p.active !== false),
    [products]
  );

  const shopVisibleProducts = useMemo(
    () => activeProducts.filter((p) => p.showOnShop !== false),
    [activeProducts]
  );

  const currentBaseProducts = useMemo(
    () => (page === 'shop' ? shopVisibleProducts : activeProducts),
    [page, shopVisibleProducts, activeProducts]
  );

  const displayedProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return currentBaseProducts.filter((p) => {
      if ((page === 'shop' || page === 'products') && shopFilter !== 'all') {
        if (shopFilter === 'tags' && !isSmartTagProduct(p)) return false;
        if (
          shopFilter === 'helmet_tag' ||
          shopFilter === 'pet_tag' ||
          shopFilter === 'patient_tag' ||
          shopFilter === 'kids_tag' ||
          shopFilter === 'find_owner_tag'
        ) {
          if (p.cardType !== shopFilter) return false;
        }
        if (shopFilter === 'cards') {
          const isCard =
            p.category === 'card' ||
            p.cardType === 'nfc_qr_pvc' ||
            p.cardType === 'metal_nfc' ||
            p.cardType === 'family_pack';
          if (!isCard) return false;
        }
        if (shopFilter === 'self_print') {
          const isSelfPrint =
            p.fulfillmentType === 'self_print' || p.cardType === 'digital_pass' || p.price === 499;
          if (!isSelfPrint) return false;
        }
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.tagline || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        formatProductTypeLabel(p.cardType).toLowerCase().includes(q)
      );
    });
  }, [page, currentBaseProducts, shopFilter, searchQuery]);

  const availableTagQuickFilters = useMemo(() => {
    const counts = new Set(currentBaseProducts.map((p) => p.cardType));
    return [
      { id: 'helmet_tag' as const, label: 'Helmet Tag', present: counts.has('helmet_tag') },
      { id: 'pet_tag' as const, label: 'Pet Tag', present: counts.has('pet_tag') },
      { id: 'patient_tag' as const, label: 'Patient Tag', present: counts.has('patient_tag') },
      { id: 'kids_tag' as const, label: 'Kids Tag', present: counts.has('kids_tag') },
      { id: 'find_owner_tag' as const, label: 'Find My Owner Tag', present: counts.has('find_owner_tag') },
    ].filter((item) => item.present);
  }, [currentBaseProducts]);

  const renderProductCard = (product: ProductItem) => {
    const isSelfPrint =
      product.fulfillmentType === 'self_print' || product.price === 499 || product.cardType === 'digital_pass';
    const isTag = isSmartTagProduct(product);

    return (
      <article
        key={product.id}
        className="group bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between hover:border-[#354BFF] hover:shadow-md transition-all duration-300"
      >
        <div>
          {/* 4:3 Interactive Media (3D Front/Back Flip for Cards & Plans, Magnetic Shimmer Tilt for Smart Tags) */}
          <ProductMediaCard product={product} />

          <div className="p-6">
            {/* Muted 12px Uppercase Kicker — No pill container */}
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider">
              <span className="text-[#354BFF] truncate">
                {product.badgeText || (isTag ? 'Smart QR + NFC Tag' : 'Health ID Card')}
              </span>
              <span className="text-slate-400 shrink-0">
                {product.price === 0 ? '3-Day Trial' : isSelfPrint ? 'Self-Print' : 'Dispatched'}
              </span>
            </div>

            <h3 className="mt-2 text-lg font-bold text-[#050505] leading-snug">{product.name}</h3>
            {product.tagline && (
              <p className="mt-0.5 text-xs font-medium text-[#2826A2]">{product.tagline}</p>
            )}

            <div className="mt-4 flex items-baseline justify-between gap-2 border-y border-slate-100 py-3">
              <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#050505]">
                {product.price === 0 ? 'Free' : `₹${product.price}`}
              </span>
              <span className="text-[11px] font-medium text-slate-500">
                {product.price === 0
                  ? '72-Hour Digital Access'
                  : isSelfPrint
                    ? 'CR80 Print Pack'
                    : 'Free Delivery Ready'}
              </span>
            </div>

            {product.description && (
              <p className="mt-4 text-sm text-slate-600 leading-relaxed line-clamp-3">
                {product.description}
              </p>
            )}

            {(product.features || []).length > 0 && (
              <ul className="mt-4 space-y-2">
                {(product.features || []).slice(0, 4).map((feat) => (
                  <li key={feat} className="text-xs text-slate-700 flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#354BFF] shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="px-6 pb-6 pt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleOpenPortal(product.id)}
            className="flex-1 py-2.5 px-4 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>{firebaseUser ? 'Order in Dashboard' : 'Order Now'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDetailProduct(product)}
            className="py-2.5 px-3 text-xs font-semibold text-[#11126B] bg-slate-100 hover:bg-[#9CAAF6]/30 rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap"
            title="View product specifications"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Details</span>
          </button>
        </div>
      </article>
    );
  };

  const navLinkClass = (active: boolean) =>
    `transition-colors whitespace-nowrap shrink-0 ${
      active ? 'text-[#354BFF] font-semibold underline underline-offset-4' : 'hover:text-[#050505]'
    }`;

  return (
    <div className="min-h-screen bg-slate-50 text-[#050505] flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 py-2 flex items-center justify-between gap-6">
          <a
            href={homePath}
            onClick={(e) => {
              e.preventDefault();
              onNavigate(homePath);
            }}
            className="flex items-center gap-3 whitespace-nowrap shrink-0"
          >
            <img
              src={branding.logoUrl || '/assets/aistudio/lifora-logo-tight.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-16 sm:h-[72px] w-auto object-contain"
            />
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href={homePath}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(homePath);
              }}
              className={navLinkClass(false)}
            >
              Home
            </a>
            <a
              href="/products"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/products');
              }}
              className={navLinkClass(page === 'products')}
            >
              Products
            </a>
            <a
              href="/shop"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/shop');
              }}
              className={navLinkClass(page === 'shop')}
            >
              Shop
            </a>
            <a
              href="/our-story"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/our-story');
              }}
              className={navLinkClass(page === 'our-story')}
            >
              Our Story
            </a>
            <a
              href="/faqs"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/faqs');
              }}
              className={navLinkClass(page === 'faqs')}
            >
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenPortal()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Open Dashboard' : 'Sign In / Register'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {(page === 'products' || page === 'shop') && (
          <>
            {/* LIFORA Brand Hero Showcase */}
            <section className="bg-gradient-to-br from-[#11126B] via-[#2826A2] to-[#354BFF] text-white">
              <div className="max-w-7xl mx-auto px-6 py-12 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
                <div className="lg:col-span-7 space-y-5">
                  <p className="text-xs font-bold uppercase tracking-widest text-[#56DFFF]">
                    LIFORA · Smart Emergency Tags &amp; Medical ID Cards · Made in India
                  </p>
                  <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.1]">
                    {page === 'shop'
                      ? 'One Scan or Tap Protects Every Ride, Child, Pet & Family Member.'
                      : 'LIFORA Smart NFC & QR Medical Identity Catalogue'}
                  </h1>
                  <p className="text-sm sm:text-base text-[#9CAAF6] max-w-2xl leading-relaxed">
                    Shop weatherproof QR + NFC Helmet Tags, Pet Collar Tags, Patient Care Tags, Kids Bag Tags, and Find My Owner Recovery Tags — all powered by instant no-app access on lifora-care.in.
                  </p>
                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setShopFilter('tags');
                        document.getElementById('shop-catalogue')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="px-5 py-3 text-xs font-bold text-[#050505] bg-[#56DFFF] hover:bg-white rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Tag className="w-4 h-4" />
                      <span>Explore Smart Tags</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenPortal()}
                      className="px-5 py-3 text-xs font-semibold text-white border border-white/30 hover:bg-white/10 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <span>{firebaseUser ? 'Go to Checkout Portal' : 'Activate Your Tag'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="pt-2 flex flex-wrap gap-x-6 gap-y-2 text-xs text-white/85">
                    <span className="inline-flex items-center gap-1.5">
                      <QrCode className="w-4 h-4 text-[#56DFFF]" /> Zero-App QR + NFC
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-[#56DFFF]" /> Pan-India Dispatch
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Printer className="w-4 h-4 text-[#56DFFF]" /> ₹499 Self-Print Option
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-5 grid grid-cols-2 gap-3">
                  <div className="group rounded-2xl overflow-hidden border border-white/15 bg-[#050505]/30 aspect-[4/3]">
                    <img
                      src={PRODUCT_ASSET_FALLBACKS.helmetTag}
                      alt="LIFORA Rear Helmet Tag"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="group rounded-2xl overflow-hidden border border-white/15 bg-[#050505]/30 aspect-[4/3]">
                    <img
                      src={PRODUCT_ASSET_FALLBACKS.findOwnerTag}
                      alt="LIFORA Find My Owner Tag on DSLR Camera"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="group rounded-2xl overflow-hidden border border-white/15 bg-[#050505]/30 aspect-[4/3]">
                    <img
                      src={PRODUCT_ASSET_FALLBACKS.petTag}
                      alt="LIFORA Pet Tag"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="group rounded-2xl overflow-hidden border border-white/15 bg-[#050505]/30 aspect-[4/3]">
                    <img
                      src={PRODUCT_ASSET_FALLBACKS.kidsTag}
                      alt="LIFORA Kids Tag"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Filter Toolbar + Product Grid */}
            <section id="shop-catalogue" className="max-w-7xl mx-auto px-6 py-12 sm:py-16">
              {(page === 'shop' || page === 'products') && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 mb-8 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex flex-wrap gap-2">
                      {[
                        {
                          id: 'all',
                          label:
                            page === 'shop'
                              ? `All Shop Products (${currentBaseProducts.length})`
                              : `All Products (${currentBaseProducts.length})`,
                        },
                        { id: 'tags', label: 'All Smart Tags' },
                        ...availableTagQuickFilters.map((t) => ({ id: t.id, label: t.label })),
                        { id: 'cards', label: 'Health ID Cards' },
                        { id: 'self_print', label: 'Self-Print & Trial' },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setShopFilter(tab.id as ShopCategoryTab)}
                          className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                            shopFilter === tab.id
                              ? 'bg-[#354BFF] text-white border-[#354BFF]'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="relative w-full md:w-64 shrink-0">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search tags or cards..."
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#354BFF]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {displayedProducts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
                  <p className="text-sm font-semibold text-slate-800">
                    No matching products are currently shown in this category.
                  </p>
                  <p className="text-xs text-slate-500">
                    Try another category filter or check back soon for newly published LIFORA products.
                  </p>
                  {shopFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => {
                        setShopFilter('all');
                        setSearchQuery('');
                      }}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg"
                    >
                      Show All Products
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
                  {displayedProducts.map(renderProductCard)}
                </div>
              )}
            </section>

            {/* HOW IT WORKS — One Step Process (Branded in LIFORA / Eisora Identity) */}
            <section className="bg-white border-y border-slate-200 py-14 sm:py-20">
              <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
                {/* Visual Tag + Smartphone Preview */}
                <div className="lg:col-span-6">
                  <div className="bg-gradient-to-br from-[#11126B] via-[#2826A2] to-[#354BFF] rounded-3xl p-6 sm:p-8 text-white grid grid-cols-1 sm:grid-cols-12 gap-6 items-center shadow-lg">
                    {/* Physical Smart Tag Graphic */}
                    <div className="sm:col-span-6 bg-white rounded-2xl p-4 text-[#050505] border-2 border-[#56DFFF]">
                      <div className="bg-[#11126B] text-white rounded-xl p-3 text-center">
                        <p className="text-[10px] font-bold tracking-widest uppercase text-[#56DFFF]">
                          IN CASE OF AN EMERGENCY
                        </p>
                        <p className="mt-1 text-xs font-bold leading-snug">
                          FOR MEDICAL &amp; OWNER INFO · SCAN OR TAP
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-3 border border-slate-200 rounded-xl p-2.5 bg-slate-50">
                        <div className="text-[10px] font-mono leading-tight text-slate-700 space-y-1">
                          <p className="font-bold text-[#11126B]">ID: LF-8492A</p>
                          <p>TAG: HELMET / PET</p>
                          <p className="text-[#354BFF] font-semibold">lifora-care.in</p>
                        </div>
                        <div className="w-16 h-16 bg-white border border-slate-300 rounded-lg flex items-center justify-center shrink-0">
                          <QrCode className="w-12 h-12 text-[#11126B]" />
                        </div>
                      </div>
                    </div>

                    {/* Live Mobile Lookup Preview */}
                    <div className="sm:col-span-6 bg-white rounded-2xl p-4 text-[#050505] border border-white/20 space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="text-[11px] font-bold text-[#11126B]">lifora-care.in/p/LF-8492A</span>
                        <span className="text-[10px] font-bold text-emerald-700">ACTIVE</span>
                      </div>
                      <div>
                        <p className="text-sm font-bold text-[#050505]">Emergency Response Card</p>
                        <p className="text-[11px] text-slate-500">Blood: O+ · Allergy: Penicillin</p>
                      </div>
                      <div className="bg-[#11126B]/5 border border-[#354BFF]/20 rounded-xl p-2.5 space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#354BFF]">
                          Primary Emergency Contact
                        </p>
                        <div className="flex items-center justify-between text-xs font-bold text-[#050505]">
                          <span>Family Guardian</span>
                          <span className="inline-flex items-center gap-1 text-[#354BFF]">
                            <PhoneCall className="w-3.5 h-3.5" /> Call Now
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* One Step Process Copy */}
                <div className="lg:col-span-6 space-y-5">
                  <p className="text-xs font-bold uppercase tracking-widest text-[#354BFF]">
                    HOW IT WORKS
                  </p>
                  <h2 className="text-2xl sm:text-4xl font-bold text-[#050505] tracking-tight">
                    One Step Process — Zero App Required
                  </h2>
                  <p className="text-sm font-semibold text-[#2826A2]">
                    Instant QR Code Scan, NFC Tap, or Website ID Lookup
                  </p>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    Spot the LIFORA QR + NFC Tag on a helmet, motorcycle, keychain, pet collar, kid’s backpack, patient wristband, or phone case. Anyone with a smartphone can scan the QR code or tap via NFC to load authorized emergency medical info or owner contact details immediately. Cannot scan the QR? Visit{' '}
                    <span className="font-semibold text-[#11126B] underline underline-offset-2">
                      lifora-care.in
                    </span>{' '}
                    and enter the Tag ID.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    <div className="border border-slate-200 rounded-xl p-4 bg-slate-50">
                      <p className="text-xs font-bold text-[#11126B] flex items-center gap-2">
                        <QrCode className="w-4 h-4 text-[#354BFF]" /> 01 · QR Code &amp; NFC Tap
                      </p>
                      <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                        Opens directly in any iPhone or Android browser with 1-tap guardian calling.
                      </p>
                    </div>
                    <div className="border border-slate-200 rounded-xl p-4 bg-slate-50">
                      <p className="text-xs font-bold text-[#11126B] flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-[#8B3FF2]" /> 02 · Website ID Lookup
                      </p>
                      <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                        Enter any Card Serial or Public Tag ID on lifora-care.in anytime, 24/7.
                      </p>
                    </div>
                  </div>

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => handleOpenPortal()}
                      className="px-6 py-3 text-xs font-bold text-white bg-[#11126B] hover:bg-[#354BFF] rounded-lg transition-colors inline-flex items-center gap-2"
                    >
                      <span>{firebaseUser ? 'Manage Tags in Dashboard' : 'Get Your LIFORA Tag'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* 4-Pillar Dark Brand Band (#050505 Near Black + Eisora Accents) */}
            <section className="bg-[#050505] text-white py-14 px-6">
              <div className="max-w-7xl mx-auto">
                <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-[#56DFFF]">
                      BUILT FOR REAL-WORLD EMERGENCIES
                    </p>
                    <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight">
                      Every Tag &amp; Card Backed by LIFORA Clinical Infrastructure
                    </h2>
                  </div>
                  <p className="text-xs text-[#9CAAF6]">
                    Payments: Razorpay · Cashfree · Google Pay · UPI · support: contact@lifora-care.in
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  <div className="border border-white/10 rounded-2xl p-6 bg-white/[0.03]">
                    <HeartPulse className="w-6 h-6 text-[#56DFFF]" />
                    <h3 className="mt-4 text-base font-bold">Golden-Hour Clarity</h3>
                    <p className="mt-2 text-xs text-slate-300 leading-relaxed">
                      Paramedics see blood group, critical allergies, medications, and ICE contacts before unlocking a phone.
                    </p>
                  </div>
                  <div className="border border-white/10 rounded-2xl p-6 bg-white/[0.03]">
                    <Award className="w-6 h-6 text-[#354BFF]" />
                    <h3 className="mt-4 text-base font-bold">Helmet, Kids &amp; Pet Ready</h3>
                    <p className="mt-2 text-xs text-slate-300 leading-relaxed">
                      UV-waterproof decals, rugged collar rings, and soft school-bag tags designed for everyday Indian conditions.
                    </p>
                  </div>
                  <div className="border border-white/10 rounded-2xl p-6 bg-white/[0.03]">
                    <ShieldCheck className="w-6 h-6 text-[#8B3FF2]" />
                    <h3 className="mt-4 text-base font-bold">Privacy &amp; Vault Controls</h3>
                    <p className="mt-2 text-xs text-slate-300 leading-relaxed">
                      Choose exactly which phone numbers, Health Insurance policies, or Medical Vault folders appear publicly.
                    </p>
                  </div>
                  <div className="border border-white/10 rounded-2xl p-6 bg-white/[0.03]">
                    <Truck className="w-6 h-6 text-[#9CAAF6]" />
                    <h3 className="mt-4 text-base font-bold">Dispatched or Self-Print</h3>
                    <p className="mt-2 text-xs text-slate-300 leading-relaxed">
                      Order physical Smart Tags &amp; PVC/Metal Cards shipped nationwide, or download CR80 prints immediately for ₹499.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {page === 'our-story' && (
          <section className="max-w-5xl mx-auto px-6 py-12 sm:py-16 space-y-10">
            <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-12">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#354BFF] mb-4">
                <Sparkles className="w-4 h-4" />
                <span>Made in India · Our Story</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold text-[#050505] tracking-tight">
                Built in India so critical medical truth is never locked behind a phone passcode.
              </h1>
              <p className="mt-4 text-base text-slate-600 leading-relaxed">
                During a medical emergency or sudden separation, every second determines outcomes. Yet most patients carry locked smartphones, riders ride without helmet IDs, and parents or pet owners worry about everyday safety. LIFORA (lifora-care.in) solves this gap with Made-in-India Smart QR + NFC Tags and Health ID Cards that anyone can tap or scan immediately.
              </p>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6 pt-8 border-t border-slate-200">
                <div>
                  <Smartphone className="w-6 h-6 text-[#354BFF]" />
                  <h2 className="mt-3 text-base font-bold text-[#050505]">Tap or Scan Anywhere</h2>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Dual NFC + high-contrast QR ensures paramedics, trauma teams, and good Samaritans can read critical blood group and allergies without installing apps.
                  </p>
                </div>
                <div>
                  <HeartPulse className="w-6 h-6 text-[#8B3FF2]" />
                  <h2 className="mt-3 text-base font-bold text-[#050505]">Insurance &amp; Vault Ready</h2>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Patients control whether Health Insurance policies and specific Medical Vault folders (prescriptions, reports, imaging) appear on their emergency link.
                  </p>
                </div>
                <div>
                  <CreditCard className="w-6 h-6 text-[#11126B]" />
                  <h2 className="mt-3 text-base font-bold text-[#050505]">Tags &amp; Cards For All</h2>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    From Helmet Tags and Pet Tags to Kids Tags, Patient Tags, Find My Owner Tags, and Executive Health ID Cards dispatched nationwide.
                  </p>
                </div>
              </div>

              <div className="mt-8 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/shop')}
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg inline-flex items-center gap-2"
                >
                  Explore LIFORA Shop
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenPortal()}
                  className="px-5 py-2.5 text-xs font-semibold text-[#11126B] bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                >
                  Create Your Health ID
                </button>
              </div>
            </div>
          </section>
        )}

        {page === 'faqs' && (
          <section className="max-w-4xl mx-auto px-6 py-12 sm:py-16 space-y-8">
            <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-10">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#354BFF] mb-3">
                <HelpCircle className="w-4 h-4" />
                <span>LIFORA Help Center · Made in India</span>
              </div>
              <h1 className="text-3xl font-bold text-[#050505] tracking-tight">
                Frequently Asked Questions
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Everything you need to know about LIFORA Smart Tags, Emergency Health ID cards, self-print vs dispatch plans, Medical Vault sharing, and emergency QR access.
              </p>

              <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
                {[...LIFORA_EXTENDED_FAQS, ...(websiteContent.faqs || [])].map((faq, idx) => (
                  <div key={`${faq.q}-${idx}`} className="py-5">
                    <h2 className="text-sm sm:text-base font-bold text-[#050505]">{faq.q}</h2>
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">{faq.a}</p>
                  </div>
                ))}
              </div>

              <div className="mt-8 bg-slate-50 border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <FileHeart className="w-6 h-6 text-[#354BFF] shrink-0" />
                  <div>
                    <p className="text-sm font-bold text-[#050505]">Still have questions?</p>
                    <p className="text-xs text-slate-600">
                      Write to us at{' '}
                      <a href="mailto:contact@lifora-care.in" className="text-[#354BFF] font-semibold hover:underline">
                        contact@lifora-care.in
                      </a>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenPortal()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#2826A2] rounded-lg"
                >
                  Open Support in Portal
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="bg-[#050505] text-slate-300 border-t border-white/10 py-8 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs">
          <div>
            <p className="text-sm font-bold text-white">
              {branding.brandName} · lifora-care.in · Made in India
            </p>
            <p className="mt-1 text-slate-400">
              Email:{' '}
              <a href="mailto:contact@lifora-care.in" className="text-[#56DFFF] hover:underline">
                contact@lifora-care.in
              </a>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a
              href={homePath}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(homePath);
              }}
              className="hover:text-white"
            >
              Home
            </a>
            <a
              href="/products"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/products');
              }}
              className="hover:text-white"
            >
              Products
            </a>
            <a
              href="/shop"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/shop');
              }}
              className="hover:text-white"
            >
              Shop
            </a>
            <a
              href="/our-story"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/our-story');
              }}
              className="hover:text-white"
            >
              Our Story
            </a>
            <a
              href="/faqs"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/faqs');
              }}
              className="hover:text-white"
            >
              FAQ
            </a>
            <a
              href="/privacy-policy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy-policy');
              }}
              className="hover:text-white"
            >
              Privacy Policy
            </a>
            <a
              href="/terms-of-service"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms-of-service');
              }}
              className="hover:text-white"
            >
              Terms of Service
            </a>
          </div>
        </div>
      </footer>

      {/* Product Specification Quick-View Modal */}
      {detailProduct && (
        <div className="fixed inset-0 z-50 bg-[#050505]/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden border border-slate-200 shadow-2xl">
            <div className="grid grid-cols-1 md:grid-cols-12">
              <div className="md:col-span-5 bg-slate-100">
                <ProductMediaCard
                  product={detailProduct}
                  className="md:h-full md:aspect-auto min-h-[240px] border-b-0 md:border-r md:border-slate-100"
                />
              </div>
              <div className="md:col-span-7 p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#354BFF]">
                      {detailProduct.badgeText || formatProductTypeLabel(detailProduct.cardType)}
                    </p>
                    <h3 className="mt-1 text-xl font-bold text-[#050505]">{detailProduct.name}</h3>
                    {detailProduct.tagline && (
                      <p className="text-xs font-medium text-[#2826A2]">{detailProduct.tagline}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailProduct(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    aria-label="Close product details"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-baseline gap-3 border-y border-slate-100 py-3">
                  <span className="text-3xl font-bold font-mono tabular-nums text-[#050505]">
                    {detailProduct.price === 0 ? 'Free' : `₹${detailProduct.price}`}
                  </span>
                  <span className="text-xs text-slate-500">
                    {detailProduct.fulfillmentType === 'self_print'
                      ? 'Digital Self-Print CR80 Pack'
                      : 'Printed & Dispatched to Registered Address'}
                  </span>
                </div>

                {detailProduct.description && (
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {detailProduct.description}
                  </p>
                )}

                {(detailProduct.features || []).length > 0 && (
                  <ul className="space-y-1.5">
                    {(detailProduct.features || []).map((feat) => (
                      <li key={feat} className="text-xs text-slate-700 flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#354BFF] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="pt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const id = detailProduct.id;
                      setDetailProduct(null);
                      handleOpenPortal(id);
                    }}
                    className="flex-1 py-2.5 px-4 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg inline-flex items-center justify-center gap-2"
                  >
                    <span>{firebaseUser ? 'Proceed to Order' : 'Sign In & Order'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailProduct(null)}
                    className="px-4 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAuthModal && (
        <div className="fixed inset-0 z-50 bg-[#050505]/65 flex items-center justify-center p-4">
          <AuthPanel
            isModal
            onClose={() => setShowAuthModal(false)}
            onSuccess={(resolvedRole) => {
              setShowAuthModal(false);
              if (resolvedRole === 'super_admin') onNavigate('/super-admin');
              else if (resolvedRole === 'admin') onNavigate('/admin');
              else onNavigate('/dashboard');
            }}
          />
        </div>
      )}
    </div>
  );
}
