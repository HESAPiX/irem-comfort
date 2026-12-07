import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const archive = process.argv[2] && path.resolve(process.argv[2]);
const target = process.argv[3] && path.resolve(process.argv[3]);
if (!archive || !target) throw new Error('Kullanım: node scripts/restore-backup.mjs <backup.tar.gz> <boş-hedef-dizini>');
if (!fs.existsSync(archive) || !fs.statSync(archive).isFile()) throw new Error('Yedek arşivi bulunamadı.');
if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('Hedef dizin boş değil; mevcut veriye dokunmadan durduruldu.');
const listing = spawnSync('tar',['-tzf',archive],{encoding:'utf8'});
if (listing.status !== 0) throw new Error('Yedek arşivi okunamadı.');
for (const entry of listing.stdout.split(/\r?\n/).filter(Boolean)) {
  const normalized = path.posix.normalize(entry.replace(/^\.\//,''));
  if (normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) throw new Error('Yedek içinde güvenli olmayan yol var.');
}
const verbose = spawnSync('tar',['-tvzf',archive],{encoding:'utf8'});
if (verbose.status !== 0 || verbose.stdout.split(/\r?\n/).filter(Boolean).some(line=>!['-','d'].includes(line[0]))) throw new Error('Yedek arşivinde desteklenmeyen özel dosya veya bağlantı var.');
fs.mkdirSync(target,{recursive:true,mode:0o700});
const extracted = spawnSync('tar',['--no-same-owner','-xzf',archive,'-C',target],{encoding:'utf8'});
if (extracted.status !== 0) throw new Error(extracted.stderr || 'Yedek açılamadı.');
const database = path.join(target,'db','irem-comfort.sqlite');
if (!fs.existsSync(database) || !fs.statSync(database).size) throw new Error('Arşivde doğrulanabilir SQLite dosyası bulunamadı.');
console.log(JSON.stringify({restoredTo:target,verifiedDatabase:true,note:'Etkin veri dizinine almadan önce izinleri ve özel katalog anahtarını doğrulayın.'}));
