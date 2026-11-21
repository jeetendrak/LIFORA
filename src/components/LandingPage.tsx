import React, { useState } from 'react';
import { ArrowRight, Award, CheckCircle2, Globe, QrCode, Search, ShieldCheck, Smartphone } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import type { SupportedLanguage } from '../types/lifora';
import { AuthPanel } from './AuthModal';
import { ProductMediaCard } from './ProductMediaCard';

interface LandingPageProps {
  onNavigate: (path: string) => void;
}

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { firebaseUser, role, authError } = useAuth();
  const { branding, websiteContent, products, globalConfig, language, setLanguage } = useSettings();
  const [lookupInput, setLookupInput] = useState('');
  const [showAuthModal, setShowAuthModal] = useState(false);

  const handleAuthAction = () => {
    if (firebaseUser) {
      if (role === 'super_admin') onNavigate('/super-admin');
      else if (role === 'admin') onNavigate('/admin');
      else onNavigate('/dashboard');
      return;
    }
    setShowAuthModal(true);
  };

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = lookupInput.trim();
    if (!cleaned) return;
    const nfcMatch = cleaned.match(/\/(?:nfc|serial)\/([^/?#]+)/i);
    const pMatch = cleaned.match(/\/(?:p|public|profile|card)\/([^/?#]+)/i);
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {globalConfig.maintenanceMode && (
        <div className="bg-amber-600 text-white text-xs font-medium py-2 px-6 text-center">
          {globalConfig.maintenanceMessage}
        </div>
      )}

      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 py-2.5 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
            className="flex items-center gap-3 whitespace-nowrap shrink-0"
          >
            <img
              src={branding.logoUrl || '/assets/aistudio/lifora-logo_c905edd0.png'}
              alt={branding.brandName}
              referrerPolicy="no-referrer"
              className="h-14 sm:h-16 w-auto object-contain"
            />
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="/products"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/products');
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Products
            </a>
            <a
              href="/shop"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/shop');
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Shop
            </a>
            <a
              href="/our-story"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/our-story');
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Our Story
            </a>
            <a
              href="/faqs"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/faqs');
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
            <a
              href="/privacy-policy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy-policy');
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Privacy Policy
            </a>
            <a
              href="/terms-of-service"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms-of-service');
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Terms of Service
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleAuthAction}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Open Workspace' : 'Sign In / Register'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main id="top" className="flex-1">
        <section className="max-w-7xl mx-auto px-6 py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 mb-3">
              <Award className="w-3.5 h-3.5" />
              <span>Made in India · lifora-care.in</span>
            </div>
            <p className="text-xs font-semibold text-blue-700 tracking-wide mb-3">
              {branding.brandName} · {branding.tagline}
            </p>
            <h1 className="text-4xl lg:text-5xl font-bold text-slate-950 tracking-tight leading-tight text-balance">
              {websiteContent.heroTitle}
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed max-w-xl">
              {websiteContent.heroSubtitle}
            </p>

            {authError && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {authError}
              </div>
            )}

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleAuthAction}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {firebaseUser ? 'Go to Dashboard' : 'Access Your LIFORA Portal'}
                <ArrowRight className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Globe className="w-4 h-4 text-slate-400" />
                <select
                  aria-label="Select Language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                  className="bg-white border border-slate-200 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700"
                >
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                  <option value="mr">मराठी</option>
                  <option value="es">Español</option>
                  <option value="ar">العربية</option>
                </select>
              </div>
            </div>

            {/* Emergency Responder Lookup */}
            <form onSubmit={handleLookup} className="mt-10 pt-8 border-t border-slate-200 max-w-lg">
              <label htmlFor="emergency-lookup" className="block text-xs font-semibold text-slate-700 mb-2">
                First Responder Quick Lookup (Public Slug or Card Serial)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="emergency-lookup"
                    type="text"
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    placeholder="e.g. LF-8492A1 or LFR-2026-104218"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2.5 text-xs font-semibold text-slate-900 bg-slate-200 hover:bg-slate-300 rounded-lg whitespace-nowrap shrink-0"
                >
                  Open Record
                </button>
              </div>
            </form>
          </div>

          <div className="lg:col-span-6 flex items-center">
            <div className="w-full bg-white border border-slate-200 rounded-2xl p-4 overflow-hidden">
              <img
                src="/assets/aistudio/Lifora_Emergency_Health_ID_Card__1__7dca7628.webp"
                alt="LIFORA Smart NFC and QR Emergency Health ID Card"
                referrerPolicy="no-referrer"
                className="w-full h-auto max-h-96 object-cover rounded-xl bg-slate-50"
              />
              <div className="mt-4 px-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>CR80 ISO Waterproof PVC &amp; Metal NFC</span>
                <span aria-hidden="true">·</span>
                <span>Zero-App Paramedic Scan</span>
                <span aria-hidden="true">·</span>
                <span>Instant Credential Revocation</span>
              </div>
            </div>
          </div>
        </section>

        {/* Mechanism Section */}
        <section id="how-it-works" className="bg-white border-y border-slate-200 py-16">
          <div className="max-w-7xl mx-auto px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl lg:text-3xl font-bold text-slate-950 tracking-tight">
                Engineered for critical emergencies and strict clinical governance
              </h2>
              <p className="mt-3 text-sm text-slate-600">
                LIFORA separates patient-controlled emergency visibility from backend card production and administrative security.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/50">
                <Smartphone className="w-6 h-6 text-blue-700" />
                <h3 className="mt-4 text-base font-semibold text-slate-900">01. NFC Tap &amp; QR Scan</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  First responders tap any smartphone or scan the production QR code to load verified allergies, blood group, and emergency contacts.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/50">
                <ShieldCheck className="w-6 h-6 text-emerald-700" />
                <h3 className="mt-4 text-base font-semibold text-slate-900">02. PII-Isolated Storage</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Private patient data remains locked behind role-based Firestore rules while public emergency pages expose only authorized fields.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/50">
                <QrCode className="w-6 h-6 text-slate-900" />
                <h3 className="mt-4 text-base font-semibold text-slate-900">03. Controlled Production</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Customers preview watermarked layouts while authorized LIFORA production administrators manage print-ready SVG/PDF exports and dispatch.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Product Plans */}
        <section id="products" className="max-w-7xl mx-auto px-6 py-16">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl lg:text-3xl font-bold text-slate-950 tracking-tight">
                LIFORA Smart Tags &amp; Health ID Cards
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                Shop Helmet, Pet, Patient, Kids &amp; Find My Owner Tags or order your NFC + QR Health ID Card.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/shop')}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#354BFF] hover:bg-[#2826A2] rounded-lg inline-flex items-center gap-1.5"
            >
              <span>Visit Official Shop</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {products.filter((p) => p.active !== false && p.showOnShop !== false).length === 0 ? (
              <div className="md:col-span-2 lg:col-span-3 bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
                Card plans are currently unavailable or being updated. Please check back shortly.
              </div>
            ) : (
              products
                .filter((p) => p.active !== false && p.showOnShop !== false)
                .map((product) => {
                  const isSelfPrint =
                    product.fulfillmentType === 'self_print' ||
                    product.price === 499 ||
                    product.cardType === 'digital_pass';
                  return (
                  <div key={product.id} className="group bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between hover:border-[#354BFF] hover:shadow-md transition-all duration-300">
                    <div>
                      <ProductMediaCard product={product} />
                      <div className="p-6">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider">
                          <span className="text-[#354BFF]">
                            {product.price === 0
                              ? '3-Day Trial'
                              : isSelfPrint
                                ? 'Self-Print'
                                : 'Printed & Dispatched'}
                          </span>
                          <span className="text-slate-400">Made in India</span>
                        </div>
                        <h3 className="mt-2 text-lg font-semibold text-slate-900">{product.name}</h3>
                        <p className="mt-2 text-sm text-slate-600 line-clamp-3">{product.description}</p>
                        <p className="mt-4 text-2xl font-bold font-mono tabular-nums text-slate-950">
                          {product.price === 0 ? 'Free' : `₹${product.price}`}
                        </p>
                        <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                          {(product.features || []).slice(0, 4).map((feat) => (
                            <li key={feat} className="text-xs text-slate-700 flex items-center gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#354BFF] shrink-0" />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="px-6 pb-6">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            sessionStorage.setItem('lifora_preferred_product_id', product.id);
                          } catch {
                            // Ignore storage access errors
                          }
                          handleAuthAction();
                        }}
                        className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#11126B] hover:bg-[#354BFF] rounded-lg transition-colors"
                      >
                        Order in Customer Portal
                      </button>
                    </div>
                  </div>
                  );
                })
            )}
          </div>
        </section>

        {/* FAQs */}
        <section id="faq" className="bg-white border-t border-slate-200 py-16">
          <div className="max-w-4xl mx-auto px-6">
            <h2 className="text-2xl font-bold text-slate-950 tracking-tight">Frequently Asked Questions</h2>
            <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
              {websiteContent.faqs.map((faq, idx) => (
                <div key={idx} className="py-5">
                  <h3 className="text-sm font-semibold text-slate-900">{faq.q}</h3>
                  <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer id="legal" className="bg-slate-950 text-slate-300 py-10 px-6">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-8 text-xs">
          <div>
            <p className="text-sm font-bold text-white">{branding.brandName} · lifora-care.in</p>
            <p className="mt-2 text-slate-400">{branding.tagline}</p>
            <p className="mt-3 text-slate-400">
              Contact:{' '}
              <a
                href="mailto:contact@lifora-care.in"
                className="text-slate-200 hover:text-white underline underline-offset-2"
              >
                contact@lifora-care.in
              </a>
              {websiteContent.supportPhone?.trim() ? ` · ${websiteContent.supportPhone.trim()}` : ''}
            </p>
          </div>
          <div>
            <p className="font-semibold text-white">Terms of Service</p>
            <p className="mt-2 text-slate-400 leading-relaxed">{websiteContent.termsText}</p>
            <a
              href="/terms-of-service"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms-of-service');
              }}
              className="mt-3 inline-flex items-center gap-1 font-semibold text-blue-400 hover:text-blue-300 transition-colors"
            >
              Read Terms of Service
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
          <div>
            <p className="font-semibold text-white">Privacy Policy</p>
            <p className="mt-2 text-slate-400 leading-relaxed">{websiteContent.privacyText}</p>
            <a
              href="/privacy-policy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy-policy');
              }}
              className="mt-3 inline-flex items-center gap-1 font-semibold text-blue-400 hover:text-blue-300 transition-colors"
            >
              Read Privacy Policy
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
        <div className="max-w-7xl mx-auto mt-8 pt-6 border-t border-slate-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-400">
          <span>© {new Date().getFullYear()} LIFORA (lifora-care.in) · Made in India. All rights reserved.</span>
          <div className="flex flex-wrap items-center gap-5">
            <a
              href="/products"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/products');
              }}
              className="hover:text-white transition-colors"
            >
              Products
            </a>
            <a
              href="/shop"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/shop');
              }}
              className="hover:text-white transition-colors"
            >
              Shop
            </a>
            <a
              href="/our-story"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/our-story');
              }}
              className="hover:text-white transition-colors"
            >
              Our Story
            </a>
            <a
              href="/faqs"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/faqs');
              }}
              className="hover:text-white transition-colors"
            >
              FAQ
            </a>
            <a
              href="/privacy-policy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy-policy');
              }}
              className="hover:text-white transition-colors"
            >
              Privacy Policy
            </a>
            <a
              href="/terms-of-service"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms-of-service');
              }}
              className="hover:text-white transition-colors"
            >
              Terms of Service
            </a>
            <a
              href="mailto:contact@lifora-care.in"
              className="hover:text-white transition-colors"
            >
              contact@lifora-care.in
            </a>
          </div>
        </div>
      </footer>

      {showAuthModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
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
