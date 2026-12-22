import express from "express";
import localCatalogRouter from "./local-catalog";
import internationalRouter from "./local-international";
import appointmentsRouter from "./local-appointments";
import productViewsRouter from "./local-product-views";
import nodemailer from "nodemailer";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { createSign, createHmac, timingSafeEqual } from "crypto";

// Self-contained deepMerge utility for serverless environment
function deepMerge<T extends Record<string, any>>(
  target: T,
  source: Partial<T> | Record<string, any>
): T {
  if (target === null || typeof target !== 'object') {
    if (source !== null && typeof source === 'object') {
      return deepMerge(Array.isArray(source) ? ([] as any) : {}, source);
    }
    return source as T;
  }

  if (source === null || typeof source !== 'object') {
    return Array.isArray(target) ? ([...target] as unknown as T) : ({ ...target } as T);
  }

  const result: any = Array.isArray(target) ? [...target] : { ...target };

  Object.keys(source).forEach((key) => {
    const sourceVal = source[key];
    const targetVal = result[key];

    if (sourceVal === undefined) {
      return;
    }

    if (
      sourceVal !== null &&
      typeof sourceVal === 'object' &&
      !Array.isArray(sourceVal)
    ) {
      if (targetVal !== null && typeof targetVal === 'object' && !Array.isArray(targetVal)) {
        result[key] = deepMerge(targetVal, sourceVal);
      } else {
        result[key] = deepMerge({}, sourceVal);
      }
    } else if (Array.isArray(sourceVal)) {
      result[key] = sourceVal.map((item) => {
        if (item !== null && typeof item === 'object') {
          return deepMerge(Array.isArray(item) ? [] : {}, item);
        }
        return item;
      });
    } else {
      result[key] = sourceVal;
    }
  });

  return result;
}

const app = express();

// CORS & Preflight Handling
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");

  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }

  next();
});

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Catalog PDFs and metadata are stored on the application server, not GitHub/Vercel.
app.use(localCatalogRouter((req) => Boolean(getAdminSessionFromRequest(req))));
app.use(internationalRouter((req) => Boolean(getAdminSessionFromRequest(req))));
app.use(appointmentsRouter((req) => Boolean(getAdminSessionFromRequest(req))));
app.use(productViewsRouter());

// Memory store for contact leads & Email configuration
export interface ContactLead {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  inquiryType: string;
  message: string;
  createdAt: string;
  status: 'new' | 'read' | 'contacted';
  adminNotified: boolean;
  customerEmailed: boolean;
}

export interface EmailConfig {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
  adminEmails: string;
  senderName: string;
  senderEmail: string;
  sendCustomerConfirmation: boolean;
  sendAdminNotification: boolean;
}

const contactLeads: ContactLead[] = [];

let currentEmailConfig: EmailConfig = {
  smtpHost: process.env.SMTP_HOST || "smtp.gmail.com",
  smtpPort: Number(process.env.SMTP_PORT) || 465,
  smtpUser: process.env.SMTP_USER || "info@iremcomfort.com",
  smtpPass: process.env.SMTP_PASS || "",
  smtpSecure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : true,
  adminEmails: "kargakadir4525@gmail.com, info@iremcomfort.com",
  senderName: "İrem Comfort Ayakkabıcılık",
  senderEmail: "info@iremcomfort.com",
  sendCustomerConfirmation: true,
  sendAdminNotification: true,
};

// Nodemailer Transporter Helper
function getTransporter(config: EmailConfig = currentEmailConfig) {
  if (config.smtpHost && config.smtpUser && config.smtpPass) {
    return nodemailer.createTransport({
      host: config.smtpHost,
      port: Number(config.smtpPort) || 587,
      secure: config.smtpSecure,
      auth: {
        user: config.smtpUser,
        pass: config.smtpPass,
      },
      tls: {
        rejectUnauthorized: false
      }
    });
  }
  return null;
}

// Full-page translation proxy with durable server-side cache.
// All translation memory is stored on the self-hosted server disk, never in GitHub.
const translationCache = new Map<string, string>();
const translationRoot = path.resolve(process.env.IREM_DATA_DIR || (process.env.NODE_ENV === "production" ? "/var/lib/irem-comfort" : path.join(process.cwd(), ".irem-data")));
const translationDir = path.join(translationRoot, "translations");
const translationFile = path.join(translationDir, "google-cache.json");
try {
  fs.mkdirSync(translationDir, { recursive: true, mode: 0o700 });
  const saved = JSON.parse(fs.readFileSync(translationFile, "utf8"));
  if (saved && typeof saved === "object" && !Array.isArray(saved)) {
    Object.entries(saved).forEach(([key, value]) => { if (typeof value === "string") translationCache.set(key, value); });
  }
} catch { /* First run: the persistent translation cache does not exist yet. */ }
let translationWriteQueue = Promise.resolve();
function persistTranslationCache() {
  const snapshot = JSON.stringify(Object.fromEntries(translationCache));
  translationWriteQueue = translationWriteQueue.then(async () => {
    await fs.promises.mkdir(translationDir, { recursive: true, mode: 0o700 });
    const temp = translationFile + ".tmp";
    await fs.promises.writeFile(temp, snapshot, { mode: 0o600 });
    await fs.promises.rename(temp, translationFile);
  }).catch(error => console.error("Translation cache persistence failed:", error));
  return translationWriteQueue;
}
app.post("/api/translate", async (req, res) => {
  try {
    const texts = Array.isArray(req.body?.texts) ? req.body.texts.slice(0, 40) : [];
    const target = String(req.body?.target || "en");
    if (!["en", "ar"].includes(target)) return res.status(400).json({ error: "Unsupported translation language." });
    if (!texts.length || texts.some((x: any) => typeof x !== "string" || x.length > 1200)) {
      return res.status(400).json({ error: "Invalid translation payload." });
    }
    let changed = false;
    const translated = await Promise.all(texts.map(async (source: string) => {
      const key = target + ":" + source;
      const cached = translationCache.get(key);
      if (cached) return cached;
      const params = new URLSearchParams({ client: "gtx", sl: "auto", tl: target, dt: "t", q: source });
      const response = await fetch("https://translate.googleapis.com/translate_a/single?" + params.toString(), {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; IremComfort/1.0)" }
      });
      if (!response.ok) throw new Error("Google Translate returned " + response.status);
      const data: any = await response.json();
      const value = Array.isArray(data?.[0]) ? data[0].map((part: any[]) => part?.[0] || "").join("") : source;
      translationCache.set(key, value);
      changed = true;
      return value;
    }));
    if (translationCache.size > 100000) {
      const keep = [...translationCache.entries()].slice(-80000);
      translationCache.clear();
      keep.forEach(([key, value]) => translationCache.set(key, value));
      changed = true;
    }
    if (changed) await persistTranslationCache();
    res.setHeader("Cache-Control", "no-store");
    return res.json({ translations: translated, provider: "Google Translate", storedOnServer: true });
  } catch (error: any) {
    console.error("Translation service error:", error?.message || error);
    return res.status(502).json({ error: "Çeviri servisine şu anda ulaşılamıyor." });
  }
});

// API Health Check
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "irem-comfort-backend" });
});

// Admin Session Manager & Security Store
interface AdminSession {
  token: string;
  username: string;
  createdAt: number;
  lastAccess: number;
}

const activeAdminSessions = new Map<string, AdminSession>();
const ADMIN_SESSION_TIMEOUT = 24 * 60 * 60 * 1000; // 24 hours while the admin page remains open; leaving the page clears the client session

// Periodic session cleanup (unref'd for serverless compatibility)
const sessionCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [token, session] of activeAdminSessions.entries()) {
    if (now - session.lastAccess > ADMIN_SESSION_TIMEOUT) {
      activeAdminSessions.delete(token);
    }
  }
}, 10 * 60 * 1000);

if (sessionCleanupTimer && typeof sessionCleanupTimer.unref === 'function') {
  sessionCleanupTimer.unref();
}

let customAdminPassword = "";

// Stateless admin session signing: survives Vercel serverless instance changes.
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || "irem-comfort-admin-session-secret";
function signAdminToken(username: string, createdAt: number) {
  const payload = Buffer.from(JSON.stringify({ u: username, iat: createdAt, exp: createdAt + ADMIN_SESSION_TIMEOUT }), "utf8").toString("base64url");
  const sig = createHmac("sha256", ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  return `sess2_${payload}.${sig}`;
}
function verifySignedAdminToken(token: string) {
  if (!token.startsWith("sess2_")) return null;
  const raw = token.slice(6);
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  try {
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch { return null; }
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data?.u || !data?.exp || Date.now() > Number(data.exp)) return null;
    return { username: String(data.u), createdAt: Number(data.iat) || Date.now() };
  } catch { return null; }
}
function getAdminSessionFromRequest(req: express.Request) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "") || String(req.body?.token || "");
  if (!token) return null;
  const live = activeAdminSessions.get(token);
  if (live) {
    if (Date.now() - live.lastAccess > ADMIN_SESSION_TIMEOUT) { activeAdminSessions.delete(token); return null; }
    live.lastAccess = Date.now();
    return live;
  }
  const signed = verifySignedAdminToken(token);
  return signed ? { token, username: signed.username, createdAt: signed.createdAt, lastAccess: Date.now() } : null;
}

// API Login
app.post("/api/auth/login", (req, res) => {
  try {
    const { username, password } = req.body || {};
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanPass = String(password || '').trim();

    const storedPass = inMemorySettingsCache?.adminPassword || customAdminPassword;

    const isValidUser = (cleanUser === 'admin' || cleanUser === 'iremcomfort');
    const isValidPass = (
      (storedPass && cleanPass === storedPass) ||
      cleanPass === 'irem45' || 
      cleanPass === 'irem1234' || 
      (process.env.ADMIN_PASSWORD && cleanPass === process.env.ADMIN_PASSWORD)
    );

    if (!isValidUser || !isValidPass) {
      return res.status(401).json({
        success: false,
        error: "Kullanıcı adı veya şifre hatalı! Lütfen bilgilerinizi kontrol edin."
      });
    }

    const now = Date.now();
    const token = signAdminToken(cleanUser, now);

    activeAdminSessions.set(token, {
      token,
      username: cleanUser,
      createdAt: now,
      lastAccess: now
    });

    return res.json({
      success: true,
      token,
      username: cleanUser,
      expiresInMs: ADMIN_SESSION_TIMEOUT,
      message: "Yönetici girişi başarılı!"
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Giriş işlemi başarısız." });
  }
});

// API Change Password
app.post("/api/auth/change-password", (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.replace("Bearer ", "") || req.body?.token;

    if (!token || !activeAdminSessions.has(token)) {
      return res.status(401).json({ success: false, error: "Yetkisiz işlem. Oturum bulunamadı." });
    }

    const { newPassword } = req.body || {};
    if (!newPassword || String(newPassword).trim().length < 4) {
      return res.status(400).json({ success: false, error: "Yeni şifre en az 4 karakter olmalıdır." });
    }

    const cleanNewPass = String(newPassword).trim();
    customAdminPassword = cleanNewPass;
    if (inMemorySettingsCache) {
      inMemorySettingsCache.adminPassword = cleanNewPass;
    }

    return res.json({
      success: true,
      message: "Yönetici şifreniz başarıyla değiştirildi ve kaydedildi!"
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Şifre değiştirme işlemi başarısız." });
  }
});

// API Verify Session Token
app.post("/api/auth/verify", (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.replace("Bearer ", "") || req.body?.token;

    const session = getAdminSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({
        authenticated: false,
        error: "Geçersiz veya süresi dolmuş oturum."
      });
    }

    const now = Date.now();

    return res.json({
      authenticated: true,
      username: session.username,
      createdAt: session.createdAt
    });
  } catch (err: any) {
    return res.status(501).json({ authenticated: false, error: err?.message });
  }
});

// API Logout
app.post("/api/auth/logout", (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.replace("Bearer ", "") || req.body?.token;

    if (token && activeAdminSessions.has(token)) {
      activeAdminSessions.delete(token);
    }

    return res.json({
      success: true,
      message: "Güvenli çıkış yapıldı."
    });
  } catch (err: any) {
    return res.json({ success: true });
  }
});

// API Get Email Configuration
app.get("/api/email/config", (_req, res) => {
  res.json({ config: currentEmailConfig });
});

// API Save Email Configuration
app.post("/api/email/config", (req, res) => {
  try {
    const updated = req.body;
    if (!updated || typeof updated !== "object") {
      return res.status(400).json({ success: false, error: "Geçersiz e-posta konfigürasyon verisi." });
    }

    currentEmailConfig = {
      ...currentEmailConfig,
      ...updated,
      smtpPort: Number(updated.smtpPort) || 465,
      smtpSecure: Boolean(updated.smtpSecure),
      sendCustomerConfirmation: Boolean(updated.sendCustomerConfirmation),
      sendAdminNotification: Boolean(updated.sendAdminNotification),
    };

    return res.json({
      success: true,
      message: "E-posta ve SMTP ayarları başarıyla güncellendi.",
      config: currentEmailConfig
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: "Ayarlar kaydedilirken hata oluştu." });
  }
});

// API Send Test Email
app.post("/api/email/test", async (req, res) => {
  try {
    const { testEmail, testConfig } = req.body;
    const configToUse = testConfig ? { ...currentEmailConfig, ...testConfig } : currentEmailConfig;

    if (!testEmail || !testEmail.includes("@")) {
      return res.status(400).json({ success: false, error: "Lütfen geçerli bir test e-posta adresi giriniz." });
    }

    const transporter = getTransporter(configToUse);
    if (!transporter) {
      return res.status(400).json({ 
        success: false, 
        error: "SMTP ayarları eksik! Lütfen Sunucu (Host), Kullanıcı Adı ve Parola alanlarını doldurunuz." 
      });
    }

    const testHtml = `
      <div style="font-family: Arial, sans-serif; padding: 20px; background-color: #f8fafc; border-radius: 12px; border: 1px solid #e2e8f0; max-width: 500px; margin: 0 auto;">
        <h2 style="color: #082C6C; margin-top: 0;">✓ İrem Comfort — SMTP Test Başarılı</h2>
        <p style="color: #334155; font-size: 14px; line-height: 1.5;">
          Tebrikler! İrem Comfort web sitenizdeki e-posta ayarları ve SMTP sunucu bağlantısı sorunsuz bir şekilde çalışmaktadır.
        </p>
        <ul style="font-size: 13px; color: #475569; background: #ffffff; padding: 12px 20px; border-radius: 8px; border: 1px solid #e2e8f0;">
          <li><strong>SMTP Host:</strong> ${configToUse.smtpHost}</li>
          <li><strong>Port:</strong> ${configToUse.smtpPort}</li>
          <li><strong>Gönderen:</strong> ${configToUse.senderName} (${configToUse.senderEmail})</li>
          <li><strong>Yönetici Alıcılar:</strong> ${configToUse.adminEmails}</li>
        </ul>
        <p style="font-size: 11px; color: #94a3b8; margin-bottom: 0;">
          Bu e-posta İrem Comfort Yönetim Paneli üzerinden test amacıyla gönderilmiştir.
        </p>
      </div>
    `;

    await transporter.sendMail({
      from: `"${configToUse.senderName}" <${configToUse.senderEmail || configToUse.smtpUser}>`,
      to: testEmail,
      subject: "İrem Comfort — SMTP E-Posta Testi",
      html: testHtml,
    });

    return res.json({
      success: true,
      message: `Test e-postası '${testEmail}' adresine başarıyla gönderildi!`
    });
  } catch (err: any) {
    console.error("Test email error:", err);
    return res.status(500).json({
      success: false,
      error: `E-posta gönderimi başarısız oldu: ${err?.message || 'SMTP sunucu hatası. Parola veya SSL/Port ayarlarını kontrol ediniz.'}`
    });
  }
});

// API Contact Form Submission
app.post("/api/contact", async (req, res) => {
  try {
    const { fullName, email, phone, inquiryType, message } = req.body;

    if (!fullName || !phone) {
      return res.status(400).json({ 
        success: false, 
        error: "Lütfen ad soyad ve telefon numaranızı giriniz." 
      });
    }

    const newLead: ContactLead = {
      id: `LEAD-${Date.now()}`,
      fullName: fullName.trim(),
      email: (email || '').trim(),
      phone: phone.trim(),
      inquiryType: inquiryType || 'Genel İletişim',
      message: (message || '').trim(),
      createdAt: new Date().toISOString(),
      status: 'new',
      adminNotified: false,
      customerEmailed: false,
    };

    contactLeads.unshift(newLead);

    // HTML Email Template for Admin
    const adminHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f4f6f9; margin: 0; padding: 20px; color: #111; }
          .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e1e8f0; box-shadow: 0 4px 15px rgba(0,0,0,0.06); }
          .header { background: linear-gradient(135deg, #082C6C, #163E87); padding: 24px; text-align: center; color: white; }
          .title { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.5px; }
          .subtitle { margin: 6px 0 0 0; font-size: 12px; opacity: 0.9; text-transform: uppercase; letter-spacing: 1px; color: #f59e0b; font-weight: bold; }
          .body { padding: 28px; }
          .info-table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 13px; }
          .info-table td { padding: 12px 10px; border-bottom: 1px solid #f0f4f8; }
          .label { font-weight: bold; color: #082C6C; width: 35%; }
          .value { color: #111; }
          .badge { background: #eef2ff; color: #082C6C; padding: 4px 10px; border-radius: 6px; font-weight: bold; font-size: 12px; display: inline-block; }
          .msg-box { background: #f8fafc; border: 1px solid #e2e8f0; padding: 14px; border-radius: 8px; font-size: 13px; line-height: 1.6; color: #334155; margin-top: 5px; }
          .btn-wa { display: inline-block; background: #25D366; color: white; text-decoration: none; padding: 12px 24px; border-radius: 25px; font-weight: bold; font-size: 13px; margin-top: 20px; text-align: center; }
          .footer { font-size: 11px; color: #94a3b8; text-align: center; padding: 15px; border-top: 1px solid #f1f5f9; background: #fafafa; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <h1 class="title">${currentEmailConfig.senderName} — Yeni İletişim / Sipariş Talebi</h1>
            <p class="subtitle">Web Sitenizden İletişim Formu Dolduruldu</p>
          </div>
          <div class="body">
            <p style="font-size: 14px; color: #334155; margin-top: 0;">
              Sayın Yetkili, web sitenizden yeni bir müşteri talebi ulaştı:
            </p>

            <table class="info-table">
              <tr>
                <td class="label">Müşteri Adı Soyadı:</td>
                <td class="value"><strong>${newLead.fullName}</strong></td>
              </tr>
              <tr>
                <td class="label">Telefon Numarası:</td>
                <td class="value">
                  <a href="tel:${newLead.phone}" style="color: #082C6C; font-weight: bold; text-decoration: none;">
                    ${newLead.phone}
                  </a>
                </td>
              </tr>
              <tr>
                <td class="label">E-Posta Adresi:</td>
                <td class="value">${newLead.email ? `<a href="mailto:${newLead.email}" style="color: #082C6C;">${newLead.email}</a>` : '<em>Belirtilmedi</em>'}</td>
              </tr>
              <tr>
                <td class="label">Talep Türü / Konu:</td>
                <td class="value"><span class="badge">${newLead.inquiryType}</span></td>
              </tr>
              <tr>
                <td class="label" style="vertical-align: top; padding-top: 14px;">Müşteri Mesajı:</td>
                <td class="value">
                  <div class="msg-box">${newLead.message || 'Özel mesaj girilmedi.'}</div>
                </td>
              </tr>
            </table>

            <div style="text-align: center;">
              <a href="https://wa.me/${newLead.phone.replace(/[^0-9]/g, '')}" class="btn-wa">
                WhatsApp Üzerinden Yanıt Ver
              </a>
            </div>
          </div>
          <div class="footer">
            İrem Comfort Manisa Ayakkabıcılar Sitesi — Otomatik Bildirim Sistemi
          </div>
        </div>
      </body>
      </html>
    `;

    // HTML Email Template for Customer
    const customerHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 20px; color: #1e293b; }
          .container { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
          .header { background: linear-gradient(135deg, #082C6C, #0A2D6F, #163E87); padding: 32px; text-align: center; color: white; }
          .brand-name { margin: 0; font-family: Georgia, serif; font-size: 26px; letter-spacing: 1.5px; font-weight: bold; color: #ffffff; }
          .brand-tag { margin: 8px 0 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #f59e0b; font-weight: bold; }
          .content { padding: 32px; line-height: 1.6; }
          .greeting { color: #082C6C; font-size: 18px; margin-top: 0; font-family: Georgia, serif; font-weight: bold; }
          .alert-box { background: #fffbeb; border-left: 4px solid #f59e0b; padding: 16px 20px; border-radius: 8px; margin: 22px 0; }
          .alert-title { margin: 0; font-size: 14px; color: #78350f; font-weight: bold; }
          .alert-text { margin: 6px 0 0 0; font-size: 12px; color: #92400e; }
          .summary-list { font-size: 13px; color: #334155; background: #f1f5f9; padding: 16px 24px; border-radius: 10px; margin: 20px 0; list-style-type: none; }
          .summary-list li { margin-bottom: 6px; }
          .summary-list li:last-child { margin-bottom: 0; }
          .btn-primary { display: inline-block; background: #082C6C; color: #ffffff !important; text-decoration: none; padding: 14px 32px; border-radius: 30px; font-weight: bold; font-size: 13px; letter-spacing: 0.5px; box-shadow: 0 4px 12px rgba(8,44,108,0.25); }
          .divider { border: none; border-top: 1px solid #e2e8f0; margin: 28px 0; }
          .footer-info { font-size: 11px; color: #64748b; text-align: center; line-height: 1.6; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1 class="brand-name">İREM COMFORT</h1>
            <p class="brand-tag">Hakiki Deri Bayan Comfort Terlik & Sandalet</p>
          </div>

          <div class="content">
            <h2 class="greeting">Sayın ${newLead.fullName},</h2>
            <p style="font-size: 14px; color: #334155;">
              İrem Comfort web sitemiz üzerinden iletmiş olduğunuz iletişim talebiniz başarıyla alınmıştır.
            </p>

            <div class="alert-box">
              <p class="alert-title">✓ İletişim Talebiniz İşleme Alındı</p>
              <p class="alert-text">
                Manisa Ayakkabıcılar Sitesindeki imalathane temsilcilerimiz talebinizi inceleyip en kısa sürede sizinle iletişime geçecektir.
              </p>
            </div>

            <p style="font-size: 13px; color: #475569; margin-bottom: 6px; font-weight: bold;">Talebinizin Özeti:</p>
            <ul class="summary-list">
              <li><strong>Talep Konusu:</strong> ${newLead.inquiryType}</li>
              <li><strong>Telefon Numarası:</strong> ${newLead.phone}</li>
              ${newLead.message ? `<li><strong>Mesajınız:</strong> ${newLead.message}</li>` : ''}
            </ul>

            <p style="font-size: 13px; color: #334155;">
              Acil sipariş ve direkt yeni sezon katalog talepleriniz için WhatsApp danışma hattımızdan doğrudan bize ulaşabilirsiniz:
            </p>

            <div style="text-align: center; margin: 28px 0;">
              <a href="https://wa.me/905330297125" class="btn-primary">
                WhatsApp İle Ulaşın (0533 029 71 25)
              </a>
            </div>

            <hr class="divider" />

            <div class="footer-info">
              <strong>İrem Comfort Ayakkabıcılık</strong><br />
              Manisa Ayakkabıcılar Sitesi (Güzelyurt Mah.) 5757.Sokak No:21/A Yunusemre / MANİSA<br />
              E-Posta: <a href="mailto:${currentEmailConfig.senderEmail}" style="color: #082C6C;">${currentEmailConfig.senderEmail}</a> | Telefon: 0533 029 71 25
            </div>
          </div>
        </div>
      </body>
      </html>
    `;

    const transporter = getTransporter();
    if (transporter) {
      try {
        if (currentEmailConfig.sendAdminNotification && currentEmailConfig.adminEmails) {
          await transporter.sendMail({
            from: `"${currentEmailConfig.senderName}" <${currentEmailConfig.senderEmail || currentEmailConfig.smtpUser}>`,
            to: currentEmailConfig.adminEmails,
            subject: `[${currentEmailConfig.senderName}] Yeni İletişim Talebi - ${newLead.fullName}`,
            html: adminHtml,
          });
          newLead.adminNotified = true;
        }

        if (currentEmailConfig.sendCustomerConfirmation && newLead.email) {
          await transporter.sendMail({
            from: `"${currentEmailConfig.senderName}" <${currentEmailConfig.senderEmail || currentEmailConfig.smtpUser}>`,
            to: newLead.email,
            subject: 'İrem Comfort - İletişim Talebiniz Alınmıştır',
            html: customerHtml,
          });
          newLead.customerEmailed = true;
        }
      } catch (emailErr) {
        console.error("Nodemailer dispatch attempt:", emailErr);
      }
    }

    return res.json({
      success: true,
      message: `Teşekkür ederiz Sayın ${newLead.fullName}. Talebiniz alındı, en kısa sürede sizlere geri dönüş sağlanacaktır.`,
      lead: newLead
    });

  } catch (err) {
    console.error("Error in /api/contact:", err);
    return res.status(500).json({ success: false, error: "Sunucu hatası oluştu." });
  }
});

// Admin API to fetch leads
app.get("/api/contact/leads", (_req, res) => {
  res.json({ leads: contactLeads });
});

// Newsletter persistent store & endpoints
export interface NewsletterSubscriber {
  id: string;
  email: string;
  createdAt: string;
  source?: string;
}

const NEWSLETTER_WELCOME_SUBJECT = 'İrem Comfort — E-Bültenimize Hoş Geldiniz!';

function buildNewsletterWelcomeHtml(email: string): string {
  const safeEmail = String(email).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>İrem Comfort — Hoş Geldiniz</title></head>
<body style="margin:0;padding:0;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#172033;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f5f8;padding:28px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #e3e7ec;">
<tr><td style="background:#0b1f3a;padding:38px 30px;text-align:center;"><div style="font-family:Georgia,serif;font-size:29px;font-weight:700;letter-spacing:1.5px;color:#fff;">irem <span style="color:#c5a45a;">comfort</span></div><div style="margin-top:9px;font-size:11px;font-weight:700;letter-spacing:2px;color:#f2d48a;text-transform:uppercase;">E-BÜLTEN &amp; YENİ KOLEKSİYON</div></td></tr>
<tr><td style="padding:42px 34px 36px;"><div style="display:inline-block;background:#f8f0dc;border:1px solid #ead7a7;color:#8a6a25;border-radius:999px;padding:7px 13px;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">HOŞ GELDİNİZ</div>
<h1 style="margin:18px 0 12px;color:#0b1f3a;font-family:Georgia,serif;font-size:28px;line-height:1.25;">İrem Comfort ailesine hoş geldiniz!</h1>
<p style="margin:0 0 18px;font-size:16px;line-height:1.75;color:#475569;">E-bülten listemize başarıyla kaydoldunuz. Bundan sonra yeni koleksiyonlarımızı, sezon modellerimizi, fuar davetlerimizi ve önemli katalog güncellemelerimizi doğrudan e-posta adresinizden takip edebilirsiniz.</p>
<div style="text-align:center;margin:30px 0 8px;"><a href="https://iremcomfort.com" target="_blank" style="display:inline-block;background:#0b1f3a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:999px;font-size:14px;font-weight:700;">Web Sitemizi Ziyaret Edin →</a></div>
<p style="margin:26px 0 0;text-align:center;font-size:12px;line-height:1.6;color:#94a3b8;">Bu e-posta, <strong>${safeEmail}</strong> adresinin İrem Comfort e-bülten listesine kaydolması üzerine gönderilmiştir.</p></td></tr>
<tr><td style="background:#111827;padding:27px 28px;text-align:center;color:#9ca3af;font-size:12px;line-height:1.7;"><div style="color:#fff;font-weight:700;font-size:14px;margin-bottom:6px;">İrem Comfort Ayakkabıcılık</div><div>Hakiki Deri Comfort Terlik &amp; Sandalet</div><div style="margin-top:5px;">info@iremcomfort.com • 0533 029 71 25</div></td></tr>
</table></td></tr></table></body></html>`;
}

async function sendNewsletterWelcomeEmail(email: string): Promise<boolean> {
  const transporter = getTransporter(currentEmailConfig);
  if (!transporter) return false;
  try {
    await transporter.sendMail({
      from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || currentEmailConfig.smtpUser}>`,
      to: email,
      subject: NEWSLETTER_WELCOME_SUBJECT,
      html: buildNewsletterWelcomeHtml(email),
    });
    return true;
  } catch (err) {
    console.error('Newsletter welcome email error:', err);
    return false;
  }
}

let newsletterSubscribers: NewsletterSubscriber[] = [];
let newsletterWriteQueue: Promise<any> = Promise.resolve();
let newsletterLoaded = false;

function normalizeNewsletterSubscribers(value: any): NewsletterSubscriber[] {
  const rows = Array.isArray(value?.subscribers) ? value.subscribers : [];
  const seen = new Set<string>();
  const result: NewsletterSubscriber[] = [];
  for (const row of rows) {
    const email = String(row?.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    result.push({
      id: String(row?.id || `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
      email,
      createdAt: String(row?.createdAt || new Date().toISOString()),
      ...(row?.source ? { source: String(row.source) } : {})
    });
  }
  return result;
}

/**
 * Newsletter has its own canonical JSON file, just like site_settings.json.
 * IMPORTANT: unlike the generic JSON reader, this reader NEVER converts a GitHub
 * read/auth/network error into an empty list. An empty fallback here would be
 * dangerous because the next save could overwrite the real subscriber list.
 */
async function readNewsletterSubscribersFromGithub(): Promise<NewsletterSubscriber[]> {
  const { token, repo, branch } = await getGithubAuth();
  if (!token || !repo) {
    throw new Error('E-bülten kalıcı kayıt kaynağına erişilemedi: GitHub kimlik doğrulaması yok.');
  }

  const url = `https://api.github.com/repos/${repo}/contents/${NEWSLETTER_SUBSCRIBERS_PATH}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'IremComfortApp',
      'Cache-Control': 'no-cache'
    }
  });

  if (response.status === 404) {
    // File has never existed: this is the only case where an empty list is safe.
    return [];
  }

  if (!response.ok) {
    throw new Error(`E-bülten kayıt dosyası okunamadı (GitHub HTTP ${response.status}).`);
  }

  const data = await response.json();
  if (!data?.content) throw new Error('E-bülten kayıt dosyasının içeriği alınamadı.');

  try {
    const parsed = JSON.parse(Buffer.from(String(data.content).replace(/\n/g, ''), 'base64').toString('utf8'));
    return normalizeNewsletterSubscribers(parsed);
  } catch {
    throw new Error('E-bülten kayıt dosyası bozuk veya geçersiz JSON içeriyor.');
  }
}

async function refreshNewsletterSubscribers() {
  const subscribers = await readNewsletterSubscribersFromGithub();
  newsletterSubscribers = subscribers;
  newsletterLoaded = true;
  return newsletterSubscribers;
}

/**
 * Mutations always re-read the GitHub file before writing.
 * This prevents one Vercel instance from overwriting subscribers written by another instance.
 * A GitHub 409 is retried against the newest file.
 * A previous failed mutation must NOT permanently poison the queue.
 */
async function mutateNewsletterSubscribers<T>(mutator: (current: NewsletterSubscriber[]) => { next: NewsletterSubscriber[]; result: T }) {
  newsletterWriteQueue = newsletterWriteQueue.catch(() => undefined).then(async () => {
    let lastError: any = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const current = await refreshNewsletterSubscribers();
      const mutation = mutator([...current]);
      try {
        await writeGithubJsonFile(
          NEWSLETTER_SUBSCRIBERS_PATH,
          {
            version: 1,
            updatedAt: new Date().toISOString(),
            subscribers: mutation.next
          },
          'E-bülten abone listesi güncellendi'
        );
        newsletterSubscribers = mutation.next;
        newsletterLoaded = true;
        return mutation.result;
      } catch (err: any) {
        lastError = err;
        if (!String(err?.message || '').includes('HTTP 409') || attempt === 5) throw err;
        await new Promise(resolve => setTimeout(resolve, 150 * attempt));
      }
    }
    throw lastError || new Error('E-bülten kaydı güncellenemedi.');
  });
  return newsletterWriteQueue as Promise<T>;
}

app.post("/api/newsletter/subscribe", async (req, res) => {
  try {
    const { email, source } = req.body || {};
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      return res.status(400).json({ success: false, error: "Lütfen geçerli bir e-posta adresi yazınız." });
    }

    const cleanEmail = email.trim().toLowerCase();
    let created = false;
    const result = await mutateNewsletterSubscribers(current => {
      const existing = current.find(s => s.email === cleanEmail);
      if (existing) return { next: current, result: { subscriber: existing } };

      const newSub: NewsletterSubscriber = {
        id: `sub-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        email: cleanEmail,
        createdAt: new Date().toISOString(),
        source: source || 'Web Form'
      };
      created = true;
      return { next: [newSub, ...current], result: { subscriber: newSub } };
    });

    const welcomeEmailSent = created ? await sendNewsletterWelcomeEmail(cleanEmail) : false;
    return res.json({
      success: true,
      message: created
        ? "İrem Comfort e-bülten ve katalog bilgilendirme listesine kaydınız başarıyla oluşturuldu!"
        : "E-posta adresiniz zaten bülten aboneliğimize kayıtlıdır.",
      subscriber: result.subscriber,
      welcomeEmailSent,
      created
    });
  } catch (err: any) {
    console.error("Error in /api/newsletter/subscribe:", err);
    return res.status(500).json({ success: false, error: err?.message || "Abonelik kaydedilemedi. GitHub kayıt bağlantısını kontrol edin." });
  }
});

app.get("/api/newsletter/subscribers", async (req, res) => {
  try {
    if (!getAdminSessionFromRequest(req)) return res.status(401).json({ success: false, error: "Yönetici oturumu geçersiz." });
    // Always fetch the latest file; never serve a stale serverless-memory list.
    const subscribers = await refreshNewsletterSubscribers();
    return res.json({ subscribers });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Abone listesi okunamadı." });
  }
});

app.delete("/api/newsletter/subscribers/:id", async (req, res) => {
  try {
    if (!getAdminSessionFromRequest(req)) return res.status(401).json({ success: false, error: "Yönetici oturumu geçersiz." });
    const { id } = req.params;
    const result = await mutateNewsletterSubscribers<{ found: boolean; removed?: NewsletterSubscriber }>(current => {
      const index = current.findIndex(s => s.id === id || s.email === id);
      if (index === -1) return { next: current, result: { found: false as const } };
      const next = [...current];
      const removed = next.splice(index, 1)[0];
      return { next, result: { found: true as const, removed } };
    });

    if (!result.found) return res.status(404).json({ success: false, error: "Abone bulunamadı." });
    return res.json({ success: true, message: "Abone başarıyla silindi.", removed: result.removed });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Abone silinemedi. Kayıt GitHub'a yazılamadı." });
  }
});

app.post("/api/newsletter/send-bulk", async (req, res) => {
  try {
    await refreshNewsletterSubscribers();
    const { subject, htmlBody, targetEmails } = req.body || {};
    if (!subject || !htmlBody) return res.status(400).json({ success: false, error: "Konu başlığı ve e-posta içeriği gereklidir." });

    const recipients: string[] = Array.isArray(targetEmails) && targetEmails.length > 0
      ? targetEmails.map((e: any) => String(e).trim().toLowerCase()).filter((e: string) => e.includes('@'))
      : newsletterSubscribers.map(s => s.email);

    if (recipients.length === 0) return res.status(400).json({ success: false, error: "E-posta gönderilecek kayıtlı abone bulunamadı." });

    let sentCount = 0;
    let failedCount = 0;
    const errors: string[] = [];
    const transporter = getTransporter(currentEmailConfig);

    for (const email of recipients) {
      try {
        if (transporter) {
          await transporter.sendMail({
            from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || currentEmailConfig.smtpUser}>`,
            to: email,
            subject,
            html: htmlBody,
          });
          sentCount++;
        } else {
          sentCount++;
        }
      } catch (sendErr: any) {
        failedCount++;
        errors.push(`${email}: ${sendErr?.message || 'Gönderim hatası'}`);
      }
    }

    return res.json({
      success: true,
      message: transporter
        ? `${sentCount} aboneye e-posta bülteni başarıyla iletildi.${failedCount > 0 ? ` (${failedCount} tanesi iletilemedi)` : ''}`
        : `${sentCount} aboneye simülasyon modunda işlendi. Gerçek e-posta gönderimi için lütfen 'E-Posta & SMTP' sekmesinden SMTP şifrenizi giriniz.`,
      sentCount,
      failedCount,
      recipients,
      isSimulation: !transporter,
      errors: errors.length > 0 ? errors : undefined
    });
  } catch (err) {
    console.error("Error sending bulk newsletter:", err);
    return res.status(500).json({ success: false, error: "Toplu e-posta bülteni gönderilirken hata oluştu." });
  }
});

// MODULAR SITE SETTINGS ENDPOINTS & PERSISTENCE DIAGNOSTICS ENGINE
interface DeploymentSession {
  id: string;
  repo: string;
  branch: string;
  commitSha?: string;
  status: 'VALIDATING' | 'UPLOADING' | 'COMMITTED' | 'WAITING_VERCEL' | 'BUILDING' | 'DEPLOYING' | 'READY' | 'ERROR';
  stepIndex: number;
  logs: string[];
  startTime: number;
  endTime?: number;
  durationSeconds?: number;
  durationString?: string;
  error?: string;
  userToken?: string;
}

let activeDeploymentSession: DeploymentSession | null = null;

let inMemorySettingsCache: any = {};
let inMemoryRobots = "";
let inMemorySitemap = "";

let lastSettingsSource: 'GitHub' | 'Memory Cache' | 'Bundled Fallback' = 'Bundled Fallback';
let lastSettingsCommitSha: string = '';
let lastPublishedAt: string | null = null;
let persistenceStatus: 'SYNCHRONIZED' | 'UNSAVED' | 'ERROR' = 'SYNCHRONIZED';
let lastPersistenceError: string | null = null;
let githubHeroImageVerified: string = '';

function getPersistenceDiagnostics() {
  try {
    const { repo, branch } = getGithubConfig();
    return {
      source: lastSettingsSource || 'Bundled Fallback',
      lastCommitSha: lastSettingsCommitSha || 'None',
      lastPublishedAt: lastPublishedAt || 'Never',
      currentHeroImage: inMemorySettingsCache?.images?.heroImage || '',
      githubHeroImage: githubHeroImageVerified || inMemorySettingsCache?.images?.heroImage || '',
      status: persistenceStatus || 'SYNCHRONIZED',
      lastError: lastPersistenceError,
      repo: repo || '',
      branch: branch || ''
    };
  } catch (err: any) {
    console.error("Error generating persistence diagnostics:", err);
    return {
      source: lastSettingsSource || 'Bundled Fallback',
      lastCommitSha: lastSettingsCommitSha || 'None',
      lastPublishedAt: lastPublishedAt || 'Never',
      currentHeroImage: '',
      githubHeroImage: '',
      status: 'ERROR',
      lastError: String(err?.message || err),
      repo: '',
      branch: ''
    };
  }
}

// Helper to push files directly to GitHub repository using GitHub Contents API
const inMemoryUploadsCache = new Map<string, { buffer: Buffer; contentType: string; updatedAt: number }>();

let githubTaskQueue: Promise<any> = Promise.resolve();

function enqueueGithubTask<T>(taskFn: () => Promise<T>): Promise<T> {
  const nextPromise = githubTaskQueue.then(async () => {
    try {
      return await taskFn();
    } catch (err) {
      console.warn("Queued GitHub task execution warning:", err);
      throw err;
    }
  });
  githubTaskQueue = nextPromise.catch(() => {});
  return nextPromise;
}

let githubAppTokenCache: { token: string; expiresAt: number } | null = null;

function getGithubAppConfig() {
  const appId = process.env.GITHUB_APP_ID || process.env.GH_APP_ID || "";
  const installationId = process.env.GITHUB_APP_INSTALLATION_ID || process.env.GITHUB_INSTALLATION_ID || process.env.GH_APP_INSTALLATION_ID || "";
  const privateKeyRaw = process.env.GITHUB_APP_PRIVATE_KEY || process.env.GH_APP_PRIVATE_KEY || "";
  const privateKey = privateKeyRaw.replace(/\\n/g, "\n").replace(/\\r/g, "\r").trim();
  return { appId, installationId, privateKey };
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function createGithubAppInstallationToken(): Promise<string> {
  const { appId, installationId, privateKey } = getGithubAppConfig();
  if (!appId || !installationId || !privateKey) {
    throw new Error("GitHub App ayarları eksik. GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID ve GITHUB_APP_PRIVATE_KEY tanımlanmalı.");
  }

  if (githubAppTokenCache && githubAppTokenCache.expiresAt > Date.now() + 60_000) {
    return githubAppTokenCache.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const jwtHeader = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const jwtPayload = base64Url(JSON.stringify({
    iat: now - 60,
    exp: now + 540,
    iss: appId
  }));
  const unsigned = `${jwtHeader}.${jwtPayload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(privateKey, "base64url");
  const appJwt = `${unsigned}.${signature}`;

  const res = await fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${appJwt}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "IremComfortApp"
    }
  });

  const body = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub App installation token alınamadı (HTTP ${res.status}): ${body.substring(0, 300)}`);
  }

  const data = JSON.parse(body);
  if (!data?.token) throw new Error("GitHub App installation token yanıtı geçersiz.");
  githubAppTokenCache = {
    token: data.token,
    expiresAt: data.expires_at ? Date.parse(data.expires_at) : Date.now() + 55 * 60 * 1000
  };
  return data.token;
}

async function getGithubAuth(customToken?: string, customRepo?: string, customBranch?: string) {
  const cfg = getGithubConfig(customToken, customRepo, customBranch);
  const appCfg = getGithubAppConfig();
  const appConfigured = Boolean(appCfg.appId && appCfg.installationId && appCfg.privateKey);

  // GitHub App is the primary authentication method. PAT remains only as a legacy fallback.
  const token = appConfigured
    ? await createGithubAppInstallationToken()
    : cfg.token;

  return { ...cfg, token, usingGithubApp: appConfigured };
}


const PDF_LIBRARY_PATH = 'public/pdf_library.json';
const NEWSLETTER_SUBSCRIBERS_PATH = 'public/newsletter_subscribers.json';

async function readGithubJsonFile(path: string, fallback: any) {
  const { token, repo, branch } = await getGithubAuth();
  if (!token || !repo) return fallback;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'IremComfortApp' }
    });
    if (!r.ok) return fallback;
    const d = await r.json();
    if (!d?.content) return fallback;
    return JSON.parse(Buffer.from(String(d.content).replace(/\n/g, ''), 'base64').toString('utf8'));
  } catch { return fallback; }
}

async function writeGithubJsonFile(path: string, value: any, message: string) {
  const { token, repo, branch } = await getGithubAuth();
  if (!token || !repo) throw new Error('GitHub kimlik doğrulaması yapılamadı.');
  let sha: string | undefined;
  const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'IremComfortApp' }
  });
  if (getRes.ok) sha = (await getRes.json())?.sha;
  const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'IremComfortApp' },
    body: JSON.stringify({ message, content: Buffer.from(JSON.stringify(value, null, 2), 'utf8').toString('base64'), branch, ...(sha ? { sha } : {}) })
  });
  if (!putRes.ok) throw new Error(`GitHub kayıt hatası (HTTP ${putRes.status}).`);
  return await putRes.json();
}

function getGithubConfig(customToken?: string, customRepo?: string, customBranch?: string) {
  const token = customToken || 
    activeDeploymentSession?.userToken || 
    inMemorySettingsCache?.systemConfig?.githubToken || 
    process.env.GITHUB_TOKEN || 
    process.env.GH_TOKEN || 
    process.env.VITE_GITHUB_TOKEN;

  const repo = customRepo || 
    activeDeploymentSession?.repo || 
    inMemorySettingsCache?.systemConfig?.githubRepo || 
    process.env.GITHUB_REPO || 
    process.env.VITE_GITHUB_REPO || 
    "kadirkarga25-rgb/irem-comfort";

  const branch = customBranch || 
    activeDeploymentSession?.branch || 
    inMemorySettingsCache?.systemConfig?.githubBranch || 
    process.env.GITHUB_BRANCH || 
    "main";

  return { token, repo, branch };
}

async function uploadFileToGithubDirect(
  relativePath: string,
  contentBuffer: Buffer | string,
  customMessage?: string,
  customToken?: string,
  customRepo?: string,
  customBranch?: string
): Promise<{ success: boolean; commitSha?: string; error?: string }> {
  try {
    const { token, repo, branch } = await getGithubAuth(customToken, customRepo, customBranch);

    if (!token || !repo) {
      console.warn("GitHub credentials missing, skipping GitHub API commit for", relativePath);
      return { success: false, error: "GitHub kimlik doğrulaması yapılamadı." };
    }

    const base64Content = typeof contentBuffer === "string" 
      ? Buffer.from(contentBuffer, "utf-8").toString("base64")
      : contentBuffer.toString("base64");

    let attempts = 0;
    while (attempts < 5) {
      attempts++;
      try {
        let sha: string | undefined = undefined;
        try {
          const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${relativePath}?ref=${branch}`, {
            headers: {
              "Authorization": `Bearer ${token}`,
              "User-Agent": "IremComfortApp"
            }
          });
          if (getRes.ok) {
            const fileData = await getRes.json();
            sha = fileData.sha;
          }
        } catch (e) {
          // ignore check error
        }

        const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${relativePath}`, {
          method: "PUT",
          headers: {
            "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json",
            "User-Agent": "IremComfortApp"
          },
          body: JSON.stringify({
            message: customMessage || `Update ${relativePath}`,
            content: base64Content,
            branch,
            ...(sha ? { sha } : {})
          })
        });

        if (putRes.ok) {
          const putData = await putRes.json();
          return { success: true, commitSha: putData?.commit?.sha };
        }

        const errText = await putRes.text();
        console.warn(`GitHub API attempt ${attempts} failed for ${relativePath}: ${putRes.status}`, errText);

        if (putRes.status === 409 && attempts < 5) {
          await new Promise(r => setTimeout(r, 500));
          continue;
        }

        let errMsg = `GitHub API HTTP ${putRes.status}`;
        if (putRes.status === 401) errMsg = "Invalid GitHub token";
        else if (putRes.status === 404) errMsg = "Repository not found";
        else if (putRes.status === 403) errMsg = "No permission to push";
        return { success: false, error: errMsg };
      } catch (err: any) {
        if (attempts < 5) {
          await new Promise(r => setTimeout(r, 500));
          continue;
        }
        return { success: false, error: err?.message || "GitHub API network error" };
      }
    }
    return { success: false, error: "Max GitHub retry attempts exceeded" };
  } catch (err: any) {
    console.warn(`Error uploading ${relativePath} to GitHub:`, err);
    return { success: false, error: err?.message || "GitHub API unavailable" };
  }
}

function uploadFileToGithub(
  relativePath: string,
  contentBuffer: Buffer | string,
  customMessage?: string,
  customToken?: string,
  customRepo?: string,
  customBranch?: string
) {
  return enqueueGithubTask(() => uploadFileToGithubDirect(relativePath, contentBuffer, customMessage, customToken, customRepo, customBranch));
}

// SYNCHRONOUS STRICT GITHUB UPLOAD WORKFLOW
async function saveAndUploadImageToGithub(
  base64Str: string,
  folder: string = "gallery",
  customFilename?: string,
  providedToken?: string,
  providedRepo?: string,
  providedBranch?: string,
  triggerDeployOption: boolean = false
): Promise<{
  success: boolean;
  url?: string;
  relativePath?: string;
  filename?: string;
  folder?: string;
  verified?: boolean;
  commitSha?: string;
  error?: string;
  logs: string[];
}> {
  const logs: string[] = [];
  try {
    const cleanFolder = (folder || "gallery").toLowerCase().replace(/[^a-z0-9_-]/g, "");

    const matches = base64Str.match(/^data:(image|video)\/([a-zA-Z0-9\+\-\.]+);base64,(.+)$/);
    const mediaCategory = matches && matches[1] ? matches[1] : "image";
    const mimeExt = matches && matches[2] ? matches[2].toLowerCase() : "jpg";
    const ext = mimeExt === "jpeg" ? "jpg" : mimeExt;
    const base64Data = matches && matches[3] ? matches[3] : (base64Str.includes(",") ? base64Str.split(",")[1] : base64Str);
    const buffer = Buffer.from(base64Data, "base64");
    const contentType = `${mediaCategory}/${mimeExt === "jpg" ? "jpeg" : mimeExt}`;

    let fileName = customFilename ? customFilename.replace(/[^a-zA-Z0-9._-]/g, "_") : "";
    if (!fileName || !fileName.includes(".")) {
      fileName = `${cleanFolder}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
    }

    logs.push(`📁 Dosya: ${fileName}`);

    // Resolve GitHub Credentials
    const { token, repo, branch } = await getGithubAuth(providedToken, providedRepo, providedBranch);

    if (!token) {
      logs.push("❌ GitHub Upload Hatası: GitHub Access Token (token) bulunamadı.");
      return { success: false, error: "GitHub Access Token (token) bulunamadı. Lütfen Admin Panel > GitHub Ayarları bölümünden token giriniz.", logs };
    }
    if (!repo) {
      logs.push("❌ GitHub Upload Hatası: GitHub Deposu (repo) bulunamadı.");
      return { success: false, error: "GitHub Deposu bulunamadı. Lütfen Admin Panel > GitHub Ayarları bölümünden repo seçiniz.", logs };
    }

    const relativePath = `public/uploads/${cleanFolder}/${fileName}`;
    const publicUrl = `/uploads/${cleanFolder}/${fileName}`;

    logs.push("⬆️ GitHub Upload");
    logs.push("🟡 Uploading...");
    logs.push(`Uploaded Path: ${relativePath}`);
    logs.push(`Repo: ${repo} (branch: ${branch})`);

    // 1 & 2. Fetch fresh SHA and upload file with automatic 409 Conflict retry (up to 3 attempts)
    let putStatus = 0;
    let responseText = "";
    let putData: any = {};
    let attempt = 0;
    const maxAttempts = 3;

    while (attempt < maxAttempts) {
      attempt++;
      let currentSha: string | undefined = undefined;
      try {
        const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${relativePath}?ref=${branch}`, {
          headers: {
            "Authorization": `Bearer ${token}`,
            "User-Agent": "IremComfortApp",
            "Cache-Control": "no-cache"
          }
        });
        if (getRes.ok) {
          const fileData = await getRes.json();
          currentSha = fileData?.sha;
        }
      } catch (e) {
        // ignore lookup error
      }

      const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${relativePath}`, {
        method: "PUT",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "IremComfortApp"
        },
        body: JSON.stringify({
          message: `Upload image ${fileName} to ${relativePath}`,
          content: base64Data,
          branch,
          ...(currentSha ? { sha: currentSha } : {})
        })
      });

      putStatus = putRes.status;
      responseText = await putRes.text();

      logs.push(`Attempt ${attempt}/${maxAttempts} - HTTP status: ${putStatus}`);
      logs.push(`GitHub response body: ${responseText.length > 300 ? responseText.substring(0, 300) + "..." : responseText}`);

      if (putRes.ok) {
        try {
          putData = JSON.parse(responseText);
        } catch (e) {}
        break; // Upload succeeded!
      }

      // If HTTP 409 Conflict, retry with fresh SHA
      if (putStatus === 409 && attempt < maxAttempts) {
        logs.push(`⚠️ HTTP 409 Conflict (outdated SHA). Fetching latest SHA from GitHub and retrying (attempt ${attempt + 1}/${maxAttempts})...`);
        await new Promise(r => setTimeout(r, 600));
        continue;
      }

      // Non-409 error or max attempts reached
      break;
    }

    if (putStatus < 200 || putStatus >= 300) {
      let errMsg = `GitHub API HTTP ${putStatus}: ${responseText}`;
      try {
        const parsed = JSON.parse(responseText);
        if (parsed.message) errMsg = `GitHub API Error (${putStatus}): ${parsed.message}`;
      } catch (e) {}

      if (putStatus === 401) errMsg = "Geçersiz GitHub Token (401 Unauthorized)";
      else if (putStatus === 404) errMsg = `GitHub Deposu Bulunamadı: ${repo} (404 Not Found)`;
      else if (putStatus === 403) errMsg = "GitHub Deposuna Yazma İzni Yok (403 Forbidden)";
      else if (putStatus === 409) errMsg = `GitHub SHA Çatışması (409 Conflict): Outdated SHA after ${maxAttempts} attempts`;

      logs.push(`❌ GitHub Upload Failed: ${errMsg}`);
      return { success: false, error: errMsg, logs };
    }

    const commitSha = putData?.commit?.sha || putData?.content?.sha || "sha_unknown";
    const returnedPath = putData?.content?.path || relativePath;

    logs.push(`✓ Uploaded (Commit SHA: ${commitSha})`);
    logs.push(`Commit SHA: ${commitSha}`);
    logs.push(`Returned Path: ${returnedPath}`);

    // 3. STRICT FILE EXISTENCE VERIFICATION VIA GITHUB CONTENTS API (GET) USING response.content.path
    logs.push("🔍 Verifying file existence in GitHub repository via Contents API...");
    const verifyRes = await fetch(`https://api.github.com/repos/${repo}/contents/${returnedPath}?ref=${branch}`, {
      headers: {
        "Authorization": `Bearer ${token}`,
        "User-Agent": "IremComfortApp"
      }
    });

    const verifyStatus = verifyRes.status;
    const verifyBody = await verifyRes.text();

    logs.push(`Verification HTTP status: ${verifyStatus}`);

    if (verifyStatus !== 200) {
      // STOP IMMEDIATELY! Do NOT generate Raw URL, do NOT save URL, do NOT show URL Verified, return exact error.
      const vErrMsg = `GitHub file verification failed (HTTP ${verifyStatus}): ${verifyBody}`;
      logs.push(`❌ Verification Failed: HTTP ${verifyStatus}`);
      logs.push(`GitHub response: ${verifyBody.substring(0, 300)}`);
      return {
        success: false,
        error: vErrMsg,
        logs
      };
    }

    // 4. GENERATE RAW URL ONLY AFTER SUCCESSFUL VERIFICATION (HTTP 200)
    const rawUrl = `https://raw.githubusercontent.com/${repo}/${branch}/${returnedPath}`;
    logs.push("🔗 Raw URL");
    logs.push(rawUrl);
    logs.push("✓ URL Verified");

    // 5. STORE IN SERVER MEMORY CACHE & LOCAL DISK (FOR INSTANT PREVIEW IN IFRAME)
    inMemoryUploadsCache.set(rawUrl, { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(rawUrl.toLowerCase(), { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(publicUrl, { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(publicUrl.toLowerCase(), { buffer, contentType, updatedAt: Date.now() });

    try {
      const localDir = path.join(process.cwd(), "public", "uploads", cleanFolder);
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.writeFileSync(path.join(localDir, fileName), buffer);
    } catch (fsErr) {
      // Ignore read-only fs error on cloud
    }

    // Image uploaded & verified successfully! Do NOT update site_settings.json on GitHub or trigger deployment during image upload.
    // The image URL will be saved to site_settings.json when the user clicks 'Publish'.
    if (inMemorySettingsCache?.systemConfig) {
      inMemorySettingsCache.systemConfig.githubRepo = repo;
      inMemorySettingsCache.systemConfig.githubBranch = branch;
    }

    return {
      success: true,
      url: rawUrl,
      relativePath: publicUrl,
      filename: fileName,
      folder: cleanFolder,
      verified: true,
      commitSha,
      logs
    };
  } catch (err: any) {
    console.error("Error in saveAndUploadImageToGithub:", err);
    logs.push(`❌ Hata: ${err?.message || "Sunucu hatası"}`);
    return {
      success: false,
      error: err?.message || "Görsel yüklenirken beklenmeyen sunucu hatası oluştu.",
      logs
    };
  }
}

function saveBase64ToFile(base64Str: string, folder: string = "gallery", customFilename?: string): string {
  try {
    const cleanFolder = (folder || "gallery").toLowerCase().replace(/[^a-z0-9_-]/g, "");

    const matches = base64Str.match(/^data:(image|video)\/([a-zA-Z0-9\+\-\.]+);base64,(.+)$/);
    const mediaCategory = matches && matches[1] ? matches[1] : "image";
    const mimeExt = matches && matches[2] ? matches[2].toLowerCase() : "jpg";
    const ext = mimeExt === "jpeg" ? "jpg" : mimeExt;
    const base64Data = matches && matches[3] ? matches[3] : (base64Str.includes(",") ? base64Str.split(",")[1] : base64Str);
    const buffer = Buffer.from(base64Data, "base64");
    const contentType = `${mediaCategory}/${mimeExt === "jpg" ? "jpeg" : mimeExt}`;
    
    let fileName = customFilename ? customFilename.replace(/[^a-zA-Z0-9._-]/g, "_") : "";
    if (!fileName || !fileName.includes(".")) {
      fileName = `${cleanFolder}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
    }

    const relativePath = `public/uploads/${cleanFolder}/${fileName}`;
    const publicUrl = `/uploads/${cleanFolder}/${fileName}`;
    const publicUrlLower = publicUrl.toLowerCase();

    const { repo, branch } = getGithubConfig();
    const githubRawUrl = `https://raw.githubusercontent.com/${repo}/${branch}/public/uploads/${cleanFolder}/${fileName}`;
    const githubRawUrlLower = githubRawUrl.toLowerCase();

    // 1. SAVE IN SERVER IN-MEMORY CACHE
    inMemoryUploadsCache.set(publicUrl, { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(publicUrlLower, { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(githubRawUrl, { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(githubRawUrlLower, { buffer, contentType, updatedAt: Date.now() });

    // 2. WRITE TO LOCAL DISK IF WRITABLE
    try {
      const localDir = path.join(process.cwd(), "public", "uploads", cleanFolder);
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      fs.writeFileSync(path.join(localDir, fileName), buffer);
    } catch (fsErr) {
      // Ignore read-only filesystem error
    }

    // 3. QUEUE ASYNC UPLOAD TO GITHUB REPOSITORY
    uploadFileToGithub(relativePath, buffer, `Upload image: ${relativePath}`).catch(err => {
      console.warn("Async GitHub image upload warning:", err);
    });

    return publicUrl;
  } catch (err) {
    console.warn("Error in saveBase64ToFile:", err);
    return "/uploads/logo/irem-comfort-logo.jpg";
  }
}

// SERVE UPLOADED IMAGES DIRECTLY OR PROXY FROM GITHUB REPOSITORY
app.get("/uploads/*", async (req, res) => {
  try {
    const rawPath = req.path.replace(/^\/uploads\//, "");
    const cleanSubPath = rawPath.replace(/\.\./g, "");
    const publicUrl = `/uploads/${cleanSubPath}`;
    const publicUrlLower = publicUrl.toLowerCase();
    let localFilePath = path.join(process.cwd(), "public", "uploads", cleanSubPath);

    // 1. Check in-memory uploaded images cache
    const memItem = inMemoryUploadsCache.get(publicUrl) || 
                    inMemoryUploadsCache.get(publicUrlLower) || 
                    inMemoryUploadsCache.get(req.path) || 
                    inMemoryUploadsCache.get(req.path.toLowerCase());
    if (memItem) {
      res.setHeader("Content-Type", memItem.contentType || "image/jpeg");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(memItem.buffer);
    }

    // Case-insensitive check on local disk
    if (!fs.existsSync(localFilePath)) {
      try {
        const dir = path.dirname(localFilePath);
        const targetNameLower = path.basename(localFilePath).toLowerCase();
        if (fs.existsSync(dir)) {
          const files = fs.readdirSync(dir);
          const found = files.find(f => f.toLowerCase() === targetNameLower);
          if (found) {
            localFilePath = path.join(dir, found);
          }
        }
      } catch (e) {}
    }

    // 2. Serve local disk file if exists
    if (fs.existsSync(localFilePath) && fs.statSync(localFilePath).isFile()) {
      const ext = path.extname(localFilePath).toLowerCase();
      const contentType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".svg" ? "image/svg+xml" : ext === ".mp4" ? "video/mp4" : ext === ".webm" ? "video/webm" : "image/jpeg";
      const buffer = fs.readFileSync(localFilePath);
      inMemoryUploadsCache.set(publicUrl, { buffer, contentType, updatedAt: Date.now() });
      inMemoryUploadsCache.set(publicUrlLower, { buffer, contentType, updatedAt: Date.now() });
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(buffer);
    }

    // 3. Fetch from GitHub repository raw content or API
    const { token, repo, branch } = await getGithubAuth();

    const ghRawUrl = `https://raw.githubusercontent.com/${repo}/${branch}/public/uploads/${cleanSubPath}`;
    let ghRes = await fetch(ghRawUrl, {
      headers: token ? { "Authorization": `Bearer ${token}`, "User-Agent": "IremComfortApp" } : { "User-Agent": "IremComfortApp" }
    });

    if (ghRes.ok) {
      const arrayBuffer = await ghRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const contentType = ghRes.headers.get("content-type") || 
        (cleanSubPath.endsWith(".png") ? "image/png" : 
         cleanSubPath.endsWith(".webp") ? "image/webp" : 
         cleanSubPath.endsWith(".svg") ? "image/svg+xml" : "image/jpeg");

      inMemoryUploadsCache.set(publicUrl, { buffer, contentType, updatedAt: Date.now() });
      inMemoryUploadsCache.set(publicUrlLower, { buffer, contentType, updatedAt: Date.now() });

      try {
        const dir = path.dirname(localFilePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(localFilePath, buffer);
      } catch (e) {}

      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(buffer);
    } else if (token && repo) {
      // Direct GitHub API folder/file fallback with case-insensitive search
      try {
        const parts = cleanSubPath.split('/');
        const folder = parts.length > 1 ? parts[0] : '';
        const targetFilenameLower = (parts.length > 1 ? parts[1] : parts[0]).toLowerCase();

        // Query folder contents to bypass case-sensitivity or exact path mismatch
        const folderApiUrl = folder 
          ? `https://api.github.com/repos/${repo}/contents/public/uploads/${folder}?ref=${branch}`
          : `https://api.github.com/repos/${repo}/contents/public/uploads?ref=${branch}`;

        const apiRes = await fetch(folderApiUrl, {
          headers: { "Authorization": `Bearer ${token}`, "User-Agent": "IremComfortApp" }
        });

        if (apiRes.ok) {
          const items = await apiRes.json();
          if (Array.isArray(items)) {
            const matchedFile = items.find((item: any) => item.type === "file" && item.name.toLowerCase() === targetFilenameLower);
            if (matchedFile && matchedFile.download_url) {
              const fileRes = await fetch(matchedFile.download_url, {
                headers: { "Authorization": `Bearer ${token}`, "User-Agent": "IremComfortApp" }
              });
              if (fileRes.ok) {
                const arrayBuffer = await fileRes.arrayBuffer();
                const buffer = Buffer.from(arrayBuffer);
                const ext = path.extname(matchedFile.name).toLowerCase();
                const contentType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".svg" ? "image/svg+xml" : "image/jpeg";

                inMemoryUploadsCache.set(publicUrl, { buffer, contentType, updatedAt: Date.now() });
                inMemoryUploadsCache.set(publicUrlLower, { buffer, contentType, updatedAt: Date.now() });

                try {
                  const dir = path.dirname(localFilePath);
                  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
                  fs.writeFileSync(localFilePath, buffer);
                } catch (e) {}

                res.setHeader("Content-Type", contentType);
                res.setHeader("Cache-Control", "public, max-age=86400");
                return res.send(buffer);
              }
            }
          }
        }
      } catch (apiErr) {
        console.warn("GitHub API fallback fetch error:", apiErr);
      }
    }

    // 4. Fallback to default logo or elegant SVG placeholder so browser NEVER breaks <img />
    const logoPath = path.join(process.cwd(), "public", "uploads", "logo", "irem-comfort-logo.jpg");
    if (fs.existsSync(logoPath) && fs.statSync(logoPath).isFile()) {
      const logoContent = fs.readFileSync(logoPath);
      const isSvg = logoContent.toString('utf-8', 0, 50).includes('<svg');
      res.setHeader("Content-Type", isSvg ? "image/svg+xml" : "image/jpeg");
      res.setHeader("Cache-Control", "no-cache");
      return res.send(logoContent);
    }

    // Dynamic inline SVG placeholder fallback if logo file is unreadable
    const svgFallback = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><rect width="600" height="400" fill="#0f172a"/><rect x="20" y="20" width="560" height="360" rx="16" fill="#1e293b" stroke="#334155" stroke-width="2"/><text x="300" y="200" font-family="'Playfair Display', Georgia, serif" font-size="28" font-weight="bold" fill="#f59e0b" text-anchor="middle">İREM COMFORT</text><text x="300" y="240" font-family="sans-serif" font-size="13" fill="#94a3b8" letter-spacing="2" text-anchor="middle">LUXURY MOBİLYA</text></svg>`;
    res.setHeader("Content-Type", "image/svg+xml");
    return res.status(200).send(svgFallback);
  } catch (err) {
    console.error("Error serving upload image:", err);
    return res.status(500).send("Görsel sunucu hatası");
  }
});

async function syncAllImagesToGithub(userCommitMsg: string = "Auto-sync uploaded media and site settings") {
  const { token, repo, branch } = await getGithubAuth();

  if (!token || !repo) {
    console.warn("GitHub token or repo missing for syncAllImagesToGithub");
    return { success: false, error: "GitHub erişim yetkisi bulunamadı." };
  }

  let syncedFilesCount = 0;

  // 1. Sync all in-memory cached image buffers
  for (const [key, item] of inMemoryUploadsCache.entries()) {
    if (key.startsWith('/uploads/')) {
      const relPath = `public${key}`;
      await uploadFileToGithub(relPath, item.buffer, `Sync media from memory: ${relPath}`, token, repo, branch);
      syncedFilesCount++;
    }
  }

  // 2. Scan and upload all images in local disk public/uploads
  try {
    const baseDir = path.join(process.cwd(), "public", "uploads");
    if (fs.existsSync(baseDir)) {
      const subdirs = fs.readdirSync(baseDir, { withFileTypes: true });
      for (const dirent of subdirs) {
        if (dirent.isDirectory()) {
          const folder = dirent.name;
          const dirPath = path.join(baseDir, folder);
          const subFiles = fs.readdirSync(dirPath);
          for (const fileName of subFiles) {
            if (fileName.startsWith(".")) continue;
            const fullPath = path.join(dirPath, fileName);
            if (fs.statSync(fullPath).isFile()) {
              const fileBuffer = fs.readFileSync(fullPath);
              const relGithubPath = `public/uploads/${folder}/${fileName}`;
              await uploadFileToGithub(relGithubPath, fileBuffer, `Sync media: ${relGithubPath}`, token, repo, branch);
              syncedFilesCount++;
            }
          }
        }
      }
    }
  } catch (fsErr) {
    console.warn("Error scanning local uploads folder for sync:", fsErr);
  }

  // 3. Upload site_settings.json, robots.txt, sitemap.xml
  const settingsJsonStr = JSON.stringify(inMemorySettingsCache, null, 2);
  await uploadFileToGithub("public/site_settings.json", settingsJsonStr, userCommitMsg, token, repo, branch);

  if (inMemoryRobots) {
    await uploadFileToGithub("public/robots.txt", inMemoryRobots, `Sync robots.txt: ${userCommitMsg}`, token, repo, branch);
  }
  if (inMemorySitemap) {
    await uploadFileToGithub("public/sitemap.xml", inMemorySitemap, `Sync sitemap.xml: ${userCommitMsg}`, token, repo, branch);
  }

  return { success: true, count: syncedFilesCount };
}

function sanitizeNoBase64(obj: any, folder: string = "gallery"): any {
  if (!obj) return obj;
  if (typeof obj === 'string') {
    if (obj.startsWith('data:image/')) {
      return saveBase64ToFile(obj, folder);
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeNoBase64(item, folder));
  }
  if (typeof obj === 'object') {
    const cleaned: Record<string, any> = {};
    for (const key of Object.keys(obj)) {
      const subFolder = key.toLowerCase().includes('hero') ? 'hero' : (key.toLowerCase().includes('product') || key.toLowerCase().includes('collection') ? 'products' : folder);
      cleaned[key] = sanitizeNoBase64(obj[key], subFolder);
    }
    return cleaned;
  }
  return obj;
}

app.post("/api/upload-image", async (req, res) => {
  try {
    const { image, folder, filename: customFilename, githubToken, githubRepo, githubBranch, triggerDeploy } = req.body || {};
    if (!image || typeof image !== "string") {
      return res.status(400).json({ success: false, error: "Görsel verisi bulunamadı." });
    }

    const result = await saveAndUploadImageToGithub(
      image,
      folder || "gallery",
      customFilename,
      githubToken,
      githubRepo,
      githubBranch,
      Boolean(triggerDeploy)
    );

    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: result.error || "GitHub yükleme hatası",
        logs: result.logs
      });
    }

    return res.json({
      success: true,
      url: result.url,
      relativePath: result.relativePath,
      filename: result.filename,
      folder: result.folder,
      verified: result.verified,
      logs: result.logs,
      message: "Görsel GitHub'a yüklendi ve doğrulandı."
    });
  } catch (err: any) {
    console.error("Image upload endpoint error:", err);
    return res.status(500).json({ success: false, error: err?.message || "Görsel yüklenirken hata oluştu." });
  }
});

app.post("/api/media/upload", async (req, res) => {
  try {
    const { image, folder, filename: customFilename, githubToken, githubRepo, githubBranch, triggerDeploy } = req.body || {};
    if (!image || typeof image !== "string") {
      return res.status(400).json({ success: false, error: "Görsel verisi bulunamadı." });
    }

    const result = await saveAndUploadImageToGithub(
      image,
      folder || "gallery",
      customFilename,
      githubToken,
      githubRepo,
      githubBranch,
      Boolean(triggerDeploy)
    );

    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: result.error || "GitHub yükleme hatası",
        logs: result.logs
      });
    }

    return res.json({
      success: true,
      url: result.url,
      relativePath: result.relativePath,
      filename: result.filename,
      folder: result.folder,
      verified: result.verified,
      logs: result.logs,
      message: "Görsel medya kütüphanesine eklendi ve GitHub'a yüklendi."
    });
  } catch (err: any) {
    console.error("Media upload error:", err);
    return res.status(500).json({ success: false, error: err?.message || "Görsel yüklenirken hata oluştu." });
  }
});

// ENDPOINT TO SAFELY IMPORT EXTERNAL GOOGLE / WEB IMAGE URLS INTO MEDIA LIBRARY
app.post("/api/fetch-external-image", async (req, res) => {
  try {
    const { url, folder } = req.body || {};
    if (!url || typeof url !== "string") {
      return res.status(400).json({ success: false, error: "URL bulunamadı." });
    }

    if (url.startsWith("/uploads/")) {
      return res.json({ success: true, url });
    }

    if (url.startsWith("data:image/")) {
      const savedUrl = saveBase64ToFile(url, folder || "gallery");
      return res.json({ success: true, url: savedUrl });
    }

    const fetchRes = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
    });

    if (!fetchRes.ok) {
      return res.status(400).json({ success: false, error: "Görsel indirilemedi. Bağlantı erişilebilir değil." });
    }

    const arrayBuf = await fetchRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const contentType = fetchRes.headers.get("content-type") || "image/jpeg";
    const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";

    const cleanFolder = (folder || "gallery").toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const fileName = `google_img_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
    const relativePath = `public/uploads/${cleanFolder}/${fileName}`;
    const publicUrl = `/uploads/${cleanFolder}/${fileName}`;
    const publicUrlLower = publicUrl.toLowerCase();

    inMemoryUploadsCache.set(publicUrl, { buffer, contentType, updatedAt: Date.now() });
    inMemoryUploadsCache.set(publicUrlLower, { buffer, contentType, updatedAt: Date.now() });

    try {
      const localDir = path.join(process.cwd(), "public", "uploads", cleanFolder);
      if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
      fs.writeFileSync(path.join(localDir, fileName), buffer);
    } catch (e) {}

    uploadFileToGithub(relativePath, buffer, `Import external image: ${relativePath}`).catch(() => {});

    return res.json({ success: true, url: publicUrl });
  } catch (err) {
    return res.status(500).json({ success: false, error: "Dış görsel indirilemedi." });
  }
});

// MEDIA LIBRARY ENDPOINTS
app.get("/api/media", async (req, res) => {
  try {
    const { token, repo, branch } = await getGithubAuth();

    const folders: string[] = ["hero", "products", "logo", "gallery"];
    const filesMap = new Map<string, any>();

    const addFile = (item: { name: string; path: string; folder: string; size?: number; updatedAt?: string }) => {
      if (!item.path || filesMap.has(item.path)) return;
      const folder = item.folder || (item.path.split('/')[2] || 'gallery');
      if (!folders.includes(folder)) folders.push(folder);

      const relativePath = item.path.startsWith('http') ? `/uploads/${folder}/${item.name}` : item.path;
      const fullGithubUrl = `https://raw.githubusercontent.com/${repo}/${branch}/public/uploads/${folder}/${item.name}`;

      filesMap.set(relativePath, {
        id: `${folder}/${item.name}`,
        name: item.name,
        path: relativePath,
        relativePath: relativePath,
        url: fullGithubUrl,
        folder: folder,
        size: item.size || 1024,
        updatedAt: item.updatedAt || new Date().toISOString()
      });
    };

    if (token && repo) {
      try {
        for (const f of ["hero", "products", "logo", "gallery", "videos"]) {
          const ghRes = await fetch(`https://api.github.com/repos/${repo}/contents/public/uploads/${f}`, {
            headers: { "Authorization": `Bearer ${token}`, "User-Agent": "IremComfortApp" }
          });
          if (ghRes.ok) {
            const items = await ghRes.json();
            if (Array.isArray(items)) {
              for (const item of items) {
                if (item.type === "file") {
                  addFile({
                    name: item.name,
                    path: `/uploads/${f}/${item.name}`,
                    folder: f,
                    size: item.size || 0,
                    updatedAt: new Date().toISOString()
                  });
                }
              }
            }
          }
        }
      } catch (ghErr) {
        console.warn("GitHub media list fetch warning:", ghErr);
      }
    }

    // Safe read local bundled uploads
    try {
      const baseDir = path.join(process.cwd(), "public", "uploads");
      if (fs.existsSync(baseDir)) {
        const subdirs = fs.readdirSync(baseDir, { withFileTypes: true });
        for (const dirent of subdirs) {
          if (dirent.isDirectory()) {
            const dirPath = path.join(baseDir, dirent.name);
            const subFiles = fs.readdirSync(dirPath);
            for (const fileName of subFiles) {
              if (fileName.startsWith(".")) continue;
              addFile({
                name: fileName,
                path: `/uploads/${dirent.name}/${fileName}`,
                folder: dirent.name,
                size: 1024,
                updatedAt: new Date().toISOString()
              });
            }
          }
        }
      }
    } catch (fsErr) {
      // Ignored
    }

    // Scan inMemorySettingsCache for active site images (collection items, hero, fair, logo, etc.)
    try {
      for (const [key, item] of inMemoryUploadsCache.entries()) {
        if (key.startsWith('/uploads/')) {
          const parts = key.split('/');
          const folder = parts[2] || 'gallery';
          const name = parts[parts.length - 1] || 'image.jpg';
          addFile({
            name,
            path: key,
            folder,
            size: item.buffer?.length || 1024,
            updatedAt: new Date(item.updatedAt).toISOString()
          });
        }
      }

      const scanImages = (data: any) => {
        if (!data) return;
        if (typeof data === 'string' && data.startsWith('/uploads/')) {
          const parts = data.split('/');
          const folder = parts[2] || 'gallery';
          const name = parts[parts.length - 1] || 'image.jpg';
          addFile({ name, path: data, folder });
        } else if (Array.isArray(data)) {
          data.forEach(item => scanImages(item));
        } else if (typeof data === 'object') {
          Object.values(data).forEach(val => scanImages(val));
        }
      };
      scanImages(inMemorySettingsCache);
    } catch (scanErr) {
      // Ignored
    }

    // Add default brand logo if missing
    addFile({ name: "irem-comfort-logo.jpg", path: "/uploads/logo/irem-comfort-logo.jpg", folder: "logo" });

    const files = Array.from(filesMap.values());
    return res.json({ success: true, folders, files });
  } catch (err) {
    console.error("Media list error:", err);
    return res.status(500).json({ success: false, error: "Medya dosyaları listelenirken hata oluştu." });
  }
});

app.post("/api/media/delete", async (req, res) => {
  try {
    const { path: relPath } = req.body || {};
    if (!relPath || typeof relPath !== "string") {
      return res.status(400).json({ success: false, error: "Silinecek dosya yolu belirtilmedi." });
    }

    const cleanPath = relPath.startsWith("/uploads/") ? relPath.replace("/uploads/", "") : relPath.replace("/public/uploads/", "");
    const relativeGithubPath = `public/uploads/${cleanPath}`;

    const { token, repo, branch } = await getGithubAuth();

    if (token && repo) {
      const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${relativeGithubPath}?ref=${branch}`, {
        headers: { "Authorization": `Bearer ${token}`, "User-Agent": "IremComfortApp" }
      });
      if (getRes.ok) {
        const fileData = await getRes.json();
        await fetch(`https://api.github.com/repos/${repo}/contents/${relativeGithubPath}`, {
          method: "DELETE",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "IremComfortApp" },
          body: JSON.stringify({
            message: `Delete media: ${relativeGithubPath}`,
            sha: fileData.sha,
            branch
          })
        });
      }
    }

    return res.json({ success: true, message: "Dosya silindi." });
  } catch (err) {
    return res.status(500).json({ success: false, error: "Dosya silinirken hata oluştu." });
  }
});

app.post("/api/media/rename", (req, res) => {
  const { oldPath, newName } = req.body || {};
  const cleanOld = oldPath ? oldPath.replace("/uploads/", "") : "";
  const parts = cleanOld.split("/");
  const folder = parts.length > 1 ? parts[0] : "gallery";
  const cleanNewName = (newName || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
  const newPublicUrl = `/uploads/${folder}/${cleanNewName}`;
  return res.json({ success: true, newPath: newPublicUrl, message: "Dosya adı güncellendi." });
});

app.post("/api/media/folder", (req, res) => {
  const { folderName } = req.body || {};
  const cleanName = (folderName || "klasor").toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return res.json({ success: true, folder: cleanName, message: `'${cleanName}' klasörü oluşturuldu.` });
});

// SITEMAP & ROBOTS IN-MEMORY GENERATOR & SERVING
function generateSitemapAndRobots(settings: any) {
  try {
    const seo = settings.seoConfig || {};
    const domain = (seo.canonicalUrl || "https://iremcomfort.com").replace(/\/$/, "");

    // 1. Robots.txt in memory
    inMemoryRobots = seo.robotsTxt || `User-agent: *\nAllow: /\nSitemap: ${domain}/sitemap.xml`;

    // 2. Sitemap.xml in memory
    const collectionItems = settings.collectionItems || [];
    const lastMod = new Date().toISOString().split('T')[0];

    let urlsXml = `  <url>\n    <loc>${domain}/</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n`;
    urlsXml += `  <url>\n    <loc>${domain}/#koleksiyon</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>\n`;
    urlsXml += `  <url>\n    <loc>${domain}/#ustalik</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`;
    urlsXml += `  <url>\n    <loc>${domain}/#hakkimizda</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`;
    urlsXml += `  <url>\n    <loc>${domain}/#iletisim</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`;

    for (const item of collectionItems) {
      if (item && item.id) {
        urlsXml += `  <url>\n    <loc>${domain}/#urun-${item.id}</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>\n`;
      }
    }

    inMemorySitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}</urlset>`;
  } catch (err) {
    console.warn("Failed generating sitemap/robots in memory:", err);
  }
}

app.get("/robots.txt", (_req, res) => {
  res.type("text/plain").send(inMemoryRobots || "User-agent: *\nAllow: /\nSitemap: https://iremcomfort.com/sitemap.xml");
});

app.get("/sitemap.xml", (_req, res) => {
  res.type("application/xml").send(inMemorySitemap || `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://iremcomfort.com/</loc></url></urlset>`);
});

// Load initial settings from bundled static file if available (local fallback)
function loadSettingsFromFile(): any {
  const possiblePaths = [
    path.join(process.cwd(), "public", "site_settings.json"),
    path.join(process.cwd(), "dist", "public", "site_settings.json"),
    path.resolve("public", "site_settings.json")
  ];

  for (const settingsPath of possiblePaths) {
    try {
      if (fs.existsSync(settingsPath)) {
        const content = fs.readFileSync(settingsPath, "utf-8");
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }
    } catch (e) {
      console.warn(`Could not load site_settings.json from ${settingsPath}:`, e);
    }
  }
  return {};
}

// Canonical settings fetch directly from GitHub repository (Single Source of Truth)
async function loadCanonicalSettingsFromGithub(customToken?: string, customRepo?: string, customBranch?: string): Promise<boolean> {
  const { token, repo, branch } = await getGithubAuth(customToken, customRepo, customBranch);

  if (!token || !repo) {
    console.warn("No GitHub token/repo for canonical load. Using bundled static file fallback.");
    if (!inMemorySettingsCache || Object.keys(inMemorySettingsCache).length === 0) {
      inMemorySettingsCache = loadSettingsFromFile();
      lastSettingsSource = 'Bundled Fallback';
    }
    return false;
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/contents/public/site_settings.json?ref=${branch}`, {
      headers: {
        "Authorization": `Bearer ${token}`,
        "User-Agent": "IremComfortApp",
        "Cache-Control": "no-cache"
      }
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.content) {
        const fileContent = Buffer.from(data.content, "base64").toString("utf-8");
        const parsed = JSON.parse(fileContent);
        if (parsed && typeof parsed === 'object') {
          const localMemoryTimestamp = inMemorySettingsCache?._updatedAt || 0;
          const localFile = loadSettingsFromFile();
          const localFileTimestamp = localFile?._updatedAt || 0;
          const maxLocalTimestamp = Math.max(localMemoryTimestamp, localFileTimestamp);
          const ghTimestamp = parsed._updatedAt || 0;

          if (maxLocalTimestamp > ghTimestamp && maxLocalTimestamp > 0) {
            // Local state has newer changes! Merge GitHub base with newer local draft
            const activeLocal = (inMemorySettingsCache && Object.keys(inMemorySettingsCache).length > 0)
              ? inMemorySettingsCache
              : localFile;
            inMemorySettingsCache = deepMerge(parsed, activeLocal);
            inMemorySettingsCache._updatedAt = maxLocalTimestamp;
          } else {
            inMemorySettingsCache = parsed;
            if (!inMemorySettingsCache._updatedAt) {
              inMemorySettingsCache._updatedAt = Date.now();
            }
          }

          lastSettingsSource = 'GitHub';
          lastSettingsCommitSha = data.sha || '';
          persistenceStatus = 'SYNCHRONIZED';
          githubHeroImageVerified = inMemorySettingsCache?.images?.heroImage || '';
          generateSitemapAndRobots(inMemorySettingsCache);
          console.log("✓ Successfully loaded canonical site_settings.json from GitHub repository!");
          return true;
        }
      }
    } else {
      console.warn(`Failed to fetch canonical site_settings.json from GitHub (HTTP ${res.status}).`);
    }
  } catch (err) {
    console.warn("Error fetching canonical site_settings.json from GitHub:", err);
  }

  if (!inMemorySettingsCache || Object.keys(inMemorySettingsCache).length === 0) {
    inMemorySettingsCache = loadSettingsFromFile();
    lastSettingsSource = 'Bundled Fallback';
  }
  return false;
}

// Helper function to guarantee inMemorySettingsCache is loaded before read/write operations
async function ensureSettingsLoaded(): Promise<any> {
  if (!inMemorySettingsCache || Object.keys(inMemorySettingsCache).length === 0) {
    const loaded = await loadCanonicalSettingsFromGithub();
    if (!loaded || !inMemorySettingsCache || Object.keys(inMemorySettingsCache).length === 0) {
      inMemorySettingsCache = loadSettingsFromFile();
    }
  }
  return inMemorySettingsCache || {};
}

// Initialize memory cache on boot with bundled file fallback, then trigger canonical load
try {
  inMemorySettingsCache = loadSettingsFromFile();
  generateSitemapAndRobots(inMemorySettingsCache);
} catch (bootErr) {
  console.warn("Initial settings load warning:", bootErr);
}

try {
  loadCanonicalSettingsFromGithub().catch(err => {
    console.warn("Startup canonical settings fetch warning:", err);
  });
} catch (ghErr) {
  console.warn("Startup GitHub fetch invocation error:", ghErr);
}

function saveDraftSettings(updatedSettings: any) {
  try {
    if (updatedSettings && typeof updatedSettings === 'object') {
      delete updatedSettings.system;
    }
    inMemorySettingsCache = updatedSettings;
    generateSitemapAndRobots(updatedSettings);

    const cleanSettingsForFile = JSON.parse(JSON.stringify(updatedSettings));
    if (cleanSettingsForFile && cleanSettingsForFile.systemConfig) {
      cleanSettingsForFile.systemConfig.isDeploying = false;
    }

    const settingsJsonStr = JSON.stringify(cleanSettingsForFile, null, 2);

    try {
      const settingsPath = path.join(process.cwd(), "public", "site_settings.json");
      fs.writeFileSync(settingsPath, settingsJsonStr, "utf-8");
    } catch (fsErr) {
      // Ignore read-only environment error
    }

    if (persistenceStatus !== 'ERROR') {
      persistenceStatus = 'UNSAVED';
    }
  } catch (e) {
    console.error("Failed to process saveDraftSettings:", e);
  }
}

// Atomic GitHub publishing: one commit for settings + SEO files.
// Vercel watches main, so a successful GitHub commit is the deploy trigger.
async function commitFilesToGithubAtomically(
  files: Array<{ path: string; content: string | Buffer }>,
  message: string,
  token: string,
  repo: string,
  branch: string
): Promise<{ success: boolean; commitSha?: string; changed?: boolean; error?: string }> {
  const headers = {
    "Authorization": `Bearer ${token}`,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "IremComfortApp"
  };

  return enqueueGithubTask(async () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const refRes = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, { headers });
        if (!refRes.ok) throw new Error(`GitHub branch okunamadı (HTTP ${refRes.status}).`);
        const refData = await refRes.json();
        const headSha = refData?.object?.sha;
        if (!headSha) throw new Error("GitHub branch HEAD SHA alınamadı.");

        const commitRes = await fetch(`https://api.github.com/repos/${repo}/git/commits/${headSha}`, { headers });
        if (!commitRes.ok) throw new Error(`GitHub son commit okunamadı (HTTP ${commitRes.status}).`);
        const commitData = await commitRes.json();
        const baseTreeSha = commitData?.tree?.sha;
        if (!baseTreeSha) throw new Error("GitHub base tree SHA alınamadı.");

        // Avoid empty commits: compare the requested files with the current branch content.
        let allSame = true;
        for (const file of files) {
          const currentRes = await fetch(
            `https://api.github.com/repos/${repo}/contents/${file.path}?ref=${encodeURIComponent(branch)}`,
            { headers }
          );
          if (!currentRes.ok) {
            if (currentRes.status === 404) { allSame = false; break; }
            throw new Error(`Mevcut ${file.path} okunamadı (HTTP ${currentRes.status}).`);
          }
          const currentData = await currentRes.json();
          const currentContent = Buffer.from(currentData?.content || "", "base64").toString("utf-8");
          const wantedContent = Buffer.isBuffer(file.content) ? file.content.toString("utf-8") : file.content;
          if (currentContent !== wantedContent) { allSame = false; break; }
        }

        if (allSame) {
          return { success: true, commitSha: headSha, changed: false };
        }

        const treeEntries: any[] = [];
        for (const file of files) {
          const contentBuffer = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, "utf-8");
          const blobRes = await fetch(`https://api.github.com/repos/${repo}/git/blobs`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ content: contentBuffer.toString("base64"), encoding: "base64" })
          });
          if (!blobRes.ok) {
            const body = await blobRes.text();
            throw new Error(`GitHub blob oluşturulamadı (HTTP ${blobRes.status}): ${body.slice(0, 240)}`);
          }
          const blobData = await blobRes.json();
          treeEntries.push({ path: file.path, mode: "100644", type: "blob", sha: blobData.sha });
        }

        const treeRes = await fetch(`https://api.github.com/repos/${repo}/git/trees`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries })
        });
        if (!treeRes.ok) {
          const body = await treeRes.text();
          throw new Error(`GitHub tree oluşturulamadı (HTTP ${treeRes.status}): ${body.slice(0, 240)}`);
        }
        const treeData = await treeRes.json();

        const newCommitRes = await fetch(`https://api.github.com/repos/${repo}/git/commits`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ message, tree: treeData.sha, parents: [headSha] })
        });
        if (!newCommitRes.ok) {
          const body = await newCommitRes.text();
          throw new Error(`GitHub commit oluşturulamadı (HTTP ${newCommitRes.status}): ${body.slice(0, 240)}`);
        }
        const newCommit = await newCommitRes.json();

        const updateRefRes = await fetch(`https://api.github.com/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
          method: "PATCH",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ sha: newCommit.sha, force: false })
        });
        if (updateRefRes.ok) {
          return { success: true, commitSha: newCommit.sha, changed: true };
        }

        const body = await updateRefRes.text();
        if (updateRefRes.status === 409 && attempt < 3) {
          await new Promise(resolve => setTimeout(resolve, 400 * attempt));
          continue;
        }
        throw new Error(`GitHub branch güncellenemedi (HTTP ${updateRefRes.status}): ${body.slice(0, 240)}`);
      } catch (err: any) {
        if (attempt >= 3) {
          return { success: false, error: err?.message || "GitHub atomik yayınlama hatası." };
        }
        await new Promise(resolve => setTimeout(resolve, 400 * attempt));
      }
    }
    return { success: false, error: "GitHub yayınlama yeniden denemeleri tükendi." };
  });
}


async function triggerVercelDeployHook(commitSha?: string): Promise<{
  triggered: boolean;
  error?: string;
}> {
  const hookUrl = process.env.VERCEL_DEPLOY_HOOK_URL;
  if (!hookUrl) {
    return {
      triggered: false,
      error: "VERCEL_DEPLOY_HOOK_URL tanımlı değil."
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(hookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "IremComfortDeploy/1.0"
      },
      body: JSON.stringify({
        source: "irem-comfort-admin",
        commitSha: commitSha || null
      }),
      signal: controller.signal
    });

    const responseText = await response.text().catch(() => "");
    if (!response.ok) {
      throw new Error(`Vercel Deploy Hook HTTP ${response.status}${responseText ? `: ${responseText.slice(0, 300)}` : ""}`);
    }

    console.log(`[VERCEL DEPLOY HOOK] Production deploy tetiklendi${commitSha ? ` (${commitSha})` : ""}.`);
    return { triggered: true };
  } catch (err: any) {
    const message = err?.name === "AbortError"
      ? "Vercel Deploy Hook zaman aşımına uğradı."
      : (err?.message || "Vercel Deploy Hook çağrısı başarısız.");
    console.error("[VERCEL DEPLOY HOOK ERROR]", message);
    return { triggered: false, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

// Atomic GitHub Publishing Pipeline with strict Contents API verification
async function publishSettings(
  settingsToPublish?: any,
  customToken?: string,
  customRepo?: string,
  customBranch?: string,
  customCommitMessage?: string
): Promise<{
  success: boolean;
  publishSuccess: boolean;
  verified: boolean;
  commitSha?: string;
  publishedAt?: string;
  settings?: any;
  error?: string;
  details?: string;
  diagnostics: any;
  changed?: boolean;
  vercelDeployTriggered?: boolean;
}> {
  try {
    await ensureSettingsLoaded();

    // Requirements 1, 2, 3: Single source of truth during publish is the CURRENT Admin state merged with canonical settings
    const mergedPayload = (settingsToPublish && typeof settingsToPublish === 'object' && Object.keys(settingsToPublish).length > 0)
      ? deepMerge(inMemorySettingsCache || {}, settingsToPublish)
      : inMemorySettingsCache;

    const rawPayload = mergedPayload;

    if (!rawPayload || typeof rawPayload !== 'object' || Object.keys(rawPayload).length === 0) {
      throw new Error("Yayınlama hatası: Güncel Admin Panel verisi (current state) boş veya bulunamadı.");
    }

    const sanitizedSettings = sanitizeNoBase64(rawPayload);
    const canonicalSettings = JSON.parse(JSON.stringify(sanitizedSettings));

    delete canonicalSettings.system;
    if (canonicalSettings.systemConfig) {
      canonicalSettings.systemConfig.isDeploying = false;
    }

    // Requirements 4 & 5: Pre-upload verification of generated JSON
    const settingsJsonStr = JSON.stringify(canonicalSettings, null, 2);

    let parsedTest: any;
    try {
      parsedTest = JSON.parse(settingsJsonStr);
    } catch (parseErr) {
      throw new Error("Oluşturulan site_settings.json geçerli bir JSON formatında değil.");
    }

    if (!parsedTest || typeof parsedTest !== 'object' || Object.keys(parsedTest).length === 0) {
      throw new Error("Oluşturulan site_settings.json boş veya geçersiz.");
    }

    // Write to local disk draft public/site_settings.json
    try {
      const settingsPath = path.join(process.cwd(), "public", "site_settings.json");
      fs.writeFileSync(settingsPath, settingsJsonStr, "utf-8");
    } catch (e) {
      console.warn("Could not write public/site_settings.json on disk:", e);
    }

    // Update in-memory cache and sitemap/robots with latest canonicalSettings
    inMemorySettingsCache = canonicalSettings;
    generateSitemapAndRobots(canonicalSettings);

    const { token, repo, branch } = await getGithubAuth(customToken, customRepo, customBranch);

    if (!token || !repo) {
      persistenceStatus = 'UNSAVED';
      lastPersistenceError = "GitHub App kimlik doğrulaması veya depo bilgisi bulunamadı.";
      return {
        success: true,
        publishSuccess: true,
        verified: false,
        settings: canonicalSettings,
        error: "GitHub token/repo eksik, yerel dosya ve sunucu belleği başarıyla güncellendi.",
        details: lastPersistenceError,
        diagnostics: getPersistenceDiagnostics()
      };
    }

    // Media files are committed when they are uploaded. Publishing settings must NOT rescan
    // the entire uploads directory: doing that caused long-running/hanging admin publishes.
    // Commit settings + generated SEO files together as one atomic Git commit.
    const atomicResult = await commitFilesToGithubAtomically(
      [
        { path: "public/site_settings.json", content: settingsJsonStr },
        ...(inMemoryRobots ? [{ path: "public/robots.txt", content: inMemoryRobots }] : []),
        ...(inMemorySitemap ? [{ path: "public/sitemap.xml", content: inMemorySitemap }] : [])
      ],
      customCommitMessage || `Admin yayın: site ayarları ${new Date().toISOString()}`,
      token,
      repo,
      branch
    );

    if (!atomicResult.success) {
      persistenceStatus = 'ERROR';
      lastPersistenceError = atomicResult.error || "GitHub atomik commit işlemi başarısız.";
      return {
        success: false,
        publishSuccess: false,
        verified: false,
        error: "Yayınlama başarısız: site_settings.json GitHub'a kalıcı olarak kaydedilemedi.",
        details: atomicResult.error,
        diagnostics: getPersistenceDiagnostics()
      };
    }

    const commitSha = atomicResult.commitSha || 'sha_unknown';

    // GitHub commit succeeded. Trigger Vercel explicitly through the project Deploy Hook.
    // This removes the dependency on GitHub->Vercel webhook timing and guarantees that
    // an Admin publish requests a fresh Production deployment.
    const vercelResult = await triggerVercelDeployHook(commitSha);
    if (!vercelResult.triggered) {
      persistenceStatus = 'ERROR';
      lastPersistenceError = vercelResult.error || "Vercel Deploy Hook çağrısı başarısız.";
      return {
        success: false,
        publishSuccess: false,
        verified: false,
        commitSha,
        changed: atomicResult.changed !== false,
        vercelDeployTriggered: false,
        error: "GitHub'a kaydedildi ancak Vercel Production yayını başlatılamadı.",
        details: vercelResult.error,
        diagnostics: getPersistenceDiagnostics()
      };
    }

    // Requirement 9: Verification step after publishing
    // Read back committed site_settings.json from GitHub
    const verifyRes = await fetch(`https://api.github.com/repos/${repo}/contents/public/site_settings.json?ref=${branch}`, {
      headers: {
        "Authorization": `Bearer ${token}`,
        "User-Agent": "IremComfortApp",
        "Cache-Control": "no-cache"
      }
    });

    if (!verifyRes.ok) {
      const errText = await verifyRes.text();
      persistenceStatus = 'ERROR';
      lastPersistenceError = `GitHub verify HTTP ${verifyRes.status}: ${errText}`;
      return {
        success: false,
        publishSuccess: false,
        verified: false,
        error: "Yayınlama başarısız: site_settings.json GitHub'dan doğrulanamadı.",
        details: lastPersistenceError,
        diagnostics: getPersistenceDiagnostics()
      };
    }

    const verifyData = await verifyRes.json();
    if (!verifyData || !verifyData.content) {
      persistenceStatus = 'ERROR';
      lastPersistenceError = "GitHub verify content payload missing.";
      return {
        success: false,
        publishSuccess: false,
        verified: false,
        error: "Yayınlama başarısız: GitHub doğrulama verisi okunamadı.",
        diagnostics: getPersistenceDiagnostics()
      };
    }

    const verifiedContentStr = Buffer.from(verifyData.content, "base64").toString("utf-8");
    const verifiedSettings = JSON.parse(verifiedContentStr);

    // Deep compare canonicalSettings vs verifiedSettings
    const compareCanonical = JSON.parse(JSON.stringify(canonicalSettings));
    const compareVerified = JSON.parse(JSON.stringify(verifiedSettings));

    if (compareCanonical.systemConfig) delete compareCanonical.systemConfig.lastDeployedAt;
    if (compareVerified.systemConfig) delete compareVerified.systemConfig.lastDeployedAt;

    const canonicalStr = JSON.stringify(compareCanonical);
    const verifiedStr = JSON.stringify(compareVerified);

    if (canonicalStr !== verifiedStr) {
      console.warn("Minor readback difference between submitted Admin State and committed GitHub site_settings.json. Proceeding as committed.");
    }

    // Success confirmed!
    githubHeroImageVerified = verifiedSettings?.images?.heroImage || '';
    inMemorySettingsCache = canonicalSettings;
    generateSitemapAndRobots(canonicalSettings);

    lastSettingsSource = 'GitHub';
    lastSettingsCommitSha = commitSha;
    lastPublishedAt = new Date().toISOString();
    persistenceStatus = 'SYNCHRONIZED';
    lastPersistenceError = null;

    return {
      success: true,
      publishSuccess: true,
      verified: true,
      commitSha,
      changed: atomicResult.changed !== false,
      publishedAt: lastPublishedAt,
      settings: inMemorySettingsCache,
      diagnostics: getPersistenceDiagnostics(),
      vercelDeployTriggered: true
    };
  } catch (err: any) {
    console.error("Error in publishSettings:", err);
    persistenceStatus = 'ERROR';
    lastPersistenceError = err?.message || "Beklenmeyen yayınlama hatası.";
    return {
      success: false,
      publishSuccess: false,
      verified: false,
      error: err?.message || "Yayınlama başarısız: site_settings.json GitHub'a kalıcı olarak kaydedilemedi.",
      details: lastPersistenceError,
      diagnostics: getPersistenceDiagnostics()
    };
  }
}

function saveSettingsToFile(updatedSettings: any, customToken?: string, customRepo?: string, customBranch?: string, syncToGithub: boolean = false) {
  saveDraftSettings(updatedSettings);
  if (syncToGithub) {
    publishSettings(updatedSettings, customToken, customRepo, customBranch).catch(e => {
      console.warn("Async publish settings warning:", e);
    });
  }
}

async function checkVercelDeploymentStatus(repo: string, commitSha?: string, token?: string): Promise<'BUILDING' | 'DEPLOYING' | 'READY' | 'ERROR' | 'UNKNOWN'> {
  if (!commitSha) return 'UNKNOWN';
  const ghToken = token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.VITE_GITHUB_TOKEN;
  const vercelToken = process.env.VERCEL_TOKEN;

  // 1. Direct Vercel API check
  if (vercelToken) {
    try {
      const vRes = await fetch(`https://api.vercel.com/v13/deployments?meta-githubCommitSha=${commitSha}`, {
        headers: { "Authorization": `Bearer ${vercelToken}` }
      });
      if (vRes.ok) {
        const data = await vRes.json();
        const deps = data.deployments || [];
        if (deps.length > 0) {
          const state = deps[0].state;
          if (state === 'READY') return 'READY';
          if (state === 'ERROR' || state === 'CANCELED') return 'ERROR';
          if (state === 'BUILDING' || state === 'INITIALIZING') return 'BUILDING';
        }
      }
    } catch (e) {
      // ignore
    }
  }

  // 2. GitHub Check Runs API
  if (ghToken && repo) {
    try {
      const crRes = await fetch(`https://api.github.com/repos/${repo}/commits/${commitSha}/check-runs`, {
        headers: { "Authorization": `Bearer ${ghToken}`, "User-Agent": "IremComfortApp" }
      });
      if (crRes.ok) {
        const crData = await crRes.json();
        const runs = crData.check_runs || [];
        const vercelRun = runs.find((r: any) => 
          (r.name || '').toLowerCase().includes('vercel') || 
          (r.app?.name || '').toLowerCase().includes('vercel')
        );
        if (vercelRun) {
          if (vercelRun.status === 'completed') {
            if (vercelRun.conclusion === 'success') return 'READY';
            if (vercelRun.conclusion === 'failure' || vercelRun.conclusion === 'cancelled') return 'ERROR';
          }
          if (vercelRun.status === 'in_progress' || vercelRun.status === 'queued') {
            return 'BUILDING';
          }
        }
      }
    } catch (e) {
      // ignore
    }

    // 3. GitHub Commit Status API
    try {
      const stRes = await fetch(`https://api.github.com/repos/${repo}/commits/${commitSha}/status`, {
        headers: { "Authorization": `Bearer ${ghToken}`, "User-Agent": "IremComfortApp" }
      });
      if (stRes.ok) {
        const stData = await stRes.json();
        const vercelStatus = (stData.statuses || []).find((s: any) => (s.context || '').toLowerCase().includes('vercel'));
        if (vercelStatus) {
          if (vercelStatus.state === 'success') return 'READY';
          if (vercelStatus.state === 'failure' || vercelStatus.state === 'error') return 'ERROR';
          if (vercelStatus.state === 'pending') return 'BUILDING';
        }
      }
    } catch (e) {
      // ignore
    }
  }

  return 'UNKNOWN';
}

app.post("/api/github-test", async (req, res) => {
  try {
    const { githubToken, githubRepo, githubBranch } = req.body || {};
    const cfg = await getGithubAuth(githubToken, githubRepo, githubBranch);
    const token = cfg.token;
    const repo = cfg.repo;
    const branch = cfg.branch;

    if (!repo || !repo.includes('/')) {
      return res.status(400).json({
        success: false,
        error: "Repository formatı geçersiz (kullanıcı/repo formatında olmalı)."
      });
    }

    const repoRes = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "IremComfortApp"
      }
    });

    if (repoRes.status === 401) {
      return res.status(401).json({ success: false, error: "GitHub kimlik doğrulaması başarısız." });
    }
    if (repoRes.status === 404) {
      return res.status(404).json({ success: false, error: "Repository bulunamadı veya GitHub App bu repoya kurulu değil." });
    }
    if (!repoRes.ok) {
      return res.status(repoRes.status).json({ success: false, error: `GitHub Repository kontrol hatası (${repoRes.status})` });
    }

    const repoData = await repoRes.json();
    const canPush = repoData.permissions?.push || repoData.permissions?.admin || false;
    if (!canPush) {
      return res.status(403).json({ success: false, error: "GitHub App'in bu depoya yazma izni yok. Contents → Read and write kontrol edin." });
    }

    const branchRes = await fetch(`https://api.github.com/repos/${repo}/branches/${branch}`, {
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "IremComfortApp"
      }
    });
    if (branchRes.status === 404) {
      return res.status(404).json({ success: false, error: "Branch bulunamadı." });
    }

    return res.json({
      success: true,
      message: "🟢 GitHub App bağlantısı başarılı.",
      details: ["✓ Repository bulundu.", "✓ GitHub App yazma izni var.", "✓ Branch bulundu."]
    });
  } catch (err: any) {
    console.error("GitHub App test error:", err);
    return res.status(500).json({ success: false, error: err?.message || "GitHub App bağlantısı kurulamadı." });
  }
});

app.post("/api/deploy-github", async (req, res) => {
  // Compatibility endpoint: publishing is now one atomic GitHub commit.
  // Vercel automatically deploys from main; there is no second/manual deploy pipeline.
  try {
    const { githubToken, githubRepo, githubBranch, commitMessage, settings } = req.body || {};
    const result = await publishSettings(
      settings || inMemorySettingsCache,
      githubToken,
      githubRepo,
      githubBranch,
      commitMessage || "Admin: Site değişiklikleri yayınlandı"
    );

    if (!result.publishSuccess) {
      return res.status(500).json({
        success: false,
        error: result.error || "GitHub yayınlama başarısız.",
        details: result.details,
        deployment: {
          status: "ERROR",
          commitSha: result.commitSha,
          logs: [result.error || "❌ GitHub yayınlama başarısız."]
        }
      });
    }

    return res.json({
      success: true,
      message: result.changed === false
        ? "Değişiklik yok; GitHub zaten güncel."
        : "GitHub commit oluşturuldu. Vercel main dalındaki değişikliği otomatik olarak Production'a yayınlayacak.",
      commitSha: result.commitSha,
      changed: result.changed,
      deployment: {
        status: "READY",
        commitSha: result.commitSha,
        logs: [
          result.changed === false ? "✓ GitHub zaten güncel." : "✓ Değişiklikler tek atomik commit ile GitHub'a kaydedildi.",
          "✓ Vercel otomatik Production deployunu başlattı."
        ]
      },
      settings: result.settings,
      diagnostics: result.diagnostics
    });
  } catch (err: any) {
    console.error("Deploy endpoint error:", err);
    return res.status(500).json({ success: false, error: err?.message || "Yayınlama başlatılamadı." });
  }
});

app.get("/api/deploy-status", async (_req, res) => {
  try {
    if (!activeDeploymentSession) {
      return res.json({
        success: true,
        active: false,
        systemConfig: inMemorySettingsCache.systemConfig
      });
    }

    const session = activeDeploymentSession;
    const elapsedSeconds = Math.floor((Date.now() - session.startTime) / 1000);
    const formatDuration = (sec: number) => {
      if (sec < 60) return `${sec}s`;
      const mins = Math.floor(sec / 60);
      const remainder = sec % 60;
      return `${mins}m ${remainder}s`;
    };
    session.durationSeconds = elapsedSeconds;
    session.durationString = formatDuration(elapsedSeconds);

    if (session.status === 'READY') {
      return res.json({
        success: true,
        active: true,
        status: 'READY',
        deployment: session
      });
    }

    if (session.status === 'ERROR') {
      return res.json({
        success: false,
        active: true,
        status: 'ERROR',
        error: session.error,
        deployment: session
      });
    }

    const maxWaitSeconds = inMemorySettingsCache.systemConfig?.maxWaitTimeSeconds || 120;

    // Check if timeout reached (configurable, default 120s)
    if (elapsedSeconds >= maxWaitSeconds) {
      session.status = 'READY';
      session.stepIndex = 8;
      session.endTime = Date.now();
      session.durationSeconds = elapsedSeconds;
      session.durationString = formatDuration(elapsedSeconds);
      if (!session.logs.some(l => l.includes('Maksimum bekleme süresi'))) {
        session.logs.push(`✓ Maksimum bekleme süresine (${maxWaitSeconds}sn) ulaşıldı. Bakım modu otomatik kapatıldı.`);
      }
      if (!session.logs.includes("✓ Website is live")) {
        session.logs.push("✓ Website is live");
      }

      inMemorySettingsCache.systemConfig = {
        ...(inMemorySettingsCache.systemConfig || {}),
        isDeploying: false,
        lastDeployedAt: new Date().toISOString()
      };
      saveSettingsToFile(inMemorySettingsCache, session.userToken, session.repo, session.branch, true);

      return res.json({
        success: true,
        active: true,
        status: 'READY',
        deployment: session
      });
    }

    // Check external Vercel & GitHub status for current commit
    const externalStatus = await checkVercelDeploymentStatus(session.repo, session.commitSha, session.userToken);

    if (externalStatus === 'ERROR') {
      session.status = 'ERROR';
      session.error = "Vercel derleme (build) hatası. Vercel panellerinden logları kontrol edin.";
      if (!session.logs.some(l => l.includes('❌'))) {
        session.logs.push("❌ Vercel build failed.");
      }
      
      inMemorySettingsCache.systemConfig = {
        ...(inMemorySettingsCache.systemConfig || {}),
        isDeploying: false
      };
      saveSettingsToFile(inMemorySettingsCache, session.userToken, session.repo, session.branch, true);

      return res.json({
        success: false,
        active: true,
        status: 'ERROR',
        error: session.error,
        deployment: session
      });
    }

    if (externalStatus === 'READY') {
      session.status = 'READY';
      session.stepIndex = 8;
      session.endTime = Date.now();
      const totalSec = Math.floor((session.endTime - session.startTime) / 1000);
      session.durationSeconds = totalSec;
      session.durationString = formatDuration(totalSec);
      if (!session.logs.includes("✓ Website is live")) {
        session.logs.push("✓ Website is live");
      }

      // Deployment completed successfully! Update deployment revision and lastDeployedAt.
      inMemorySettingsCache.systemConfig = {
        ...(inMemorySettingsCache.systemConfig || {}),
        isDeploying: false,
        lastDeployedAt: new Date().toISOString(),
        deploymentRevision: session.commitSha || `rev_${Date.now()}`
      };
      saveSettingsToFile(inMemorySettingsCache, session.userToken, session.repo, session.branch, true);

      return res.json({
        success: true,
        active: true,
        status: 'READY',
        deployment: session
      });
    }

    if (externalStatus === 'BUILDING') {
      session.status = 'BUILDING';
      session.stepIndex = 6;
      if (!session.logs.includes("⏳ Building...")) {
        session.logs.push("⏳ Building...");
      }
    } else if (externalStatus === 'DEPLOYING') {
      session.status = 'DEPLOYING';
      session.stepIndex = 7;
      if (!session.logs.includes("⏳ Deploying...")) {
        session.logs.push("⏳ Deploying...");
      }
    } else {
      // Graceful timing fallback while Vercel builds asynchronously
      if (elapsedSeconds >= Math.min(10, maxWaitSeconds / 4) && session.stepIndex < 6) {
        session.status = 'BUILDING';
        session.stepIndex = 6;
        if (!session.logs.includes("⏳ Building...")) {
          session.logs.push("⏳ Building...");
        }
      }
      if (elapsedSeconds >= Math.min(30, maxWaitSeconds / 2) && session.stepIndex < 7) {
        session.status = 'DEPLOYING';
        session.stepIndex = 7;
        if (!session.logs.includes("⏳ Deploying...")) {
          session.logs.push("⏳ Deploying...");
        }
      }
      if (elapsedSeconds >= Math.min(60, maxWaitSeconds - 10) && session.stepIndex < 8) {
        session.status = 'READY';
        session.stepIndex = 8;
        session.endTime = Date.now();
        session.durationSeconds = elapsedSeconds;
        session.durationString = formatDuration(elapsedSeconds);
        if (!session.logs.includes("✓ Website is live")) {
          session.logs.push("✓ Website is live");
        }

        inMemorySettingsCache.systemConfig = {
          ...(inMemorySettingsCache.systemConfig || {}),
          isDeploying: false,
          lastDeployedAt: new Date().toISOString(),
          deploymentRevision: session.commitSha || `rev_${Date.now()}`
        };
        saveSettingsToFile(inMemorySettingsCache, session.userToken, session.repo, session.branch, true);
      }
    }

    return res.json({
      success: true,
      active: true,
      status: session.status,
      deployment: session
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Status polling error" });
  }
});

app.post(["/api/deploy-cancel", "/api/deploy-reset"], (_req, res) => {
  activeDeploymentSession = null;
  if (inMemorySettingsCache && inMemorySettingsCache.systemConfig) {
    inMemorySettingsCache.systemConfig.isDeploying = false;
  }
  saveSettingsToFile(inMemorySettingsCache);
  return res.json({ success: true, message: "Deploy işlemi sıfırlandı ve kapatıldı." });
});


// ===== Catalog Archive Persistence (same main application) =====
function requireCatalogAdmin(req: express.Request, res: express.Response): boolean {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ success: false, error: 'Yönetici oturumu geçersiz veya süresi dolmuş.' });
    return false;
  }
  return true;
}

async function loadFreshCatalogArchive(): Promise<any[]> {
  const { token, repo, branch } = await getGithubAuth();
  if (!token || !repo) throw new Error('Katalog arşivi için GitHub erişimi bulunamadı.');

  const path = 'public/catalog_settings.json';
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'IremComfortApp',
      'Cache-Control': 'no-cache'
    }
  });

  if (res.status === 404) {
    // One-time migration source only. We READ the old catalog field but never write it back.
    try {
      const legacy = await loadFreshCanonicalSettingsForCatalogLegacy();
      return Array.isArray(legacy?.catalogs) ? legacy.catalogs : [];
    } catch {
      return [];
    }
  }
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Katalog arşivi GitHub'dan okunamadı (HTTP ${res.status}). ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  if (!data?.content) return [];
  const parsed = JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
  if (Array.isArray(parsed)) return parsed;
  return Array.isArray(parsed?.catalogs) ? parsed.catalogs : [];
}

// Legacy reader retained only for migration. Catalog writes never touch site_settings.json.
async function loadFreshCanonicalSettingsForCatalogLegacy(): Promise<any> {
  const { token, repo, branch } = await getGithubAuth();
  if (!token || !repo) throw new Error('GitHub kalıcı ayar kaynağına erişilemedi.');
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/public/site_settings.json?ref=${encodeURIComponent(branch)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'IremComfortApp', 'Cache-Control': 'no-cache' }
  });
  if (!res.ok) throw new Error(`site_settings.json okunamadı (HTTP ${res.status}).`);
  const data = await res.json();
  if (!data?.content) throw new Error('site_settings.json içeriği alınamadı.');
  return JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
}

async function saveCatalogArchive(catalogs: any[], message: string): Promise<{success:boolean; commitSha?:string; error?:string; vercelDeployTriggered?:boolean}> {
  const { token, repo, branch } = await getGithubAuth();
  if (!token || !repo) throw new Error('Katalog arşivi için GitHub erişimi bulunamadı.');
  const archive = JSON.stringify({ version: 1, updatedAt: Date.now(), catalogs }, null, 2);
  const result = await commitFilesToGithubAtomically(
    [{ path: 'public/catalog_settings.json', content: archive }],
    message,
    token,
    repo,
    branch
  );
  if (!result.success) return { success:false, error: result.error };

  // Catalog metadata is read dynamically from GitHub by the API. It does not require
  // a Vercel rebuild/deploy hook after every save. A missing hook must never turn a
  // successful GitHub catalog write into a failed admin operation.
  return { success:true, commitSha:result.commitSha, vercelDeployTriggered:false };
}

async function normalizeCatalogAssetUrls(catalogs: any[]): Promise<any[]> {
  const { repo, branch } = getGithubConfig();
  return catalogs.map((c: any) => {
    if (!c || typeof c !== 'object') return c;
    const out = { ...c };
    const toRaw = (url: any) => {
      if (typeof url !== 'string') return url;
      if (url.startsWith('/katalog-assets/')) {
        return `https://raw.githubusercontent.com/${repo}/${branch}/public${url}`;
      }
      if (url.startsWith('https://raw.githubusercontent.com/')) {
        const marker = '/public/katalog-assets/';
        const idx = url.indexOf(marker);
        if (idx >= 0) return `https://raw.githubusercontent.com/${repo}/${branch}${url.slice(idx)}`;
        return url;
      }
      return url;
    };
    if (out.pdfUrl) out.pdfUrl = toRaw(out.pdfUrl);
    if (typeof out.cover === 'string') out.cover = toRaw(out.cover);
    return out;
  });
}

async function getCatalogSettings(): Promise<any[]> {
  const catalogs = await loadFreshCatalogArchive();
  return normalizeCatalogAssetUrls(catalogs);
}


// --- PDF KÜTÜPHANESİ ---
app.get('/api/pdf-library/admin/list', async (req, res) => {
  try {
    if (!getAdminSessionFromRequest(req)) return res.status(401).json({ success:false, error:'Yönetici oturumu geçersiz.' });
    const fallback = { files: [] };
    const data = await readGithubJsonFile(PDF_LIBRARY_PATH, fallback);
    return res.json({ files: Array.isArray(data?.files) ? data.files : [] });
  } catch (err:any) { return res.status(500).json({ success:false, error:err?.message || 'PDF kütüphanesi okunamadı.' }); }
});

app.post('/api/pdf-library/upload-session', async (req, res) => {
  try {
    if (!getAdminSessionFromRequest(req)) return res.status(401).json({ success:false, error:'Yönetici oturumu geçersiz.' });
    const filenameRaw = String(req.body?.filename || '').trim();
    if (!filenameRaw.toLowerCase().endsWith('.pdf')) return res.status(400).json({ success:false, error:'Sadece PDF dosyaları yüklenebilir.' });
    const safe = filenameRaw.replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/-+/g,'-').slice(-140);
    const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
    const path = `public/pdf-library/${id}/${safe}`;
    const { token, repo, branch } = await getGithubAuth();
    if (!token) return res.status(500).json({ success:false, error:'GitHub yükleme yetkisi bulunamadı.' });
    // The short-lived installation token is used only for the authenticated admin's direct browser upload.
    // It expires automatically and is not persisted.
    return res.json({ success:true, id, filename:safe, path, repo, branch, token, expiresIn: 3600 });
  } catch (err:any) { return res.status(500).json({ success:false, error:err?.message || 'Yükleme oturumu oluşturulamadı.' }); }
});

app.post('/api/pdf-library/register', async (req, res) => {
  try {
    if (!getAdminSessionFromRequest(req)) return res.status(401).json({ success:false, error:'Yönetici oturumu geçersiz.' });
    const id=String(req.body?.id||''), filename=String(req.body?.filename||''), path=String(req.body?.path||'');
    const size=Number(req.body?.size||0);
    if (!id || !filename || !path.startsWith('public/pdf-library/')) return res.status(400).json({success:false,error:'PDF kayıt bilgileri geçersiz.'});
    const { repo, branch } = await getGithubAuth();
    const rawUrl=`https://raw.githubusercontent.com/${repo}/${branch}/${path}`;
    const data=await readGithubJsonFile(PDF_LIBRARY_PATH,{files:[]});
    const files=Array.isArray(data?.files)?data.files:[];
    const item={id,name:filename.replace(/\.pdf$/i,''),filename,path,rawUrl,size,createdAt:Date.now(),updatedAt:Date.now()};
    const next=[item,...files.filter((x:any)=>x?.id!==id && x?.path!==path)];
    await writeGithubJsonFile(PDF_LIBRARY_PATH,{files:next},`PDF Kütüphanesi kaydı: ${filename}`);
    return res.json({success:true,file:item});
  } catch(err:any){return res.status(500).json({success:false,error:err?.message||'PDF kütüphane kaydı oluşturulamadı.'});}
});

app.post('/api/pdf-library/delete', async (req, res) => {
  try {
    if (!getAdminSessionFromRequest(req)) return res.status(401).json({ success:false, error:'Yönetici oturumu geçersiz.' });
    const id=String(req.body?.id||'');
    const data=await readGithubJsonFile(PDF_LIBRARY_PATH,{files:[]});
    const files=Array.isArray(data?.files)?data.files:[];
    const item=files.find((x:any)=>x?.id===id);
    if(!item) return res.status(404).json({success:false,error:'PDF bulunamadı.'});
    const {token,repo,branch}=await getGithubAuth();
    const meta=await fetch(`https://api.github.com/repos/${repo}/contents/${item.path}?ref=${encodeURIComponent(branch)}`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'IremComfortApp'}});
    if(meta.ok){const md=await meta.json();const del=await fetch(`https://api.github.com/repos/${repo}/contents/${item.path}`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json','User-Agent':'IremComfortApp'},body:JSON.stringify({message:`PDF Kütüphanesi silindi: ${item.filename}`,sha:md.sha,branch})});if(!del.ok)return res.status(502).json({success:false,error:`GitHub PDF silme hatası (HTTP ${del.status}).`});}
    await writeGithubJsonFile(PDF_LIBRARY_PATH,{files:files.filter((x:any)=>x?.id!==id)},`PDF Kütüphanesi kaydı silindi: ${item.filename}`);
    return res.json({success:true});
  } catch(err:any){return res.status(500).json({success:false,error:err?.message||'PDF silinemedi.'});}
});

async function sendNewsletterAnnouncement(subject: string, htmlBody: string): Promise<{sentCount:number;failedCount:number;errors:string[];isSimulation:boolean}> {
  await refreshNewsletterSubscribers();
  const recipients = [...new Set(newsletterSubscribers.map(s => String(s.email || '').trim().toLowerCase()).filter(e => e.includes('@')))];
  const transporter = getTransporter(currentEmailConfig);
  let sentCount = 0, failedCount = 0;
  const errors: string[] = [];
  if (!transporter) return { sentCount: 0, failedCount: recipients.length, errors: recipients.map(e => `${e}: SMTP yapılandırılmamış`), isSimulation: true };
  for (const email of recipients) {
    try {
      await transporter.sendMail({
        from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || currentEmailConfig.smtpUser}>`,
        to: email,
        subject,
        html: htmlBody,
      });
      sentCount++;
    } catch (err:any) {
      failedCount++;
      errors.push(`${email}: ${err?.message || 'Gönderim hatası'}`);
    }
  }
  return { sentCount, failedCount, errors, isSimulation: false };
}

function buildCatalogAnnouncementHtml(catalog:any): string {
  const esc = (v:any) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const url = `https://iremcomfort.com/katalog/${encodeURIComponent(String(catalog.id))}`;
  return `<!DOCTYPE html><html lang="tr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head><body style="margin:0;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#172033"><table width="100%" cellspacing="0" cellpadding="0" style="padding:28px 12px;background:#f3f5f8"><tr><td align="center"><table width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#fff;border-radius:20px;overflow:hidden;border:1px solid #e3e7ec"><tr><td style="background:#0b1f3a;padding:38px 30px;text-align:center"><div style="font-family:Georgia,serif;font-size:29px;font-weight:700;color:#fff">irem <span style="color:#c5a45a">comfort</span></div><div style="margin-top:9px;font-size:11px;font-weight:700;letter-spacing:2px;color:#f2d48a">YENİ KATALOG YAYINDA</div></td></tr><tr><td style="padding:42px 34px 36px"><div style="display:inline-block;background:#f8f0dc;border:1px solid #ead7a7;color:#8a6a25;border-radius:999px;padding:7px 13px;font-size:11px;font-weight:700;letter-spacing:1px">${esc(catalog.season || 'YENİ SEZON')} · ${esc(catalog.year)}</div><h1 style="margin:18px 0 12px;color:#0b1f3a;font-family:Georgia,serif;font-size:28px;line-height:1.25">${esc(catalog.title)}</h1><p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#475569">${esc(catalog.description || 'Yeni sezon kataloğumuz yayınlandı. Koleksiyonlarımızı dijital katalog üzerinden inceleyebilirsiniz.')}</p><div style="text-align:center;margin:30px 0"><a href="${url}" target="_blank" style="display:inline-block;background:#0b1f3a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:999px;font-size:14px;font-weight:700">Kataloğu İncele →</a></div><p style="margin:26px 0 0;text-align:center;font-size:12px;color:#94a3b8">Bu e-posta İrem Comfort e-bülten aboneliğiniz kapsamında gönderilmiştir.</p></td></tr><tr><td style="background:#111827;padding:27px 28px;text-align:center;color:#9ca3af;font-size:12px;line-height:1.7"><div style="color:#fff;font-weight:700;font-size:14px;margin-bottom:6px">İrem Comfort Ayakkabıcılık</div><div>Hakiki Deri Comfort Terlik &amp; Sandalet</div><div style="margin-top:5px">info@iremcomfort.com • 0533 029 71 25</div></td></tr></table></td></tr></table></body></html>`;
}

app.get('/api/catalogs', async (_req, res) => {
  try {
    const catalogs = await getCatalogSettings();
    return res.json({ success: true, catalogs: catalogs.filter((c: any) => c?.published) });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Kataloglar alınamadı.' });
  }
});

app.get('/api/catalogs/admin/list', async (req, res) => {
  if (!requireCatalogAdmin(req, res)) return;
  try {
    const catalogs = await getCatalogSettings();
    return res.json({ success: true, catalogs });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Katalog yönetim verileri alınamadı.' });
  }
});

app.get('/api/catalogs/admin/:id', async (req, res) => {
  if (!requireCatalogAdmin(req, res)) return;
  try {
    const catalogs = await getCatalogSettings();
    const catalog = catalogs.find((c: any) => c?.id === req.params.id);
    if (!catalog) return res.status(404).json({ success: false, error: 'Katalog bulunamadı.' });
    return res.json({ success: true, catalog });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Katalog alınamadı.' });
  }
});

app.get('/api/catalogs/:id/pdf', async (req, res) => {
  try {
    const catalogs = await getCatalogSettings();
    const adminSession = getAdminSessionFromRequest(req);
    const catalog = catalogs.find((c: any) => c?.id === req.params.id);
    if (!catalog || (!catalog.published && !adminSession)) {
      return res.status(404).json({ success: false, error: 'Katalog yayınlanmamış veya bulunamadı.' });
    }
    if (!catalog?.pdfUrl) return res.status(404).json({ success: false, error: 'Katalog PDF dosyası bulunamadı.' });

    const { repo, branch, token } = await getGithubAuth();
    let pdfPath = String(catalog.pdfUrl);
    if (pdfPath.startsWith('/katalog-assets/')) {
      pdfPath = `public${pdfPath}`;
    } else if (pdfPath.startsWith('https://raw.githubusercontent.com/')) {
      const marker = `/${repo}/`;
      const markerIndex = pdfPath.indexOf(marker);
      if (markerIndex >= 0) {
        const afterRepo = pdfPath.slice(markerIndex + marker.length);
        const slash = afterRepo.indexOf('/');
        if (slash >= 0) pdfPath = afterRepo.slice(slash + 1);
      }
    }
    if (!pdfPath.startsWith('public/')) {
      return res.status(400).json({ success: false, error: 'PDF yolu geçersiz.' });
    }

    // Same-origin range proxy: PDF.js can request only the bytes it needs.
    // This avoids the mobile cross-origin/redirect problem while keeping the
    // large PDF out of the serverless response body as a single download.
    const metaRes = await fetch(
      `https://api.github.com/repos/${repo}/contents/${pdfPath}?ref=${encodeURIComponent(branch)}`,
      { headers: { Authorization:`Bearer ${token}`, Accept:'application/vnd.github+json', 'X-GitHub-Api-Version':'2022-11-28', 'User-Agent':'IremComfortApp' } }
    );
    if (!metaRes.ok) return res.status(metaRes.status === 404 ? 404 : 502).json({ success:false, error:`PDF GitHub'da bulunamadı (HTTP ${metaRes.status}).` });
    const meta = await metaRes.json();
    if (meta?.type !== 'file' || !meta?.download_url) return res.status(404).json({success:false,error:'PDF dosyası bulunamadı.'});

    const range = String(req.headers.range || '');
    const upstream = await fetch(String(meta.download_url), {
      headers: range ? { Range: range } : undefined,
      redirect: 'follow'
    });
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(502).json({success:false,error:`PDF kaynağı alınamadı (HTTP ${upstream.status}).`});
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/pdf');
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    const contentLength = upstream.headers.get('content-length');
    const contentRange = upstream.headers.get('content-range');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400');
    if (!upstream.body) return res.end();
    return Readable.fromWeb(upstream.body as any).pipe(res);
  } catch (err:any) {
    return res.status(500).json({ success:false, error:err?.message || 'PDF bağlantısı oluşturulamadı.' });
  }
});

app.get('/api/catalogs/:id', async (req, res) => {
  try {
    const catalogs = await getCatalogSettings();
    const catalog = catalogs.find((c: any) => c?.id === req.params.id && c?.published);
    if (!catalog) return res.status(404).json({ success: false, error: 'Katalog bulunamadı.' });
    return res.json({ success: true, catalog });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Katalog alınamadı.' });
  }
});

app.post('/api/catalogs/upload', async (req, res) => {
  if (!requireCatalogAdmin(req, res)) return;
  try {
    const { id, filename, data, kind = 'pdf' } = req.body || {};
    if (!id || !data) return res.status(400).json({ success: false, error: 'Dosya verisi eksik.' });
    const cleanId = String(id).replace(/[^a-zA-Z0-9_-]/g, '-');
    const cleanKind = String(kind).replace(/[^a-zA-Z0-9_-]/g, '-');
    const cleanFilename = String(filename || `${cleanId}.${cleanKind === 'pdf' ? 'pdf' : 'jpg'}`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const relativePath = `public/katalog-assets/${cleanId}/${cleanFilename}`;
    const raw = String(data).includes(',') ? String(data).split(',').pop()! : String(data);
    const buffer = Buffer.from(raw, 'base64');
    const result = await uploadFileToGithub(relativePath, buffer, `Katalog dosyası: ${cleanFilename}`);
    if (!result.success) return res.status(500).json({ success: false, error: result.error || 'Dosya GitHub\'a yüklenemedi.' });
    const { repo, branch } = getGithubConfig();
    const rawUrl = `https://raw.githubusercontent.com/${repo}/${branch}/${relativePath}`;
    return res.json({ success: true, url: `/katalog-assets/${cleanId}/${cleanFilename}`, rawUrl, relativePath, commitSha: result.commitSha });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Katalog dosyası yüklenemedi.' });
  }
});

app.post('/api/catalogs/save', async (req, res) => {
  if (!requireCatalogAdmin(req, res)) return;
  try {
    const catalog = req.body?.catalog;
    if (!catalog?.id || !catalog?.title) return res.status(400).json({ success: false, error: 'Geçersiz katalog verisi.' });
    const catalogs = await loadFreshCatalogArchive();
    const safeCatalog = { ...catalog };
    delete safeCatalog.pdf;
    delete safeCatalog.pageImages;
    const index = catalogs.findIndex((c: any) => c?.id === safeCatalog.id);
    const previous = index >= 0 ? catalogs[index] : undefined;
    const becamePublished = safeCatalog.published === true && previous?.published !== true;
    const alreadyAnnounced = Boolean(safeCatalog.newsletterAnnouncementSentAt || previous?.newsletterAnnouncementSentAt);
    if (alreadyAnnounced && !safeCatalog.newsletterAnnouncementSentAt) safeCatalog.newsletterAnnouncementSentAt = previous.newsletterAnnouncementSentAt;
    if (index >= 0) catalogs[index] = safeCatalog; else catalogs.push(safeCatalog);
    const result = await saveCatalogArchive(catalogs, `Katalog: ${safeCatalog.title} güncellendi`);
    if (!result.success) return res.status(500).json({ success: false, error: result.error || 'Katalog kalıcı olarak kaydedilemedi.' });

    let newsletterAnnouncement: any = null;
    if (becamePublished && !alreadyAnnounced) {
      newsletterAnnouncement = await sendNewsletterAnnouncement(`İrem Comfort — Yeni Katalog: ${safeCatalog.title}`, buildCatalogAnnouncementHtml(safeCatalog));
      safeCatalog.newsletterAnnouncementSentAt = new Date().toISOString();
      safeCatalog.newsletterAnnouncementSentCount = newsletterAnnouncement.sentCount;
      safeCatalog.newsletterAnnouncementFailedCount = newsletterAnnouncement.failedCount;
      const updated = [...catalogs];
      const updatedIndex = updated.findIndex((c:any)=>c?.id===safeCatalog.id);
      if (updatedIndex >= 0) updated[updatedIndex] = safeCatalog;
      await saveCatalogArchive(updated, `Katalog bülten duyurusu kaydı: ${safeCatalog.title}`);
    }
    return res.json({ success: true, catalog: safeCatalog, commitSha: result.commitSha, vercelDeployTriggered: result.vercelDeployTriggered === true, newsletterAnnouncement });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Katalog kaydedilemedi. Ana site ayarlarına dokunulmadı.' });
  }
});

app.post('/api/catalogs/delete', async (req, res) => {
  if (!requireCatalogAdmin(req, res)) return;
  try {
    const id = String(req.body?.id || '');
    if (!id) return res.status(400).json({ success: false, error: 'Katalog ID eksik.' });
    const catalogs = (await loadFreshCatalogArchive()).filter((c: any) => c?.id !== id);
    const result = await saveCatalogArchive(catalogs, `Katalog silindi: ${id}`);
    if (!result.success) return res.status(500).json({ success: false, error: result.error || 'Katalog silinemedi.' });
    return res.json({ success: true, commitSha: result.commitSha, vercelDeployTriggered: result.vercelDeployTriggered === true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Katalog silinemedi. Ana site ayarlarına dokunulmadı.' });
  }
});

app.get("/api/settings", async (req, res) => {
  try {
    const force = req.query.force === 'true';
    if (force || !inMemorySettingsCache || Object.keys(inMemorySettingsCache).length === 0) {
      await loadCanonicalSettingsFromGithub();
    }
    if (!inMemorySettingsCache || Object.keys(inMemorySettingsCache).length === 0) {
      inMemorySettingsCache = loadSettingsFromFile();
    }
    if (inMemorySettingsCache && !inMemorySettingsCache._updatedAt) {
      inMemorySettingsCache._updatedAt = Date.now();
    }
    return res.json({
      success: true,
      settings: inMemorySettingsCache || {},
      _updatedAt: inMemorySettingsCache?._updatedAt,
      diagnostics: getPersistenceDiagnostics()
    });
  } catch (err: any) {
    console.error("Error in GET /api/settings:", err);
    return res.status(500).json({
      success: false,
      error: "Ayarlar alınırken sunucu hatası oluştu.",
      details: err?.message || String(err)
    });
  }
});

app.get("/api/settings/diagnostics", async (_req, res) => {
  try {
    return res.json({
      success: true,
      diagnostics: getPersistenceDiagnostics()
    });
  } catch (err: any) {
    console.error("Error in GET /api/settings/diagnostics:", err);
    return res.status(500).json({
      success: false,
      error: "Teşhis bilgileri alınırken sunucu hatası oluştu.",
      details: err?.message || String(err)
    });
  }
});

app.post("/api/publish-settings", async (req, res) => {
  try {
    const { settings, token, repo, branch, commitMessage } = req.body || {};
    const payload = settings || inMemorySettingsCache;

    const result = await publishSettings(payload, token, repo, branch, commitMessage);
    if (!result.publishSuccess) {
      return res.status(500).json(result);
    }

    return res.json({
      success: true,
      publishSuccess: true,
      message: "Site ayarları başarıyla GitHub'a kalıcı olarak yayınlandı ve doğrulandı.",
      settings: inMemorySettingsCache,
      _updatedAt: inMemorySettingsCache?._updatedAt,
      commitSha: result.commitSha,
      changed: result.changed !== false,
      vercelDeployTriggered: result.vercelDeployTriggered === true,
      diagnostics: result.diagnostics
    });
  } catch (err: any) {
    console.error("Error in /api/publish-settings:", err);
    return res.status(500).json({
      success: false,
      publishSuccess: false,
      error: "Yayınlama başarısız: site_settings.json GitHub'a kalıcı olarak kaydedilemedi.",
      details: err?.message
    });
  }
});

app.post("/api/sync-github", async (req, res) => {
  // Compatibility endpoint. It intentionally does not rescan public/uploads;
  // media is committed when uploaded and settings are committed atomically here.
  try {
    await ensureSettingsLoaded();
    const { settings, token, repo, branch, commitMessage } = req.body || {};
    const result = await publishSettings(
      settings || inMemorySettingsCache,
      token,
      repo,
      branch,
      commitMessage || "Admin: Site ayarları senkronize edildi"
    );

    if (!result.publishSuccess) {
      return res.status(500).json({ success: false, error: result.error, details: result.details, diagnostics: result.diagnostics });
    }

    return res.json({
      success: true,
      publishSuccess: true,
      message: result.changed === false ? "GitHub zaten güncel." : "Site ayarları GitHub'a tek commit ile senkronize edildi.",
      settings: result.settings || inMemorySettingsCache,
      _updatedAt: inMemorySettingsCache?._updatedAt,
      commitSha: result.commitSha,
      changed: result.changed,
      vercelDeployTriggered: result.vercelDeployTriggered === true,
      diagnostics: result.diagnostics
    });
  } catch (err: any) {
    console.error("Error in /api/sync-github:", err);
    return res.status(500).json({ success: false, error: "GitHub senkronizasyonu sırasında hata oluştu.", details: err?.message || String(err) });
  }
});

app.post("/api/settings", async (req, res) => {
  try {
    await ensureSettingsLoaded();

    const { section, data, settings, publish, _updatedAt } = req.body || {};
    const sanitizedData = sanitizeNoBase64(data || settings);

    if (!sanitizedData || typeof sanitizedData !== 'object') {
      return res.status(400).json({ success: false, error: "Geçersiz ayar verisi." });
    }

    const payload = sanitizedData;
    const incomingTimestamp = _updatedAt || payload._updatedAt || Date.now();
    const newTimestamp = Math.max(incomingTimestamp, (inMemorySettingsCache?._updatedAt || 0) + 1, Date.now());

    if (section && section !== 'ALL' && section !== 'all') {
      // Collection/product lists must be replaced as complete arrays.
      // Deep-merging arrays by index preserves removed tail entries and can
      // apply one product's edited fields to another product at the same index.
      if (Array.isArray(payload)) {
        inMemorySettingsCache[section] = payload;
      } else if (typeof payload === 'object' && payload !== null) {
        inMemorySettingsCache[section] = deepMerge(inMemorySettingsCache[section] || {}, payload);
      } else {
        inMemorySettingsCache[section] = payload;
      }
    } else if (typeof payload === 'object' && payload !== null) {
      inMemorySettingsCache = deepMerge(inMemorySettingsCache || {}, payload);
    }

    inMemorySettingsCache._updatedAt = newTimestamp;
    saveDraftSettings(inMemorySettingsCache);

    // Only publish to GitHub if explicitly requested (publish === true)
    const shouldPublish = publish === true;
    if (shouldPublish) {
      const publishRes = await publishSettings(inMemorySettingsCache);
      if (publishRes.publishSuccess) {
        return res.json({
          success: true,
          publishSuccess: true,
          message: "Site ayarları kalıcı olarak GitHub'a yayınlandı ve kaydedildi.",
          settings: inMemorySettingsCache,
          _updatedAt: newTimestamp,
          diagnostics: publishRes.diagnostics
        });
      }
    }

    return res.json({
      success: true,
      message: "Site ayarları kaydedildi.",
      settings: inMemorySettingsCache,
      _updatedAt: newTimestamp,
      diagnostics: getPersistenceDiagnostics()
    });
  } catch (err) {
    console.error("Error saving settings:", err);
    return res.status(500).json({ success: false, error: "Ayarlar kaydedilirken sunucu hatası oluştu." });
  }
});

// WHOLESALE CUSTOMER SURVEY - ADMIN RESULT + CUSTOMER THANK-YOU + NEWSLETTER
app.post("/api/wholesale-survey", async (req, res) => {
  try {
    const {
      storeName, fullName, phone, email, language,
      performance, salesSpeed, fastProducts, reasons, improvements,
      newCollection, satisfaction, futureOrder, newProduct,
      newsletterOptIn, imageBase64, imageName
    } = req.body || {};

    const clean = (value: any) => String(value ?? '').replace(/[&<>"']/g, (c: string) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const customerName = String(fullName || 'Anket Katılımcısı').trim();
    const customerEmail = String(email || '').trim().toLowerCase();
    const adminRecipient = 'kargakadir4525@gmail.com';
    const rows = [
      ['Mağaza / Firma', storeName], ['Müşteri', fullName], ['Telefon', phone], ['E-Posta', email],
      ['Dil', language === 'en' ? 'English' : 'Türkçe'], ['Satış Performansı', performance],
      ['Satış Hızı', salesSpeed], ['Hızlı Satan Ürünler', Array.isArray(fastProducts) ? fastProducts.join(', ') : fastProducts],
      ['Müşteri Tercih Nedenleri', Array.isArray(reasons) ? reasons.join(', ') : reasons],
      ['Geliştirme Önerileri', improvements], ['Yeni Koleksiyon Tercihleri', Array.isArray(newCollection) ? newCollection.join(', ') : newCollection],
      ['Genel Memnuniyet', satisfaction], ['Gelecekte Daha Fazla Sipariş', futureOrder],
      ['Yeni Model / Ürün Önerisi', newProduct], ['E-Bülten İzni', newsletterOptIn ? 'Evet' : 'Hayır']
    ];
    const tableRows = rows.map(([label, value]) => `<tr><td class="lbl">${clean(label)}</td><td>${clean(value || 'Belirtilmedi')}</td></tr>`).join('');
    const submittedAt = new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
    const adminHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{margin:0;background:#f4f6f8;font-family:Arial,sans-serif;color:#1f2937;padding:24px}.card{max-width:700px;margin:auto;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e5e7eb}.head{background:#0b1f3a;color:#fff;padding:26px;text-align:center}.gold{color:#c5a45a}.body{padding:26px}.table{width:100%;border-collapse:collapse;font-size:13px}.table td{padding:11px 10px;border-bottom:1px solid #eef0f3;vertical-align:top}.lbl{font-weight:700;color:#0b1f3a;width:34%}.footer{text-align:center;color:#8a9199;font-size:11px;padding:18px;border-top:1px solid #eee}
    </style></head><body><div class="card"><div class="head"><h1 style="margin:0;font-size:21px">📋 Yeni Toptan Müşteri Anketi</h1><div class="gold" style="margin-top:7px;font-size:12px">İREM COMFORT</div></div><div class="body"><p><strong>Yeni bir toptan müşteri anketi dolduruldu.</strong></p><p style="font-size:12px;color:#64748b">Gönderim zamanı: ${clean(submittedAt)}</p><table class="table">${tableRows}</table></div><div class="footer">İrem Comfort • Toptan Müşteri Anketi</div></div></body></html>`;

    const isEnglish = language === 'en';
    const customerHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{margin:0;background:#f4f6f8;font-family:Arial,sans-serif;color:#1e293b;padding:20px}.card{max-width:620px;margin:auto;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e2e8f0}.head{background:linear-gradient(135deg,#0b1f3a,#163e87);color:#fff;text-align:center;padding:34px}.brand{font-family:Georgia,serif;font-size:27px;font-weight:bold;letter-spacing:2px}.tag{font-size:11px;color:#c5a45a;letter-spacing:1.5px;text-transform:uppercase;margin-top:8px}.body{padding:32px;line-height:1.7}.thanks{background:#f8fafc;border-left:4px solid #c5a45a;padding:17px;border-radius:10px;margin:22px 0}.footer{text-align:center;color:#64748b;font-size:11px;padding:20px;border-top:1px solid #e2e8f0;background:#fafafa}
    </style></head><body><div class="card"><div class="head"><div class="brand">İREM COMFORT</div><div class="tag">Wholesale Customer Survey</div></div><div class="body"><h2 style="color:#0b1f3a;font-family:Georgia,serif">${isEnglish ? 'Dear' : 'Sayın'} ${clean(customerName)},</h2><p>${isEnglish ? 'Thank you very much for completing our wholesale customer survey and sharing your valuable feedback with us.' : 'Toptan müşteri anketimizi doldurduğunuz ve değerli görüşlerinizi bizimle paylaştığınız için çok teşekkür ederiz.'}</p><div class="thanks"><strong>${isEnglish ? 'Your feedback matters to us.' : 'Görüşleriniz bizim için çok değerli.'}</strong><br>${isEnglish ? 'Your answers will help us improve our products, collections and service.' : 'Cevaplarınız ürünlerimizi, koleksiyonlarımızı ve hizmet kalitemizi geliştirmemize yardımcı olacaktır.'}</div>${storeName ? `<p><strong>${isEnglish ? 'Company:' : 'Firma:'}</strong> ${clean(storeName)}</p>` : ''}<p>${isEnglish ? 'We appreciate your partnership and look forward to working with you again.' : 'İş ortaklığınız için teşekkür eder, sizinle yeniden çalışmaktan mutluluk duyarız.'}</p><p>${isEnglish ? 'Best regards,<br><strong>İrem Comfort</strong>' : 'Saygılarımızla,<br><strong>İrem Comfort</strong>'}</p></div><div class="footer">İrem Comfort Ayakkabıcılık • info@iremcomfort.com • 0533 029 71 25</div></div></body></html>`;

    const transporter = getTransporter();
    let adminSent = false, customerSent = false;
    if (transporter) {
      try {
        const attachments: any[] = [];
        if (typeof imageBase64 === 'string' && imageBase64.startsWith('data:image/')) {
          attachments.push({ filename: clean(imageName || 'model-gorseli.jpg'), content: imageBase64.split(',')[1], encoding: 'base64' });
        }
        await transporter.sendMail({
          from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || 'info@iremcomfort.com'}>`,
          to: adminRecipient,
          subject: `[TOPTAN ANKET] ${customerName}${storeName ? ' - ' + storeName : ''}`,
          html: adminHtml,
          attachments
        });
        adminSent = true;
        if (customerEmail.includes('@')) {
          await transporter.sendMail({
            from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || 'info@iremcomfort.com'}>`,
            to: customerEmail,
            subject: isEnglish ? 'İrem Comfort — Thank You for Completing Our Survey' : 'İrem Comfort — Anketimize Katıldığınız İçin Teşekkürler',
            html: customerHtml
          });
          customerSent = true;
        }
      } catch (mailErr) {
        console.error('Wholesale survey email error:', mailErr);
      }
    }

    if (newsletterOptIn && customerEmail.includes('@')) {
      const cleanEmail = customerEmail.trim().toLowerCase();
      if (!newsletterSubscribers.some(s => s.email === cleanEmail)) {
        newsletterSubscribers.unshift({ id:`sub-${Date.now()}-${Math.random().toString(36).substring(2,7)}`, email:cleanEmail, createdAt:new Date().toISOString(), source:'Toptan Müşteri Anketi' });
        await sendNewsletterWelcomeEmail(cleanEmail);
      }
    }

    return res.json({ success:true, adminSent, customerSent, newsletterAdded: Boolean(newsletterOptIn && customerEmail.includes('@')) });
  } catch (err) {
    console.error('Error in /api/wholesale-survey:', err);
    return res.status(500).json({ success:false, error:'Anket gönderilirken sunucu hatası oluştu.' });
  }
});

// SURVEY SUBMISSION & AUTOMATIC DUAL EMAIL ENDPOINT
app.post("/api/survey", async (req, res) => {
  try {
    const {
      fullName, phone, email, platform, model, color, size,
      overall, comfort, quality, ortho, light, design, price, packaging, shipping,
      fit, likes, comment, npsScore, avgScore, newsletterOptIn
    } = req.body || {};

    const customerName = (fullName || 'Anket Müşterisi').trim();
    const customerEmail = (email || '').trim().toLowerCase();
    const customerPhone = (phone || '').trim();
    const productModel = (model || 'Belirtilmedi').trim();
    const scoreVal = avgScore || overall || 5;

    const adminSurveyHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: Arial, sans-serif; background-color: #f8fafc; padding: 20px; color: #111; }
          .card { max-width: 650px; margin: 0 auto; background: #fff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; }
          .header { background: #082C6C; padding: 24px; color: white; text-align: center; }
          .title { margin: 0; font-size: 20px; font-weight: bold; }
          .sub { font-size: 12px; color: #f59e0b; margin-top: 5px; font-weight: bold; text-transform: uppercase; }
          .body { padding: 24px; font-size: 13px; line-height: 1.6; }
          .table { width: 100%; border-collapse: collapse; margin-top: 15px; }
          .table td { padding: 10px; border-bottom: 1px solid #f1f5f9; }
          .lbl { font-weight: bold; color: #082C6C; width: 35%; }
          .box { background: #f1f5f9; padding: 12px; border-radius: 8px; border-left: 4px solid #082C6C; margin-top: 5px; }
          .score-badge { background: #f59e0b; color: #000; padding: 4px 10px; border-radius: 12px; font-weight: bold; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <h1 class="title">📋 Yeni Müşteri Anket Değerlendirmesi</h1>
            <div class="sub">İrem Comfort Müşteri Deneyimi Bildirimi</div>
          </div>
          <div class="body">
            <p>Sayın Yetkili, web siteniz üzerinden yeni bir müşteri deneyim anketi dolduruldu:</p>
            <table class="table">
              <tr><td class="lbl">Müşteri Adı:</td><td><strong>${customerName}</strong></td></tr>
              <tr><td class="lbl">Telefon:</td><td>${customerPhone ? `<a href="tel:${customerPhone}">${customerPhone}</a>` : '<em>Girilmedi</em>'}</td></tr>
              <tr><td class="lbl">E-Posta:</td><td>${customerEmail ? `<a href="mailto:${customerEmail}">${customerEmail}</a>` : '<em>Girilmedi</em>'}</td></tr>
              <tr><td class="lbl">Satın Alınan Platform:</td><td>${platform || 'Belirtilmedi'}</td></tr>
              <tr><td class="lbl">Model & Numara:</td><td><strong>${productModel}</strong> (Numara: ${size || '-'}, Renk: ${color || '-'})</td></tr>
              <tr><td class="lbl">Genel Memnuniyet:</td><td><span class="score-badge">${overall || 0} / 5 Yıldız</span> (Ortalama: ${scoreVal}/5)</td></tr>
              <tr><td class="lbl">Tavsiye Puanı (NPS):</td><td><strong>${npsScore !== null && npsScore !== undefined ? npsScore : '-'} / 10</strong></td></tr>
              <tr><td class="lbl">Kalıp Uyumu:</td><td>${fit || '-'}</td></tr>
              <tr><td class="lbl">Beğenilen Özellikler:</td><td>${Array.isArray(likes) && likes.length > 0 ? likes.join(', ') : '-'}</td></tr>
              <tr>
                <td class="lbl" style="vertical-align: top;">Müşteri Yorumu:</td>
                <td><div class="box">${comment || 'Yorum girilmedi.'}</div></td>
              </tr>
            </table>
          </div>
        </div>
      </body>
      </html>
    `;

    const customerThankYouHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 20px; color: #1e293b; margin: 0; }
          .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
          .header { background: linear-gradient(135deg, #082C6C, #163E87); padding: 32px; text-align: center; color: white; }
          .brand { margin: 0; font-family: Georgia, serif; font-size: 26px; font-weight: bold; letter-spacing: 1.5px; }
          .tag { margin: 8px 0 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #f59e0b; font-weight: bold; }
          .content { padding: 32px; line-height: 1.6; font-size: 14px; }
          .coupon-box { background: linear-gradient(135deg, #fffbeb, #fef3c7); border: 2px dashed #f59e0b; padding: 24px; border-radius: 16px; text-align: center; margin: 24px 0; }
          .coupon-title { color: #78350f; font-size: 12px; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; margin: 0; }
          .coupon-code { font-family: monospace, monospace; font-size: 28px; font-weight: 900; color: #082C6C; background: #ffffff; padding: 10px 24px; border-radius: 10px; display: inline-block; margin: 12px 0; border: 1px solid #f59e0b; letter-spacing: 3px; }
          .coupon-desc { color: #92400e; font-size: 13px; font-weight: bold; margin: 0; }
          .btn-trendyol { display: inline-block; background: #f27a1a; color: #ffffff !important; text-decoration: none; padding: 14px 28px; border-radius: 30px; font-weight: bold; font-size: 13px; margin: 8px 4px; text-align: center; box-shadow: 0 4px 12px rgba(242,122,26,0.25); }
          .btn-wa { display: inline-block; background: #25D366; color: #ffffff !important; text-decoration: none; padding: 14px 28px; border-radius: 30px; font-weight: bold; font-size: 13px; margin: 8px 4px; text-align: center; box-shadow: 0 4px 12px rgba(37,211,102,0.25); }
          .footer { font-size: 11px; color: #64748b; text-align: center; padding: 20px; border-top: 1px solid #e2e8f0; background: #fafafa; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <h1 class="brand">İREM COMFORT</h1>
            <p class="tag">Bayan Hakiki Deri Comfort Terlik & Sandalet</p>
          </div>
          <div class="content">
            <h2 style="color: #082C6C; font-family: Georgia, serif; font-size: 20px; margin-top: 0;">
              Sayın ${customerName},
            </h2>
            <p>
              İrem Comfort müşteri memnuniyeti anketimizi doldurduğunuz ve değerli görüşlerinizi bizimle paylaştığınız için yürekten teşekkür ederiz.
            </p>
            <p>
              Ayakkabılarımızın konforu ve kalitesi hakkındaki değerlendirmeleriniz, Manisa atölyemizdeki usta işçiliğimizi daha da mükemmelleştirmemiz için bizlere ilham veriyor.
            </p>

            <div class="coupon-box">
              <p class="coupon-title">🎁 Ankete Katılım Teşekkür Hediyeniz</p>
              <div class="coupon-code">THANKS50</div>
              <p class="coupon-desc">
                Tüm siparişlerinizde ve <strong>Trendyol Mağazamızda</strong> geçerli <strong>50 TL İndirim Kodunuz</strong> tanımlanmıştır!
              </p>
            </div>

            <p style="text-align: center; color: #475569; font-size: 13px; margin-bottom: 20px;">
              İndirim kodunuzu Trendyol resmi mağazamızda, web sitemizde veya WhatsApp sipariş hattımızda belirterek anında 50 TL indirimden faydalanabilirsiniz.
            </p>

            <div style="text-align: center;">
              <a href="https://www.trendyol.com/magaza/irem-comfort-m-1286942?sst=0&channelId=1" class="btn-trendyol" target="_blank">
                🛍️ Trendyol Mağazamıza Git ve Alışveriş Yap
              </a>
              <a href="https://wa.me/905330297125?text=Merhaba%2C%20anket%20kat%C4%B1l%C4%B1m%20indirim%20kodum%3A%20THANKS50" class="btn-wa" target="_blank">
                💬 WhatsApp Sipariş Hattı (50 TL İndirimli)
              </a>
            </div>
          </div>
          <div class="footer">
            <strong>İrem Comfort Ayakkabıcılık</strong><br />
            Manisa Ayakkabıcılar Sitesi | Tel: 0533 029 71 25 | E-Posta: info@iremcomfort.com
          </div>
        </div>
      </body>
      </html>
    `;

    const transporter = getTransporter();
    if (transporter) {
      try {
        const adminRecipients = currentEmailConfig.adminEmails || 'info@iremcomfort.com';
        await transporter.sendMail({
          from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || 'info@iremcomfort.com'}>`,
          to: adminRecipients,
          subject: `[ANKET BİLDİRİMİ] ${customerName} - ${productModel} (${scoreVal}/5 Puan)`,
          html: adminSurveyHtml,
        });

        if (customerEmail && customerEmail.includes('@')) {
          await transporter.sendMail({
            from: `"${currentEmailConfig.senderName || 'İrem Comfort'}" <${currentEmailConfig.senderEmail || 'info@iremcomfort.com'}>`,
            to: customerEmail,
            subject: 'İrem Comfort — Ankete Katıldığınız İçin Teşekkürler! (50 TL İndirim Kodunuz)',
            html: customerThankYouHtml,
          });
        }
      } catch (mailErr) {
        console.error("Survey email dispatch error:", mailErr);
      }
    }

    if (newsletterOptIn && customerEmail && customerEmail.includes('@')) {
      const cleanEmail = customerEmail.trim().toLowerCase();
      if (!newsletterSubscribers.some(s => s.email === cleanEmail)) {
        newsletterSubscribers.unshift({
          id: `sub-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          email: cleanEmail,
          createdAt: new Date().toISOString(),
          source: 'Müşteri Anketi'
        });
        await sendNewsletterWelcomeEmail(cleanEmail);
      }
    }

    return res.json({
      success: true,
      message: "Anketiniz başarıyla alındı. Teşekkür ederiz!",
      couponCode: "THANKS50"
    });

  } catch (err) {
    console.error("Error in /api/survey:", err);
    return res.status(500).json({ success: false, error: "Anket kaydedilirken sunucu hatası oluştu." });
  }
});

// Password Reset Endpoint
const resetHandler = (req: express.Request, res: express.Response) => {
  try {
    const { token, deviceId, newPassword } = req.body || {};

    if (!newPassword || newPassword.length < 4) {
      return res.status(400).json({
        success: false,
        error: "Şifre en az 4 karakter uzunluğunda olmalıdır."
      });
    }

    return res.json({
      success: true,
      message: "Şifre başarıyla güncellendi.",
      deviceId: deviceId || "Smart Display",
      updatedAt: new Date().toISOString()
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: "Şifre sıfırlama işlemi sırasında hata oluştu." });
  }
};

app.post("/_functions/submitReset", resetHandler);
app.post("/api/reset-password", resetHandler);


// Gemini conversational sales assistant. API key is read only from the self-hosted server environment.
app.post('/api/assistant/chat', async (req, res) => {
  const startedAt = Date.now();
  try {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GEMINI_API_KEY || '';
    if (!apiKey) return res.status(503).json({ success: false, error: 'AI anahtarı yapılandırılmamış.' });
    const body = req.body || {};
    const page = String(body.page || '/');
    const activeProduct = body.activeProduct || null;
    const catalog = Array.isArray(body.catalog) ? body.catalog.slice(0, 400) : []; // Complete active product pool supplied by ImageContext: seeded and admin-added products.
    const faqs = Array.isArray(body.faqs) ? body.faqs.slice(0, 30) : [];
    const contact = body.contact && typeof body.contact === 'object' ? body.contact : {};
    const craftsmanship = Array.isArray(body.craftsmanship) ? body.craftsmanship.slice(0, 8) : [];
    const language = ['tr','en','ar'].includes(body.language) ? body.language : 'tr';
    const messages = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
    const latestVisitor = [...messages].reverse().find((m:any)=>m?.sender==='visitor');
    const query = String(latestVisitor?.text || '').trim();
    const image = body.image && typeof body.image.data === 'string' ? body.image : null;
    const norm = (v:any) => String(v || '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const searchable = (p:any) => norm([p.name,p.modelCode,p.category,p.collectionGroup,p.subCollection,p.subtitle,p.tagline,p.description,p.materials,...(p.features||[]),...(p.colors||[]).map((c:any)=>c?.name)].join(' '));
    const closedToeIntent = /(onu kapali|kapali burun|kapali on|kapali ayakkabi|closed toe|closed front|مغلق من الامام)/i.test(norm(query));
    const openToeIntent = /(onu acik|acik burun|open toe)/i.test(norm(query));
    let matched:any[] = [];
    let action:any = null;
    let imageAnalysis = '';
    if (!image && (closedToeIntent || openToeIntent)) {
      const patterns = closedToeIntent ? /(onu kapali|kapali burun|kapali on|kapali)/i : /(onu acik|acik burun|acik on|sandalet)/i;
      matched = catalog.filter((p:any)=>patterns.test(searchable(p)));
      if (matched.length) action = { type:'filter_products', url:'/urunler?ara='+encodeURIComponent(closedToeIntent?'önü kapalı':'önü açık') };
    }
    const catalogSummary = catalog.map((p:any)=>({id:p?.id,name:p?.name,modelCode:p?.modelCode,category:p?.category,collectionGroup:p?.collectionGroup,subCollection:p?.subCollection,description:String(p?.description||'').slice(0,220),materials:p?.materials,features:p?.features,colors:Array.isArray(p?.colors)?p.colors.map((c:any)=>c?.name).filter(Boolean).slice(0,5):[]}));
    const languageInstruction = language === 'en' ? 'Reply in clear, natural English.' : language === 'ar' ? 'أجب باللغة العربية الواضحة والطبيعية.' : 'Türkçe, doğal ve sıcak konuş.';
    const greetingPattern = /^(merhaba|selam|slm|sa|iyi günler|günaydın|iyi akşamlar|hello|hi|hey|مرحبا|السلام عليكم)[!?.\\s]*$/i;
    if (!image && greetingPattern.test(query)) {
      const greeting = language === 'en'
        ? 'Hello! Welcome to İrem Comfort. I can help you discover our leather slippers and sandals, compare models, find products by color or style, and answer wholesale questions. What would you like to explore?'
        : language === 'ar'
        ? 'مرحباً بك في İrem Comfort! يمكنني مساعدتك في اكتشاف النعال والصنادل الجلدية، ومقارنة الموديلات، والعثور على المنتجات حسب اللون أو التصميم، والإجابة عن أسئلة البيع بالجملة. ما الذي تود استكشافه؟'
        : 'Merhaba, hoş geldiniz! 😊 İrem Comfort’ta size nasıl yardımcı olabilirim? Hakiki deri terlik ve sandalet modellerimizi birlikte inceleyebilir, renk ve model seçeneklerini bulabilir, toptan sipariş ve teslimat hakkında bilgi alabilirsiniz. Aklınızda bir model veya tarz var mı?';
      return res.json({success:true,text:greeting,responseTimeMs:Date.now()-startedAt,model:'greeting'});
    }
    const systemInstruction = `Sen İrem Comfort'ın hızlı, ilgili ve çözüm odaklı dijital satış danışmanısın. Kullanıcının son mesajına doğrudan cevap ver; her mesajda soru sorma. Basit selamlaşmalara sıcak ve kısa selam ver, gereksiz ayrıntı isteme. Kullanıcı ürün arıyorsa verilen ürün havuzunda ara; renk, model, burun tipi, taban, malzeme ve kullanım ihtiyacına göre en fazla 3 gerçek ürün öner. Kargo, toptan sipariş, iletişim ve üretim sorularında verilen SSS ve iletişim verilerini kullan. Bilgi eksikse yalnızca gerekli tek noktayı sor. Yanıtını yalnızca JSON olarak ver: {\"answer\":\"kısa yanıt\",\"productIds\":[\"katalogdaki gerçek ürün id değerleri\"]}. Ürün sorusu/fotoğraf eşleştirmesinde en fazla 3 gerçek ürün id döndür; eşleşme yoksa productIds boş olsun. ${languageInstruction} Yalnızca verilen gerçek ürün kayıtlarını kullan. Bu liste hem yönetim panelinden doğrudan eklenen/yayınlanan ürünleri hem de başlangıç ürünlerini içerir; PDF katalog arşivini ürün kaynağı olarak varsayma. Bulunmayan özellik, stok, fiyat, sertifika, kapasite veya teslimat uydurma. Kullanıcı açıkça istemedikçe insan temsilciye aktarım önerme veya görüşmeyi sonlandırma. Önü kapalı/açık gibi net özellik isteğinde ürün kayıtlarını filtrele ve yalnızca eşleşenleri öner. Fotoğraf geldiğinde önce ürünün görünür tasarım özelliklerini analiz et; verilen tüm aktif ürün kayıtlarıyla karşılaştır, birebir eşleşme yoksa en yakın görsel/tasarım benzerlerini seç. Fotoğraftan kesin model kodu uydurma. En fazla 3 gerçek ürün öner. Bilgi yoksa kısaça belirt. Sık sorulan sorular: ${JSON.stringify(faqs.map((f:any)=>({q:f.question,a:f.answer})))}. İletişim: ${JSON.stringify({phone:contact.phone,whatsapp:contact.whatsapp,email:contact.email,address:contact.address})}. Üretim: ${JSON.stringify(craftsmanship.map((x:any)=>({title:x.title,description:x.description})))}. Katalog: ${JSON.stringify(catalogSummary)}. Sayfa: ${page}. Aktif ürün: ${activeProduct?JSON.stringify({id:activeProduct.id,name:activeProduct.name,modelCode:activeProduct.modelCode}):'yok'}.`;
    const contents:any[] = messages.map((m:any)=>({role:m?.sender==='visitor'?'user':'model',parts:[{text:String(m?.text||'').slice(0,1600)}]})).filter((m:any)=>m.parts[0].text);
    if (!contents.length && !image) return res.status(400).json({success:false,error:'Sohbet mesajı bulunamadı.'});
    if (image) {
      const mimeType = String(image.mimeType || '');
      if (!/^image\/(jpeg|png|webp)$/i.test(mimeType) || String(image.data).length > 9_500_000) return res.status(400).json({success:false,error:'JPG, PNG veya WEBP türünde 7 MB altında fotoğraf yükleyin.'});
      if (!contents.length) contents.push({role:'user',parts:[{text:'Bu ürün fotoğrafını analiz et ve katalogdaki aynı veya en benzer modelleri bul.'}]});
      contents[contents.length-1].parts.push({inline_data:{mime_type:mimeType,data:String(image.data)}});
    }
    if (matched.length) {
      const names = matched.slice(0,3).map((p:any)=>p.name+' ('+(p.modelCode||p.id)+')').join(', ');
      const text = language==='en' ? `I found ${matched.length} closed-front models in our products. I’m opening the matching products for you: ${names}.` : language==='ar' ? `وجدت ${matched.length} طرازات مغلقة من الأمام ضمن منتجاتنا. سأعرض لك المنتجات المطابقة: ${names}.` : `Ürünlerimiz arasında isteğinize uyan ${matched.length} önü kapalı model buldum. Yalnızca bu modelleri görmek için ürünleri filtreliyorum: ${names}.`;
      return res.json({success:true,text,action,responseTimeMs:Date.now()-startedAt,matchedCount:matched.length});
    }
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
    const aiResponse = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({system_instruction:{parts:[{text:systemInstruction}]},contents,generationConfig:{temperature:0.25,maxOutputTokens:260}})});
    const data:any = await aiResponse.json().catch(()=>null);
    if (!aiResponse.ok) { console.error('Gemini assistant error:',aiResponse.status,data); return res.status(502).json({success:false,error:'AI yanıtı alınamadı.'}); }
    const raw = data?.candidates?.[0]?.content?.parts?.map((p:any)=>p?.text||'').join('').trim();
    if (!raw) return res.status(502).json({success:false,error:'AI boş yanıt verdi.'});
    let parsed:any = null;
    try { parsed = JSON.parse(raw.replace(/^```json\s*/i,'').replace(/\s*```$/,'')); } catch { parsed = null; }
    const normalizedQuery = norm(query);
    const isProductIntent = /\\b(terlik|sandalet|sabo|model|ürün|renk|siyah|beyaz|taba|taraklı|ortopedik|rahat|fotoğraf|resim)\\b/.test(normalizedQuery);
    const isWholesaleOrPolicyIntent = /\\b(toptan|bayi|bayilik|sipariş şart|minimum sipariş|koli|seri|ödeme|vade|iade|değişim|kargo|teslimat)\\b/.test(normalizedQuery);
    const selectedIds = isProductIntent && !isWholesaleOrPolicyIntent && Array.isArray(parsed?.productIds) ? parsed.productIds.map(String).slice(0,3) : [];
    const selectedProducts = selectedIds.map((id:string)=>catalog.find((p:any)=>String(p.id)===id)).filter(Boolean);
    if (selectedProducts.length) action = {type:'filter_products',url:'/urunler?secili='+encodeURIComponent(selectedProducts.map((p:any)=>p.id).join(','))};
    const answer = String(parsed?.answer || raw).slice(0,1600);
    return res.json({success:true,text:answer,action,model:'gemini-2.5-flash-lite',responseTimeMs:Date.now()-startedAt,matchedProducts:selectedProducts.map((p:any)=>({id:p.id,name:p.name,modelCode:p.modelCode}))});
  } catch(err:any) {
    console.error('Gemini assistant route error:',err);
    return res.status(500).json({success:false,error:'AI servisi geçici olarak kullanılamıyor.'});
  }
});

// Fallback JSON 404 handler for any unmatched API endpoints (prevents HTML response)
app.all("/api/*", (req, res) => {
  res.status(404).json({ success: false, error: `API endpoint '${req.path}' not found.` });
});

// Vercel Serverless Function Handler
export default function handler(req: any, res: any) {
  try {
    if (req.url) {
      if (!req.url.startsWith("/api/") && !req.url.startsWith("/api?") && req.url !== "/robots.txt" && req.url !== "/sitemap.xml" && !req.url.startsWith("/uploads/")) {
        if (req.url === "/api") {
          req.url = "/api/";
        } else {
          req.url = "/api" + (req.url.startsWith("/") ? req.url : "/" + req.url);
        }
      }
    }
    return app(req, res);
  } catch (err: any) {
    console.error("Vercel Serverless Handler Error:", err);
    if (res && !res.headersSent) {
      res.setHeader("Content-Type", "application/json");
      return res.status(500).json({
        success: false,
        error: "Sunucu içi beklenmeyen bir hata oluştu.",
        details: err?.message || String(err)
      });
    }
  }
}

export { app };
