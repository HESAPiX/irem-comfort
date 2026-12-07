import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';

const root = path.resolve(process.env.IREM_DATA_DIR || (process.env.NODE_ENV === 'production' ? '/var/lib/irem-comfort' : '.irem-data'));
const backupRoot = path.join(root,'backups');
const sourceDb = path.join(root,'db','irem-comfort.sqlite');
if (!fs.existsSync(sourceDb)) throw new Error(`SQLite veritabanı bulunamadı: ${sourceDb}`);
if (fs.lstatSync(sourceDb).isSymbolicLink()) throw new Error('SQLite dosyası sembolik bağlantı olamaz.');
function assertNoSymlinks(directory) {
  for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
    const item=path.join(directory,entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Yedeklenecek dizinde sembolik bağlantı bulundu: ${path.basename(directory)}/${entry.name}`);
    if (entry.isDirectory()) assertNoSymlinks(item);
  }
}
fs.mkdirSync(backupRoot,{recursive:true,mode:0o700});
const stamp = new Date().toISOString().replace(/[:.]/g,'-');
const stage = fs.mkdtempSync(path.join(os.tmpdir(),'irem-comfort-backup-'));
const archive = path.join(backupRoot,`irem-comfort-${stamp}.tar.gz`);
try {
  fs.mkdirSync(path.join(stage,'db'),{recursive:true,mode:0o700});
  const database = new Database(sourceDb,{readonly:true,fileMustExist:true});
  try { await database.backup(path.join(stage,'db','irem-comfort.sqlite')); } finally { database.close(); }
  for (const name of ['uploads','katalog-assets','pdf-library','private-catalogs']) {
    const from = path.join(root,name);
    if (fs.existsSync(from)) {
      if (!fs.lstatSync(from).isDirectory() || fs.lstatSync(from).isSymbolicLink()) throw new Error(`Yedekleme dizini geçersiz: ${name}`);
      assertNoSymlinks(from);
      fs.cpSync(from,path.join(stage,name),{recursive:true,preserveTimestamps:true});
    }
  }
  const tar = spawnSync('tar',['-czf',archive,'-C',stage,'.'],{encoding:'utf8'});
  if (tar.status !== 0) throw new Error(tar.stderr || 'tar arşivi oluşturulamadı.');
  if (process.platform !== 'win32') fs.chmodSync(archive,0o600);
  const check = spawnSync('tar',['-tzf',archive],{encoding:'utf8'});
  if (check.status !== 0) throw new Error('Yedek doğrulaması başarısız.');
  const retentionDays = Math.max(1,Number(process.env.IREM_BACKUP_RETENTION_DAYS || 30));
  const cutoff = Date.now() - retentionDays * 86400000;
  for (const name of fs.readdirSync(backupRoot)) {
    if (!/^irem-comfort-.*\.tar\.gz$/.test(name)) continue;
    const item = path.join(backupRoot,name);
    if (item !== archive && fs.statSync(item).mtimeMs < cutoff) fs.unlinkSync(item);
  }
  console.log(JSON.stringify({archive,size:fs.statSync(archive).size,retentionDays,verified:true}));
} finally { fs.rmSync(stage,{recursive:true,force:true}); }
