import React,{useEffect,useMemo,useState} from 'react';
import {ArrowRight,Layers3} from 'lucide-react';
import {SitePageShell} from './SitePageShell';
import {useAppImages} from '../context/ImageContext';
import {COLLECTION_ITEMS} from '../constants/data';
import {FaqSection} from '../components/sections/FaqSection';

const inferGroup=(p:any)=>{if(p.collectionGroup?.trim())return p.collectionGroup.trim();const code=String(p.modelCode||p.id||'').match(/(?:^|[^0-9])(\d{3,5})(?:[^0-9]|$)/)?.[1];return code?`${code} Taban`:p.category?.toLowerCase().includes('sandalet')?'Sandalet Koleksiyonu':p.category?.toLowerCase().includes('sabo')?'Sabo Koleksiyonu':'Terlik Koleksiyonu'};
export const CollectionLandingPage:React.FC<{onAdminClick?:()=>void;openLegal?:(d:any)=>void}>=({onAdminClick,openLegal})=>{
 const{collectionItems,images}=useAppImages();const items=collectionItems?.length?collectionItems:COLLECTION_ITEMS;
 const [views,setViews]=useState<Record<string,number>>({});
 useEffect(()=>{let alive=true;fetch('/api/product-views',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{if(alive&&d?.views)setViews(d.views)}).catch(()=>{});return()=>{alive=false}},[]);
 const groups=useMemo(()=>{const map=new Map<string,any[]>();items.forEach(p=>{const g=inferGroup(p);if(!map.has(g))map.set(g,[]);map.get(g)!.push(p)});return Array.from(map.entries()).map(([name,products])=>({name,products}))},[items]);
 const go=(g:string)=>'/urunler?koleksiyon='+encodeURIComponent(g);
 const coverFor=(products:any[])=>[...products].sort((a,b)=>(views[b.id]||0)-(views[a.id]||0)).map(p=>images.collectionImages?.[p.id]?.image||p.image||p.colors?.flatMap((c:any)=>c.images?.length?c.images:[c.image]).find(Boolean)||'').find(Boolean)||'';
 return <SitePageShell title="Koleksiyonlar" eyebrow="İREM COMFORT SEÇKİLERİ" intro="Her taban koleksiyonunu keşfedin. Koleksiyonun içine girerek o tabana ait tüm terlik, sandalet ve modelleri inceleyin." activePath="/koleksiyonlar" onAdminClick={onAdminClick} legal={{open:openLegal!}}>
 <main className="bg-[#f7f6f2] text-[#10294b]">
  <section className="max-w-[1440px] mx-auto px-5 sm:px-10 lg:px-16 py-8 sm:py-10">
   <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:gap-8">
    {groups.map((group,index)=>{const cover=coverFor(group.products);return <a key={group.name} href={go(group.name)} className="group relative aspect-square min-w-0 overflow-hidden rounded-[18px] sm:rounded-[24px] border border-[#e5dfd3] bg-[#eee9df] flex flex-col items-center justify-center p-3 sm:p-6 text-center shadow-[0_8px_26px_rgba(16,41,75,.045)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_38px_rgba(16,41,75,.11)]">
     <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,#fff_0%,#f5f0e7_48%,#e9e1d4_100%)]"/>
     <div className="relative w-[54%] sm:w-[58%] aspect-square rounded-full bg-white border border-white shadow-[0_8px_24px_rgba(16,41,75,.09)] overflow-hidden flex items-center justify-center p-2 sm:p-3">
      {cover?<img src={cover} alt={group.name} className="w-full h-full object-contain transition duration-500 group-hover:scale-105"/>:<div className="font-serif-luxury text-2xl text-[#10294b]">{group.name}</div>}
     </div>
     <div className="relative mt-3 sm:mt-5">
      <div className="flex items-center justify-center gap-1.5 text-[8px] sm:text-[10px] uppercase tracking-[.18em] text-[#a47c36] font-extrabold"><Layers3 size={12}/> Koleksiyon {String(index+1).padStart(2,'0')}</div>
      <h2 className="mt-1.5 font-serif-luxury text-lg sm:text-2xl lg:text-3xl leading-tight text-[#10294b]">{group.name}</h2>
      <span className="mt-2 inline-flex items-center gap-1 text-[10px] sm:text-xs font-bold text-[#10294b]">Koleksiyonu keşfet <ArrowRight size={13}/></span>
     </div>
    </a>})}
   </div>
   {groups.length===0&&<div className="rounded-3xl bg-white p-10 text-center">Henüz koleksiyon eklenmemiş.</div>}
   <div className="mt-12"><FaqSection/></div>
   <div className="mt-10 rounded-[28px] bg-[#10294b] text-white p-8 sm:p-12 flex flex-col md:flex-row md:items-center justify-between gap-6"><div><div className="text-[10px] uppercase tracking-[.24em] text-[#d7b875] font-bold">İş ortaklığı</div><h2 className="mt-3 font-serif-luxury text-3xl sm:text-4xl">Mağazanıza uygun seçkiyi birlikte oluşturalım.</h2></div><a href="/toptan-satis" className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#d7b875] px-6 py-3.5 text-sm font-extrabold text-[#10294b]">Toptan bilgi alın <ArrowRight size={16}/></a></div>
  </section>
 </main></SitePageShell>;
};
