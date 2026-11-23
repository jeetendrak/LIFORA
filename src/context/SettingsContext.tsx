import React, { createContext, useContext, useEffect, useState } from 'react';
import { collection, deleteDoc, doc, getDocs, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import {
  DEFAULT_BRANDING,
  DEFAULT_CARD_FOOTER,
  DEFAULT_CARD_TEMPLATE_ID,
  DEFAULT_CARD_TEMPLATES,
  DEFAULT_CATEGORY_FIELD_CONFIGS,
  DEFAULT_FORM_POLICIES,
  DEFAULT_GLOBAL_CONFIG,
  DEFAULT_PAYMENT_CONFIG,
  DEFAULT_PRODUCTS,
  DEFAULT_TRANSLATIONS,
  DEFAULT_WEBSITE_CONTENT,
  LEGACY_BUILT_IN_TEMPLATE_IDS,
  type BrandingConfig,
  type CardFooterConfig,
  type CardTemplate,
  type CategoryFieldConfigs,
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
          const defaultMap = new Map(DEFAULT_PRODUCTS.map((dp) => [dp.id, dp]));
          const mapped: ProductItem[] = snap.docs.map((d) => {
            const p = d.data() as ProductItem;
            const fallback = defaultMap.get(p.id);
            const inferredCategory =
              p.category ||
              fallback?.category ||
              (['helmet_tag', 'pet_tag', 'patient_tag', 'kids_tag', 'find_owner_tag'].includes(p.cardType)
                ? 'tag'
                : p.cardType === 'digital_pass'
                  ? 'plan'
                  : 'card');
            const legacyOnly = Boolean(p.legacyOnly ?? fallback?.legacyOnly);
            return {
              ...p,
              category: inferredCategory,
              compatibleProfileCategories:
                Array.isArray(p.compatibleProfileCategories)
                  ? p.compatibleProfileCategories
                  : fallback?.compatibleProfileCategories ?? ['adult'],
              isDefault: typeof p.isDefault === 'boolean' ? p.isDefault : Boolean(fallback?.isDefault),
              legacyOnly,
              tagline: p.tagline ?? fallback?.tagline,
              badgeText: p.badgeText ?? fallback?.badgeText,
              showOnShop: legacyOnly ? false : p.showOnShop !== false,
              sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : (fallback?.sortOrder ?? 50),
              fulfillmentType: (
                p.fulfillmentType ||
                (p.id === 'prod_self_print_499' || p.id === 'prod_trial_3day'
                  ? 'self_print'
                  : 'dispatched')
              ) as 'self_print' | 'dispatched',
            };
          });
          const seen = new Set(mapped.map((m) => m.id));
          for (const defProd of DEFAULT_PRODUCTS) {
            if (!seen.has(defProd.id)) {
              mapped.push(defProd);
            }
          }
          mapped.sort((a, b) => (a.sortOrder ?? 50) - (b.sortOrder ?? 50));
          setProducts(mapped);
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
    const isLegacyPersonalPhone = (val?: unknown) => {
      const clean = String(val || '').replace(/[\s-]+/g, '').trim();
      return clean === '+9118005436721' || clean === '+918485088836' || clean === '8485088836';
    };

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
            const hasLegacyPhone = isLegacyPersonalPhone(payload.contactNumber);
            const normalizedPhone = hasLegacyPhone ? '' : String(payload.contactNumber || '');
            setCardFooter({
              ...DEFAULT_CARD_FOOTER,
              ...payload,
              websiteUrl: normalizedUrl,
              contactNumber: normalizedPhone,
              contactVisible: hasLegacyPhone ? false : Boolean(payload.contactVisible && normalizedPhone.trim()),
            });
          }
          if (id === 'branding') {
            const isLegacyColors = payload.primaryColor === '#0B132B' && payload.accentColor === '#1D4ED8';
            const normalizedTagline =
              !payload.tagline || String(payload.tagline).trim() === 'Tap to Access Medical Information'
                ? DEFAULT_BRANDING.tagline
                : payload.tagline;
            const normalizedLogoUrl =
              !payload.logoUrl || String(payload.logoUrl).trim() === '/assets/aistudio/lifora-logo_c905edd0.png'
                ? DEFAULT_BRANDING.logoUrl
                : payload.logoUrl;
            setBranding({
              ...DEFAULT_BRANDING,
              ...payload,
              ...(isLegacyColors
                ? { primaryColor: DEFAULT_BRANDING.primaryColor, accentColor: DEFAULT_BRANDING.accentColor }
                : {}),
              tagline: normalizedTagline,
              logoUrl: normalizedLogoUrl,
            });
          }
          if (id === 'website_content') {
            const emailStr = String(payload.supportEmail || '').trim().toLowerCase();
            const normalizedEmail =
              !emailStr || emailStr === 'support@lifora.health' || emailStr === 'support@lifora-care.in'
                ? DEFAULT_WEBSITE_CONTENT.supportEmail
                : payload.supportEmail;
            const normalizedPhone = isLegacyPersonalPhone(payload.supportPhone)
              ? ''
              : String(payload.supportPhone || '');
            setWebsiteContent({
              ...DEFAULT_WEBSITE_CONTENT,
              ...payload,
              supportEmail: normalizedEmail,
              supportPhone: normalizedPhone,
            });
          }
          if (id === 'form_policies') {
            const rawCats = (payload.categoryFieldConfigs || {}) as Partial<CategoryFieldConfigs>;
            setFormPolicies({
              mandatoryFields: {
                ...DEFAULT_FORM_POLICIES.mandatoryFields,
                ...(payload.mandatoryFields || {}),
              },
              publicMandatoryFields: {
                ...DEFAULT_FORM_POLICIES.publicMandatoryFields,
                ...(payload.publicMandatoryFields || {}),
              },
              cardEditPolicy: {
                allowUserCardEditing: payload.cardEditPolicy?.allowUserCardEditing !== false,
                editableElements: {
                  ...DEFAULT_FORM_POLICIES.cardEditPolicy!.editableElements,
                  ...(payload.cardEditPolicy?.editableElements || {}),
                },
              },
              categoryFieldConfigs: {
                adult: Array.isArray(rawCats.adult) && rawCats.adult.length > 0 ? rawCats.adult : DEFAULT_CATEGORY_FIELD_CONFIGS.adult,
                kid: Array.isArray(rawCats.kid) && rawCats.kid.length > 0 ? rawCats.kid : DEFAULT_CATEGORY_FIELD_CONFIGS.kid,
                pet: Array.isArray(rawCats.pet) && rawCats.pet.length > 0 ? rawCats.pet : DEFAULT_CATEGORY_FIELD_CONFIGS.pet,
                helmet: Array.isArray(rawCats.helmet) && rawCats.helmet.length > 0 ? rawCats.helmet : DEFAULT_CATEGORY_FIELD_CONFIGS.helmet,
              },
            });
          }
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
          const defTplMap = new Map(DEFAULT_CARD_TEMPLATES.map((t) => [t.id, t]));
          const mapped: CardTemplate[] = snap.docs
            .map((d) => d.data() as CardTemplate)
            .filter((tpl) => !LEGACY_BUILT_IN_TEMPLATE_IDS.has(tpl.id))
            .map((tpl) => {
              const fallback = defTplMap.get(tpl.id);
              return {
                ...tpl,
                profileCategory: tpl.profileCategory ?? fallback?.profileCategory ?? 'adult',
                linkedProductIds: tpl.linkedProductIds ?? fallback?.linkedProductIds,
                qrPosition: tpl.qrPosition ?? fallback?.qrPosition ?? 'right',
                enabled: tpl.enabled !== false,
              };
            });
          const seenIds = new Set(mapped.map((m) => m.id));
          for (const defTpl of DEFAULT_CARD_TEMPLATES) {
            if (!seenIds.has(defTpl.id)) {
              mapped.push(defTpl);
            }
          }
          if (!mapped.some((m) => m.isDefault)) {
            const sig = mapped.find((m) => m.id === DEFAULT_CARD_TEMPLATE_ID);
            if (sig) sig.isDefault = true;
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
        } else {
          const existingProdMap = new Map(prodSnap.docs.map((d) => [d.id, d.data() as ProductItem]));
          for (const defProd of DEFAULT_PRODUCTS) {
            const existingProd = existingProdMap.get(defProd.id);
            if (!existingProd) {
              await setDoc(doc(db, 'products', defProd.id), {
                ...defProd,
                updatedAt: serverTimestamp(),
              });
            } else if (!Array.isArray(existingProd.compatibleProfileCategories)) {
              const patch: Record<string, unknown> = {
                ...existingProd,
                compatibleProfileCategories: defProd.compatibleProfileCategories ?? ['adult'],
                isDefault: Boolean(defProd.isDefault),
                legacyOnly: Boolean(defProd.legacyOnly),
                updatedAt: serverTimestamp(),
              };
              if (defProd.id === 'prod_nfc_pvc') {
                patch.price = 499;
                patch.isDefault = true;
                patch.badgeText = defProd.badgeText;
              }
              if (defProd.legacyOnly) {
                patch.legacyOnly = true;
                patch.showOnShop = false;
                patch.active = false;
              }
              await setDoc(doc(db, 'products', defProd.id), patch);
            }
          }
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
          // Remove all legacy built-in non-Signature templates
          for (const d of tplSnap.docs) {
            if (LEGACY_BUILT_IN_TEMPLATE_IDS.has(d.id)) {
              await deleteDoc(doc(db, 'card_templates', d.id)).catch(() => null);
            }
          }
          for (const tpl of DEFAULT_CARD_TEMPLATES) {
            const existingSig = existingTplMap.get(tpl.id);
            if (!existingSig) {
              await setDoc(doc(db, 'card_templates', tpl.id), {
                ...tpl,
                updatedAt: serverTimestamp(),
              });
            } else if (!existingSig.isDefault || !existingSig.profileCategory) {
              await setDoc(doc(db, 'card_templates', tpl.id), {
                ...existingSig,
                isDefault: true,
                profileCategory: existingSig.profileCategory || tpl.profileCategory,
                linkedProductIds: existingSig.linkedProductIds || tpl.linkedProductIds,
                qrPosition: existingSig.qrPosition || tpl.qrPosition,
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
        const existingFormPolicies = existingDocs.get('form_policies')?.payload as
          | FormPoliciesConfig
          | undefined;
        if (existingFormPolicies && !existingFormPolicies.categoryFieldConfigs) {
          await setDoc(doc(db, 'app_settings', 'form_policies'), {
            id: 'form_policies',
            scope: 'operational',
            payload: {
              ...existingFormPolicies,
              categoryFieldConfigs: DEFAULT_CATEGORY_FIELD_CONFIGS,
            },
            updatedBy: firebaseUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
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

        const isLegacyPhoneVal = (val?: unknown) => {
          const clean = String(val || '').replace(/[\s-]+/g, '').trim();
          return clean === '+9118005436721' || clean === '+918485088836' || clean === '8485088836';
        };
        const existingFooter = existingDocs.get('card_footer')?.payload as CardFooterConfig | undefined;
        if (
          existingFooter &&
          (/^https?:\/\/(www\.)?lifora\.health\/?$/i.test(String(existingFooter.websiteUrl || '').trim()) ||
            isLegacyPhoneVal(existingFooter.contactNumber))
        ) {
          const wasLegacyPhone = isLegacyPhoneVal(existingFooter.contactNumber);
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
              contactNumber: wasLegacyPhone ? '' : existingFooter.contactNumber,
              contactVisible: wasLegacyPhone ? false : Boolean(existingFooter.contactVisible),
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
            existingWebsite.supportEmail === 'support@lifora-care.in' ||
            isLegacyPhoneVal(existingWebsite.supportPhone))
        ) {
          await setDoc(doc(db, 'app_settings', 'website_content'), {
            id: 'website_content',
            scope: 'operational',
            payload: {
              ...existingWebsite,
              supportEmail:
                existingWebsite.supportEmail === 'support@lifora.health' ||
                existingWebsite.supportEmail === 'support@lifora-care.in'
                  ? DEFAULT_WEBSITE_CONTENT.supportEmail
                  : existingWebsite.supportEmail,
              supportPhone: isLegacyPhoneVal(existingWebsite.supportPhone)
                ? ''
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
