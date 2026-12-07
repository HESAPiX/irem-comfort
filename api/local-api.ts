import { Router, type Request, type Response, raw } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import nodemailer from 'nodemailer';
import { DATA_DIRS, dataPath, db, assertPdf, assertSafeFilename } from './local-store';
import { isAdminRequest, signAdminToken, updateAdminPassword, verifyAdminPassword } from './local-auth';
import { getSettings, publicSettings, saveSettings } from './local-settings';
import appointmentsRouter from './appointments';
import privateCatalogsRouter from './private-catalogs';

const router = Router();
const MAX_IMAGE = 20 * 1024 * 1024;
const MAX_PDF = 100 * 1024 * 1024;
const IMAGE_FOLDERS = new Set(['hero','home','about','craftsmanship','gallery','products','logo','site_images','newsletter','catalogs']);
const IMAGE_MIME = new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif','image/tiff']);
const ID_RE = /^[a-f0-9-]{36}$/i;
const asInt = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const clean = (value: unknown, max = 180) => String(value ?? '').trim().slice(0, max);
const admin = (req: Request, res: Response) => {
  if (isAdminRequest(req)) return true;
  res.status(401).json({ success:false, error:'Yönetici oturumu gerekli.' });
  return false;
};
const safeError = (res: Response, error: unknown, message: string) => {
  console.error(message);
  return res.status(500).json({ success:false, error:message });
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!));

router.use('/api/appointments', appointmentsRouter);
router.use('/api/private-catalogs', privateCatalogsRouter);

router.get('/api/health', (_req, res) => res.json({ status:'ok', service:'irem-comfort-backend', storage:'sqlite-local' }));

router.post('/api/auth/login', async (req, res) => {
  try {
    const username = clean(req.body?.username, 64).toLowerCase();
    const password = String(req.body?.password || '');
    if (!['admin','iremcomfort'].includes(username) || !await verifyAdminPassword(password)) {
      return res.status(401).json({ success:false, error:'Kullanıcı adı veya şifre hatalı.' });
    }
    const token = signAdminToken(username);
    return res.json({ success:true, token, username, expiresInMs:24*60*60*1000 });
  } catch (error) { return safeError(res, error, 'Giriş yapılamadı.'); }
});
router.post('/api/auth/verify', (req, res) => res.json(isAdminRequest(req) ? { authenticated:true } : { authenticated:false }));
router.post('/api/auth/logout', (_req, res) => res.json({ success:true }));
router.post('/api/auth/change-password', async (req, res) => {
  if (!admin(req, res)) return;
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const next = String(req.body?.newPassword || '');
    if (!await verifyAdminPassword(currentPassword)) return res.status(401).json({ success:false, error:'Mevcut parola hatalı.' });
    await updateAdminPassword(next);
    return res.json({ success:true, message:'Yönetici parolası güncellendi.' });
  } catch (error) { return res.status(400).json({ success:false, error:error instanceof Error ? error.message : 'Parola güncellenemedi.' }); }
});

router.get('/api/settings', (_req, res) => {
  try { const settings = getSettings(); return res.json({ success:true, settings:publicSettings(settings), _updatedAt:settings?._updatedAt || 0 }); }
  catch (error) { return safeError(res, error, 'Ayarlar yüklenemedi.'); }
});
router.get('/api/settings/diagnostics', (_req, res) => res.json({ success:true, diagnostics:{ source:'SQLite', status:'SYNCHRONIZED', dataRoot:DATA_DIRS.db, storage:'local-disk' } }));
async function writeSettings(req: Request, res: Response) {
  if (!admin(req, res)) return;
  try {
    const body = req.body || {};
    const incoming = body.data ?? body.settings;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return res.status(400).json({ success:false, error:'Geçersiz ayar verisi.' });
    const current = getSettings();
    let next: any;
    if (body.section && !['ALL','all'].includes(String(body.section))) {
      next = { ...current, [String(body.section)]: incoming, _updatedAt:Math.max(Date.now(), asInt(body._updatedAt)) };
    } else {
      next = { ...current, ...incoming, _updatedAt:Math.max(Date.now(), asInt(body._updatedAt)) };
    }
    delete next.system;
    const saved = saveSettings(next);
    return res.json({ success:true, publishSuccess:true, message:'Ayarlar SQLite veritabanına kaydedildi.', settings:publicSettings(saved), _updatedAt:saved._updatedAt,
      changed:true, diagnostics:{ source:'SQLite', status:'SYNCHRONIZED', storage:'local-disk' } });
  } catch (error) { return safeError(res, error, 'Ayarlar kaydedilemedi.'); }
}
router.post('/api/settings', writeSettings);
// Kept temporarily for old clients; it writes SQLite only and never publishes code or triggers a deploy.
router.post('/api/publish-settings', writeSettings);

router.post('/api/newsletter/subscribe', async (req, res) => {
  const email = clean(req.body?.email, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success:false, error:'Geçerli bir e-posta adresi girin.' });
  const id = randomUUID(), subscribedAt = new Date().toISOString();
  try {
    const result = db.prepare(`INSERT INTO newsletter_subscribers(id,email,subscribed_at,status) VALUES(?,?,?,'active') ON CONFLICT(email) DO NOTHING`).run(id,email,subscribedAt);
    if (result.changes && process.env.SMTP_PASS && process.env.SMTP_USER) {
      const settings = getSettings(), config = settings.emailConfig || {};
      const transporter = nodemailer.createTransport({ host:process.env.SMTP_HOST || 'smtp.gmail.com', port:Number(process.env.SMTP_PORT || 465),
        secure:process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true, auth:{ user:process.env.SMTP_USER, pass:process.env.SMTP_PASS } });
      await transporter.sendMail({ from:`"${config.senderName || 'İrem Comfort'}" <${process.env.SMTP_USER}>`, to:email,
        subject:'İrem Comfort — E-Bültenimize Hoş Geldiniz!', html:`<p>Merhaba,</p><p>İrem Comfort e-bültenine kaydınız alındı.</p><p>${escapeHtml(String(settings.newsletterTitle || 'Yeni koleksiyonlarımızdan haberdar olun.'))}</p>` });
    }
    return res.status(201).json({ success:true, message:'E-posta adresiniz kaydedildi.' });
  } catch (error) { return safeError(res, error, 'Abonelik kaydedilemedi.'); }
});
router.get('/api/newsletter/subscribers', (req, res) => {
  if (!admin(req, res)) return;
  const subscribers = db.prepare(`SELECT id,email,subscribed_at AS subscribedAt,status FROM newsletter_subscribers ORDER BY subscribed_at DESC`).all();
  return res.json({ success:true, subscribers });
});
router.delete('/api/newsletter/subscribers/:id', (req, res) => {
  if (!admin(req, res)) return;
  const result = db.prepare('DELETE FROM newsletter_subscribers WHERE id=?').run(clean(req.params.id, 64));
  return res.status(result.changes ? 200 : 404).json({ success:result.changes > 0 });
});
router.post('/api/newsletter/send-bulk', async (req, res) => {
  if (!admin(req, res)) return;
  const pass = process.env.SMTP_PASS || '', user = process.env.SMTP_USER || '';
  if (!pass || !user) return res.status(503).json({ success:false, error:'Toplu e-posta için SMTP ortam değişkenleri ayarlanmalı.' });
  const settings = getSettings(), subscribers = db.prepare("SELECT email FROM newsletter_subscribers WHERE status='active'").all() as {email:string}[];
  const recipients = req.body?.testEmail ? [clean(req.body.testEmail,254)] : Array.isArray(req.body?.targetEmails) ? req.body.targetEmails.map((x:unknown)=>clean(x,254)).filter((x:string)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) : subscribers.map(x=>x.email);
  const subject = clean(req.body?.subject || settings.newsletterSubject, 240);
  const htmlInput = req.body?.html ?? req.body?.htmlBody;
  const html = typeof htmlInput === 'string' ? htmlInput.slice(0, 500_000) : `<h2>${escapeHtml(String(settings.newsletterTitle || 'İrem Comfort'))}</h2><p>${escapeHtml(String(settings.newsletterBody || ''))}</p>`;
  const transporter = nodemailer.createTransport({ host:process.env.SMTP_HOST || 'smtp.gmail.com', port:Number(process.env.SMTP_PORT || 465), secure:process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true, auth:{user,pass} });
  let sentCount = 0, failedCount = 0;
  for (const email of recipients) { try { await transporter.sendMail({ from:`"${settings.emailConfig?.senderName || 'İrem Comfort'}" <${user}>`, to:email, subject, html }); sentCount++; } catch { failedCount++; } }
  return res.json({ success:true, sentCount, failedCount, isSimulation:false });
});

router.post('/api/contact', async (req, res) => {
  const b = req.body || {}, fullName = clean(b.fullName,100), phone = clean(b.phone,40);
  if (fullName.length < 2 || phone.length < 7) return res.status(400).json({ success:false, error:'Ad soyad ve telefon zorunludur.' });
  const lead = { id:`LEAD-${randomUUID()}`, fullName, email:clean(b.email,254), phone, inquiryType:clean(b.inquiryType || 'Genel İletişim',100), message:clean(b.message,4000), createdAt:new Date().toISOString(), status:'new', adminNotified:false, customerEmailed:false };
  try {
    db.prepare('INSERT INTO contact_leads(id,payload,created_at,status) VALUES(?,?,?,?)').run(lead.id,JSON.stringify(lead),lead.createdAt,lead.status);
    const user = process.env.SMTP_USER || '', pass = process.env.SMTP_PASS || '';
    if (user && pass) {
      const transporter = nodemailer.createTransport({ host:process.env.SMTP_HOST || 'smtp.gmail.com', port:Number(process.env.SMTP_PORT || 465), secure:process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true, auth:{user,pass} });
      const html = `<p><b>${escapeHtml(fullName)}</b> — ${escapeHtml(phone)}</p><p>${escapeHtml(lead.email)}</p><p>${escapeHtml(lead.inquiryType)}</p><p>${escapeHtml(lead.message)}</p>`;
      await transporter.sendMail({ from:`"İrem Comfort" <${user}>`, to:process.env.CONTACT_ADMIN_EMAILS || 'info@iremcomfort.com', subject:'Yeni İletişim Talebi', html });
    }
    return res.status(201).json({ success:true, message:'Mesajınız alındı.' });
  } catch (error) { return safeError(res, error, 'Mesajınız kaydedilemedi.'); }
});
router.get('/api/contact/leads', (req,res) => {
  if (!admin(req,res)) return;
  const leads = db.prepare('SELECT payload FROM contact_leads ORDER BY created_at DESC').all() as {payload:string}[];
  return res.json({ success:true, leads:leads.map(x=>JSON.parse(x.payload)) });
});

// CRM overrides and visitor CRM records are persisted on this Ubuntu server.
router.get('/api/crm/customers', (req,res) => {
  if (!admin(req,res)) return;
  const rows = db.prepare('SELECT id,payload FROM crm_customer_overrides').all() as {id:string;payload:string}[];
  const customers:Record<string,any> = {};
  for (const row of rows) customers[row.id] = JSON.parse(row.payload);
  return res.json({ success:true, customers });
});
router.put('/api/crm/customers', (req,res) => {
  if (!admin(req,res)) return;
  const customer = req.body?.customer;
  const id = clean(customer?.id,120);
  if (!id || !customer || typeof customer !== 'object' || Array.isArray(customer)) return res.status(400).json({success:false,error:'Geçersiz CRM kaydı.'});
  const payload = JSON.stringify(customer);
  if (Buffer.byteLength(payload) > 256*1024) return res.status(413).json({success:false,error:'CRM kaydı çok büyük.'});
  db.prepare(`INSERT INTO crm_customer_overrides(id,payload,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`).run(id,payload,new Date().toISOString());
  return res.json({success:true,id});
});
router.get('/api/crm/visitor/:visitorId/:sessionId', (req,res) => {
  const visitorId = clean(req.params.visitorId,120), sessionId = clean(req.params.sessionId,120);
  const row = db.prepare('SELECT payload FROM visitor_crm_records WHERE visitor_id=? AND session_id=?').get(visitorId,sessionId) as {payload:string}|undefined;
  return res.json({success:true,record:row ? JSON.parse(row.payload) : null});
});
router.post('/api/crm/visitor', (req,res) => {
  const record = req.body?.record;
  const visitorId = clean(record?.visitorId,120), sessionId = clean(record?.sessionId,120);
  if (!record || typeof record !== 'object' || !visitorId || !sessionId || record.privacyConsentGiven !== true) return res.status(400).json({success:false,error:'Geçerli gizlilik onaylı ziyaretçi kaydı gerekli.'});
  const payload = JSON.stringify(record);
  if (Buffer.byteLength(payload) > 256*1024) return res.status(413).json({success:false,error:'Ziyaretçi kaydı çok büyük.'});
  const updatedAt = new Date().toISOString();
  db.prepare(`INSERT INTO visitor_crm_records(visitor_id,session_id,payload,updated_at) VALUES(?,?,?,?) ON CONFLICT(visitor_id) DO UPDATE SET session_id=excluded.session_id,payload=excluded.payload,updated_at=excluded.updated_at`).run(visitorId,sessionId,payload,updatedAt);
  return res.json({success:true,updatedAt});
});
router.get('/api/crm/visitors', (req,res) => {
  if (!admin(req,res)) return;
  const rows = db.prepare('SELECT payload FROM visitor_crm_records ORDER BY updated_at DESC LIMIT 500').all() as {payload:string}[];
  return res.json({success:true,records:rows.map(row=>JSON.parse(row.payload))});
});

const APP_STATE_KEYS = new Set(['learning-config','learning-candidates','failed-ai-logs']);
router.get('/api/app-state/:key', (req,res) => {
  if (!admin(req,res)) return;
  const key = clean(req.params.key,64);
  if (!APP_STATE_KEYS.has(key)) return res.status(404).json({success:false,error:'Kayıt bulunamadı.'});
  const row = db.prepare('SELECT payload,updated_at FROM app_state WHERE key=?').get(key) as {payload:string;updated_at:number}|undefined;
  return res.json({success:true,value:row ? JSON.parse(row.payload) : null,updatedAt:row?.updated_at || 0});
});
router.put('/api/app-state/:key', (req,res) => {
  if (!admin(req,res)) return;
  const key = clean(req.params.key,64);
  if (!APP_STATE_KEYS.has(key)) return res.status(404).json({success:false,error:'Kayıt bulunamadı.'});
  const payload = JSON.stringify(req.body?.value);
  if (payload === undefined || Buffer.byteLength(payload) > 4*1024*1024) return res.status(413).json({success:false,error:'Kayıt boyutu geçersiz.'});
  const updatedAt = Date.now();
  db.prepare(`INSERT INTO app_state(key,payload,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`).run(key,payload,updatedAt);
  return res.json({success:true,updatedAt});
});
router.post('/api/conversations/bulk', (req,res) => {
  const sessions = req.body?.sessions;
  if (!Array.isArray(sessions) || sessions.length > 500) return res.status(400).json({success:false,error:'Geçersiz sohbet paketi.'});
  const now = new Date().toISOString();
  const save = db.prepare(`INSERT INTO conversation_sessions(id,session_id,payload,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET session_id=excluded.session_id,payload=excluded.payload,updated_at=excluded.updated_at`);
  const transaction = db.transaction(() => {
    for (const session of sessions) {
      const id = clean(session?.id,120), sessionId = clean(session?.sessionId,120);
      if (!id || !sessionId || !Array.isArray(session?.messages)) continue;
      const payload = JSON.stringify(session);
      if (Buffer.byteLength(payload) > 512*1024) continue;
      save.run(id,sessionId,payload,now);
    }
  });
  transaction();
  return res.json({success:true,saved:sessions.length});
});
router.get('/api/conversations', (req,res) => {
  if (!admin(req,res)) return;
  const rows = db.prepare('SELECT payload FROM conversation_sessions ORDER BY updated_at DESC LIMIT 500').all() as {payload:string}[];
  return res.json({success:true,sessions:rows.map(row=>JSON.parse(row.payload))});
});

function parseIncomingImage(req: Request): { buffer:Buffer; filename:string; folder:string } {
  let input: Buffer;
  let filename = clean(req.headers['x-filename'], 180);
  let folder = clean(req.headers['x-image-folder'], 48).toLowerCase();
  if (Buffer.isBuffer(req.body)) input = req.body;
  else {
    const body = req.body || {}, value = String(body.image || body.data || '');
    const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
    if (!match) throw new Error('Geçerli görsel verisi gerekli.');
    if (!IMAGE_MIME.has(match[1].toLowerCase())) throw new Error('Desteklenmeyen görsel türü.');
    input = Buffer.from(match[2], 'base64');
    filename = clean(body.filename,180); folder = clean(body.folder,48).toLowerCase();
  }
  if (!input.length || input.length > MAX_IMAGE) throw new Error('Görsel en fazla 20 MB olabilir.');
  if (!IMAGE_FOLDERS.has(folder)) folder = 'gallery';
  return { buffer:input, filename:assertSafeFilename(filename,'image'), folder };
}
async function storeImage(buffer: Buffer, filename: string, folder: string): Promise<{ url:string; file:any }> {
  const image = sharp(buffer, { limitInputPixels:40_000_000, failOn:'error' });
  const metadata = await image.metadata();
  const actualMime = metadata.format === 'jpeg' ? 'image/jpeg' : metadata.format ? `image/${metadata.format}` : '';
  if (!IMAGE_MIME.has(actualMime)) throw new Error('Dosya içeriği desteklenen bir görsel değil.');
  const optimized = await sharp(buffer, { limitInputPixels:40_000_000 }).rotate().webp({ quality:82, effort:4 }).toBuffer();
  const id = randomUUID(), savedName = `${id}.webp`, directory = dataPath('uploads', folder), absolute = path.join(directory,savedName);
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  if (process.platform !== 'win32') fs.chmodSync(directory,0o700);
  fs.writeFileSync(absolute,optimized,{flag:'wx',mode:0o600});
  const relativePath = `${folder}/${savedName}`, now = Date.now();
  db.prepare('INSERT INTO media_library(id,relative_path,filename,mime_type,size,created_at) VALUES(?,?,?,?,?,?)').run(id,relativePath,filename,'image/webp',optimized.length,now);
  return { url:`/uploads/${relativePath}`, file:{id,name:filename,filename,path:`/uploads/${relativePath}`,relativePath:`/uploads/${relativePath}`,url:`/uploads/${relativePath}`,folder,size:optimized.length,mimeType:'image/webp',updatedAt:new Date(now).toISOString()} };
}
const imageRaw = raw({ type:'image/*', limit:MAX_IMAGE });
router.post(['/api/upload-image','/api/media/upload'], imageRaw, async (req,res) => {
  if (!admin(req,res)) return;
  try {
    const {buffer,filename,folder} = parseIncomingImage(req);
    const result = await storeImage(buffer,filename,folder);
    return res.status(201).json({success:true,url:result.url,file:result.file,message:'Görsel yerel sunucuya kaydedildi.'});
  } catch(error) { return res.status(400).json({success:false,error:error instanceof Error ? error.message : 'Görsel yüklenemedi.'}); }
});

router.get('/api/media', (req,res) => {
  if (!admin(req,res)) return;
  const rows = db.prepare('SELECT * FROM media_library ORDER BY created_at DESC').all() as any[];
  const files = rows.filter(row=>fs.existsSync(dataPath('uploads',row.relative_path))).map(row=>({id:row.id,name:row.filename,filename:row.filename,path:`/uploads/${row.relative_path}`,relativePath:`/uploads/${row.relative_path}`,url:`/uploads/${row.relative_path}`,folder:row.relative_path.split(/[\\/]/)[0],size:row.size,mimeType:row.mime_type,updatedAt:new Date(row.created_at).toISOString()}));
  const folders = [...new Set(['all',...files.map(f=>f.folder)])];
  return res.json({success:true,files,folders,source:'local'});
});
router.post('/api/media/delete', (req,res) => {
  if (!admin(req,res)) return;
  const row = req.body?.id ? db.prepare('SELECT * FROM media_library WHERE id=?').get(clean(req.body.id,64)) as any : undefined;
  const candidate = row?.relative_path || String(req.body?.path || '').replace(/^\/uploads\//,'');
  try {
    const absolute = dataPath('uploads', candidate);
    const resolvedRoot = path.resolve(DATA_DIRS.uploads), resolved = path.resolve(absolute);
    if (resolved === resolvedRoot || !resolved.startsWith(resolvedRoot + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return res.status(404).json({success:false,error:'Dosya bulunamadı.'});
    const url = `/uploads/${candidate.replace(/\\/g,'/')}`;
    const settingsText = JSON.stringify(getSettings());
    if (settingsText.includes(url)) return res.status(409).json({success:false,error:'Bu görsel mevcut site içeriğinde kullanılıyor; önce içeriği güncelleyin.'});
    fs.unlinkSync(resolved);
    if (row) db.prepare('DELETE FROM media_library WHERE id=?').run(row.id);
    return res.json({success:true,message:'Dosya silindi.'});
  } catch { return res.status(400).json({success:false,error:'Dosya yolu geçersiz.'}); }
});
router.post('/api/media/rename', (req,res) => {
  if (!admin(req,res)) return;
  const old = clean(req.body?.oldPath,300).replace(/^\/uploads\//,''), newName = assertSafeFilename(clean(req.body?.newName,180),'file');
  try {
    const row = db.prepare('SELECT * FROM media_library WHERE relative_path=?').get(old) as any;
    if (!row) return res.status(404).json({success:false,error:'Dosya bulunamadı.'});
    const folder = old.split(/[\\/]/)[0], newPath = `${folder}/${newName}`;
    const from = dataPath('uploads',old), to = dataPath('uploads',newPath);
    if (!fs.existsSync(from) || fs.existsSync(to)) return res.status(409).json({success:false,error:'Dosya adı kullanılıyor veya kaynak dosya bulunamadı.'});
    fs.renameSync(from,to);
    db.prepare('UPDATE media_library SET relative_path=?,filename=? WHERE id=?').run(newPath,newName,row.id);
    return res.json({success:true,newPath:`/uploads/${newPath}`});
  } catch { return res.status(400).json({success:false,error:'Dosya yeniden adlandırılamadı.'}); }
});
router.post('/api/media/folder', (req,res) => {
  if (!admin(req,res)) return;
  const name = clean(req.body?.folderName,48).toLowerCase().replace(/[^a-z0-9_-]/g,'');
  if (!name || name === '.' || name === '..') return res.status(400).json({success:false,error:'Klasör adı geçersiz.'});
  try { fs.mkdirSync(dataPath('uploads',name),{recursive:true,mode:0o700}); return res.json({success:true,folder:name}); }
  catch { return res.status(400).json({success:false,error:'Klasör oluşturulamadı.'}); }
});
function isPublicAddress(address:string):boolean {
  if (isIP(address) === 4) {
    const n = address.split('.').map(Number), a=n[0], b=n[1];
    return !(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19)));
  }
  const v=address.toLowerCase();
  if (isIP(v) !== 6 || v==='::' || v==='::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')) return false;
  if (v.startsWith('::ffff:')) return isPublicAddress(v.slice(7));
  return true;
}
router.post('/api/fetch-external-image', async (req,res) => {
  if (!admin(req,res)) return;
  try {
    const url = new URL(String(req.body?.url || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return res.status(400).json({success:false,error:'Yalnızca herkese açık HTTPS görsel adresleri kullanılabilir.'});
    const addresses = await lookup(url.hostname,{all:true,verbatim:true});
    if (!addresses.length || addresses.some(a=>!isPublicAddress(a.address))) return res.status(400).json({success:false,error:'Bu sunucu adresine erişilemiyor.'});
    const pinnedAddress = addresses[0].address;
    const downloaded = await new Promise<{buffer:Buffer;mime:string}>((resolve,reject) => {
      const chunks:Buffer[]=[]; let total=0;
      const request = https.request(url,{method:'GET',servername:url.hostname,headers:{Accept:'image/avif,image/webp,image/png,image/jpeg,image/gif'},timeout:10000,
        lookup:(_hostname,_options,callback)=>(callback as any)(null,pinnedAddress,isIP(pinnedAddress))},response => {
        const mime = String(response.headers['content-type'] || '').split(';')[0].toLowerCase();
        if ((response.statusCode || 500) < 200 || (response.statusCode || 500) >= 300 || !IMAGE_MIME.has(mime)) { response.destroy(); reject(new Error('invalid remote response')); return; }
        response.on('data',(chunk:Buffer)=>{total+=chunk.length;if(total>MAX_IMAGE){request.destroy(new Error('image too large'));return;}chunks.push(Buffer.from(chunk));});
        response.on('end',()=>resolve({buffer:Buffer.concat(chunks),mime}));
        response.on('error',reject);
      });
      request.on('timeout',()=>request.destroy(new Error('request timeout')));
      request.on('error',reject);
      request.end();
    });
    const {buffer,mime} = downloaded;
    if (!buffer.length || buffer.length > MAX_IMAGE) return res.status(413).json({success:false,error:'Görsel en fazla 20 MB olabilir.'});
    const folder = clean(req.body?.folder,48).toLowerCase();
    const filename = assertSafeFilename(path.basename(url.pathname) || 'imported-image','imported-image');
    const result = await storeImage(buffer,filename,folder);
    return res.status(201).json({success:true,url:result.url,file:result.file});
  } catch { return res.status(400).json({success:false,error:'Uzak görsel indirilemedi veya güvenli değil.'}); }
});

router.get('/uploads/*', (req,res) => {
  try {
    const relative = decodeURIComponent(req.path.replace(/^\/uploads\//,''));
    const file = dataPath('uploads',relative), root = path.resolve(DATA_DIRS.uploads);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.sendStatus(404);
    const realRoot = fs.realpathSync(root), realFile = fs.realpathSync(file);
    if (!realFile.startsWith(realRoot + path.sep)) return res.sendStatus(404);
    const ext = path.extname(file).toLowerCase(), mime = ext === '.webp' ? 'image/webp' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.svg' ? 'image/svg+xml' : 'application/octet-stream';
    res.set({ 'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=86400' });
    return res.sendFile(realFile);
  } catch { return res.sendStatus(404); }
});
router.get('/katalog-assets/*', (req,res) => {
  try {
    const relative = decodeURIComponent(req.path.replace(/^\/katalog-assets\//,''));
    const file = dataPath('katalogAssets',relative), root = path.resolve(DATA_DIRS.katalogAssets);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.sendStatus(404);
    const realRoot = fs.realpathSync(root), realFile = fs.realpathSync(file);
    if (!realFile.startsWith(realRoot + path.sep)) return res.sendStatus(404);
    const mime = path.extname(file).toLowerCase() === '.webp' ? 'image/webp' : path.extname(file).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
    res.set({'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=86400'});
    return res.sendFile(realFile);
  } catch { return res.sendStatus(404); }
});

function pdfItem(row:any) { return { id:row.id,name:row.name,filename:row.filename,path:row.relative_path,rawUrl:`/api/pdf-library/${row.id}/file`,size:row.size,createdAt:row.created_at,updatedAt:row.created_at }; }
router.get('/api/pdf-library/admin/list', (req,res) => {
  if (!admin(req,res)) return;
  const rows = db.prepare('SELECT * FROM pdf_library ORDER BY created_at DESC').all() as any[];
  return res.json({success:true,files:rows.filter(x=>fs.existsSync(dataPath('pdfLibrary',x.relative_path))).map(pdfItem)});
});
router.post('/api/pdf-library/upload', raw({type:'application/pdf',limit:MAX_PDF}), (req,res) => {
  if (!admin(req,res)) return;
  try {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0); assertPdf(buffer);
    if (buffer.length > MAX_PDF) return res.status(413).json({success:false,error:'PDF en fazla 100 MB olabilir.'});
    const id = randomUUID(), filename = assertSafeFilename(decodeURIComponent(String(req.headers['x-filename'] || 'document.pdf')),'document.pdf');
    if (!filename.toLowerCase().endsWith('.pdf')) return res.status(400).json({success:false,error:'Yalnızca PDF dosyaları yüklenebilir.'});
    const relative = `${id}.pdf`, absolute = dataPath('pdfLibrary',relative), now = Date.now();
    fs.writeFileSync(absolute,buffer,{flag:'wx',mode:0o600});
    db.prepare('INSERT INTO pdf_library(id,name,filename,relative_path,size,mime_type,created_at) VALUES(?,?,?,?,?,?,?)').run(id,filename.replace(/\.pdf$/i,''),filename,relative,buffer.length,'application/pdf',now);
    const row = db.prepare('SELECT * FROM pdf_library WHERE id=?').get(id) as any;
    return res.status(201).json({success:true,file:pdfItem(row)});
  } catch(error) { return res.status(400).json({success:false,error:error instanceof Error ? error.message : 'PDF yüklenemedi.'}); }
});
router.get('/api/pdf-library/:id/file', (req,res) => {
  if (!admin(req,res)) return;
  const row = db.prepare('SELECT * FROM pdf_library WHERE id=?').get(clean(req.params.id,64)) as any;
  if (!row || !ID_RE.test(row.id)) return res.sendStatus(404);
  const absolute = dataPath('pdfLibrary',row.relative_path);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return res.sendStatus(404);
  res.set({'Content-Type':'application/pdf','Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(row.filename)}`,'X-Content-Type-Options':'nosniff'});
  return res.sendFile(absolute);
});
router.post('/api/pdf-library/delete', (req,res) => {
  if (!admin(req,res)) return;
  const id = clean(req.body?.id,64), row = db.prepare('SELECT * FROM pdf_library WHERE id=?').get(id) as any;
  if (!row) return res.status(404).json({success:false,error:'PDF bulunamadı.'});
  const references = db.prepare("SELECT count(*) AS n FROM catalog_metadata WHERE json_extract(payload,'$.pdfLibraryId')=?").get(id) as {n:number};
  if (references.n) return res.status(409).json({success:false,error:'Bu PDF bir katalogda kullanılıyor; önce katalog bağlantısını kaldırın.'});
  try { db.prepare('DELETE FROM pdf_library WHERE id=?').run(id); fs.rmSync(dataPath('pdfLibrary',row.relative_path),{force:true}); return res.json({success:true}); }
  catch { return res.status(500).json({success:false,error:'PDF silinemedi.'}); }
});

function catalogRows(publishedOnly = false) {
  const rows = db.prepare(`SELECT payload FROM catalog_metadata ${publishedOnly ? "WHERE json_extract(payload,'$.published')=1" : ''} ORDER BY CAST(json_extract(payload,'$.year') AS INTEGER) DESC, created_at DESC`).all() as {payload:string}[];
  return rows.map(x=>JSON.parse(x.payload));
}
router.get('/api/catalogs', (_req,res) => res.json({success:true,catalogs:catalogRows(true)}));
router.get('/api/catalogs/admin/list', (req,res) => { if (!admin(req,res)) return; return res.json({success:true,catalogs:catalogRows(false)}); });
router.get('/api/catalogs/admin/:id', (req,res) => {
  if (!admin(req,res)) return;
  const row = db.prepare('SELECT payload FROM catalog_metadata WHERE id=?').get(clean(req.params.id,100)) as {payload:string}|undefined;
  return row ? res.json({success:true,catalog:JSON.parse(row.payload)}) : res.sendStatus(404);
});
router.get('/api/catalogs/:id/pdf', (req,res) => {
  const row = db.prepare('SELECT payload FROM catalog_metadata WHERE id=?').get(clean(req.params.id,100)) as {payload:string}|undefined;
  if (!row) return res.sendStatus(404);
  const catalog = JSON.parse(row.payload);
  if (!catalog.published && !isAdminRequest(req)) return res.sendStatus(404);
  if (catalog.pdfLibraryId) {
    const library = db.prepare('SELECT * FROM pdf_library WHERE id=?').get(clean(catalog.pdfLibraryId,64)) as any;
    if (!library) return res.sendStatus(404);
    const absolute = dataPath('pdfLibrary',library.relative_path);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return res.sendStatus(404);
    res.set({'Content-Type':'application/pdf','Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(library.filename)}`,'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'});
    return res.sendFile(absolute);
  }
  const relative = String(catalog.pdfUrl || '').replace(/^\/katalog-assets\//,'');
  if (!relative) return res.sendStatus(404);
  try {
    const absolute = dataPath('katalogAssets',relative), root = path.resolve(DATA_DIRS.katalogAssets);
    if (!absolute.startsWith(root + path.sep) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return res.sendStatus(404);
    assertPdf(fs.readFileSync(absolute));
    res.set({'Content-Type':'application/pdf','Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(path.basename(absolute))}`,'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'});
    return res.sendFile(absolute);
  } catch { return res.sendStatus(404); }
});
router.get('/api/catalogs/:id', (req,res) => {
  const row = db.prepare('SELECT payload FROM catalog_metadata WHERE id=?').get(clean(req.params.id,100)) as {payload:string}|undefined;
  if (!row) return res.sendStatus(404);
  const catalog = JSON.parse(row.payload);
  if (!catalog.published && !isAdminRequest(req)) return res.sendStatus(404);
  return res.json({success:true,catalog});
});
router.post('/api/catalogs/upload', raw({type:['application/pdf','image/*'],limit:MAX_PDF}), async (req,res) => {
  if (!admin(req,res)) return;
  const id = clean(req.headers['x-catalog-id'],100), buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return res.status(400).json({success:false,error:'Katalog kimliği geçersiz.'});
  const filename = assertSafeFilename(decodeURIComponent(String(req.headers['x-filename'] || 'asset.bin')),'asset.bin');
  const directory = dataPath('katalogAssets',id); fs.mkdirSync(directory,{recursive:true,mode:0o700});
  try {
    if (filename.toLowerCase().endsWith('.pdf')) assertPdf(buffer);
    else {
      const metadata = await sharp(buffer,{limitInputPixels:40_000_000}).metadata();
      if (!metadata.format || !IMAGE_MIME.has(metadata.format === 'jpeg' ? 'image/jpeg' : `image/${metadata.format}`)) return res.status(400).json({success:false,error:'Görsel içeriği doğrulanamadı.'});
    }
    const storedName = filename.toLowerCase().endsWith('.pdf') ? 'catalog.pdf' : `cover-${randomUUID()}.webp`;
    const content = filename.toLowerCase().endsWith('.pdf') ? buffer : await sharp(buffer).rotate().webp({quality:82}).toBuffer();
    const absolute = dataPath('katalogAssets',id,storedName); fs.writeFileSync(absolute,content,{flag:'wx',mode:0o600});
    const url = `/katalog-assets/${id}/${storedName}`;
    return res.status(201).json({success:true,url,rawUrl:url});
  } catch(error) { return res.status(400).json({success:false,error:error instanceof Error ? error.message : 'Dosya yüklenemedi.'}); }
});
router.post('/api/catalogs/save', (req,res) => {
  if (!admin(req,res)) return;
  const input = req.body?.catalog;
  if (!input || !/^[a-zA-Z0-9_-]{1,100}$/.test(String(input.id || ''))) return res.status(400).json({success:false,error:'Katalog verisi geçersiz.'});
  const payload = {...input}; delete payload.pdf; delete payload.pageImages;
  const now = Date.now();
  db.prepare(`INSERT INTO catalog_metadata(id,payload,created_at,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`).run(String(payload.id),JSON.stringify(payload),asInt(payload.createdAt,now),now);
  return res.json({success:true,catalog:payload});
});
router.post('/api/catalogs/delete', (req,res) => {
  if (!admin(req,res)) return;
  const id = clean(req.body?.id,100), row = db.prepare('SELECT payload FROM catalog_metadata WHERE id=?').get(id) as {payload:string}|undefined;
  if (!row) return res.status(404).json({success:false,error:'Katalog bulunamadı.'});
  db.prepare('DELETE FROM catalog_metadata WHERE id=?').run(id);
  fs.rmSync(dataPath('katalogAssets',id),{recursive:true,force:true});
  return res.json({success:true});
});

router.post('/api/translate', (_req,res) => res.status(503).json({success:false,error:'Çeviri servisi yapılandırılmamış.'}));

router.get('/api/email/config', (req,res) => {
  if (!admin(req,res)) return;
  const settings = getSettings(), email = settings.emailConfig || {};
  return res.json({success:true,config:{...email,smtpHost:process.env.SMTP_HOST || email.smtpHost || 'smtp.gmail.com',smtpPort:Number(process.env.SMTP_PORT || email.smtpPort || 465),smtpUser:process.env.SMTP_USER || email.smtpUser || '',smtpPass:'',smtpPassConfigured:Boolean(process.env.SMTP_PASS),smtpSecure:process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : Boolean(email.smtpSecure)}});
});
router.post('/api/email/config', (req,res) => {
  if (!admin(req,res)) return;
  const input = req.body?.config || req.body || {}, current = getSettings();
  const emailConfig = {...(current.emailConfig || {}),senderName:clean(input.senderName,120),smtpHost:process.env.SMTP_HOST || clean(input.smtpHost,200),smtpPort:Number(process.env.SMTP_PORT || input.smtpPort || 465),smtpUser:process.env.SMTP_USER || clean(input.smtpUser,254),smtpSecure:process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : Boolean(input.smtpSecure)};
  const saved = saveSettings({...current,emailConfig});
  return res.json({success:true,config:publicSettings(saved).emailConfig});
});
router.post('/api/email/test', async (req,res) => {
  if (!admin(req,res)) return;
  const user = process.env.SMTP_USER || '', pass = process.env.SMTP_PASS || '';
  if (!user || !pass) return res.status(503).json({success:false,error:'SMTP_USER ve SMTP_PASS sunucu ortamında ayarlanmalı.'});
  const recipient = clean(req.body?.to || req.body?.email || req.body?.testEmail,254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return res.status(400).json({success:false,error:'Geçerli bir alıcı e-posta adresi gerekli.'});
  try {
    const transporter = nodemailer.createTransport({host:process.env.SMTP_HOST || 'smtp.gmail.com',port:Number(process.env.SMTP_PORT || 465),secure:process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true,auth:{user,pass}});
    await transporter.sendMail({from:`"İrem Comfort" <${user}>`,to:recipient,subject:'İrem Comfort SMTP bağlantı testi',text:'SMTP ayarları başarıyla çalışıyor.'});
    return res.json({success:true,message:'Test e-postası gönderildi.'});
  } catch { return res.status(502).json({success:false,error:'SMTP test e-postası gönderilemedi.'}); }
});

export default router;
