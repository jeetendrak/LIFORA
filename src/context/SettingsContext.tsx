import React, { createContext, useContext, useEffect, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import {
  DEFAULT_BRANDING,
  DEFAULT_CARD_FOOTER,
  DEFAULT_CARD_TEMPLATES,
  DEFAULT_FORM_POLICIES,
  DEFAULT_GLOBAL_CONFIG,
  DEFAULT_PAYMENT_CONFIG,
  DEFAULT_PRODUCTS,
  DEFAULT_TRANSLATIONS,
  DEFAULT_WEBSITE_CONTENT,
  type BrandingConfig,
  type CardFooterConfig,
  type CardTemplate,
  type FormPoliciesConfig,
  type GlobalSystemConfig,
  type PaymentMethodsConfig,
  type ProductItem,
  type SupportedLanguage,
  type WebsiteContentConfig,
} from '../types/lifora';

interface SettingsContextValue {
  cardFooter: CardFooterConfig;
  branding: BrandingConfig;
  websiteContent: WebsiteContentConfig;
  formPolicies: FormPoliciesConfig;
  globalConfig: GlobalSystemConfig;
  paymentConfig: PaymentMethodsConfig;
  translations: Record<SupportedLanguage, Record<string, string>>;
  products: ProductItem[];
  templates: CardTemplate[];
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;
  t: (key: string, overrideLang?: SupportedLanguage) => string;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser, isSuperAdmin } = useAuth();
  const [cardFooter, setCardFooter] = useState<CardFooterConfig>(DEFAULT_CARD_FOOTER);
  const [branding, setBranding] = useState<BrandingConfig>(DEFAULT_BRANDING);
  const [websiteContent, setWebsiteContent] = useState<WebsiteContentConfig>(DEFAULT_WEBSITE_CONTENT);
  const [formPolicies, setFormPolicies] = useState<FormPoliciesConfig>(DEFAULT_FORM_POLICIES);
  const [globalConfig, setGlobalConfig] = useState<GlobalSystemConfig>(DEFAULT_GLOBAL_CONFIG);
  const [paymentConfig, setPaymentConfig] = useState<PaymentMethodsConfig>(DEFAULT_PAYMENT_CONFIG);
  const [translations, setTranslations] =
    useState<Record<SupportedLanguage, Record<string, string>>>(DEFAULT_TRANSLATIONS);
  const [products, setProducts] = useState<ProductItem[]>(DEFAULT_PRODUCTS);
  const [templates, setTemplates] = useState<CardTemplate[]>(DEFAULT_CARD_TEMPLATES);
  const [language, setLanguage] = useState<SupportedLanguage>('en');

  useEffect(() => {
    const unsubProducts = onSnapshot(
      collection(db, 'products'),
      (snap) => {
        if (!snap.empty) {
          setProducts(snap.docs.map((d) => d.data() as ProductItem));
        }
      },
      () => {}
    );

    const settingIds = [
      'card_footer',
      'branding',
      'website_content',
      'form_policies',
      'payment_config',
      'translations',
      'global',
    ];
    const unsubs = settingIds.map((id) =>
      onSnapshot(
        doc(db, 'app_settings', id),
        (snap) => {
          if (!snap.exists()) return;
          const payload = snap.data()?.payload;
          if (!payload) return;
          if (id === 'card_footer') {
            const normalizedUrl =
              !payload.websiteUrl || /^https?:\/\/(www\.)?lifora\.health\/?$/i.test(String(payload.websiteUrl).trim())
                ? DEFAULT_CARD_FOOTER.websiteUrl
                : payload.websiteUrl;
            const normalizedPhone =
              !payload.contactNumber || String(payload.contactNumber).trim() === '+91 1800-543-6721'
                ? DEFAULT_CARD_FOOTER.contactNumber
                : payload.contactNumber;
            setCardFooter({
              ...DEFAULT_CARD_FOOTER,
              ...payload,
              websiteUrl: normalizedUrl,
              contactNumber: normalizedPhone,
            });
          }
          if (id === 'branding') {
            const isLegacyColors = payload.primaryColor === '#0B132B' && payload.accentColor === '#1D4ED8';
            const normalizedTagline =
              !payload.tagline || String(payload.tagline).trim() === 'Tap to Access Medical Information'
                ? DEFAULT_BRANDING.tagline
                : payload.tagline;
            setBranding({
              ...DEFAULT_BRANDING,
              ...payload,
              ...(isLegacyColors
                ? { primaryColor: DEFAULT_BRANDING.primaryColor, accentColor: DEFAULT_BRANDING.accentColor }
                : {}),
              tagline: normalizedTagline,
            });
          }
          if (id === 'website_content') {
            const normalizedEmail =
              !payload.supportEmail || String(payload.supportEmail).trim().toLowerCase() === 'support@lifora.health'
                ? DEFAULT_WEBSITE_CONTENT.supportEmail
                : payload.supportEmail;
            const normalizedPhone =
              !payload.supportPhone || String(payload.supportPhone).trim() === '+91 1800-543-6721'
                ? DEFAULT_WEBSITE_CONTENT.supportPhone
                : payload.supportPhone;
            setWebsiteContent({
              ...DEFAULT_WEBSITE_CONTENT,
              ...payload,
              supportEmail: normalizedEmail,
              supportPhone: normalizedPhone,
            });
          }
          if (id === 'form_policies') setFormPolicies({ ...DEFAULT_FORM_POLICIES, ...payload });
          if (id === 'payment_config') setPaymentConfig({ ...DEFAULT_PAYMENT_CONFIG, ...payload });
          if (id === 'translations') {
            const merged = { ...DEFAULT_TRANSLATIONS };
            (Object.keys(DEFAULT_TRANSLATIONS) as SupportedLanguage[]).forEach((langKey) => {
              merged[langKey] = {
                ...DEFAULT_TRANSLATIONS[langKey],
                ...(payload[langKey] || {}),
              };
            });
            if (!merged.en.dateOfBirth || merged.en.dateOfBirth === 'Date of Birth') {
              merged.en.dateOfBirth = 'Date Of Birth';
            }
            setTranslations(merged);
          }
          if (id === 'global') setGlobalConfig({ ...DEFAULT_GLOBAL_CONFIG, ...payload });
        },
        () => {}
      )
    );

    return () => {
      unsubProducts();
      unsubs.forEach((u) => u());
    };
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    const unsubTemplates = onSnapshot(
      collection(db, 'card_templates'),
      (snap) => {
        if (!snap.empty) {
          const mapped = snap.docs.map((d) => {
            const tpl = d.data() as CardTemplate;
            if (
              tpl.id === 'tpl_clinical_emerald' &&
              tpl.accentColor === '#0EA5E9' &&
              tpl.secondaryColor === '#10B981'
            ) {
              return { ...tpl, ...DEFAULT_CARD_TEMPLATES[0] };
            }
            return tpl;
          });
          const seenIds = new Set(mapped.map((m) => m.id));
          for (const defTpl of DEFAULT_CARD_TEMPLATES) {
            if (!seenIds.has(defTpl.id)) {
              mapped.push(defTpl);
            }
          }
          setTemplates(mapped);
        }
      },
      () => {}
    );
    return () => unsubTemplates();
  }, [firebaseUser]);

  // Seed default products, templates, and app settings once when Super Admin connects
  useEffect(() => {
    if (!isSuperAdmin || !firebaseUser) return;
    const seedDefaults = async () => {
      try {
        const prodSnap = await getDocs(collection(db, 'products'));
        if (prodSnap.empty) {
          await Promise.all(
            DEFAULT_PRODUCTS.map((p) =>
              setDoc(doc(db, 'products', p.id), { ...p, updatedAt: serverTimestamp() })
            )
          );
        }
        const tplSnap = await getDocs(collection(db, 'card_templates'));
        if (tplSnap.empty) {
          await Promise.all(
            DEFAULT_CARD_TEMPLATES.map((tpl) =>
              setDoc(doc(db, 'card_templates', tpl.id), { ...tpl, updatedAt: serverTimestamp() })
            )
          );
        } else {
          const existingTplMap = new Map(tplSnap.docs.map((d) => [d.id, d.data() as CardTemplate]));
          const legacyDefault = existingTplMap.get('tpl_clinical_emerald');
          if (
            legacyDefault &&
            legacyDefault.accentColor === '#0EA5E9' &&
            legacyDefault.secondaryColor === '#10B981'
          ) {
            await setDoc(doc(db, 'card_templates', 'tpl_clinical_emerald'), {
              ...DEFAULT_CARD_TEMPLATES[0],
              updatedAt: serverTimestamp(),
            });
          }
          for (const tpl of DEFAULT_CARD_TEMPLATES) {
            if (!existingTplMap.has(tpl.id)) {
              await setDoc(doc(db, 'card_templates', tpl.id), {
                ...tpl,
                updatedAt: serverTimestamp(),
              });
            }
          }
        }
        const defaultsMap: { id: string; scope: 'operational' | 'system'; payload: unknown }[] = [
          { id: 'card_footer', scope: 'operational', payload: DEFAULT_CARD_FOOTER },
          { id: 'branding', scope: 'operational', payload: DEFAULT_BRANDING },
          { id: 'website_content', scope: 'operational', payload: DEFAULT_WEBSITE_CONTENT },
          { id: 'form_policies', scope: 'operational', payload: DEFAULT_FORM_POLICIES },
          { id: 'payment_config', scope: 'operational', payload: DEFAULT_PAYMENT_CONFIG },
          { id: 'translations', scope: 'operational', payload: DEFAULT_TRANSLATIONS },
          { id: 'global', scope: 'system', payload: DEFAULT_GLOBAL_CONFIG },
        ];
        const existingSettings = await getDocs(collection(db, 'app_settings')).catch(() => null);
        const existingDocs = new Map(existingSettings?.docs.map((d) => [d.id, d.data()]) || []);
        await Promise.all(
          defaultsMap
            .filter((item) => !existingDocs.has(item.id))
            .map((item) =>
              setDoc(doc(db, 'app_settings', item.id), {
                id: item.id,
                scope: item.scope,
                payload: item.payload,
                updatedBy: firebaseUser.uid,
                updatedAt: serverTimestamp(),
              })
            )
        );
        const existingBranding = existingDocs.get('branding')?.payload as BrandingConfig | undefined;
        if (
          existingBranding &&
          ((existingBranding.primaryColor === '#0B132B' && existingBranding.accentColor === '#1D4ED8') ||
            existingBranding.tagline === 'Tap to Access Medical Information')
        ) {
          await setDoc(doc(db, 'app_settings', 'branding'), {
            id: 'branding',
            scope: 'operational',
            payload: {
              ...existingBranding,
              primaryColor:
                existingBranding.primaryColor === '#0B132B' ? '#11126B' : existingBranding.primaryColor,
              accentColor:
                existingBranding.accentColor === '#1D4ED8' ? '#354BFF' : existingBranding.accentColor,
              tagline:
                existingBranding.tagline === 'Tap to Access Medical Information'
                  ? DEFAULT_BRANDING.tagline
                  : existingBranding.tagline,
            },
            updatedBy: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
        }

        const existingFooter = existingDocs.get('card_footer')?.payload as CardFooterConfig | undefined;
        if (
          existingFooter &&
          (/^https?:\/\/(www\.)?lifora\.health\/?$/i.test(String(existingFooter.websiteUrl || '').trim()) ||
            existingFooter.contactNumber === '+91 1800-543-6721')
        ) {
          await setDoc(doc(db, 'app_settings', 'card_footer'), {
            id: 'card_footer',
            scope: 'operational',
            payload: {
              ...existingFooter,
              websiteUrl: /^https?:\/\/(www\.)?lifora\.health\/?$/i.test(
                String(existingFooter.websiteUrl || '').trim()
              )
                ? DEFAULT_CARD_FOOTER.websiteUrl
                : existingFooter.websiteUrl,
              contactNumber:
                existingFooter.contactNumber === '+91 1800-543-6721'
                  ? DEFAULT_CARD_FOOTER.contactNumber
                  : existingFooter.contactNumber,
            },
            updatedBy: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
        }

        const existingWebsite = existingDocs.get('website_content')?.payload as
          | WebsiteContentConfig
          | undefined;
        if (
          existingWebsite &&
          (existingWebsite.supportEmail === 'support@lifora.health' ||
            existingWebsite.supportPhone === '+91 1800-543-6721')
        ) {
          await setDoc(doc(db, 'app_settings', 'website_content'), {
            id: 'website_content',
            scope: 'operational',
            payload: {
              ...existingWebsite,
              supportEmail:
                existingWebsite.supportEmail === 'support@lifora.health'
                  ? DEFAULT_WEBSITE_CONTENT.supportEmail
                  : existingWebsite.supportEmail,
              supportPhone:
                existingWebsite.supportPhone === '+91 1800-543-6721'
                  ? DEFAULT_WEBSITE_CONTENT.supportPhone
                  : existingWebsite.supportPhone,
            },
            updatedBy: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Ignore if already seeded
      }
    };
    seedDefaults();
  }, [isSuperAdmin, firebaseUser]);

  const t = (key: string, overrideLang?: SupportedLanguage): string => {
    const lang = overrideLang || language;
    return (
      translations[lang]?.[key] ||
      DEFAULT_TRANSLATIONS[lang]?.[key] ||
      translations.en?.[key] ||
      DEFAULT_TRANSLATIONS.en?.[key] ||
      key
    );
  };

  return (
    <SettingsContext.Provider
      value={{
        cardFooter,
        branding,
        websiteContent,
        formPolicies,
        globalConfig,
        paymentConfig,
        translations,
        products,
        templates,
        language,
        setLanguage,
        t,
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider');
  return ctx;
}
