import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";

/**
 * Runtime persistence for the self-hosted İrem Comfort application.
 * All mutable site data and uploaded media live under IREM_DATA_DIR.
 * GitHub is deliberately not used by this router.
 */
export function localStorageRouter() {
  const router = express.Router();
  const root = path.resolve(process.env.IREM_DATA_DIR || path.join(process.cwd(), ".irem-data"));
  const uploads = path.join(root, "uploads");
  const settingsFile = path.join(root, "site-settings.json");
  const newsletterFile = path.join(root, "newsletter-subscribers.json");
  const mediaMetaFile = path.join(root, "media-library.json");
  const privateCatalogFile = path.join(root, "private-catalog-groups.json");

  const ensure = (dir: string) => fs.mkdirSync(dir, { recursive: true });
  const readJson = (file: string, fallback: any) => {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (error: any) {
      if (error?.code === "ENOENT") return fallback;
      throw error;
    }
  };
  const writeJson = (file: string, value: any) => {
    ensure(path.dirname(file));
    const temp = file + "." + process.pid + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
    fs.renameSync(temp, file);
  };
  const safeName = (value: string) => path.basename(String(value || "file").replace(/\\/g, "/")).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140) || "file";
  const safeFolder = (value: string) => String(value || "general").toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60) || "general";
  const publicUrl = (folder: string, filename: string) => "/uploads/" + encodeURIComponent(folder) + "/" + encodeURIComponent(filename);
  const decodeData = (data: string) => {
    const match = /^data:(image\\/(?:png|jpeg|jpg|webp|gif|avif));base64,([a-zA-Z0-9+/=]+)$/.exec(String(data || ""));
    if (!match) throw new Error("Geçerli bir görsel dosyası gönderilmedi.");
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > 20 * 1024 * 1024) throw new Error("Görsel boş veya 20 MB sınırını aşıyor.");
    return { mime: match[1] === "image/jpg" ? "image/jpeg" : match[1], buffer };
  };

  const loadSettings = () => {
    if (fs.existsSync(settingsFile)) return readJson(settingsFile, {});
    // One-time, non-destructive migration from the server's existing settings file.
    const legacyPath = path.join(process.cwd(), "public", "site_settings.json");
    if (fs.existsSync(legacyPath)) {
      const legacy = readJson(legacyPath, {});
      writeJson(settingsFile, legacy);
      return legacy;
    }
    return {};
  };
  router.get("/api/settings", (_req, res) => {
    try { return res.json({ success: true, settings: loadSettings(), source: "local-server" }); }
    catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Sunucu ayarları okunamadı." }); }
  });
  router.post("/api/settings", (req, res) => {
    try {
      const body = req.body || {};
      const current = loadSettings();
      const section = String(body.section || "");
      let next = current;
      if (section) {
        if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,80}$/.test(section)) return res.status(400).json({ success: false, error: "Geçersiz ayar bölümü." });
        next = { ...current, [section]: body.data, _updatedAt: Number(body._updatedAt) || Date.now() };
      } else if (body.settings && typeof body.settings === "object" && !Array.isArray(body.settings)) {
        next = { ...body.settings, _updatedAt: Number(body.settings._updatedAt) || Date.now() };
      } else {
        return res.status(400).json({ success: false, error: "Kaydedilecek ayar verisi bulunamadı." });
      }
      writeJson(settingsFile, next);
      return res.json({ success: true, settings: next, _updatedAt: next._updatedAt, source: "local-server" });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Ayarlar sunucuya kaydedilemedi." }); }
  });

  const saveFullSettings = (req: express.Request, res: express.Response) => {
    try {
      const value = req.body?.settings;
      if (!value || typeof value !== "object" || Array.isArray(value)) return res.status(400).json({ success: false, error: "Kaydedilecek ayar verisi bulunamadı." });
      const next = { ...value, _updatedAt: Number(value._updatedAt) || Date.now() };
      writeJson(settingsFile, next);
      return res.json({ success: true, publishSuccess: true, settings: next, source: "local-server", changed: true });
    } catch (error: any) { return res.status(500).json({ success: false, publishSuccess: false, error: error.message || "Ayarlar sunucuya kaydedilemedi." }); }
  };
  router.post("/api/publish-settings", saveFullSettings);
  router.post("/api/sync-github", saveFullSettings);
  router.post("/api/deploy-github", saveFullSettings);
  router.post("/api/github-test", (_req, res) => res.status(410).json({ success: false, error: "GitHub uygulama bağlantısı kullanılmıyor. Uygulama kendi sunucusunda çalışır." }));

  router.post("/api/media/upload", (req, res) => {
    req.url = "/api/upload-image";
    router.handle(req, res, () => res.status(404).json({ success: false, error: "Medya yükleme yolu bulunamadı." }));
  });

  router.post("/api/upload-image", (req, res) => {
    try {
      const { mime, buffer } = decodeData(req.body?.image);
      const folder = safeFolder(req.body?.folder);
      const ext = mime.split("/")[1].replace("jpeg", "jpg");
      const filename = safeName(req.body?.filename || crypto.randomUUID() + "." + ext);
      const dir = path.join(uploads, folder);
      ensure(dir);
      fs.writeFileSync(path.join(dir, filename), buffer, { flag: "wx" });
      const url = publicUrl(folder, filename);
      const rows = readJson(mediaMetaFile, []);
      rows.unshift({ id: crypto.randomUUID(), name: filename, folder, url, size: buffer.length, mime, createdAt: new Date().toISOString() });
      writeJson(mediaMetaFile, rows);
      return res.json({ success: true, url, file: rows[0], message: "Görsel sunucuya kaydedildi." });
    } catch (error: any) { return res.status(400).json({ success: false, error: error.message || "Görsel sunucuya kaydedilemedi." }); }
  });

  router.get("/uploads/:folder/:filename", (req, res) => {
    const folder = safeFolder(req.params.folder);
    const filename = safeName(req.params.filename);
    const file = path.join(uploads, folder, filename);
    if (!fs.existsSync(file)) return res.sendStatus(404);
    return res.sendFile(file);
  });

  router.get("/api/media", (_req, res) => {
    try { return res.json({ success: true, files: readJson(mediaMetaFile, []) }); }
    catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Medya listesi okunamadı." }); }
  });
  router.post("/api/media/delete", (req, res) => {
    try {
      const rows = readJson(mediaMetaFile, []);
      const item = rows.find((x: any) => x.id === req.body?.id || x.url === req.body?.url);
      if (!item) return res.status(404).json({ success: false, error: "Medya dosyası bulunamadı." });
      const file = path.join(uploads, safeFolder(item.folder), safeName(item.name));
      if (fs.existsSync(file)) fs.unlinkSync(file);
      writeJson(mediaMetaFile, rows.filter((x: any) => x !== item));
      return res.json({ success: true });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Medya silinemedi." }); }
  });
  router.post("/api/media/rename", (req, res) => {
    try {
      const rows = readJson(mediaMetaFile, []);
      const item = rows.find((x: any) => x.id === req.body?.id);
      if (!item) return res.status(404).json({ success: false, error: "Medya dosyası bulunamadı." });
      const nextName = safeName(req.body?.name);
      const dir = path.join(uploads, safeFolder(item.folder));
      fs.renameSync(path.join(dir, safeName(item.name)), path.join(dir, nextName));
      item.name = nextName; item.url = publicUrl(item.folder, nextName);
      writeJson(mediaMetaFile, rows);
      return res.json({ success: true, file: item });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Medya adı değiştirilemedi." }); }
  });
  router.post("/api/media/folder", (req, res) => {
    try { const folder = safeFolder(req.body?.name); ensure(path.join(uploads, folder)); return res.json({ success: true, folder }); }
    catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Klasör oluşturulamadı." }); }
  });

  router.post("/api/newsletter/subscribe", (req, res) => {
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return res.status(400).json({ success: false, error: "Geçerli bir e-posta adresi girin." });
      const rows = readJson(newsletterFile, []);
      const existing = rows.find((x: any) => x.email === email);
      if (existing) return res.json({ success: true, subscriber: existing, alreadySubscribed: true, welcomeEmailSent: false });
      const subscriber = { id: crypto.randomUUID(), email, source: String(req.body?.source || "Web Form"), createdAt: new Date().toISOString() };
      rows.unshift(subscriber); writeJson(newsletterFile, rows);
      return res.json({ success: true, subscriber, welcomeEmailSent: false });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "E-bülten kaydı sunucuya yazılamadı." }); }
  });
  router.get("/api/newsletter/subscribers", (_req, res) => {
    try { return res.json({ success: true, subscribers: readJson(newsletterFile, []) }); }
    catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Abone listesi okunamadı." }); }
  });
  router.delete("/api/newsletter/subscribers/:id", (req, res) => {
    try {
      const rows = readJson(newsletterFile, []);
      const next = rows.filter((x: any) => x.id !== req.params.id);
      writeJson(newsletterFile, next);
      return res.json({ success: true, deleted: rows.length - next.length });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Abone silinemedi." }); }
  });

  router.get("/api/settings/diagnostics", (_req, res) => {
    try { const settings = loadSettings(); return res.json({ success: true, source: "local-server", storage: "local-server", updatedAt: settings?._updatedAt || null, githubConnected: false, vercelConnected: false }); }
    catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Sunucu tanı bilgisi okunamadı." }); }
  });

  // Private catalog group metadata is persisted on the same private server disk.
  router.get("/api/private-catalogs", (_req, res) => {
    try { return res.json({ success: true, groups: readJson(privateCatalogFile, []) }); }
    catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Gizli katalog grupları okunamadı." }); }
  });
  router.post("/api/private-catalogs", (req, res) => {
    try {
      const body = req.body || {};
      const rows = readJson(privateCatalogFile, []);
      const id = String(body.id || crypto.randomUUID());
      const safe = { ...body, id, updatedAt: new Date().toISOString() };
      delete (safe as any).githubRepo; delete (safe as any).githubPath;
      const index = rows.findIndex((x: any) => x.id === id);
      if (index >= 0) rows[index] = { ...rows[index], ...safe }; else rows.unshift(safe);
      writeJson(privateCatalogFile, rows);
      return res.json({ success: true, group: safe, groups: rows });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Gizli katalog grubu sunucuya kaydedilemedi." }); }
  });
  router.delete("/api/private-catalogs/:id", (req, res) => {
    try {
      const rows = readJson(privateCatalogFile, []);
      const next = rows.filter((x: any) => x.id !== req.params.id);
      writeJson(privateCatalogFile, next);
      return res.json({ success: true, groups: next });
    } catch (error: any) { return res.status(500).json({ success: false, error: error.message || "Gizli katalog grubu silinemedi." }); }
  });

  router.get("/api/health/local-storage", (_req, res) => res.json({ success: true, storage: "local-server", root }));
  return router;
}
