import React, { useEffect, useState } from 'react';
import { installPageTranslation } from './utils/pageTranslation';
import { ImageProvider, useAppImages } from './context/ImageContext';
import { ConversationProvider } from './context/ConversationContext';
import { IcLoader } from './components/ui/IcLoader';
import { AdminPage } from './components/admin/AdminPage';
import { CatalogApp } from './catalog/CatalogApp';
import { PrivateCatalogViewer } from './catalog/PrivateCatalogViewer';
import { SurveyPage } from './components/secret/SurveyPage';
import { PasswordResetPage } from './components/secret/PasswordResetPage';
import { RemoteManagementPage } from './components/secret/RemoteManagementPage';
import { NotFoundPage } from './components/ui/NotFoundPage';
import { LegalModal, LegalDocType } from './components/ui/LegalModal';
import { MaintenancePage } from './components/ui/MaintenancePage';
import { ProductsPage } from './components/pages/ProductsPage';
import { SitePageShell } from './pages/SitePageShell';
import { HomePage } from './pages/HomePage';
import { CollectionLandingPage } from './pages/CollectionLandingPage';
import { CustomersPage } from './pages/CustomersPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { WholesalePage } from './pages/WholesalePage';
import { BrandPage } from './pages/BrandPage';
import { WorkshopPage } from './pages/WorkshopPage';
import { ContactPage } from './pages/ContactPage';
import { AppointmentPage } from './pages/AppointmentPage';
import { WholesaleApplicationPage } from './pages/WholesaleApplicationPage';
import { WholesaleQuoteCartPage } from './pages/WholesaleQuoteCartPage';
import { InternationalWholesalePage } from './pages/InternationalWholesalePage';
import { PublicEngagementPopups } from './components/ui/PublicEngagementPopups';

function MainAppContent() {
  const { isSettingsLoaded, systemConfig, language, setLanguage } = useAppImages();
  const getPath = () => (typeof window === 'undefined' ? '/' : window.location.pathname.replace(/\/+$/, '') || '/');
  const [path, setPath] = useState(getPath);
  const localeMatch = path.match(/^\/(en|ar)(\/.*)?$/);
  const routePath = localeMatch ? (localeMatch[2] || '/') : path;
  useEffect(() => { if (localeMatch?.[1]) setLanguage(localeMatch[1] as any); else if (routePath === '/international-wholesale') setLanguage('tr'); }, [localeMatch?.[1], routePath, setLanguage]);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  useEffect(() => installPageTranslation(language), [language]);
  useEffect(() => {
    const locale = localeMatch?.[1];
    if (!locale) return;
    const onLocalizedLink = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const link = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const href = link.getAttribute('href') || '';
      if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/admin') || href.startsWith('/api') || href.startsWith('/katalog-ozel') || href.startsWith('/en/') || href.startsWith('/ar/')) return;
      event.preventDefault();
      const next = '/' + locale + (href === '/' ? '/' : href);
      window.history.pushState({}, '', next);
      setPath(next);
      window.scrollTo({top:0,behavior:'smooth'});
    };
    document.addEventListener('click', onLocalizedLink);
    return () => document.removeEventListener('click', onLocalizedLink);
  }, [localeMatch?.[1]]);

  useEffect(() => {
    const locale = localeMatch?.[1] || language || 'tr';
    document.documentElement.lang = locale === 'ar' ? 'ar' : locale === 'en' ? 'en' : 'tr';
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    if (routePath === '/international-wholesale') return;
    const base = 'https://www.iremcomfort.com';
    const canonical = base + (routePath === '/' ? '/' : routePath);
    let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!link) { link = document.createElement('link'); link.rel = 'canonical'; document.head.appendChild(link); }
    link.href = canonical;
    document.head.querySelectorAll('link[data-ic-global-hreflang]').forEach(x => x.remove());
    [['tr-TR',canonical],['en',base+'/en'+(routePath==='/'?'/':routePath)],['ar',base+'/ar'+(routePath==='/'?'/':routePath)],['x-default',canonical]].forEach(([langCode,href]) => {
      const el=document.createElement('link');el.rel='alternate';el.hreflang=langCode;el.href=href;el.dataset.icGlobalHreflang='true';document.head.appendChild(el);
    });
    const og=document.head.querySelector('meta[property="og:url"]') as HTMLMetaElement|null;
    if(og)og.content=canonical;
  }, [path, language]);


  useEffect(() => {
    const onPop = () => setPath(getPath());
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop); };
  }, []);

  const navigate = (next: string) => {
    const clean = next || '/';
    if (window.location.pathname !== clean) window.history.pushState({}, '', clean);
    setPath(clean);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!isSettingsLoaded) return <IcLoader fullscreen label="İrem Comfort yükleniyor" />;

  const isAdmin = path === '/admin' || window.location.hash === '#admin' || new URLSearchParams(window.location.search).has('admin');
  const privateCatalogMatch = path.match(/^\/katalog-ozel\/([^/]+)$/);
  if (privateCatalogMatch) return <PrivateCatalogViewer token={decodeURIComponent(privateCatalogMatch[1])} />;
  const isCatalog = path === '/katalog' || path.startsWith('/katalog/');
  if (isCatalog) return <CatalogApp />;
  if (isAdmin) return <AdminPage onReturnToSite={() => navigate('/')} />;
  if (systemConfig.isDeploying) return <MaintenancePage />;
  if (path.includes('sifre-sifirla')) return <PasswordResetPage onReturnToSite={() => navigate('/')} />;
  if (path.includes('uzak-yonetim')) return <RemoteManagementPage onReturnToSite={() => navigate('/')} />;
  if (path === '/toptananket' || path === '/toptananket.html') return <SurveyPage onReturnToSite={() => navigate('/')} />;
  if (path === '/anket' || path.startsWith('/anket/')) return <SurveyPage onReturnToSite={() => navigate('/')} />;

  const shared = { onAdminClick: () => navigate('/admin'), openLegal: (d:LegalDocType) => setLegalDoc(d) };
  let content: React.ReactNode;
  if (routePath === '/') content = <HomePage {...shared}/>;
  else if (routePath === '/koleksiyonlar') content = <CollectionLandingPage {...shared}/>;
  else if (routePath === '/urunler') content = <SitePageShell title="Kadın comfort ürün koleksiyonu" eyebrow="ÜRÜNLER" intro="Mağazanız için model, renk ve konfor seçeneklerini inceleyin." activePath="/urunler" {...shared}><ProductsPage onBackToHome={()=>navigate('/')} onInquireProduct={()=>navigate('/toptan-satis')}/></SitePageShell>;
  else if (routePath.startsWith('/urunler/')) content = <ProductDetailPage productId={decodeURIComponent(routePath.split('/').slice(2).join('/'))} {...shared}/>;
  else if (routePath === '/markamiz') content = <BrandPage {...shared}/>;
  else if (routePath === '/musterilerimiz') content = <CustomersPage {...shared}/>;
  else if (routePath === '/toptan-satis') content = <WholesalePage {...shared}/>;
  else if (routePath === '/toptan-basvuru') content = <WholesaleApplicationPage {...shared}/>;
  else if (routePath === '/toptan-sepet') content = <WholesaleQuoteCartPage {...shared}/>;
  else if (routePath === '/atolye') content = <WorkshopPage {...shared}/>;
  else if (routePath === '/iletisim') content = <ContactPage {...shared}/>;
  else if (routePath === '/randevu') content = <AppointmentPage {...shared}/>;
  else if (routePath === '/international-wholesale') content = <InternationalWholesalePage onAdminClick={shared.onAdminClick}/>;
  else content = <NotFoundPage onReturnToSite={()=>navigate('/')}/>;

  return <>
    {content}
    <PublicEngagementPopups />
    <LegalModal isOpen={Boolean(legalDoc)} initialType={legalDoc || 'privacy'} onClose={()=>setLegalDoc(null)} />
  </>;
}

export default function App() {
  return <ImageProvider><ConversationProvider><MainAppContent/></ConversationProvider></ImageProvider>;
}
