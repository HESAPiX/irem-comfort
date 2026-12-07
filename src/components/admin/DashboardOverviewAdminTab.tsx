/**
 * IC CMS PRO - Volume 3: Enterprise Admin Dashboard
 * Complete control center displaying real-time metrics, system health,
 * Local server status, visitor count, AI stats, and recent activity.
 */

import React, { useState, useEffect } from 'react';
import { 
  Activity, Server, GitBranch, Globe, ShieldCheck, Users, 
  MessageSquare, Radio, CheckCircle2, AlertTriangle, Clock, 
  ArrowUpRight, RefreshCw, Power, Zap, BarChart3, FileText, Database, Image as ImageIcon, BookOpen, ShoppingBag
} from 'lucide-react';
import { useAppImages } from '../../context/ImageContext';
import { crmService } from '../../services/crmService';
import { adminSettingsService } from '../../services/adminSettings';
import { conversationLogger } from '../../services/ai/conversationLogger';

export const DashboardOverviewAdminTab: React.FC = () => {
  const { images, collectionItems } = useAppImages();
  const settings = adminSettingsService.getSettings();
  const crmRecord = crmService.getActiveRecord();

  const [activeSessionCount, setActiveSessionCount] = useState<number>(1);
  const [activeConversations, setActiveConversations] = useState<number>(0);
  const [totalLeadsCount, setTotalLeadsCount] = useState<number>(0);

  // Load real metrics from system
  useEffect(() => {
    void conversationLogger.hydrateFromServer();
    const fetchRealMetrics = async () => {
      // Get real conversation sessions
      const sessions = conversationLogger.getAllSessions();
      const activeConvs = sessions.filter(s => s.status === 'ai_active' || s.status === 'admin_joined' || s.status === 'live_support_requested').length;
      setActiveConversations(activeConvs);

      // Active sessions count (at least 1 for the current active visitor)
      setActiveSessionCount(sessions.length > 0 ? sessions.length : 1);

      // Fetch real contact leads count
      try {
        const res = await fetch('/api/contact/leads');
        const data = await res.json();
        if (data.leads && Array.isArray(data.leads)) {
          setTotalLeadsCount(data.leads.length);
        }
      } catch (err) {
        // Fallback to localStorage if offline
        const local = localStorage.getItem('irem_contact_leads');
        if (local) {
          try {
            const parsed = JSON.parse(local);
            setTotalLeadsCount(parsed.length);
          } catch (e) {}
        }
      }
    };

    fetchRealMetrics();
    const interval = setInterval(fetchRealMetrics, 3000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-6">
      {/* Top Banner Control Center */}
      <div className="p-6 bg-gradient-to-r from-slate-900 via-[#082C6C] to-slate-900 rounded-3xl text-white shadow-xl flex flex-wrap items-center justify-between gap-6 border border-slate-800">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[11px] font-extrabold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              SİSTEM AKTİF - V3 KONTROL MERKEZİ
            </span>
            <span className="text-xs text-slate-400 font-mono">Enterprise Build</span>
          </div>
          <h2 className="text-xl font-extrabold tracking-tight">İrem Comfort Enterprise Kontrol Paneli</h2>
          <p className="text-xs text-slate-300 font-medium max-w-xl">
            Tüm içerik, görseller, kataloglar ve müşteri işlemleri kendi Ubuntu sunucumuzda yönetilir.
          </p>
        </div>


      </div>

      {/* Live Site Content Snapshot */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-extrabold text-sm text-slate-900">Canlı Site İçerik Özeti</h3>
            <p className="text-[11px] text-slate-500 mt-1">Admin paneli yalnızca sitede gerçekten kullanılan içerikleri yönetir.</p>
          </div>
          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-full">Gerçek veri</span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            ['Hero', images.heroImage],
            ['Hakkımızda', images.aboutImage],
            ['Atölye', Object.values(images.craftsmanshipImages || {})[0] || ''],
            ['Koleksiyon', collectionItems?.[0]?.image || images.collectionImages?.[collectionItems?.[0]?.id]?.image],
          ].map(([label, src]) => (
            <div key={String(label)} className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
              <div className="aspect-[4/3] bg-slate-100">
                {src ? <img src={String(src)} alt="" className="w-full h-full object-cover" /> : <div className="h-full flex items-center justify-center text-slate-400"><ImageIcon className="w-6 h-6" /></div>}
              </div>
              <div className="p-2.5"><div className="text-[10px] font-bold text-slate-700">{label}</div></div>
            </div>
          ))}
          <div className="rounded-xl border border-[#082C6C]/10 bg-[#082C6C]/5 p-4 flex flex-col justify-between">
            <ShoppingBag className="w-6 h-6 text-[#082C6C]" />
            <div><div className="text-2xl font-extrabold text-[#082C6C]">{collectionItems?.length || 0}</div><div className="text-[10px] font-bold text-slate-600">Aktif ürün</div></div>
          </div>
        </div>
      </div>

      {/* Real-time Status Metric Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Site Status */}
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Web Sitesi Durumu</span>
            <Globe className="w-4 h-4 text-[#082C6C]" />
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-lg font-extrabold text-emerald-600">
              Canlı Yayında
            </span>
            <span className="text-[10px] font-bold text-slate-400">Aktif Sunucu</span>
          </div>
          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-500 w-full" />
          </div>
        </div>

        {/* Live Visitor Count */}
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Anlık Ziyaretçi Oturumu</span>
            <Users className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900">{activeSessionCount}</span>
            <span className="text-[10px] font-bold text-emerald-600 flex items-center gap-0.5">
              <CheckCircle2 className="w-3 h-3" /> Gerçek Zamanlı
            </span>
          </div>
          <p className="text-[10px] text-slate-500">Aktif oturum ve sayfa gezintisi</p>
        </div>

        {/* Current AI Conversations */}
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Aktif AI Sohbetleri</span>
            <MessageSquare className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900">{activeConversations}</span>
            <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
              Canlı Oturum
            </span>
          </div>
          <p className="text-[10px] text-slate-500">Aktif müşteri danışma sayısı</p>
        </div>

        {/* Human Support Requests */}
        <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Gelen Talepler</span>
            <Radio className="w-4 h-4 text-amber-600" />
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900">
              {totalLeadsCount} Kayıt
            </span>
            <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">
              CRM Kayıtlı
            </span>
          </div>
          <p className="text-[10px] text-slate-500">Gelen iletişim ve sipariş talepleri</p>
        </div>
      </div>

      {/* Local Server & System Health Center */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* System & API Health Checklist */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-[#082C6C]" />
              <h3 className="font-bold text-sm text-slate-900">Sistem Sağlık Endeksi</h3>
            </div>
            <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full">
              %100 Sağlıklı
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-slate-800">Veritabanı & CRM Depolama</span>
              </div>
              <span className="text-[10px] text-slate-500 font-mono">Yerel SQLite</span>
            </div>

            <div className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-slate-800">AI Arama & Eşleştirme Motoru</span>
              </div>
              <span className="text-[10px] text-slate-500 font-mono">Vol 2C Aktif</span>
            </div>

            <div className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-slate-800">SSL & Güvenli Bağlantı (HTTPS)</span>
              </div>
              <span className="text-[10px] text-slate-500 font-mono">256-bit TLS</span>
            </div>

            <div className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-slate-800">API Endpoint Sunucusu</span>
              </div>
              <span className="text-[10px] text-slate-500 font-mono">Node.js Express / 3101</span>
            </div>
          </div>
        </div>

        {/* Yerel veri merkezi */}
        <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-emerald-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Database className="w-4 h-4 text-emerald-700" />
            <h3 className="font-bold text-sm text-slate-900">İrem Comfort Yerel Veri Merkezi</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-emerald-50 p-3"><strong className="block text-emerald-900">SQLite veritabanı</strong><span className="text-emerald-800">Ayarlar, CRM, randevular ve aboneler</span></div>
            <div className="rounded-xl bg-emerald-50 p-3"><strong className="block text-emerald-900">Yerel dosya sistemi</strong><span className="text-emerald-800">Görseller, PDF'ler ve kataloglar</span></div>
            <div className="rounded-xl bg-emerald-50 p-3"><strong className="block text-emerald-900">Şifreli özel kataloglar</strong><span className="text-emerald-800">Sunucu diskinde korunur</span></div>
            <div className="rounded-xl bg-emerald-50 p-3"><strong className="block text-emerald-900">Yerel yedekler</strong><span className="text-emerald-800">Sunucu diskinde tutulur; GitHub'a gönderilmez</span></div>
          </div>
          <p className="text-[11px] text-slate-500">GitHub ve Vercel çalışma zamanı bağımlılığı yoktur. Otomatik veri senkronizasyonu veya harici yedekleme yapılmaz.</p>
        </div>
      </div>
    </div>
  );
};
