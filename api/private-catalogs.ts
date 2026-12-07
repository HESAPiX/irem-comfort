import { Router, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DATA_DIRS, dataPath, db, assertPdf, assertSafeFilename } from './local-store';
import { isAdminRequest } from './local-auth';

type GroupRow = { id: string; name: string; description: string; enabled: number; share_token_enc: string; created_at: number };
type FileRow = { id: string; group_id: string; title: string; filename: string; size: number; chunks: number; created_at: number };
const router = Router();
const CHUNK_SIZE = 450 * 1024;
const MAX_SIZE = 80 * 1024 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{32,100}$/;
const UUID = /^[a-f0-9-]{36}$/i;

function keyBytes(): Buffer {
  const key = Buffer.from(process.env.PRIVATE_CATALOG_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('PRIVATE_CATALOG_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return key;
}
function encrypt(input: Buffer): Buffer {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyBytes(), iv);
  const encrypted = Buffer.concat([cipher.update(input), cipher.final()]);
  return Buffer.from(JSON.stringify({ v:1, iv:iv.toString('base64'), tag:cipher.getAuthTag().toString('base64'), data:encrypted.toString('base64') }));
}
function decrypt(input: Buffer): Buffer {
  const record = JSON.parse(input.toString('utf8'));
  if (record.v !== 1) throw new Error('Unsupported encrypted object.');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(), Buffer.from(record.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(record.data, 'base64')), decipher.final()]);
}
function protectToken(token: string): string { return encrypt(Buffer.from(token)).toString('base64'); }
function revealToken(value: string): string { return decrypt(Buffer.from(value, 'base64')).toString('utf8'); }
function chunkPath(groupId: string, fileId: string, index: number): string {
  if (!UUID.test(groupId) || !UUID.test(fileId)) throw new Error('Invalid private catalog id.');
  return dataPath('privateCatalogs', groupId, fileId, `${String(index).padStart(5, '0')}.enc`);
}
function ensurePrivateRoot(): void {
  if (process.platform !== 'win32') fs.chmodSync(DATA_DIRS.privateCatalogs, 0o700);
}
function equalToken(a: string, b: string): boolean {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function send(res: Response, status: number, value: unknown) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  return res.status(status).json(value);
}
function allGroups(): GroupRow[] { return db.prepare('SELECT * FROM private_catalog_groups ORDER BY created_at DESC').all() as GroupRow[]; }
function filesForGroup(id: string) { return db.prepare('SELECT * FROM private_catalog_files WHERE group_id=? ORDER BY created_at DESC').all(id) as FileRow[]; }
function publicGroup(group: GroupRow) {
  return { id:group.id, name:group.name, description:group.description, enabled:Boolean(group.enabled), shareToken:revealToken(group.share_token_enc),
    catalogs:filesForGroup(group.id).map((f) => ({ id:f.id, title:f.title, filename:f.filename, size:f.size })) };
}
function getShareGroup(token: string): GroupRow | undefined {
  if (!TOKEN.test(token)) return undefined;
  return allGroups().find((group) => group.enabled === 1 && equalToken(revealToken(group.share_token_enc), token));
}
function clean(value: unknown, max: number): string { return String(value ?? '').trim().slice(0, max); }

router.get('/', (req: Request, res: Response) => {
  const share = typeof req.query.share === 'string' ? req.query.share : '';
  if (share && !req.query.pdf) {
    try {
      const group = getShareGroup(share);
      if (!group) return send(res, 404, { error:'Bu paylaşım bağlantısı geçersiz veya kapatılmış.' });
      return send(res, 200, { group:{ id:group.id, name:group.name, description:group.description,
        catalogs:filesForGroup(group.id).map((f) => ({ id:f.id, title:f.title, filename:f.filename, size:f.size })) } });
    } catch { return send(res, 503, { error:'Özel katalog servisi yapılandırılmamış.' }); }
  }
  if (share && typeof req.query.pdf === 'string') {
    try {
      const group = getShareGroup(share);
      const id = String(req.query.pdf);
      const file = group && UUID.test(id) ? db.prepare('SELECT * FROM private_catalog_files WHERE id=? AND group_id=?').get(id, group.id) as FileRow | undefined : undefined;
      if (!group || !file) return send(res, 404, { error:'Katalog bulunamadı veya bağlantı iptal edildi.' });
      const parts: Buffer[] = [];
      for (let i=0; i<file.chunks; i++) parts.push(decrypt(fs.readFileSync(chunkPath(group.id, file.id, i))));
      const pdf = Buffer.concat(parts);
      assertPdf(pdf);
      res.status(200).set({ 'Content-Type':'application/pdf', 'Content-Length':String(pdf.length),
        'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`, 'Cache-Control':'private, no-store, max-age=0', 'X-Content-Type-Options':'nosniff' });
      return res.end(pdf);
    } catch { return send(res, 404, { error:'PDF okunamadı.' }); }
  }
  if (!isAdminRequest(req)) return send(res, 401, { error:'Yönetici oturumu gerekli.' });
  try {
    ensurePrivateRoot();
    // An interrupted upload cannot persist indefinitely.
    const expired = db.prepare('SELECT id,group_id FROM private_upload_sessions WHERE created_at < ?').all(Date.now() - 24*60*60*1000) as { id:string; group_id:string }[];
    const purge = db.transaction(() => {
      for (const item of expired) db.prepare('DELETE FROM private_upload_sessions WHERE id=?').run(item.id);
    });
    purge();
    for (const item of expired) fs.rmSync(dataPath('privateCatalogs', item.group_id, item.id), { recursive:true, force:true });
    return send(res, 200, { groups:allGroups().map(publicGroup) });
  } catch { return send(res, 503, { error:'Özel katalog servisi kullanılamıyor.' }); }
});

router.post('/', (req: Request, res: Response) => {
  if (!isAdminRequest(req)) return send(res, 401, { error:'Yönetici oturumu gerekli.' });
  const body = req.body || {};
  try {
    keyBytes();
    ensurePrivateRoot();
    if (body.action === 'create-group') {
      const name = clean(body.name, 120);
      if (!name) return send(res, 400, { error:'Grup adı gerekli.' });
      const token = randomBytes(32).toString('base64url'), id = randomUUID();
      db.prepare(`INSERT INTO private_catalog_groups(id,name,description,enabled,share_token_enc,created_at) VALUES(?,?,?,1,?,?)`)
        .run(id, name, clean(body.description, 500), protectToken(token), Date.now());
      const row = db.prepare('SELECT * FROM private_catalog_groups WHERE id=?').get(id) as GroupRow;
      return send(res, 201, { group:publicGroup(row) });
    }
    if (body.action === 'upload-init') {
      const groupId = clean(body.groupId, 40), filename = assertSafeFilename(clean(body.filename, 180), 'Catalog.pdf'), size = Number(body.size);
      if (!UUID.test(groupId) || !db.prepare('SELECT id FROM private_catalog_groups WHERE id=?').get(groupId)) return send(res, 404, { error:'Grup bulunamadı.' });
      if (!filename.toLowerCase().endsWith('.pdf') || !Number.isInteger(size) || size < 8 || size > MAX_SIZE) return send(res, 400, { error:'Geçerli bir PDF ve en fazla 80 MB dosya yükleyin.' });
      const fileId = randomUUID();
      db.prepare('INSERT INTO private_upload_sessions(id,group_id,filename,expected_size,created_at) VALUES(?,?,?,?,?)').run(fileId, groupId, filename, size, Date.now());
      return send(res, 200, { fileId, filename, size, chunkSize:CHUNK_SIZE });
    }
    if (body.action === 'upload-chunk') {
      const groupId = clean(body.groupId, 40), fileId = clean(body.fileId, 40), index = Number(body.index), total = Number(body.total);
      if (!UUID.test(groupId) || !UUID.test(fileId) || !Number.isInteger(index) || !Number.isInteger(total) || total < 1 || total > 200 || index < 0 || index >= total) return send(res, 400, { error:'Yükleme parçası geçersiz.' });
      const session = db.prepare('SELECT * FROM private_upload_sessions WHERE id=? AND group_id=?').get(fileId, groupId) as { id:string; expected_size:number } | undefined;
      if (!session || total !== Math.ceil(session.expected_size / CHUNK_SIZE)) return send(res, 404, { error:'Yükleme oturumu bulunamadı.' });
      const raw = Buffer.from(String(body.chunkBase64 || ''), 'base64');
      const expectedChunkLength = index === total - 1 ? session.expected_size - CHUNK_SIZE * index : CHUNK_SIZE;
      if (raw.length !== expectedChunkLength || raw.length > CHUNK_SIZE) return send(res, 400, { error:'Yükleme parçası boyutu geçersiz.' });
      const target = chunkPath(groupId, fileId, index);
      fs.mkdirSync(path.dirname(target), { recursive:true, mode:0o700 });
      if (process.platform !== 'win32') fs.chmodSync(path.dirname(target), 0o700);
      const temporary = `${target}.${randomUUID()}.tmp`;
      fs.writeFileSync(temporary, encrypt(raw), { mode:0o600, flag:'wx' });
      fs.renameSync(temporary, target);
      db.prepare(`INSERT INTO private_upload_chunks(session_id,chunk_index,size) VALUES(?,?,?)
        ON CONFLICT(session_id,chunk_index) DO UPDATE SET size=excluded.size`).run(fileId, index, raw.length);
      return send(res, 200, { ok:true, index });
    }
    if (body.action === 'upload-finish') {
      const groupId = clean(body.groupId, 40), fileId = clean(body.fileId, 40);
      if (!UUID.test(groupId) || !UUID.test(fileId)) return send(res, 400, { error:'Yükleme bilgileri geçersiz.' });
      const session = db.prepare('SELECT * FROM private_upload_sessions WHERE id=? AND group_id=?').get(fileId, groupId) as { id:string; filename:string; expected_size:number } | undefined;
      const group = db.prepare('SELECT id FROM private_catalog_groups WHERE id=?').get(groupId);
      if (!session || !group) return send(res, 404, { error:'Yükleme oturumu bulunamadı.' });
      const chunks = db.prepare('SELECT chunk_index,size FROM private_upload_chunks WHERE session_id=? ORDER BY chunk_index').all(fileId) as { chunk_index:number; size:number }[];
      const expectedCount = Math.ceil(session.expected_size / CHUNK_SIZE);
      if (chunks.length !== expectedCount || chunks.some((c, i) => c.chunk_index !== i) || chunks.reduce((sum,c)=>sum+c.size,0) !== session.expected_size) return send(res, 409, { error:'PDF yüklemesi tamamlanmadı.' });
      const first = decrypt(fs.readFileSync(chunkPath(groupId, fileId, 0)));
      if (first.length < 8 || first.subarray(0,5).toString('ascii') !== '%PDF-') return send(res, 400, { error:'Yüklenen dosya geçerli PDF değil.' });
      const title = session.filename.replace(/\.pdf$/i, '');
      const commit = db.transaction(() => {
        db.prepare(`INSERT INTO private_catalog_files(id,group_id,title,filename,size,chunks,created_at) VALUES(?,?,?,?,?,?,?)`)
          .run(fileId, groupId, title, session.filename, session.expected_size, expectedCount, Date.now());
        db.prepare('DELETE FROM private_upload_sessions WHERE id=?').run(fileId);
      });
      commit();
      return send(res, 201, { ok:true });
    }
    return send(res, 400, { error:'Bilinmeyen işlem.' });
  } catch (error) {
    console.error('Private catalog operation failed.');
    return send(res, 500, { error:'Özel katalog işlemi tamamlanamadı.' });
  }
});

router.patch('/', (req: Request, res: Response) => {
  if (!isAdminRequest(req)) return send(res, 401, { error:'Yönetici oturumu gerekli.' });
  const action = clean(req.body?.action, 80), groupId = clean(req.body?.groupId, 40);
  if (!UUID.test(groupId)) return send(res, 400, { error:'Grup kimliği geçersiz.' });
  const group = db.prepare('SELECT * FROM private_catalog_groups WHERE id=?').get(groupId) as GroupRow | undefined;
  if (!group) return send(res, 404, { error:'Grup bulunamadı.' });
  try {
    if (action === 'rotate-link') db.prepare('UPDATE private_catalog_groups SET share_token_enc=? WHERE id=?').run(protectToken(randomBytes(32).toString('base64url')), groupId);
    else if (action === 'disable-group') db.prepare('UPDATE private_catalog_groups SET enabled=0 WHERE id=?').run(groupId);
    else if (action === 'enable-group') db.prepare('UPDATE private_catalog_groups SET enabled=1 WHERE id=?').run(groupId);
    else if (action === 'delete-group') {
      const files = filesForGroup(groupId);
      db.prepare('DELETE FROM private_catalog_groups WHERE id=?').run(groupId);
      fs.rmSync(dataPath('privateCatalogs', groupId), { recursive:true, force:true });
      return send(res, 200, { ok:true, deletedFiles:files.length });
    } else if (action.startsWith('remove-pdf:')) {
      const fileId = action.slice('remove-pdf:'.length);
      if (!UUID.test(fileId)) return send(res, 400, { error:'PDF kimliği geçersiz.' });
      const file = db.prepare('SELECT * FROM private_catalog_files WHERE id=? AND group_id=?').get(fileId, groupId) as FileRow | undefined;
      if (!file) return send(res, 404, { error:'PDF bulunamadı.' });
      db.prepare('DELETE FROM private_catalog_files WHERE id=? AND group_id=?').run(fileId, groupId);
      fs.rmSync(dataPath('privateCatalogs', groupId, fileId), { recursive:true, force:true });
    } else return send(res, 400, { error:'Bilinmeyen işlem.' });
    return send(res, 200, { ok:true });
  } catch {
    return send(res, 500, { error:'Özel katalog işlemi tamamlanamadı.' });
  }
});

export default router;
