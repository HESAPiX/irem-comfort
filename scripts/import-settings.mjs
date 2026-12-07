import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import Database from 'better-sqlite3';

const source = process.argv[2];
const assetsSourceRoot = path.resolve(process.argv[3] || 'public');
if (!source) throw new Error('Kullanım: node scripts/import-settings.mjs <yedek-site_settings.json>');
const root = path.resolve(process.env.IREM_DATA_DIR || (process.env.NODE_ENV === 'production' ? '/var/lib/irem-comfort' : '.irem-data'));
const dbPath = path.join(root,'db','irem-comfort.sqlite');
fs.mkdirSync(path.dirname(dbPath),{recursive:true,mode:0o700});
const preflight = new Database(dbPath);
preflight.exec(`CREATE TABLE IF NOT EXISTS site_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL,updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS catalog_metadata(id TEXT PRIMARY KEY,payload TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS pdf_library(id TEXT PRIMARY KEY,name TEXT NOT NULL,filename TEXT NOT NULL,relative_path TEXT NOT NULL UNIQUE,size INTEGER NOT NULL,mime_type TEXT NOT NULL DEFAULT 'application/pdf',created_at INTEGER NOT NULL);`);
if (preflight.prepare('SELECT 1 FROM site_settings WHERE id=1').get()) { preflight.close(); throw new Error('SQLite içinde ayarlar zaten var; üzerine yazılmadı.'); }
const input = JSON.parse(fs.readFileSync(path.resolve(source),'utf8'));
if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Ayar dosyası JSON nesnesi olmalı.');
const copiedAssets = [];
const isPublicAddress = address => {
  if (isIP(address) === 4) {
    const [a,b]=address.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19)));
  }
  const value=address.toLowerCase();
  return isIP(value)===6 && value!=='::' && value!=='::1' && !value.startsWith('fc') && !value.startsWith('fd') && !/^fe[89ab]/.test(value) && !value.startsWith('::ffff:');
};
async function downloadImage(urlText) {
  const url=new URL(urlText);
  if (url.protocol!=='https:'||url.username||url.password) throw new Error('Uzak resim güvenli HTTPS adresi değil.');
  const addresses=await lookup(url.hostname,{all:true,verbatim:true});
  if (!addresses.length||addresses.some(address=>!isPublicAddress(address.address))) throw new Error('Uzak resim sunucu adresine çözümlenmedi.');
  const address=addresses[0].address;
  const remote=await new Promise((resolve,reject)=>{
    const chunks=[];let size=0;
    const request=https.request(url,{method:'GET',servername:url.hostname,headers:{Accept:'image/avif,image/webp,image/png,image/jpeg,image/gif'},timeout:10000,lookup:(_host,_options,callback)=>callback(null,address,isIP(address))},response=>{
      const mime=String(response.headers['content-type']||'').split(';')[0].toLowerCase();
      if (response.statusCode<200||response.statusCode>=300||!/^image\/(avif|webp|png|jpeg|gif|tiff)$/.test(mime)){response.destroy();reject(new Error('Uzak kaynak resim döndürmedi.'));return;}
      response.on('data',chunk=>{size+=chunk.length;if(size>20*1024*1024){request.destroy(new Error('Resim boyut sınırını aştı.'));return;}chunks.push(Buffer.from(chunk));});
      response.on('end',()=>resolve(Buffer.concat(chunks)));
      response.on('error',reject);
    });
    request.on('timeout',()=>request.destroy(new Error('Uzak resim zaman aşımına uğradı.')));request.on('error',reject);request.end();
  });
  const buffer=await sharp(remote,{limitInputPixels:40_000_000,failOn:'error'}).rotate().webp({quality:82,effort:4}).toBuffer();
  const filename=createHash('sha256').update(urlText).digest('hex')+'.webp';
  const target=path.join(root,'uploads','imports',filename);
  fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
  if (!fs.existsSync(target)) fs.writeFileSync(target,buffer,{flag:'wx',mode:0o600});
  copiedAssets.push(`uploads/imports/${filename}`);
  return `/uploads/imports/${filename}`;
}
const rewriteAsset = async (value, required = false, key = '') => {
  if (typeof value !== 'string') return value;
  if (!value.startsWith('https://raw.githubusercontent.com/')) {
    if (/^https:\/\//i.test(value) && /(image|cover|banner|poster|logo|thumbnail|photo|visual)/i.test(key)) return downloadImage(value);
    return value;
  }
  const url = new URL(value), marker = '/public/';
  const index = url.pathname.indexOf(marker);
  if (index < 0) { if (required) throw new Error(`Eski GitHub varlığı yerel yola eşlenemedi: ${url.pathname}`); return value; }
  const relative = decodeURIComponent(url.pathname.slice(index + marker.length));
  const section = relative.startsWith('katalog-assets/') ? 'katalog-assets' : 'uploads';
  const relativeFile = section === 'katalog-assets' ? relative.slice('katalog-assets/'.length) : relative.replace(/^uploads\//,'');
  if (!relativeFile || path.isAbsolute(relativeFile) || relativeFile.split(/[\\/]/).includes('..')) throw new Error(`Eski varlık yolu geçersiz: ${relative}`);
  const sourceFile = path.resolve(assetsSourceRoot,relative);
  if (!sourceFile.startsWith(assetsSourceRoot + path.sep) || !fs.existsSync(sourceFile) || !fs.statSync(sourceFile).isFile()) {
    if (required) throw new Error(`Katalog varlığı bulunamadı; mevcut sunucu dosyalarını koruyun ve varlık dizinini doğrulayın: ${relative}`);
    return value;
  }
  const targetFile = path.join(root,section,relativeFile);
  if (!targetFile.startsWith(path.resolve(root,section)+path.sep)) throw new Error(`Yerel varlık yolu güvenli değil: ${relative}`);
  fs.mkdirSync(path.dirname(targetFile),{recursive:true,mode:0o700});
  if (fs.existsSync(targetFile)) {
    if (fs.readFileSync(targetFile).compare(fs.readFileSync(sourceFile)) !== 0) throw new Error(`Yerel varlık farklı içerikle mevcut; üzerine yazılmadı: ${relative}`);
  } else fs.copyFileSync(sourceFile,targetFile,fs.constants.COPYFILE_EXCL);
  copiedAssets.push(relative);
  return `/${section}/${relativeFile.split(path.sep).join('/')}`;
};
async function rewriteTree(value, required = false, key = '') {
  if (Array.isArray(value)) return Promise.all(value.map(item=>rewriteTree(item,required,key)));
  if (value && typeof value === 'object') { for (const childKey of Object.keys(value)) value[childKey]=await rewriteTree(value[childKey],required,childKey); return value; }
  return rewriteAsset(value,required,key);
}
let legacyCatalogs = Array.isArray(input.catalogs) ? input.catalogs : [];
const catalogArchivePath = path.join(assetsSourceRoot,'catalog_settings.json');
if (fs.existsSync(catalogArchivePath)) {
  const archive = JSON.parse(fs.readFileSync(catalogArchivePath,'utf8'));
  if (Array.isArray(archive?.catalogs)) legacyCatalogs = archive.catalogs;
}
const pdfArchivePath = path.join(assetsSourceRoot,'pdf_library.json');
const legacyPdfs = fs.existsSync(pdfArchivePath) ? (JSON.parse(fs.readFileSync(pdfArchivePath,'utf8')).files || []) : [];
const importedPdfs = [];
for (const item of legacyPdfs) {
  const id = String(item.id || '');
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error(`PDF kütüphanesi kaydı geçersiz: ${item.filename || 'adı yok'}`);
  if (preflight.prepare('SELECT 1 FROM pdf_library WHERE id=?').get(id)) throw new Error(`PDF kimliği SQLite'da zaten var; üzerine yazılmadı: ${id}`);
  const paths = [item.path, item.rawUrl].filter(Boolean).map(value => {
    if (String(value).startsWith('http')) { const pathname=decodeURIComponent(new URL(value).pathname); const marker='/public/'; const index=pathname.indexOf(marker); return index>=0 ? pathname.slice(index+marker.length) : ''; }
    return String(value).replace(/^\/?/,'').replace(/^public\//,'');
  }).filter(Boolean);
  const candidates = [...paths.map(p=>path.resolve(assetsSourceRoot,p)),path.resolve(assetsSourceRoot,'pdf-library',path.basename(String(item.filename||'file.pdf')))];
  const sourceFile = candidates.find(file=>file.startsWith(assetsSourceRoot+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile());
  if (!sourceFile) throw new Error(`PDF kütüphanesi dosyası bulunamadı; sunucu yedeğini kontrol edin: ${item.filename || id}`);
  const bytes=fs.readFileSync(sourceFile);
  if (bytes.subarray(0,5).toString('ascii') !== '%PDF-') throw new Error(`PDF imzası geçersiz: ${item.filename || id}`);
  const filename=path.basename(String(item.filename||'document.pdf'));
  const relative=`${id}.pdf`, target=path.join(root,'pdf-library',relative);
  fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
  if (fs.existsSync(target)) throw new Error(`PDF hedef dosyası mevcut; üzerine yazılmadı: ${relative}`);
  fs.copyFileSync(sourceFile,target,fs.constants.COPYFILE_EXCL);
  importedPdfs.push({id,name:String(item.name||filename.replace(/\.pdf$/i,'')),filename,relative,size:bytes.length,createdAt:Number(item.createdAt)||Date.now()});
}
for (const catalog of legacyCatalogs) {
  if (catalog.pdfLibraryId) catalog.pdfUrl=`/api/pdf-library/${catalog.pdfLibraryId}/file`;
  else if (catalog.pdfUrl) catalog.pdfUrl = await rewriteAsset(catalog.pdfUrl,true,'pdfUrl');
  if (catalog.cover) catalog.cover = await rewriteAsset(catalog.cover,true,'cover');
}
await rewriteTree(legacyCatalogs,true);
await rewriteTree(input,true);
preflight.close();
const db = new Database(dbPath);
try {
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE IF NOT EXISTS site_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS catalog_metadata(id TEXT PRIMARY KEY,payload TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pdf_library(id TEXT PRIMARY KEY,name TEXT NOT NULL,filename TEXT NOT NULL,relative_path TEXT NOT NULL UNIQUE,size INTEGER NOT NULL,mime_type TEXT NOT NULL DEFAULT 'application/pdf',created_at INTEGER NOT NULL);`);
  const hasSettings = db.prepare('SELECT 1 FROM site_settings WHERE id=1').get();
  if (hasSettings) throw new Error('SQLite içinde ayarlar zaten var; üzerine yazılmadı.');
  const clean = structuredClone(input);
  delete clean.catalogs;
  delete clean.adminPassword; delete clean.githubToken;
  if (clean.systemConfig) {
    delete clean.systemConfig.githubToken;
    delete clean.systemConfig.vercelDeployHook;
  }
  if (clean.emailConfig) delete clean.emailConfig.smtpPass;
  clean._updatedAt = Date.now();
  const importAll = db.transaction(() => {
    db.prepare('INSERT INTO site_settings(id,payload,updated_at) VALUES(1,?,?)').run(JSON.stringify(clean),clean._updatedAt);
    const insertCatalog = db.prepare('INSERT INTO catalog_metadata(id,payload,created_at,updated_at) VALUES(?,?,?,?)');
    const insertPdf = db.prepare('INSERT INTO pdf_library(id,name,filename,relative_path,size,mime_type,created_at) VALUES(?,?,?,?,?,?,?)');
    for (const pdf of importedPdfs) insertPdf.run(pdf.id,pdf.name,pdf.filename,pdf.relative,pdf.size,'application/pdf',pdf.createdAt);
    for (const catalog of legacyCatalogs) {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(String(catalog.id || ''))) throw new Error('Katalog kimliği geçersiz; transaction geri alındı.');
      delete catalog._pdfLoadError;
      insertCatalog.run(String(catalog.id),JSON.stringify(catalog),Number(catalog.createdAt)||Date.now(),Date.now());
    }
  });
  importAll();
  console.log(JSON.stringify({settingsImported:true,catalogsImported:legacyCatalogs.length,pdfLibraryImported:importedPdfs.length,copiedAssets:[...new Set(copiedAssets)],settingsBytes:Buffer.byteLength(JSON.stringify(clean))}));
} finally { db.close(); }
