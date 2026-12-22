import React,{useState} from 'react';
import {motion,AnimatePresence} from 'motion/react';

import {Menu,X,PhoneCall,ChevronRight,ArrowUpRight,ChevronDown,Check} from 'lucide-react';
import {CONTACT_DATA} from '../../constants/data';
import {AnnouncementTicker} from './AnnouncementTicker';
import {FairInvitationStrip} from './FairInvitationStrip';
import {useAppImages} from '../../context/ImageContext';
import {Language} from '../../types';

interface HeaderProps{scrollY:number;activeSection:string;onNavigate:(path:string)=>void;onOpenFairModal?:()=>void;}
const links=[['/','Ana Sayfa'],['/koleksiyonlar','Koleksiyonlar'],['/urunler','Ürünler'],['/markamiz','Markamız'],['/musterilerimiz','Müşterilerimiz'],['/toptan-satis','Toptan Satış'],['/international-wholesale','International Wholesale'],['/atolye','Atölye'],['/katalog','Katalog'],['/randevu','Randevu'],['/toptan-basvuru','B2B Başvuru'],['/toptan-sepet','Teklif Sepeti'],['/iletisim','İletişim']] as const;
const languageOptions:{code:Language;flagUrl:string;label:string;native:string}[]=[
 {code:'tr',flagUrl:'https://flagcdn.com/w80/tr.png',label:'Türkçe',native:'Türkçe'},
 {code:'en',flagUrl:'https://flagcdn.com/w80/gb.png',label:'English',native:'English'},
 {code:'ar',flagUrl:'https://flagcdn.com/w80/sa.png',label:'Arabic',native:'العربية'}
];
const FlagImage:React.FC<{src:string;alt:string;className?:string}> = ({src,alt,className=''}) => <img src={src} alt={alt} loading="eager" decoding="async" referrerPolicy="no-referrer" className={`object-cover ${className}`} />;
export const Header:React.FC<HeaderProps>=({activeSection,onNavigate,onOpenFairModal})=>{
 const{language,setLanguage}=useAppImages();const[open,setOpen]=useState(false);const[languageOpen,setLanguageOpen]=useState(false);
 const selected=languageOptions.find(x=>x.code===language)||languageOptions[0];
 const go=(path:string)=>{setOpen(false);const target=language==='tr'?path:(`/${language}${path==='/'?'':path}`);if(target!==window.location.pathname)window.history.pushState({},'',target);onNavigate(target);window.scrollTo({top:0,behavior:'smooth'});};
 const chooseLanguage=(code:Language)=>{setLanguage(code);setLanguageOpen(false);const current=window.location.pathname;const bare=current.replace(/^\/(en|ar)(?=\/|$)/,'')||'/';const next=code==='tr'?bare:(`/${code}${bare==='/'?'':bare}`);if(next!==current){window.history.pushState({},'',next);window.dispatchEvent(new PopStateEvent('popstate'));}};
 const languageMenu=<div className="relative" data-no-auto-translate="true" translate="no">
  <button onClick={()=>setLanguageOpen(v=>!v)} data-no-auto-translate="true" translate="no" aria-haspopup="menu" aria-expanded={languageOpen} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 shadow-[0_2px_8px_rgba(16,41,75,.05)] hover:border-[#b8862f] hover:shadow-sm transition">
   <span className="grid h-7 w-9 place-items-center overflow-hidden rounded-md bg-[#f5f3ee]"><FlagImage src={selected.flagUrl} alt={selected.label} className="h-full w-full"/></span>
   <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#102f59]">{selected.code}</span><ChevronDown size={13} className="text-[#102f59]"/>
  </button>
  <AnimatePresence>{languageOpen&&<motion.div initial={{opacity:0,y:-7,scale:.98}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:-7,scale:.98}} transition={{duration:.16}} className="absolute right-0 top-full mt-2 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-[0_16px_40px_rgba(16,41,75,.18)] z-[80]" role="menu" data-no-auto-translate="true" translate="no">
   {languageOptions.map(option=><button key={option.code} type="button" role="menuitem" onClick={()=>chooseLanguage(option.code)} data-no-auto-translate="true" translate="no" className={`relative isolate flex h-[58px] w-full items-center gap-3 overflow-hidden rounded-xl px-3 text-left text-xs font-semibold text-[#102f59] transition-all ${language===option.code?'bg-[#f5f3ee] ring-1 ring-[#b8862f]/25':'hover:bg-[#f5f3ee]/75'}`}>
    <FlagImage src={option.flagUrl} alt="" className="pointer-events-none absolute right-2 top-1/2 h-10 w-[60px] -translate-y-1/2 rounded-md opacity-[.20]"/>
    <span className="grid h-9 w-12 shrink-0 place-items-center overflow-hidden rounded-lg border border-white/80 bg-white shadow-sm"><FlagImage src={option.flagUrl} alt={option.label} className="h-full w-full"/></span>
    <span className="flex-1 whitespace-nowrap font-bold">{option.native}</span>
    {language===option.code&&<Check size={15} className="text-[#a47c36]"/>}
   </button>)}
  </motion.div>}</AnimatePresence>
 </div>
 return <>
 <motion.header initial={{y:-70,opacity:0}} animate={{y:0,opacity:1}} className="fixed top-0 left-0 right-0 z-40">
  <div className="relative z-[60] bg-white/95 backdrop-blur-xl border-b border-[#102f59]/10 shadow-[0_5px_24px_rgba(16,47,89,.07)]">
   <div className="max-w-[1440px] mx-auto px-4 sm:px-7 h-[60px] sm:h-[70px] flex items-center justify-between gap-4">
    <button onClick={()=>go('/')} className="shrink-0" aria-label="İrem Comfort ana sayfa"><span className="flex h-10 shrink-0 items-center gap-3" aria-label="İrem Comfort">
      <img src="/brand/irem-comfort-ic-sembol.svg" alt="" width={38} height={38} className="h-[32px] w-[32px] sm:h-[38px] sm:w-[38px] object-contain" draggable={false}/>
      <span className="flex items-baseline gap-[5px] whitespace-nowrap leading-none">
       <span className="text-[19px] sm:text-[25px] font-medium tracking-[-0.055em] text-[#161B22]">irem</span>
       <span className="text-[19px] sm:text-[25px] font-normal tracking-[-0.055em] text-[#161B22]">comfort</span>
       <sup className="ml-[-3px] -translate-y-2 text-[8px] text-slate-500">®</sup>
      </span>
     </span></button>
    <div className="flex items-center gap-2 sm:gap-3">
     <div className="hidden sm:block">{languageMenu}</div>
     <button onClick={()=>go('/toptan-satis')} className="hidden sm:inline-flex items-center gap-2 rounded-full bg-[#102f59] text-white px-4 py-2.5 text-[11px] font-extrabold shadow-sm hover:bg-[#183e6d]">Toptan Teklif <ArrowUpRight className="w-4 h-4"/></button>
     <button onClick={()=>setOpen(!open)} className="lg:hidden p-2.5 rounded-xl bg-[#102f59]/5 text-[#102f59]" aria-label="Menüyü aç/kapat">{open?<X/>:<Menu/>}</button>
    </div>
   </div>
   <nav className="hidden lg:flex max-w-[1440px] mx-auto px-4 xl:px-7 h-[44px] items-center justify-center gap-0.5 border-t border-slate-100">
    {links.map(([path,label])=><button key={path} onClick={()=>go(path)} className={`whitespace-nowrap px-2.5 xl:px-3 py-2 text-[10px] xl:text-[11px] font-bold uppercase tracking-[.045em] rounded-md transition-colors ${activeSection===path?'text-[#102f59] bg-[#102f59]/[.07]':'text-slate-600 hover:text-[#102f59] hover:bg-slate-50'}`}>{label}</button>)}
   </nav>
  </div>
  <AnnouncementTicker onContactClick={()=>go('/iletisim')}/>
  {onOpenFairModal&&<FairInvitationStrip onOpenFairModal={onOpenFairModal}/>}
 </motion.header>
 <AnimatePresence>{open&&<motion.div initial={{opacity:0,y:-8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-8}} className="fixed top-[96px] sm:top-[106px] inset-x-0 z-50 flex flex-col bg-white border-b border-slate-200 shadow-2xl lg:hidden h-[calc(100dvh-96px)] sm:h-[calc(100dvh-106px)] overflow-hidden"><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y p-3 sm:p-4"><div className="grid grid-cols-1 min-[390px]:grid-cols-2 gap-2">{links.map(([path,label])=><button key={path} onClick={()=>go(path)} className={`flex items-center justify-between min-h-12 rounded-xl px-3 py-3 text-left text-xs sm:text-sm font-bold ${activeSection===path?'bg-[#102f59] text-white':'bg-slate-50 text-[#102f59]'}`}>{label}<ChevronRight className="w-4 h-4"/></button>)}</div></div><div className="shrink-0 border-t border-slate-200 bg-white/95 p-3 pb-[max(12px,env(safe-area-inset-bottom))] flex items-center gap-2"><div className="min-w-0 flex-1">{languageMenu}</div><a href={`tel:${CONTACT_DATA.phone}`} className="min-w-0 flex-1 rounded-xl px-3 py-3 bg-[#102f59] text-white text-sm font-bold flex items-center justify-center gap-2"><PhoneCall className="w-4 h-4 shrink-0"/>{CONTACT_DATA.phoneDisplay}</a></div></motion.div>}</AnimatePresence>
 </>;
};
