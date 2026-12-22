import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { 
  COLLECTION_ITEMS, 
  CRAFTSMANSHIP_STEPS, 
  CONTACT_DATA, 
  ANNOUNCEMENT_TICKER,
  DEFAULT_FAQ_ITEMS,
  DEFAULT_TESTIMONIALS
} from '../constants/data';
import { TRANSLATIONS, TranslationDictionary } from '../constants/i18n';
import { CollectionItem, CraftsmanshipStep, ContactInfo, FaqItem, AboutSlide, SystemConfig, SeoConfig, ThemeConfig, ThemePreset, SectionOrderItem, TestimonialItem, Language, AnalyticsMetrics, HeroConfig, FairConfig } from '../types';
export type { HeroConfig, FairConfig };
import { deepMerge } from '../utils/deepMerge';
import { installPageTranslation } from '../utils/pageTranslation';
import { 
  getTranslatedHero, 
  getTranslatedCraftsmanshipSteps, 
  getTranslatedFaqItems, 
  getTranslatedAboutSlides, 
  getTranslatedAnnouncements 
} from '../utils/dynamicTranslator';

export const detectInitialLanguage = (): Language => {
  if (typeof window === 'undefined' || !window.location) return 'tr';

  const hostname = (window.location.hostname || '').toLowerCase();
  const search = (window.location.search || '').toLowerCase();
  const hash = (window.location.hash || '').toLowerCase();
  const pathname = (window.location.pathname || '').toLowerCase();

  // 1. Explicit query or hash parameter
  if (search.includes('lang=en') || hash.includes('lang=en') || search.includes('locale=en')) return 'en';
  if (search.includes('lang=ar') || hash.includes('lang=ar') || search.includes('locale=ar')) return 'ar';
  if (search.includes('lang=tr') || hash.includes('lang=tr') || search.includes('locale=tr')) return 'tr';

  // 2. Language domains / subdomains.
  // iremcomfort.tr is treated as Turkish. iremcomfort.en is supported by the
  // application if a resolvable domain/proxy is configured for it.
  if (hostname === 'iremcomfort.tr' || hostname.endsWith('.iremcomfort.tr')) return 'tr';
  if (hostname === 'iremcomfort.en' || hostname.endsWith('.iremcomfort.en')) return 'en';

  if (
    hostname.endsWith('.en') || 
    hostname.startsWith('en.') || 
    hostname.includes('.en.') || 
    hostname.includes('iremcomfort.en') ||
    hostname.includes('iremcomfrot.en') ||
    hostname.includes('iremcomfort-en')
  ) {
    return 'en';
  }

  // 3. Arabic domain / subdomain / path (ocm, *.ar, ar.*, com.ar, iremcomfort.ar, iremcomfrot.ar, /ar)
  if (
    hostname.endsWith('.ar') || 
    hostname.startsWith('ar.') || 
    hostname.includes('.ar.') || 
    hostname.includes('com.ar') || 
    hostname.includes('iremcomfort.ar') ||
    hostname.includes('iremcomfrot.ar') ||
    hostname.includes('ocm') ||
    hostname.includes('ar-') ||
    pathname.includes('ocm') ||
    pathname === '/ar' ||
    pathname.startsWith('/ar/')
  ) {
    return 'ar';
  }

  // 4. Path prefix
  if (pathname === '/en' || pathname.startsWith('/en/')) return 'en';

  // 5. Stored preference
  try {
    const saved = localStorage.getItem('irem_comfort_lang');
    if (saved === 'en' || saved === 'ar' || saved === 'tr') {
      return saved as Language;
    }
  } catch (e) {}

  return 'tr';
};

async function uploadImageToGithub(dataUrl: string, folder: string = "site_images"): Promise<string> {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith("data:image/")) {
    return dataUrl;
  }
  try {
    const res = await fetch('/api/upload-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl, folder })
    });
    const data = await res.json();
    if (data?.success && data?.url) {
      return data.url;
    }
  } catch (err) {
    console.error("Error uploading image to GitHub via API:", err);
  }
  return dataUrl;
}

export interface AppImages {
  heroImage: string;
  homeSecondaryImage: string;
  aboutImage: string;
  craftsmanshipImages: Record<string, string>; // step number -> image url
  craftsmanshipHeroImage: string; // Atölye sayfası üst banner görseli
  collectionImages: Record<string, { image: string; secondaryImage?: string }>; // item id -> images
}

const DEFAULT_HERO_IMAGE = '';
const DEFAULT_ABOUT_IMAGE = '';

export const DEFAULT_HERO_CONFIG: HeroConfig = {
  badgeText: 'Kuruluş 1993 • Manisa Ayakkabıcılar Sitesi İmalatı',
  title: 'Bayan Comfort Deri Sandalet & Terlik.',
  description: '%100 Hakiki deri saya, ortopedik kavisli anatomik taban ve Manisa atölyemizin usta el işçiliği. Gün boyu adımlarınıza hafiflik ve zarif konfor katan yeni sezon modellerimizi keşfedin.',
  primaryBtnText: 'Koleksiyonu Keşfet',
  secondaryBtnText: 'Atölyemiz',
  signatureModelTitle: 'Çift Tokalı Hakiki Deri Terlik',
  signatureModelSub: 'Yumuşak Dana Derisi Saya • Anatomik Yumuşak Konfor Taban'
};

export const DEFAULT_FAIR_CONFIG: FairConfig = {
  enabled: false,
  name: 'AYMOD Uluslararası Ayakkabı Moda Fuarı',
  location: 'İstanbul Fuar Merkezi (İFM) - Yeşilköy',
  standNumber: 'Hall 4 - Stand B214',
  startDate: '2026-08-20',
  endDate: '2026-08-23',
  description: 'İrem Comfort olarak 2026-2027 Sezonu Erkek & Kadın Hakiki Deri Terlik, Sandalet ve Ortopedik Comfort koleksiyonumuzu sergiliyoruz. Tüm iş ortaklarımızı standımıza bekleriz.',
  posterUrl: '',
  qrCodeUrl: 'https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=https://iremcomfort.com/fuar-stanti',
  badgeText: 'RESMİ FUAR DAVETİ',
  whatsappContact: '905330297125'
};

export const DEFAULT_ABOUT_SLIDES: AboutSlide[] = [
  {
    id: 'slide-1',
    image: '',
    badge: 'İREM COMFORT • MANİSA',
    title: 'Hakiki Deri.',
    subtitle: 'Doğal Konfor.',
    alt: 'İrem Comfort Hakiki Deri Bayan Sandalet Model'
  },
  {
    id: 'slide-2',
    image: '',
    badge: '%100 HAKİKİ SAYA',
    title: '%100 Hakiki Deri',
    subtitle: 'Nefes Alan Yumuşak Dana ve Kuzu Derisi',
    alt: 'Manisa Atölyesi Hakiki Deri Doku Yakın Çekim'
  },
  {
    id: 'slide-3',
    image: '',
    badge: 'MANİSA ATÖLYESİ',
    title: "Manisa'da Üretiliyor",
    subtitle: 'Usta Ellerin Geleneksel Dikiş Zanaatı',
    alt: 'Manisa Ayakkabıcılar Sitesi Deri Zanaatkarlığı'
  },
  {
    id: 'slide-4',
    image: '',
    badge: 'ORTOPEDİK TABAN',
    title: 'Anatomik Konfor',
    subtitle: 'Ayak Kavisini Destekleyen Esnek Taban Structure',
    alt: 'Anatomik Ortopedik Taban Mimarisi Yakın Çekim'
  }
];

const getDefaultImages = (): AppImages => {
  const craftMap: Record<string, string> = {};
  CRAFTSMANSHIP_STEPS.forEach(step => {
    craftMap[step.number] = step.image;
  });

  const collMap: Record<string, { image: string; secondaryImage?: string }> = {};
  COLLECTION_ITEMS.forEach(item => {
    collMap[item.id] = {
      image: item.image,
      secondaryImage: item.secondaryImage
    };
  });

  return {
    heroImage: DEFAULT_HERO_IMAGE,
    homeSecondaryImage: '',
    aboutImage: DEFAULT_ABOUT_IMAGE,
    craftsmanshipImages: craftMap,
    craftsmanshipHeroImage: '',
    collectionImages: collMap
  };
};

export interface DeploymentProgress {
  id?: string;
  repo?: string;
  branch?: string;
  status: 'VALIDATING' | 'UPLOADING' | 'COMMITTED' | 'WAITING_VERCEL' | 'BUILDING' | 'DEPLOYING' | 'READY' | 'ERROR';
  stepIndex: number;
  logs: string[];
  durationSeconds?: number;
  durationString?: string;
  error?: string;
}

interface ImageContextType {
  images: AppImages;
  updateHeroImage: (url: string) => void;
  updateHomeVisual: (field: 'heroImage' | 'homeSecondaryImage', url: string) => void;
  updateAboutImage: (url: string) => void;
  updateCraftsmanshipImage: (stepNumber: string, url: string) => void;
  updateCraftsmanshipHeroImage: (url: string) => void;
  updateCollectionImage: (itemId: string, field: 'image' | 'secondaryImage', url: string) => void;
  resetAllImages: () => void;
  
  // Hero Text & Banner Config
  heroConfig: HeroConfig;
  rawHeroConfig?: HeroConfig;
  updateHeroConfig: (newConfig: Partial<HeroConfig>) => void;
  resetHeroConfig: () => void;

  // Fair Config
  fairConfig: FairConfig;
  updateFairConfig: (newConfig: Partial<FairConfig>) => void;
  resetFairConfig: () => void;

  // Contact Info Config
  contactData: ContactInfo;
  updateContactData: (newContact: Partial<ContactInfo>) => void;
  resetContactData: () => void;

  // Announcements Ticker Config
  announcements: string[];
  rawAnnouncements?: string[];
  updateAnnouncements: (list: string[]) => void;
  resetAnnouncements: () => void;

  // Collection Items Dynamic Store
  collectionItems: CollectionItem[];
  updateCollectionItem: (itemId: string, newItem: Partial<CollectionItem>) => void;
  addCollectionItem: (newItem: Omit<CollectionItem, 'id'>) => void;
  deleteCollectionItem: (itemId: string) => void;
  resetCollectionItems: () => void;

  // Craftsmanship Steps Dynamic Store
  craftsmanshipSteps: CraftsmanshipStep[];
  rawCraftsmanshipSteps?: CraftsmanshipStep[];
  updateCraftsmanshipStep: (stepNumber: string, newStep: Partial<CraftsmanshipStep>) => void;
  resetCraftsmanshipSteps: () => void;

  // FAQ Items Dynamic Store
  faqItems: FaqItem[];
  rawFaqItems?: FaqItem[];
  updateFaqItem: (id: string, newFaq: Partial<FaqItem>) => void;
  addFaqItem: (newFaq: Omit<FaqItem, 'id'>) => void;
  deleteFaqItem: (id: string) => void;
  resetFaqItems: () => void;

  // About Section Slides Dynamic Store
  aboutSlides: AboutSlide[];
  rawAboutSlides?: AboutSlide[];
  updateAboutSlide: (id: string, newSlide: Partial<AboutSlide>) => void;
  addAboutSlide: (newSlide: Omit<AboutSlide, 'id'>) => void;
  deleteAboutSlide: (id: string) => void;
  moveAboutSlide: (id: string, direction: 'up' | 'down') => void;
  resetAboutSlides: () => void;

  // System & Deploy Store
  systemConfig: SystemConfig;
  updateSystemConfig: (newConfig: Partial<SystemConfig>) => void;
  triggerDeploy: (
    commitMessage?: string,
    customToken?: string,
    onProgress?: (progress: DeploymentProgress) => void
  ) => Promise<{ success: boolean; message: string; logs?: string[]; durationString?: string; error?: string }>;

  // SEO, Robots & Sitemap Store
  seoConfig: SeoConfig;
  updateSeoConfig: (newConfig: Partial<SeoConfig>) => void;
  resetSeoConfig: () => void;

  // Theme & Color Store
  themeConfig: ThemeConfig;
  updateThemeConfig: (newConfig: Partial<ThemeConfig>) => void;
  resetThemeConfig: () => void;

  // Homepage Section Order Store
  sectionOrder: SectionOrderItem[];
  updateSectionOrder: (newOrder: SectionOrderItem[]) => void;
  moveSection: (id: string, direction: 'up' | 'down') => void;
  toggleSectionEnabled: (id: string) => void;
  resetSectionOrder: () => void;

  // Multi-Language i18n Store
  language: Language;
  setLanguage: (lang: Language) => void;
  t: TranslationDictionary;

  // Testimonials & Reviews Store
  testimonials: TestimonialItem[];
  addTestimonial: (item: Omit<TestimonialItem, 'id'>) => void;
  updateTestimonial: (id: string, updated: Partial<TestimonialItem>) => void;
  deleteTestimonial: (id: string) => void;
  resetTestimonials: () => void;

  // Analytics & Event Counter Metrics Store
  analytics: AnalyticsMetrics;
  trackEvent: (event: keyof AnalyticsMetrics) => void;

  // Dirty State & Immutable Deep Merge Store
  isDirty: boolean;
  setIsDirty: (dirty: boolean) => void;
  markDirty: () => void;
  markClean: () => void;
  getCurrentAdminState: (additionalState?: Record<string, any>) => Record<string, any>;
  restoreFullBackup: (backup: Record<string, any>) => Promise<{ success: boolean; restoredCount: number; message: string }>;
  saveAllChanges: (additionalState?: Record<string, any>) => Promise<{ success: boolean; message: string }>;
  discardUnsavedChanges: () => Promise<void>;

  isManagerOpen: boolean;
  setIsManagerOpen: (open: boolean) => void;

  // Single Source of Truth Initial Loading Gate
  isSettingsLoaded: boolean;
}

export const DEFAULT_THEME_CONFIG: ThemeConfig = {
  preset: 'lux-gold',
  primaryColor: '#0A2D6F',
  accentColor: '#D4AF37',
  backgroundColor: '#FFFFFF',
  textColor: '#111111',
  headerBg: '#062050'
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'lux-gold',
    name: 'Altın & Deri Lüks (Varsayılan)',
    description: 'Lacivert zemin, kelebek altın detaylar, klasik Manisa ayakkabı amblemi',
    primaryColor: '#0A2D6F',
    accentColor: '#D4AF37',
    backgroundColor: '#FFFFFF',
    textColor: '#111111',
    headerBg: '#062050',
    previewGradient: 'from-[#0A2D6F] to-[#D4AF37]'
  },
  {
    id: 'dark-bordeaux',
    name: 'Gece Siyahı & Bordo Elegant',
    description: 'Mat kütle siyahı, koyu bordo dikiş vurguları ve asil tasarım',
    primaryColor: '#18181B',
    accentColor: '#991B1B',
    backgroundColor: '#FAFAFA',
    textColor: '#18181B',
    headerBg: '#0F0F10',
    previewGradient: 'from-[#18181B] to-[#991B1B]'
  },
  {
    id: 'emerald-gold',
    name: 'Zümrüt Yeşil & Altın Klasik',
    description: 'Koyu zümrüt yeşili ve kehribar altın dokusu ile organik konfor hissi',
    primaryColor: '#064E3B',
    accentColor: '#D97706',
    backgroundColor: '#F8FAF9',
    textColor: '#0F172A',
    headerBg: '#022C22',
    previewGradient: 'from-[#064E3B] to-[#D97706]'
  },
  {
    id: 'leather-brown',
    name: 'Atölye Taba & Hakiki Deri Kahve',
    description: 'Hakiki taba deri tonları, zanaat ruhunu yansıtan sıcak doğal renkler',
    primaryColor: '#3F2E21',
    accentColor: '#C59B27',
    backgroundColor: '#FAF7F2',
    textColor: '#271D16',
    headerBg: '#281D15',
    previewGradient: 'from-[#3F2E21] to-[#C59B27]'
  },
  {
    id: 'ocean-copper',
    name: 'Deniz Mavisi & Bakır Comfort',
    description: 'Ferah deniz mavisi ve bakır şerit tonlarıyla ferah yazlık konsept',
    primaryColor: '#0284C7',
    accentColor: '#D97706',
    backgroundColor: '#F0F9FF',
    textColor: '#0F172A',
    headerBg: '#075985',
    previewGradient: 'from-[#0284C7] to-[#D97706]'
  }
];

export const DEFAULT_SECTION_ORDER: SectionOrderItem[] = [
  { id: 'hero', title: 'Hero (Ana Karşılama)', subtitle: 'Slogan, butonlar ve öne çıkan hakiki deri terlik görseli', enabled: true },
  { id: 'about', title: 'Hakkımızda & Hikayemiz', subtitle: 'Manisa imalatı, 1993\'ten beri miras ve slayt galeri', enabled: true },
  { id: 'collection', title: 'Koleksiyon & Ürünlerimiz', subtitle: 'Sandalet ve terlik ürün kartları, kategori filtreleri', enabled: true },
  { id: 'craftsmanship', title: 'Zanaat & Atölye Süreci', subtitle: 'Elde kesim, saya dikim, ortopedik montaj adımları', enabled: true },
  { id: 'why-us', title: 'Neden İrem Comfort', subtitle: 'Anatomik taban, %100 hakiki saya, toptan avantajlar', enabled: true },
  { id: 'testimonials', title: 'Müşteri Yorumları & Referanslar', subtitle: 'Toptan butik ve perakende müşteri geri bildirimleri', enabled: true },
  { id: 'contact', title: 'İletişim & Konum', subtitle: 'WhatsApp, showroom adresi, harita ve mesaj formu', enabled: true },
  { id: 'faq', title: 'Sıkça Sorulan Sorular (SSS)', subtitle: 'Toptan sipariş, kalıp, kargo ve deri bakımı rehberi', enabled: true },
  { id: 'newsletter', title: 'E-Bülten & Kataloğ', subtitle: 'E-posta e-bülten kayıt alanı ve dijital katalog indirme', enabled: true }
];

export const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
  maxWaitTimeSeconds: 120,
  isDeploying: false,
  lastDeployedAt: null,
  deployingMessage: "Website update is in progress.\nThe new version will be available in about 1 minute.",
  githubRepo: "HESAPiX/irem-comfort",
  githubBranch: "main",
  stage1Text: "Sitemizin güncellenmesi tamamlanıyor, beklediğiniz için teşekkürler.",
  stage2Text: "Sitemiz güncellendi, hoş geldiniz!",
  deploymentVideo: "",
  enableDeploymentIntro: false,
  videoVolume: 0.8,
  loopVideo: false,
  autoplayVideo: true,
  mutedVideo: true,
  skipButton: true,
  fadeDuration: 800,
  minLoadingTime: 3,
  deploymentRevision: "v1.0.0",
  isOnboardingCompleted: true
};

export const DEFAULT_SEO_CONFIG: SeoConfig = {
  metaTitle: "İrem Comfort — Bayan Hakiki Deri Terlik & Sandalet | Manisa İmalatı",
  metaDescription: "1993'ten beri Manisa Ayakkabıcılar Sitesi'nde imal edilen %100 hakiki deri bayan ortopedik terlik ve sandalet modelleri.",
  metaKeywords: "irem comfort, hakiki deri terlik, bayan terlik, ortopedik sandalet, manisa ayakkabı, imalat",
  ogImage: "/uploads/logo/irem-comfort-logo.jpg",
  canonicalUrl: "https://iremcomfort.com",
  robotsTxt: "User-agent: *\nAllow: /\nSitemap: https://iremcomfort.com/sitemap.xml",
  sitemapXml: ""
};

const ImageContext = createContext<ImageContextType | undefined>(undefined);

const LOCAL_STORAGE_KEY = 'irem_comfort_app_images_v1';
const LOCAL_STORAGE_HERO_KEY = 'irem_comfort_hero_config_v1';
const LOCAL_STORAGE_FAIR_KEY = 'irem_comfort_fair_config_v1';
const LOCAL_STORAGE_CONTACT_KEY = 'irem_comfort_contact_v1';
const LOCAL_STORAGE_ANNOUNCEMENTS_KEY = 'irem_comfort_announcements_v1';
const LOCAL_STORAGE_COLLECTION_KEY = 'irem_comfort_collection_items_v1';
const LOCAL_STORAGE_CRAFTSMANSHIP_KEY = 'irem_comfort_craftsmanship_v1';
const LOCAL_STORAGE_FAQ_KEY = 'irem_comfort_faq_v1';
const LOCAL_STORAGE_ABOUT_SLIDES_KEY = 'irem_comfort_about_slides_v1';

// Legacy Trendyol imports could create several products in the same millisecond,
// giving them identical IDs. Repair duplicate/missing IDs deterministically so
// each product can be edited, moved, and deleted independently.
const ensureUniqueCollectionItemIds = (items: CollectionItem[]): CollectionItem[] => {
  const usedIds = new Set<string>();
  return items.map((item, index) => {
    const currentId = String(item?.id ?? '').trim();
    if (currentId && !usedIds.has(currentId)) {
      usedIds.add(currentId);
      return item;
    }

    const slug = String(item?.modelCode || item?.name || 'product')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'product';
    const baseId = `product-${slug}-${index + 1}`;
    let nextId = baseId;
    let suffix = 1;
    while (usedIds.has(nextId)) nextId = `${baseId}-${suffix++}`;
    usedIds.add(nextId);
    return { ...item, id: nextId };
  });
};

const createCollectionItemId = (): string => {
  const uniquePart = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `item-${uniquePart}`;
};


export const ImageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [images, setImages] = useState<AppImages>(() => getDefaultImages());
  const [heroConfig, setHeroConfig] = useState<HeroConfig>(DEFAULT_HERO_CONFIG);
  const [fairConfig, setFairConfig] = useState<FairConfig>(DEFAULT_FAIR_CONFIG);
  const [contactData, setContactData] = useState<ContactInfo>(CONTACT_DATA);
  const [announcements, setAnnouncements] = useState<string[]>(ANNOUNCEMENT_TICKER);
  const [collectionItems, setCollectionItems] = useState<CollectionItem[]>(COLLECTION_ITEMS);
  const [craftsmanshipSteps, setCraftsmanshipSteps] = useState<CraftsmanshipStep[]>(CRAFTSMANSHIP_STEPS);
  const [faqItems, setFaqItems] = useState<FaqItem[]>(DEFAULT_FAQ_ITEMS);
  const [aboutSlides, setAboutSlides] = useState<AboutSlide[]>(DEFAULT_ABOUT_SLIDES);
  const [systemConfig, setSystemConfig] = useState<SystemConfig>(DEFAULT_SYSTEM_CONFIG);
  const [seoConfig, setSeoConfig] = useState<SeoConfig>(DEFAULT_SEO_CONFIG);
  const [themeConfig, setThemeConfig] = useState<ThemeConfig>(DEFAULT_THEME_CONFIG);
  const [sectionOrder, setSectionOrder] = useState<SectionOrderItem[]>(DEFAULT_SECTION_ORDER);
  const [testimonials, setTestimonials] = useState<TestimonialItem[]>(DEFAULT_TESTIMONIALS);
  const [language, setLanguageState] = useState<Language>(() => detectInitialLanguage());
  const [analytics, setAnalytics] = useState<AnalyticsMetrics>(() => {
    try {
      const saved = localStorage.getItem('irem_analytics_metrics_v1');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return {
      totalVisitors: 142,
      fairModalOpens: 45,
      fairCuts: 32,
      whatsappClicks: 68,
      catalogDownloads: 53
    };
  });
  const [isManagerOpen, setIsManagerOpen] = useState(false);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    try {
      localStorage.setItem('irem_comfort_lang', lang);
    } catch (e) {}
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, []);

  // Apply the selected language to the entire rendered site, not only the
  // announcement ticker and the handful of CMS fields with static dictionaries.
  // The observer also translates route changes, modals, product cards and lazy CMS content.
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    return installPageTranslation(language);
  }, [language]);

  const t = TRANSLATIONS[language] || TRANSLATIONS.tr;

  // Dynamically translated data based on current active language
  const displayHeroConfig = React.useMemo(() => getTranslatedHero(heroConfig, language), [heroConfig, language]);
  const displayCraftsmanshipSteps = React.useMemo(() => getTranslatedCraftsmanshipSteps(craftsmanshipSteps, language), [craftsmanshipSteps, language]);
  const displayFaqItems = React.useMemo(() => getTranslatedFaqItems(faqItems, language), [faqItems, language]);
  const displayAboutSlides = React.useMemo(() => getTranslatedAboutSlides(aboutSlides, language), [aboutSlides, language]);
  const displayAnnouncements = React.useMemo(() => getTranslatedAnnouncements(announcements, language), [announcements, language]);

  const trackEvent = useCallback((event: keyof AnalyticsMetrics) => {
    setAnalytics(prev => {
      const next = { ...prev, [event]: (prev[event] || 0) + 1 };
      try {
        localStorage.setItem('irem_analytics_metrics_v1', JSON.stringify(next));
      } catch (e) {}
      return next;
    });
  }, []);

  // Track initial visitor count
  useEffect(() => {
    const sessionKey = 'irem_visited_session';
    if (!sessionStorage.getItem(sessionKey)) {
      sessionStorage.setItem(sessionKey, 'true');
      trackEvent('totalVisitors');
    }
  }, [trackEvent]);

  // Inject GA script if ID present
  useEffect(() => {
    if (seoConfig?.gaTrackingId) {
      const gaId = seoConfig.gaTrackingId.trim();
      if (gaId && !document.getElementById('ga-gtag-script')) {
        const script1 = document.createElement('script');
        script1.id = 'ga-gtag-script';
        script1.async = true;
        script1.src = `https://www.googletagmanager.com/gtag/js?id=${gaId}`;
        document.head.appendChild(script1);

        const script2 = document.createElement('script');
        script2.id = 'ga-gtag-inline';
        script2.innerHTML = `
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${gaId}');
        `;
        document.head.appendChild(script2);
      }
    }
  }, [seoConfig?.gaTrackingId]);

  // Single Source of Truth Loading Gate
  const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);

  // Dirty State & Deep Merge Save Ref
  const [isDirty, setIsDirty] = useState(false);
  const markDirty = useCallback(() => setIsDirty(true), []);
  const markClean = useCallback(() => setIsDirty(false), []);
  const lastSavedSettingsRef = useRef<any>(null);
  const lastUpdatedTimestampRef = useRef<number>(0);

  // Initial load from local draft cache if available
  useEffect(() => {
    try {
      const draft = localStorage.getItem('ic_admin_draft_settings_v1');
      if (draft) {
        const s = JSON.parse(draft);
        if (s._updatedAt) {
          lastUpdatedTimestampRef.current = s._updatedAt;
          lastSavedSettingsRef.current = s;
        }
        if (s.images) setImages(s.images);
        if (s.heroConfig) setHeroConfig(s.heroConfig);
        if (s.fairConfig) setFairConfig(s.fairConfig);
        if (s.contactData) setContactData(({...s.contactData} as any));
        if (s.announcements) setAnnouncements(s.announcements);
        if (s.collectionItems) {
          const normalizedCollectionItems = ensureUniqueCollectionItemIds(s.collectionItems);
          setCollectionItems(normalizedCollectionItems);
          if (normalizedCollectionItems.some((item, index) => item.id !== s.collectionItems[index]?.id)) {
            s.collectionItems = normalizedCollectionItems;
            try { localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(s)); } catch (e) {}
          }
        }
        if (s.craftsmanshipSteps) setCraftsmanshipSteps(s.craftsmanshipSteps);
        if (s.faqItems) setFaqItems(s.faqItems);
        if (s.aboutSlides) setAboutSlides(s.aboutSlides);
        if (s.systemConfig) setSystemConfig(prev => ({ ...prev, ...s.systemConfig }));
        if (s.seoConfig) setSeoConfig(prev => ({ ...prev, ...s.seoConfig }));
        if (s.themeConfig) setThemeConfig(prev => ({ ...prev, ...s.themeConfig }));
        if (s.sectionOrder && Array.isArray(s.sectionOrder)) setSectionOrder(s.sectionOrder);
        if (s.testimonials && Array.isArray(s.testimonials)) setTestimonials(s.testimonials);
      }
    } catch (e) {}
  }, []);

  // Apply dynamic theme CSS custom properties to document root
  useEffect(() => {
    if (themeConfig) {
      document.documentElement.style.setProperty('--primary', themeConfig.primaryColor);
      document.documentElement.style.setProperty('--accent', themeConfig.accentColor);
      document.documentElement.style.setProperty('--bg-light', themeConfig.backgroundColor);
      document.documentElement.style.setProperty('--text-dark', themeConfig.textColor);
      document.documentElement.style.setProperty('--header-bg', themeConfig.headerBg);
    }
  }, [themeConfig]);

  // Clear legacy LocalStorage keys so they never interfere with server settings
  useEffect(() => {
    try {
      [
        'irem_comfort_app_images_v1',
        'irem_comfort_hero_config_v1',
        'irem_comfort_fair_config_v1',
        'irem_comfort_contact_v1',
        'irem_comfort_announcements_v1',
        'irem_comfort_collection_items_v1',
        'irem_comfort_craftsmanship_v1',
        'irem_comfort_faq_v1',
        'irem_comfort_about_slides_v1',
        'irem_admin_session',
        'ic_cms_admin_settings_v2d',
        'ic_cms_config_center_v6',
        'irem_contact_leads',
        'irem_newsletter_subscribers'
      ].forEach(k => localStorage.removeItem(k));
    } catch (e) {}
  }, []);

  // Real-time synchronization using server settings endpoint
  useEffect(() => {
    let isMounted = true;
    const fetchSettings = () => {
      if (isDirty) {
        if (isMounted) setIsSettingsLoaded(true);
        return;
      }
      fetch('/api/settings')
        .then(res => res.json())
        .then(data => {
          if (data?.success && data?.settings && isMounted) {
            const s = data.settings;
            const incomingTimestamp = s._updatedAt || 0;
            const currentLocalTimestamp = lastUpdatedTimestampRef.current || lastSavedSettingsRef.current?._updatedAt || 0;

            // PREVENT STALE RESPONSE FROM OVERWRITING NEWER LOCAL/SAVED STATE
            if (incomingTimestamp > 0 && currentLocalTimestamp > 0 && incomingTimestamp < currentLocalTimestamp) {
              return;
            }

            if (incomingTimestamp > 0) {
              lastUpdatedTimestampRef.current = Math.max(lastUpdatedTimestampRef.current, incomingTimestamp);
            }
            lastSavedSettingsRef.current = s;
            try {
              localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(s));
            } catch (e) {}
            if (s.images) setImages(s.images);
            if (s.heroConfig) setHeroConfig(s.heroConfig);
            if (s.fairConfig) setFairConfig(s.fairConfig);
            if (s.contactData) setContactData(({...s.contactData} as any));
            if (s.announcements) setAnnouncements(s.announcements.filter((x:any)=>!String(x).toLowerCase().includes('trendyol')));
            if (s.collectionItems) {
              const normalizedCollectionItems = ensureUniqueCollectionItemIds(s.collectionItems);
              setCollectionItems(normalizedCollectionItems);
              if (normalizedCollectionItems.some((item, index) => item.id !== s.collectionItems[index]?.id)) {
                saveSection('collectionItems', { collectionItems: normalizedCollectionItems });
              }
            }
            if (s.craftsmanshipSteps) setCraftsmanshipSteps(s.craftsmanshipSteps);
            if (s.faqItems) setFaqItems(s.faqItems);
            if (s.aboutSlides) setAboutSlides(s.aboutSlides);
            if (s.systemConfig) setSystemConfig(prev => ({ ...prev, ...s.systemConfig }));
            if (s.seoConfig) setSeoConfig(prev => ({ ...prev, ...s.seoConfig }));
            if (s.themeConfig) setThemeConfig(prev => ({ ...prev, ...s.themeConfig }));
            if (s.sectionOrder && Array.isArray(s.sectionOrder)) setSectionOrder(s.sectionOrder);
            if (s.testimonials && Array.isArray(s.testimonials)) setTestimonials(s.testimonials);
          }
        })
        .catch(err => {
          console.warn("Initial settings fetch error:", err);
        })
        .finally(() => {
          if (isMounted) {
            setIsSettingsLoaded(true);
          }
        });
    };

    fetchSettings();
    const interval = setInterval(fetchSettings, 5000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [isDirty]);

  // Save specific section to backend server & local file
  const saveSection = async (sectionName: string, dataObj: Record<string, any>, publish: boolean = false) => {
    let payload = dataObj[sectionName] !== undefined ? dataObj[sectionName] : dataObj;
    if (sectionName === 'collectionItems' && Array.isArray(payload)) {
      payload = ensureUniqueCollectionItemIds(payload);
    }
    const updatedAt = Date.now();
    lastUpdatedTimestampRef.current = updatedAt;

    try {
      const saved = JSON.parse(localStorage.getItem('ic_admin_draft_settings_v1') || '{}');
      saved[sectionName] = payload;
      saved._updatedAt = updatedAt;
      localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(saved));
    } catch (e) {}

    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: sectionName, data: payload, publish, _updatedAt: updatedAt }),
    })
      .then(res => res.json())
      .then(data => {
        if (data?.success && data?.settings) {
          const serverUpdatedAt = data.settings._updatedAt || data._updatedAt || updatedAt;
          if (serverUpdatedAt >= (lastUpdatedTimestampRef.current || 0)) {
            lastSavedSettingsRef.current = { ...data.settings, _updatedAt: serverUpdatedAt };
            try {
              localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(lastSavedSettingsRef.current));
            } catch (e) {}
          }
        }
      })
      .catch(err => console.error("Failed saving section to server route:", err));
  };

  const updateHeroImage = async (url: string) => {
    setIsDirty(true);
    const cleanUrl = await uploadImageToGithub(url, 'hero');
    setImages(prev => {
      const next = { ...prev, heroImage: cleanUrl };
      saveSection('images', { images: next });
      return next;
    });
  };

  const updateHomeVisual = async (field: 'heroImage' | 'homeSecondaryImage', url: string) => {
    setIsDirty(true);
    const cleanUrl = await uploadImageToGithub(url, field === 'heroImage' ? 'hero' : 'home');
    setImages(prev => {
      const next = { ...prev, [field]: cleanUrl };
      saveSection('images', { images: next });
      return next;
    });
  };

  const updateAboutImage = async (url: string) => {
    setIsDirty(true);
    const cleanUrl = await uploadImageToGithub(url, 'about');
    setImages(prev => {
      const next = { ...prev, aboutImage: cleanUrl };
      saveSection('images', { images: next });
      return next;
    });
  };

  const updateCraftsmanshipImage = async (stepNumber: string, url: string) => {
    setIsDirty(true);
    const cleanUrl = await uploadImageToGithub(url, 'craftsmanship');
    setImages(prev => {
      const next = {
        ...prev,
        craftsmanshipImages: {
          ...prev.craftsmanshipImages,
          [stepNumber]: cleanUrl
        }
      };
      saveSection('images', { images: next });
      return next;
    });
  };

  const updateCraftsmanshipHeroImage = async (url: string) => {
    setIsDirty(true);
    const cleanUrl = await uploadImageToGithub(url, 'craftsmanship');
    setImages(prev => {
      const next = { ...prev, craftsmanshipHeroImage: cleanUrl };
      saveSection('images', { images: next });
      return next;
    });
  };

  const updateCollectionImage = async (itemId: string, field: 'image' | 'secondaryImage', url: string) => {
    setIsDirty(true);
    const cleanUrl = await uploadImageToGithub(url, 'products');
    setImages(prev => {
      const next = {
        ...prev,
        collectionImages: {
          ...prev.collectionImages,
          [itemId]: {
            ...prev.collectionImages[itemId],
            [field]: cleanUrl
          }
        }
      };
      saveSection('images', { images: next });
      return next;
    });

    setCollectionItems(prev => {
      const normalized = ensureUniqueCollectionItemIds(prev);
      const next = normalized.map(item => item.id === itemId ? { ...item, [field]: cleanUrl } : item);
      saveSection('collectionItems', { collectionItems: next });
      return next;
    });
  };

  const resetAllImages = () => {
    setIsDirty(true);
    const defaults = getDefaultImages();
    setImages(defaults);
    saveSection('images', { images: defaults });
  };

  const updateHeroConfig = (newConfig: Partial<HeroConfig>) => {
    setIsDirty(true);
    setHeroConfig(prev => {
      const next = deepMerge(prev, newConfig);
      saveSection('heroConfig', { heroConfig: next });
      return next;
    });
  };

  const resetHeroConfig = () => {
    setIsDirty(true);
    setHeroConfig(DEFAULT_HERO_CONFIG);
    saveSection('heroConfig', { heroConfig: DEFAULT_HERO_CONFIG });
  };

  const updateFairConfig = async (newConfig: Partial<FairConfig>) => {
    setIsDirty(true);
    const processed = { ...newConfig };
    if (processed.posterUrl && processed.posterUrl.startsWith('data:image/')) {
      processed.posterUrl = await uploadImageToGithub(processed.posterUrl, 'fair');
    }
    if (processed.qrCodeUrl && processed.qrCodeUrl.startsWith('data:image/')) {
      processed.qrCodeUrl = await uploadImageToGithub(processed.qrCodeUrl, 'fair');
    }
    setFairConfig(prev => {
      const next = deepMerge(prev, processed);
      saveSection('fairConfig', { fairConfig: next });
      return next;
    });
  };

  const resetFairConfig = () => {
    setIsDirty(true);
    setFairConfig(DEFAULT_FAIR_CONFIG);
    saveSection('fairConfig', { fairConfig: DEFAULT_FAIR_CONFIG });
  };

  const updateContactData = (newContact: Partial<ContactInfo>) => {
    setIsDirty(true);
    setContactData(prev => {
      const next = deepMerge(prev, newContact);
      saveSection('contactData', { contactData: next });
      return next;
    });
  };

  const resetContactData = () => {
    setIsDirty(true);
    setContactData(CONTACT_DATA);
    saveSection('contactData', { contactData: CONTACT_DATA });
  };

  const updateAnnouncements = (list: string[]) => {
    setIsDirty(true);
    setAnnouncements(list);
    saveSection('announcements', { announcements: list });
  };

  const resetAnnouncements = () => {
    setIsDirty(true);
    setAnnouncements(ANNOUNCEMENT_TICKER);
    saveSection('announcements', { announcements: ANNOUNCEMENT_TICKER });
  };

  const updateCollectionItem = async (itemId: string, newItem: Partial<CollectionItem>) => {
    setIsDirty(true);
    const itemToSave = { ...newItem };
    if (itemToSave.image && itemToSave.image.startsWith('data:image/')) {
      itemToSave.image = await uploadImageToGithub(itemToSave.image, 'products');
    }
    if (itemToSave.secondaryImage && itemToSave.secondaryImage.startsWith('data:image/')) {
      itemToSave.secondaryImage = await uploadImageToGithub(itemToSave.secondaryImage, 'products');
    }
    setCollectionItems(prev => {
      const normalized = ensureUniqueCollectionItemIds(prev);
      const targetIndex = prev.findIndex(item => item.id === itemId);
      const next = normalized.map((item, index) => index === targetIndex ? deepMerge(item, itemToSave) : item);
      saveSection('collectionItems', { collectionItems: next });
      return next;
    });
  };

  const addCollectionItem = async (newItem: Omit<CollectionItem, 'id'>) => {
    setIsDirty(true);
    const itemToSave = { ...newItem };
    if (itemToSave.image && itemToSave.image.startsWith('data:image/')) {
      itemToSave.image = await uploadImageToGithub(itemToSave.image, 'products');
    }
    if (itemToSave.secondaryImage && itemToSave.secondaryImage.startsWith('data:image/')) {
      itemToSave.secondaryImage = await uploadImageToGithub(itemToSave.secondaryImage, 'products');
    }
    setCollectionItems(prev => {
      const normalized = ensureUniqueCollectionItemIds(prev);
      let id = createCollectionItemId();
      while (normalized.some(item => item.id === id)) id = createCollectionItemId();
      const itemWithId: CollectionItem = { ...itemToSave, id };
      const next = [itemWithId, ...normalized];
      saveSection('collectionItems', { collectionItems: next });
      return next;
    });
  };

  const deleteCollectionItem = (itemId: string) => {
    setIsDirty(true);
    setCollectionItems(prev => {
      const targetIndex = prev.findIndex(item => item.id === itemId);
      const normalized = ensureUniqueCollectionItemIds(prev);
      const next = normalized.filter((_, index) => index !== targetIndex);
      saveSection('collectionItems', { collectionItems: next });
      return next;
    });
  };

  const resetCollectionItems = () => {
    setIsDirty(true);
    setCollectionItems(COLLECTION_ITEMS);
    saveSection('collectionItems', { collectionItems: COLLECTION_ITEMS });
  };

  const updateCraftsmanshipStep = async (stepNumber: string, newStep: Partial<CraftsmanshipStep>) => {
    setIsDirty(true);
    const stepToSave = { ...newStep };
    if (stepToSave.image && stepToSave.image.startsWith('data:image/')) {
      stepToSave.image = await uploadImageToGithub(stepToSave.image, 'craftsmanship');
    }
    setCraftsmanshipSteps(prev => {
      const next = prev.map(step => step.number === stepNumber ? deepMerge(step, stepToSave) : step);
      saveSection('craftsmanshipSteps', { craftsmanshipSteps: next });
      return next;
    });
  };

  const resetCraftsmanshipSteps = () => {
    setIsDirty(true);
    setCraftsmanshipSteps(CRAFTSMANSHIP_STEPS);
    saveSection('craftsmanshipSteps', { craftsmanshipSteps: CRAFTSMANSHIP_STEPS });
  };

  const updateFaqItem = (id: string, newFaq: Partial<FaqItem>) => {
    setIsDirty(true);
    setFaqItems(prev => {
      const next = prev.map(item => item.id === id ? deepMerge(item, newFaq) : item);
      saveSection('faqItems', { faqItems: next });
      return next;
    });
  };

  const addFaqItem = (newFaq: Omit<FaqItem, 'id'>) => {
    setIsDirty(true);
    setFaqItems(prev => {
      const newItem: FaqItem = {
        ...newFaq,
        id: `faq-${Date.now()}`
      };
      const next = [newItem, ...prev];
      saveSection('faqItems', { faqItems: next });
      return next;
    });
  };

  const deleteFaqItem = (id: string) => {
    setIsDirty(true);
    setFaqItems(prev => {
      const next = prev.filter(item => item.id !== id);
      saveSection('faqItems', { faqItems: next });
      return next;
    });
  };

  const resetFaqItems = () => {
    setIsDirty(true);
    setFaqItems(DEFAULT_FAQ_ITEMS);
    saveSection('faqItems', { faqItems: DEFAULT_FAQ_ITEMS });
  };

  const updateAboutSlide = async (id: string, newSlide: Partial<AboutSlide>) => {
    setIsDirty(true);
    const slideToSave = { ...newSlide };
    if (slideToSave.image && slideToSave.image.startsWith('data:image/')) {
      slideToSave.image = await uploadImageToGithub(slideToSave.image, 'about');
    }
    setAboutSlides(prev => {
      const next = prev.map(slide => slide.id === id ? deepMerge(slide, slideToSave) : slide);
      saveSection('aboutSlides', { aboutSlides: next });
      return next;
    });
  };

  const addAboutSlide = async (newSlide: Omit<AboutSlide, 'id'>) => {
    setIsDirty(true);
    const slideToSave = { ...newSlide };
    if (slideToSave.image && slideToSave.image.startsWith('data:image/')) {
      slideToSave.image = await uploadImageToGithub(slideToSave.image, 'about');
    }
    const newItem: AboutSlide = {
      ...slideToSave,
      id: `slide-${Date.now()}`
    };
    setAboutSlides(prev => {
      const next = [...prev, newItem];
      saveSection('aboutSlides', { aboutSlides: next });
      return next;
    });
  };

  const deleteAboutSlide = (id: string) => {
    setIsDirty(true);
    setAboutSlides(prev => {
      if (prev.length <= 1) return prev;
      const next = prev.filter(slide => slide.id !== id);
      saveSection('aboutSlides', { aboutSlides: next });
      return next;
    });
  };

  const moveAboutSlide = (id: string, direction: 'up' | 'down') => {
    setIsDirty(true);
    setAboutSlides(prev => {
      const index = prev.findIndex(s => s.id === id);
      if (index === -1) return prev;
      if (direction === 'up' && index === 0) return prev;
      if (direction === 'down' && index === prev.length - 1) return prev;

      const newIndex = direction === 'up' ? index - 1 : index + 1;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(newIndex, 0, moved);
      saveSection('aboutSlides', { aboutSlides: next });
      return next;
    });
  };

  const resetAboutSlides = () => {
    setIsDirty(true);
    setAboutSlides(DEFAULT_ABOUT_SLIDES);
    saveSection('aboutSlides', { aboutSlides: DEFAULT_ABOUT_SLIDES });
  };

  const updateSystemConfig = (newConfig: Partial<SystemConfig>) => {
    setSystemConfig(prev => {
      const next = deepMerge(prev, newConfig);
      saveSection('systemConfig', { systemConfig: next });
      return next;
    });
    setIsDirty(true);
  };

  const updateSeoConfig = (newConfig: Partial<SeoConfig>) => {
    setSeoConfig(prev => {
      const next = deepMerge(prev, newConfig);
      saveSection('seoConfig', { seoConfig: next });
      return next;
    });
    setIsDirty(true);
  };

  const resetSeoConfig = () => {
    setSeoConfig(DEFAULT_SEO_CONFIG);
    saveSection('seoConfig', { seoConfig: DEFAULT_SEO_CONFIG });
    setIsDirty(true);
  };

  const updateThemeConfig = (newConfig: Partial<ThemeConfig>) => {
    setThemeConfig(prev => {
      const next = deepMerge(prev, newConfig);
      saveSection('themeConfig', { themeConfig: next });
      return next;
    });
    setIsDirty(true);
  };

  const resetThemeConfig = () => {
    setThemeConfig(DEFAULT_THEME_CONFIG);
    saveSection('themeConfig', { themeConfig: DEFAULT_THEME_CONFIG });
    setIsDirty(true);
  };

  const updateSectionOrder = (newOrder: SectionOrderItem[]) => {
    setSectionOrder(newOrder);
    saveSection('sectionOrder', { sectionOrder: newOrder });
    setIsDirty(true);
  };

  const moveSection = (id: string, direction: 'up' | 'down') => {
    setSectionOrder(prev => {
      const idx = prev.findIndex(item => item.id === id);
      if (idx === -1) return prev;
      if (direction === 'up' && idx === 0) return prev;
      if (direction === 'down' && idx === prev.length - 1) return prev;

      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);

      saveSection('sectionOrder', { sectionOrder: next });
      return next;
    });
    setIsDirty(true);
  };

  const toggleSectionEnabled = (id: string) => {
    setSectionOrder(prev => {
      const next = prev.map(item => item.id === id ? { ...item, enabled: !item.enabled } : item);
      saveSection('sectionOrder', { sectionOrder: next });
      return next;
    });
    setIsDirty(true);
  };

  const resetSectionOrder = () => {
    setSectionOrder(DEFAULT_SECTION_ORDER);
    saveSection('sectionOrder', { sectionOrder: DEFAULT_SECTION_ORDER });
    setIsDirty(true);
  };

  const addTestimonial = (item: Omit<TestimonialItem, 'id'>) => {
    const newItem: TestimonialItem = {
      ...item,
      id: 'test-' + Date.now()
    };
    setTestimonials(prev => {
      const next = [newItem, ...prev];
      saveSection('testimonials', { testimonials: next });
      return next;
    });
    setIsDirty(true);
  };

  const updateTestimonial = (id: string, updated: Partial<TestimonialItem>) => {
    setTestimonials(prev => {
      const next = prev.map(item => item.id === id ? { ...item, ...updated } : item);
      saveSection('testimonials', { testimonials: next });
      return next;
    });
    setIsDirty(true);
  };

  const deleteTestimonial = (id: string) => {
    setTestimonials(prev => {
      const next = prev.filter(t => t.id !== id);
      saveSection('testimonials', { testimonials: next });
      return next;
    });
    setIsDirty(true);
  };

  const resetTestimonials = () => {
    setTestimonials(DEFAULT_TESTIMONIALS);
    saveSection('testimonials', { testimonials: DEFAULT_TESTIMONIALS });
    setIsDirty(true);
  };

  const getCurrentAdminState = useCallback((additionalState?: Record<string, any>) => {
    return {
      images,
      heroConfig,
      fairConfig,
      contactData,
      announcements,
      collectionItems,
      craftsmanshipSteps,
      faqItems,
      aboutSlides,
      systemConfig,
      seoConfig,
      themeConfig,
      sectionOrder,
      testimonials,
      ...(additionalState || {})
    };
  }, [
    images,
    heroConfig,
    fairConfig,
    contactData,
    announcements,
    collectionItems,
    craftsmanshipSteps,
    faqItems,
    aboutSlides,
    systemConfig,
    seoConfig,
    themeConfig,
    sectionOrder,
    testimonials
  ]);

  const restoreFullBackup = async (backup: Record<string, any>): Promise<{ success: boolean; restoredCount: number; message: string }> => {
    if (!backup || typeof backup !== 'object') {
      throw new Error('Geçersiz yedek verisi.');
    }

    const restoredCollectionItemsRaw = Array.isArray(backup.collectionItems)
      ? backup.collectionItems
      : (Array.isArray(backup.products) ? backup.products : null);

    if (!restoredCollectionItemsRaw) {
      throw new Error('Yedek dosyasında ürün listesi bulunamadı.');
    }
    const restoredCollectionItems = ensureUniqueCollectionItemIds(restoredCollectionItemsRaw);

    const restoredImages = backup.images && typeof backup.images === 'object' ? backup.images : images;
    const restoredHeroConfig = backup.heroConfig && typeof backup.heroConfig === 'object' ? backup.heroConfig : heroConfig;
    const restoredFairConfig = backup.fairConfig && typeof backup.fairConfig === 'object' ? backup.fairConfig : fairConfig;
    const restoredContactData = backup.contactData && typeof backup.contactData === 'object' ? backup.contactData : contactData;
    const restoredAnnouncements = Array.isArray(backup.announcements) ? backup.announcements : announcements;
    const restoredCraftsmanshipSteps = Array.isArray(backup.craftsmanshipSteps) ? backup.craftsmanshipSteps : craftsmanshipSteps;
    const restoredFaqItems = Array.isArray(backup.faqItems) ? backup.faqItems : faqItems;
    const restoredAboutSlides = Array.isArray(backup.aboutSlides) ? backup.aboutSlides : aboutSlides;
    const restoredTestimonials = Array.isArray(backup.testimonials) ? backup.testimonials : testimonials;
    const restoredSeoConfig = backup.seoConfig && typeof backup.seoConfig === 'object' ? backup.seoConfig : seoConfig;
    const restoredThemeConfig = backup.themeConfig && typeof backup.themeConfig === 'object' ? backup.themeConfig : themeConfig;
    const restoredSectionOrder = Array.isArray(backup.sectionOrder) ? backup.sectionOrder : sectionOrder;
    const restoredSystemConfig = backup.systemConfig && typeof backup.systemConfig === 'object'
      ? { ...systemConfig, ...backup.systemConfig, isDeploying: false }
      : systemConfig;

    const restoredState = {
      images: restoredImages,
      heroConfig: restoredHeroConfig,
      fairConfig: restoredFairConfig,
      contactData: restoredContactData,
      announcements: restoredAnnouncements,
      collectionItems: restoredCollectionItems,
      craftsmanshipSteps: restoredCraftsmanshipSteps,
      faqItems: restoredFaqItems,
      aboutSlides: restoredAboutSlides,
      testimonials: restoredTestimonials,
      seoConfig: restoredSeoConfig,
      themeConfig: restoredThemeConfig,
      sectionOrder: restoredSectionOrder,
      systemConfig: restoredSystemConfig,
      _updatedAt: Date.now()
    };

    // Önce tarayıcıdaki React state ve taslağı güncelle. Böylece geri yükleme sonrası
    // polling eski veriyi ekrana geri yazamaz.
    setImages(restoredImages);
    setHeroConfig(restoredHeroConfig);
    setFairConfig(restoredFairConfig);
    setContactData(restoredContactData);
    setAnnouncements(restoredAnnouncements);
    setCollectionItems(restoredCollectionItems);
    setCraftsmanshipSteps(restoredCraftsmanshipSteps);
    setFaqItems(restoredFaqItems);
    setAboutSlides(restoredAboutSlides);
    setTestimonials(restoredTestimonials);
    setSeoConfig(restoredSeoConfig);
    setThemeConfig(restoredThemeConfig);
    setSectionOrder(restoredSectionOrder);
    setSystemConfig(restoredSystemConfig);

    lastUpdatedTimestampRef.current = restoredState._updatedAt;
    lastSavedSettingsRef.current = restoredState;
    try {
      localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(restoredState));
    } catch (e) {}

    // Geri yüklemeyi yalnızca ekranda bırakma; aynı tam paket yeni yayın sistemiyle
    // GitHub'a da gönder. Böylece 12 ürün gizli sekmede / başka cihazda da kalıcı olur.
    const repo = restoredSystemConfig.githubRepo || localStorage.getItem('irem_github_repo') || 'HESAPiX/irem-comfort';
    const branch = restoredSystemConfig.githubBranch || localStorage.getItem('irem_github_branch') || 'main';
    const response = await fetch('/api/publish-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        settings: restoredState,
        repo,
        branch,
        commitMessage: `Admin: ${restoredCollectionItems.length} ürünlük yedek geri yüklendi`
      })
    });
    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result?.publishSuccess) {
      throw new Error(result?.error || result?.details || "Yedek verileri GitHub'a yayınlanamadı.");
    }

    setIsDirty(false);
    return {
      success: true,
      restoredCount: restoredCollectionItems.length,
      message: result.changed === false
        ? 'Yedek zaten GitHub ile aynı; veriler geri yüklendi.'
        : "Yedek verileri GitHub'a kaydedildi ve Vercel yeni sürümü yayınlamaya başladı."
    };
  };

  const saveAllChanges = async (additionalState?: Record<string, any>): Promise<{ success: boolean; message: string }> => {
    const updatedAt = Date.now();
    lastUpdatedTimestampRef.current = updatedAt;
    const currentStateObj = { ...getCurrentAdminState(additionalState), _updatedAt: updatedAt };

    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 45000);
      const res = await fetch('/api/publish-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          settings: currentStateObj,
          repo: systemConfig.githubRepo || localStorage.getItem('irem_github_repo') || 'HESAPiX/irem-comfort',
          branch: systemConfig.githubBranch || localStorage.getItem('irem_github_branch') || 'main',
          commitMessage: 'Admin: Site değişiklikleri yayınlandı'
        })
      }).finally(() => window.clearTimeout(timeout));
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.publishSuccess) {
        const finalSettings = { ...(data.settings || currentStateObj), _updatedAt: Math.max(updatedAt, data.settings?._updatedAt || 0) };
        lastSavedSettingsRef.current = finalSettings;
        lastUpdatedTimestampRef.current = finalSettings._updatedAt;
        try {
          localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(finalSettings));
        } catch (e) {}
        setIsDirty(false);
        return { success: true, message: '✓ Tüm değişiklikler ve yüklenen tüm fotoğraflar kalıcı olarak GitHub\'a kaydedildi!' };
      }
    } catch (err) {
      console.error('Error in saveAllChanges:', err);
    }
    return { success: false, message: "Ayarlar kaydedilirken GitHub'a yayınlama başarısız oldu." };
  };

  const discardUnsavedChanges = async () => {
    try {
      const res = await fetch('/api/settings?force=true');
      const data = await res.json();
      if (data?.success && data?.settings) {
        const s = data.settings;
        lastSavedSettingsRef.current = s;
        lastUpdatedTimestampRef.current = s._updatedAt || Date.now();
        try {
          localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(s));
        } catch (e) {}
        if (s.images) setImages(s.images);
        if (s.heroConfig) setHeroConfig(s.heroConfig);
        if (s.fairConfig) setFairConfig(s.fairConfig);
        if (s.contactData) setContactData(({...s.contactData} as any));
        if (s.announcements) setAnnouncements(s.announcements.filter((x:any)=>!String(x).toLowerCase().includes('trendyol')));
        if (s.collectionItems) {
          const normalizedCollectionItems = ensureUniqueCollectionItemIds(s.collectionItems);
          setCollectionItems(normalizedCollectionItems);
          if (normalizedCollectionItems.some((item, index) => item.id !== s.collectionItems[index]?.id)) {
            saveSection('collectionItems', { collectionItems: normalizedCollectionItems });
          }
        }
        if (s.craftsmanshipSteps) setCraftsmanshipSteps(s.craftsmanshipSteps);
        if (s.faqItems) setFaqItems(s.faqItems);
        if (s.aboutSlides) setAboutSlides(s.aboutSlides);
        if (s.systemConfig) setSystemConfig(s.systemConfig);
        if (s.seoConfig) setSeoConfig(s.seoConfig);
        if (s.themeConfig) setThemeConfig(s.themeConfig);
        if (s.sectionOrder && Array.isArray(s.sectionOrder)) setSectionOrder(s.sectionOrder);
        if (s.testimonials && Array.isArray(s.testimonials)) setTestimonials(s.testimonials);
      }
    } catch (e) {}
    setIsDirty(false);
  };

  const triggerDeploy = async (
    commitMessage?: string,
    _customToken?: string,
    onProgress?: (progress: DeploymentProgress) => void,
    additionalState?: Record<string, any>
  ): Promise<{ success: boolean; message: string; logs?: string[]; durationString?: string; error?: string; commitSha?: string }> => {
    const startedAt = Date.now();
    updateSystemConfig({ isDeploying: true, lastDeployedAt: new Date().toISOString() });

    const repoToSend = systemConfig.githubRepo || localStorage.getItem('irem_github_repo') || 'HESAPiX/irem-comfort';
    const branchToSend = systemConfig.githubBranch || localStorage.getItem('irem_github_branch') || 'main';
    const freshStatePayload = getCurrentAdminState({
      ...(additionalState || {}),
      githubRepo: repoToSend,
      githubBranch: branchToSend
    });

    const pushProgress = (status: DeploymentProgress['status'], stepIndex: number, logs: string[], commitSha?: string) => {
      onProgress?.({
        id: `publish_${Date.now()}`,
        repo: repoToSend,
        branch: branchToSend,
        commitSha,
        status,
        stepIndex,
        logs,
        startTime: startedAt,
        endTime: status === 'READY' || status === 'ERROR' ? Date.now() : undefined,
        durationSeconds: Math.floor((Date.now() - startedAt) / 1000),
        durationString: `${Math.max(1, Math.floor((Date.now() - startedAt) / 1000))}s`
      });
    };

    try {
      pushProgress('VALIDATING', 1, ['✓ İçerik doğrulanıyor...', '✓ GitHub App kimliği hazırlanıyor...']);
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 45000);

      const response = await fetch('/api/publish-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          repo: repoToSend,
          branch: branchToSend,
          settings: freshStatePayload,
          commitMessage: commitMessage || 'Admin: Site değişiklikleri yayınlandı'
        })
      }).finally(() => window.clearTimeout(timeout));

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.publishSuccess) {
        const error = data?.error || data?.details || 'GitHub yayınlama başarısız.';
        pushProgress('ERROR', 8, [`❌ ${error}`], data?.commitSha);
        updateSystemConfig({ isDeploying: false });
        return { success: false, message: error, error, logs: [`❌ ${error}`] };
      }

      const commitSha = data.commitSha;
      const logs = [
        data.changed === false ? '✓ Değişiklik yok; GitHub zaten güncel.' : '✓ Değişiklikler GitHub main dalına tek commit ile kaydedildi.',
        commitSha ? `✓ Commit: ${commitSha.slice(0, 8)}` : '✓ GitHub doğrulaması tamamlandı.',
        '✓ Vercel, main değişikliğini otomatik olarak Production deployuna alacak.'
      ];
      pushProgress('READY', 8, logs, commitSha);
      setIsDirty(false);
      lastSavedSettingsRef.current = data.settings || freshStatePayload;
      lastUpdatedTimestampRef.current = data.settings?._updatedAt || Date.now();
      try {
        localStorage.setItem('ic_admin_draft_settings_v1', JSON.stringify(lastSavedSettingsRef.current));
      } catch (e) {}
      updateSystemConfig({ isDeploying: false, lastDeployedAt: new Date().toISOString() });

      return {
        success: true,
        message: data.changed === false ? '✓ Değişiklik yok. Site zaten güncel.' : '✓ Değişiklikler GitHub\'a kaydedildi. Vercel otomatik yayınlamayı başlattı.',
        logs,
        durationString: `${Math.max(1, Math.floor((Date.now() - startedAt) / 1000))}s`,
        commitSha
      };
    } catch (err: any) {
      const error = err?.name === 'AbortError'
        ? 'GitHub yayınlama 45 saniyede tamamlanmadı. İşlem sunucuda devam ediyor olabilir; tekrar basmadan önce GitHub commitini kontrol edin.'
        : (err?.message || 'Sunucuyla bağlantı kurulurken hata oluştu.');
      pushProgress('ERROR', 8, [`❌ ${error}`]);
      updateSystemConfig({ isDeploying: false });
      return { success: false, message: error, error, logs: [`❌ ${error}`] };
    }
  };

  return (
    <ImageContext.Provider
      value={{
        images,
        updateHeroImage,
        updateHomeVisual,
        updateAboutImage,
        updateCraftsmanshipImage,
        updateCraftsmanshipHeroImage,
        updateCollectionImage,
        resetAllImages,
        heroConfig: displayHeroConfig,
        rawHeroConfig: heroConfig,
        updateHeroConfig,
        resetHeroConfig,
        fairConfig,
        updateFairConfig,
        resetFairConfig,
        contactData,
        updateContactData,
        resetContactData,
        announcements: displayAnnouncements,
        rawAnnouncements: announcements,
        updateAnnouncements,
        resetAnnouncements,
        collectionItems,
        updateCollectionItem,
        addCollectionItem,
        deleteCollectionItem,
        resetCollectionItems,
        craftsmanshipSteps: displayCraftsmanshipSteps,
        rawCraftsmanshipSteps: craftsmanshipSteps,
        updateCraftsmanshipStep,
        resetCraftsmanshipSteps,
        faqItems: displayFaqItems,
        rawFaqItems: faqItems,
        updateFaqItem,
        addFaqItem,
        deleteFaqItem,
        resetFaqItems,
        aboutSlides: displayAboutSlides,
        rawAboutSlides: aboutSlides,
        updateAboutSlide,
        addAboutSlide,
        deleteAboutSlide,
        moveAboutSlide,
        resetAboutSlides,
        systemConfig,
        updateSystemConfig,
        seoConfig,
        updateSeoConfig,
        resetSeoConfig,
        themeConfig,
        updateThemeConfig,
        resetThemeConfig,
        sectionOrder,
        updateSectionOrder,
        moveSection,
        toggleSectionEnabled,
        resetSectionOrder,
        language,
        setLanguage,
        t,
        testimonials,
        addTestimonial,
        updateTestimonial,
        deleteTestimonial,
        resetTestimonials,
        analytics,
        trackEvent,
        isDirty,
        setIsDirty,
        markDirty,
        markClean,
        getCurrentAdminState,
        restoreFullBackup,
        saveAllChanges,
        discardUnsavedChanges,
        triggerDeploy,
        isManagerOpen,
        setIsManagerOpen,
        isSettingsLoaded
      }}
    >
      {children}
    </ImageContext.Provider>
  );
};


export const useAppImages = () => {
  const context = useContext(ImageContext);
  if (!context) {
    throw new Error('useAppImages must be used within an ImageProvider');
  }
  return context;
};
