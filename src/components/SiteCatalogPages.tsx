import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  CreditCard,
  FileHeart,
  HelpCircle,
  HeartPulse,
  Printer,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import type { ProductItem } from '../types/lifora';
import { AuthPanel } from './AuthModal';

export type CatalogPageType = 'products' | 'our-story' | 'faqs' | 'shop';

interface SiteCatalogPageProps {
  page: CatalogPageType;
  onNavigate: (path: string) => void;
}

const LIFORA_EXTENDED_FAQS = [
  {
    q: 'What is a LIFORA Emergency Health ID Card?',
    a: 'LIFORA is a Made-in-India emergency medical identity system combining a durable CR80 smart NFC + QR card with an encrypted online medical summary page hosted on lifora-care.in. Any paramedic, doctor, or bystander can tap or scan the card to view vital blood group, allergies, medications, health insurance, and emergency contacts immediately.',
  },
  {
    q: 'What is the difference between the ₹499 Self-Print plan and Printed & Dispatched card plans?',
    a: 'With the ₹499 Self-Print plan, once payment is verified, your high-resolution CR80 front/back card artwork and public QR profile activate immediately so you can download and print your card at home or at any local print shop. With our PVC NFC (₹799), Executive Metal NFC (₹1,299), and Family Care Pack (₹1,699) plans, LIFORA professionally prints, encodes the NFC chip, and dispatches the physical cards directly to your registered address.',
  },
  {
    q: 'Can I preview and customize my LIFORA card before paying?',
    a: 'Yes. You can create your patient profile, upload and crop your photo, choose any admin-enabled card template, configure visibility and Medical Vault folder sharing, preview the front/back artwork, and send your card for approval before completing payment. Download, print, copy, and public link activation unlock once payment or admin approval is completed.',
  },
  {
    q: 'Does a responder need an app or login to scan my LIFORA card?',
    a: 'No app and no login are needed for emergency scanning. Any iOS or Android smartphone camera scans the QR code, or an NFC-enabled smartphone taps the card to open your public emergency medical link immediately.',
  },
  {
    q: 'Can I include Health Insurance details and Medical Vault documents on my public profile?',
    a: 'Yes. You can add one or more Health / Medical Insurance policies (including policy number, company, member ID, expiry date, agent contact, and renewal reminders) and selectively share specific Medical Vault folders (such as Prescriptions, Lab Tests, or Health Insurance policies) on your public emergency profile.',
  },
  {
    q: 'Are LIFORA cards manufactured and supported in India?',
    a: 'Yes. LIFORA Health ID cards and digital health infrastructure are proudly designed and Made in India, built for Indian hospitals, ambulances, emergency departments, and families worldwide.',
  },
];

export function SiteCatalogPage({ page, onNavigate }: SiteCatalogPageProps) {
  const { firebaseUser, role } = useAuth();
  const { branding, products, websiteContent } = useSettings();
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [shopFilter, setShopFilter] = useState<'all' | 'self_print' | 'dispatched'>('all');

  const homePath = firebaseUser ? '/?site=1' : '/';
  const workspaceTarget =
    role === 'super_admin' ? '/super-admin' : role === 'admin' ? '/admin' : '/dashboard';

  const handleOpenPortal = () => {
    if (firebaseUser) {
      onNavigate(workspaceTarget);
    } else {
      setShowAuthModal(true);
    }
  };

  const activeProducts = products.filter((p) => p.active !== false);
  const filteredShopProducts = activeProducts.filter((p) => {
    if (shopFilter === 'all') return true;
    const fType = p.fulfillmentType || (p.price === 499 || p.cardType === 'digital_pass' ? 'self_print' : 'dispatched');
    return fType === shopFilter;
  });

  const renderProductCard = (product: ProductItem) => {
    const isSelfPrint =
      product.fulfillmentType === 'self_print' || product.price === 499 || product.cardType === 'digital_pass';
    return (
      <div
        key={product.id}
        className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between hover:border-blue-300 transition-colors"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md">
              {product.price === 0
                ? '3-Day Trial Access'
                : isSelfPrint
                  ? 'Self-Print (Print At Your Own)'
                  : 'Printed & Dispatched'}
            </span>
            <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
              Made in India
            </span>
          </div>
          <h3 className="mt-4 text-lg font-bold text-slate-950">{product.name}</h3>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">{product.description}</p>
          <div className="mt-5 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono tabular-nums text-slate-950">
              {product.price === 0 ? 'Free' : `₹${product.price}`}
            </span>
            {product.price > 0 && (
              <span className="text-xs text-slate-500">
                {isSelfPrint ? 'Digital CR80 Print Pack' : 'Delivered to Registered Address'}
              </span>
            )}
          </div>
          <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4">
            {(product.features || []).map((feat) => (
              <li key={feat} className="text-xs text-slate-700 flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          onClick={handleOpenPortal}
          className="mt-6 w-full py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center justify-center gap-2"
        >
          <span>{firebaseUser ? 'Order in Dashboard' : 'Sign In to Order'}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  const navLinkClass = (active: boolean) =>
    `transition-colors whitespace-nowrap shrink-0 ${
      active ? 'text-blue-700 font-semibold underline underline-offset-4' : 'hover:text-slate-900'
    }`;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 py-2.5 flex items-center justify-between gap-6">
          <a
            href={homePath}
            onClick={(e) => {
              e.preventDefault();
              onNavigate(homePath);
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
              onClick={handleOpenPortal}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {firebaseUser ? 'Open Dashboard' : 'Sign In / Register'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {(page === 'products' || page === 'shop') && (
          <section className="max-w-7xl mx-auto px-6 py-12 sm:py-16">
            <div className="bg-gradient-to-br from-[#0C236B] via-[#11126B] to-[#2826A2] text-white rounded-3xl p-8 sm:p-12 flex flex-col lg:flex-row items-center justify-between gap-8">
              <div className="max-w-2xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-xs font-semibold text-cyan-200 mb-4">
                  <Award className="w-3.5 h-3.5" />
                  <span>Proudly Made in India · LIFORA Emergency Health ID</span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
                  {page === 'shop'
                    ? 'LIFORA Health ID Official Shop'
                    : 'LIFORA Smart NFC & QR Medical ID Products'}
                </h1>
                <p className="mt-3 text-sm sm:text-base text-slate-200 leading-relaxed">
                  Choose our ₹499 Self-Print edition to print at your own convenience, or select any physical NFC + QR card plan printed and dispatched straight to your registered address.
                </p>
                <div className="mt-6 flex flex-wrap gap-4 text-xs text-cyan-100">
                  <span className="inline-flex items-center gap-1.5">
                    <Printer className="w-4 h-4" /> ₹499 Self-Print Available
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Truck className="w-4 h-4" /> Physical Cards Dispatched Across India
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <QrCode className="w-4 h-4" /> Zero-App Tap &amp; Scan
                  </span>
                </div>
              </div>
              <div className="w-full max-w-sm bg-white/10 border border-white/20 rounded-2xl p-3">
                <img
                  src="/assets/aistudio/hero_799d8283.png"
                  alt="LIFORA Made in India Smart Health ID Cards"
                  referrerPolicy="no-referrer"
                  className="w-full h-48 object-contain rounded-xl bg-white"
                />
              </div>
            </div>

            {page === 'shop' && (
              <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'all', label: 'All Plans & Cards' },
                    { id: 'self_print', label: 'Self-Print (₹499 & Trial)' },
                    { id: 'dispatched', label: 'Printed & Dispatched Cards' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setShopFilter(tab.id as any)}
                      className={`px-4 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                        shopFilter === tab.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500">
                  Payments accepted: Razorpay, Google Pay &amp; UPI ID · Support: contact@lifora-care.in
                </p>
              </div>
            )}

            <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {(page === 'shop' ? filteredShopProducts : activeProducts).length === 0 ? (
                <div className="md:col-span-2 lg:col-span-3 bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
                  No plans are currently active in this category. Please check back soon or contact support.
                </div>
              ) : (
                (page === 'shop' ? filteredShopProducts : activeProducts).map(renderProductCard)
              )}
            </div>

            <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-6">
                <Printer className="w-6 h-6 text-blue-700" />
                <h3 className="mt-3 text-base font-bold text-slate-900">₹499 Self-Print Plan</h3>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Pay ₹499 once your profile is approved and download standard CR80 artwork to print your Health ID card yourself or at any local print studio.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-6">
                <Truck className="w-6 h-6 text-emerald-700" />
                <h3 className="mt-3 text-base font-bold text-slate-900">Printed &amp; Dispatched Plans</h3>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  All PVC NFC, Executive Metal NFC, and Family Pack plans are precision-printed, NFC-encoded in India, and shipped to your registered address.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-6">
                <ShieldCheck className="w-6 h-6 text-indigo-700" />
                <h3 className="mt-3 text-base font-bold text-slate-900">Instant Emergency Access</h3>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Share selected blood group, allergies, contacts, Health Insurance policies, and chosen Medical Vault records via lifora-care.in.
                </p>
              </div>
            </div>
          </section>
        )}

        {page === 'our-story' && (
          <section className="max-w-5xl mx-auto px-6 py-12 sm:py-16 space-y-10">
            <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-12">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 mb-4">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Made in India · Our Story</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold text-slate-950 tracking-tight">
                Built in India so critical medical truth is never locked behind a phone passcode.
              </h1>
              <p className="mt-4 text-base text-slate-600 leading-relaxed">
                During a medical emergency, every second inside the Golden Hour determines outcomes. Yet most patients carry locked smartphones, forgotten prescriptions, and scattered insurance papers. LIFORA (lifora-care.in) was created to solve this gap with a Made-in-India physical + digital emergency Health ID that anyone can tap or scan immediately.
              </p>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6 pt-8 border-t border-slate-200">
                <div>
                  <Smartphone className="w-6 h-6 text-blue-700" />
                  <h2 className="mt-3 text-base font-bold text-slate-900">Tap or Scan Anywhere</h2>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Dual NFC + high-contrast QR ensures paramedics, trauma teams, and good Samaritans can read critical blood group and allergies without installing apps.
                  </p>
                </div>
                <div>
                  <HeartPulse className="w-6 h-6 text-rose-600" />
                  <h2 className="mt-3 text-base font-bold text-slate-900">Insurance &amp; Vault Ready</h2>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Patients control whether Health Insurance policies and specific Medical Vault folders (prescriptions, reports, imaging) appear on their emergency link.
                  </p>
                </div>
                <div>
                  <CreditCard className="w-6 h-6 text-emerald-700" />
                  <h2 className="mt-3 text-base font-bold text-slate-900">Make in India Craftsmanship</h2>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Designed in Pune, India — offering both instant ₹499 Self-Print cards and durable waterproof PVC or brushed steel NFC cards dispatched nationwide.
                  </p>
                </div>
              </div>

              <div className="mt-8 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/shop')}
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-2"
                >
                  Explore LIFORA Shop
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleOpenPortal}
                  className="px-5 py-2.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg"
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
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700 mb-3">
                <HelpCircle className="w-4 h-4" />
                <span>LIFORA Help Center · Made in India</span>
              </div>
              <h1 className="text-3xl font-bold text-slate-950 tracking-tight">
                Frequently Asked Questions
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Everything you need to know about LIFORA Emergency Health ID cards, self-print vs dispatch plans, Medical Vault sharing, and emergency QR access.
              </p>

              <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
                {[...LIFORA_EXTENDED_FAQS, ...(websiteContent.faqs || [])].map((faq, idx) => (
                  <div key={`${faq.q}-${idx}`} className="py-5">
                    <h2 className="text-sm sm:text-base font-bold text-slate-900">{faq.q}</h2>
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">{faq.a}</p>
                  </div>
                ))}
              </div>

              <div className="mt-8 bg-slate-50 border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <FileHeart className="w-6 h-6 text-blue-700 shrink-0" />
                  <div>
                    <p className="text-sm font-bold text-slate-900">Still have questions?</p>
                    <p className="text-xs text-slate-600">
                      Write to us at{' '}
                      <a href="mailto:contact@lifora-care.in" className="text-blue-700 font-semibold hover:underline">
                        contact@lifora-care.in
                      </a>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOpenPortal}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  Open Support in Portal
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="bg-slate-950 text-slate-300 py-8 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs">
          <div>
            <p className="text-sm font-bold text-white">
              {branding.brandName} · lifora-care.in · Made in India
            </p>
            <p className="mt-1 text-slate-400">
              Email:{' '}
              <a href="mailto:contact@lifora-care.in" className="text-slate-200 hover:underline">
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
