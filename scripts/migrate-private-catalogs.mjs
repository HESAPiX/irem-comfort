import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';

const owner = process.env.LEGACY_PRIVATE_CATALOG_GITHUB_OWNER || 'kadirkarga25-rgb';
const repo = process.env.LEGACY_PRIVATE_CATALOG_GITHUB_REPO || 'irem-comfort';
const branch = process.env.LEGACY_PRIVATE_CATALOG_DATA_BRANCH || 'private-catalog-data';
const token = process.env.LEGACY_GITHUB_TOKEN || '';
const oldKey = Buffer.from(process.env.LEGACY_PRIVATE_CATALOG_ENCRYPTION_KEY || '', 'base64');
const newKey = Buffer.from(process.env.PRIVATE_CATALOG_ENCRYPTION_KEY || '', 'base64');
const allowEmpty = process.argv.includes('--allow-empty');
const root = path.resolve(process.env.IREM_DATA_DIR || (process.env.NODE_ENV === 'production' ? '/var/lib/irem-comfort' : '.irem-data'));
if (!token) throw new Error('Eski veriyi salt okunur çekmek için LEGACY_GITHUB_TOKEN gerekli.');
if (oldKey.length !== 32 || newKey.length !== 32) throw new Error('Eski ve yeni şifreleme anahtarları Base64 biçiminde 32 bayt olmalı.');
const db = new Database(path.join(root,'db','irem-comfort.sqlite'));
const api = `https://api.github.com/repos/${owner}/${repo}/contents/`;
const headers = {Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'irem-comfort-one-time-migration'};

async function readGitHubFile(filePath) {
  const response = await fetch(`${api}${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`,{headers});
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Eski depo dosyası okunamadı (HTTP ${response.status}): ${filePath}`);
  const item = await response.json();
  if (item.type !== 'file' || !item.content) throw new Error(`Beklenmeyen dosya türü: ${filePath}`);
  return Buffer.from(String(item.content).replace(/\n/g,''),'base64');
}
function decryptOld(bytes) {
  const record = JSON.parse(bytes.toString('utf8'));
  const decipher = createDecipheriv('aes-256-gcm',oldKey,Buffer.from(record.iv,'base64'));
  decipher.setAuthTag(Buffer.from(record.tag,'base64'));
  return Buffer.concat([decipher.update(Buffer.from(record.data,'base64')),decipher.final()]);
}
function encryptNew(bytes) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',newKey,iv);
  const data = Buffer.concat([cipher.update(bytes),cipher.final()]);
  return Buffer.from(JSON.stringify({v:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')}));
}
const manifest = await readGitHubFile('private-catalog-data/store.enc');
if (!manifest) {
  db.close();
  if (allowEmpty) { console.log('Eski store.enc bulunamadı. Güvenli boş katalog sistemi seçildi; SQLite veya dosyalar değiştirilmedi.'); process.exit(0); }
  throw new Error('Eski store.enc bulunamadı. Veriyi silmeden durduruldu; gerekirse --allow-empty ile boş sistemi seçin.');
}
let store;
try { store = JSON.parse(decryptOld(manifest).toString('utf8')); }
catch { db.close(); throw new Error('Eski store çözülemedi; eski anahtar doğrulanamadı. Hiçbir yerel kayıt değiştirilmedi.'); }
if (!Array.isArray(store.groups)) { db.close(); throw new Error('Eski store şeması beklenmiyor; hiçbir yerel kayıt değiştirilmedi.'); }
const groups = store.groups;
for (const group of groups) {
  if (db.prepare('SELECT 1 FROM private_catalog_groups WHERE id=?').get(group.id)) { db.close(); throw new Error(`SQLite'da aynı grup kimliği zaten var (${group.id}); üzerine yazılmadı.`); }
}
const chunkSize = 450 * 1024;
const toWrite = [];
for (const group of groups) {
  if (!/^[a-f0-9-]{36}$/i.test(String(group.id || '')) || !Array.isArray(group.catalogs)) throw new Error('Eski katalog grubunun kimliği veya şeması geçersiz.');
  for (const file of group.catalogs) {
  if (!/^[a-f0-9-]{36}$/i.test(String(file.id || '')) || !Number.isInteger(Number(file.chunks)) || Number(file.chunks) < 1 || Number(file.chunks) > 200 || Number(file.size) > 80*1024*1024) throw new Error('Eski PDF metadata geçersiz.');
  const parts = [];
  for (let i=0;i<Number(file.chunks);i++) {
    const source = await readGitHubFile(`private-catalog-data/objects/${group.id}/${file.id}/${String(i).padStart(5,'0')}.enc`);
    if (!source) throw new Error(`PDF parçası eksik (${group.id}/${file.id}/${i}); mevcut yerel sistem değiştirilmedi.`);
    parts.push(decryptOld(source));
  }
  const pdf = Buffer.concat(parts);
  if (pdf.length !== Number(file.size) || pdf.subarray(0,5).toString('ascii') !== '%PDF-') throw new Error(`PDF doğrulaması başarısız: ${file.filename}; yerel kayıt değiştirilmedi.`);
  const chunks = [];
  for (let offset=0;offset<pdf.length;offset+=chunkSize) chunks.push(encryptNew(pdf.subarray(offset,Math.min(offset+chunkSize,pdf.length))));
  toWrite.push({group,file,pdfSize:pdf.length,chunks});
  }
}
const privateRoot = path.join(root,'private-catalogs');
fs.mkdirSync(privateRoot,{recursive:true,mode:0o700});
for (const item of toWrite) {
  const folder = path.join(privateRoot,item.group.id,item.file.id);
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  for (let i=0;i<item.chunks.length;i++) fs.writeFileSync(path.join(folder,`${String(i).padStart(5,'0')}.enc`),item.chunks[i],{flag:'wx',mode:0o600});
}
const insert = db.transaction(() => {
  const addGroup = db.prepare('INSERT INTO private_catalog_groups(id,name,description,enabled,share_token_enc,created_at) VALUES(?,?,?,?,?,?)');
  const addFile = db.prepare('INSERT INTO private_catalog_files(id,group_id,title,filename,size,chunks,created_at) VALUES(?,?,?,?,?,?,?)');
  for (const group of groups) addGroup.run(group.id,String(group.name||'').slice(0,120),String(group.description||'').slice(0,500),group.enabled ? 1 : 0,encryptNew(Buffer.from(String(group.shareToken||''))).toString('base64'),Date.now());
  for (const item of toWrite) addFile.run(item.file.id,item.group.id,String(item.file.title||'').slice(0,180),String(item.file.filename||'Catalog.pdf').slice(0,180),item.pdfSize,item.chunks.length,Date.now());
});
try {
  insert();
  console.log(JSON.stringify({migratedGroups:groups.length,migratedFiles:toWrite.length,totalBytes:toWrite.reduce((n,x)=>n+x.pdfSize,0),sourceBranch:branch,oldSourcePreserved:true}));
} finally { db.close(); }
