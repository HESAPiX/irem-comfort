import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const configuredRoot = process.env.IREM_DATA_DIR || (process.env.NODE_ENV === 'production'
  ? '/var/lib/irem-comfort'
  : path.join(process.cwd(), '.irem-data'));

export const DATA_ROOT = path.resolve(configuredRoot);
export const DATA_DIRS = {
  db: path.join(DATA_ROOT, 'db'),
  uploads: path.join(DATA_ROOT, 'uploads'),
  katalogAssets: path.join(DATA_ROOT, 'katalog-assets'),
  pdfLibrary: path.join(DATA_ROOT, 'pdf-library'),
  privateCatalogs: path.join(DATA_ROOT, 'private-catalogs'),
  backups: path.join(DATA_ROOT, 'backups'),
  logs: path.join(DATA_ROOT, 'logs'),
} as const;

for (const directory of Object.values(DATA_DIRS)) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(directory, 0o700);
}

const databasePath = path.join(DATA_DIRS.db, 'irem-comfort.sqlite');
export const db = new Database(databasePath);
if (process.platform !== 'win32') fs.chmodSync(databasePath, 0o600);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('busy_timeout = 10000');

db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`);

const migrations: Array<{version:number; up:()=>void}> = [{ version:1, up:()=>db.exec(`
  CREATE TABLE IF NOT EXISTS site_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    service_id TEXT NOT NULL,
    service_name TEXT NOT NULL,
    duration INTEGER NOT NULL CHECK(duration > 0),
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('pending','confirmed','completed','cancelled','rejected')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS appointments_date_status_idx ON appointments(date, status);
  CREATE INDEX IF NOT EXISTS appointments_created_at_idx ON appointments(created_at DESC);

  CREATE TABLE IF NOT EXISTS appointment_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    subscribed_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','unsubscribed'))
  );
  CREATE INDEX IF NOT EXISTS newsletter_subscribers_status_idx ON newsletter_subscribers(status, subscribed_at DESC);

  CREATE TABLE IF NOT EXISTS contact_leads (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new'
  );
  CREATE INDEX IF NOT EXISTS contact_leads_created_at_idx ON contact_leads(created_at DESC);

  CREATE TABLE IF NOT EXISTS catalog_metadata (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS catalog_metadata_published_idx ON catalog_metadata(json_extract(payload, '$.published'), created_at DESC);

  CREATE TABLE IF NOT EXISTS pdf_library (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    filename TEXT NOT NULL,
    relative_path TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/pdf',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS pdf_library_created_at_idx ON pdf_library(created_at DESC);

  CREATE TABLE IF NOT EXISTS media_library (
    id TEXT PRIMARY KEY,
    relative_path TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS media_library_created_at_idx ON media_library(created_at DESC);

  CREATE TABLE IF NOT EXISTS private_catalog_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
    share_token_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS private_catalog_groups_enabled_idx ON private_catalog_groups(enabled);

  CREATE TABLE IF NOT EXISTS private_catalog_files (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES private_catalog_groups(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    size INTEGER NOT NULL,
    chunks INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS private_catalog_files_group_idx ON private_catalog_files(group_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS private_upload_sessions (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES private_catalog_groups(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    expected_size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS private_upload_chunks (
    session_id TEXT NOT NULL REFERENCES private_upload_sessions(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    size INTEGER NOT NULL,
    PRIMARY KEY(session_id, chunk_index)
  );

  CREATE TABLE IF NOT EXISTS admin_credentials (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TRIGGER IF NOT EXISTS appointments_no_overlap_insert
  BEFORE INSERT ON appointments
  WHEN NEW.status IN ('pending','confirmed')
  BEGIN
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM appointments a
      WHERE a.date = NEW.date AND a.status IN ('pending','confirmed')
        AND (CAST(substr(a.time,1,2) AS INTEGER)*60 + CAST(substr(a.time,4,2) AS INTEGER))
              < (CAST(substr(NEW.time,1,2) AS INTEGER)*60 + CAST(substr(NEW.time,4,2) AS INTEGER) + NEW.duration)
        AND (CAST(substr(NEW.time,1,2) AS INTEGER)*60 + CAST(substr(NEW.time,4,2) AS INTEGER))
              < (CAST(substr(a.time,1,2) AS INTEGER)*60 + CAST(substr(a.time,4,2) AS INTEGER) + a.duration)
    ) THEN RAISE(ABORT, 'appointment_slot_conflict') END;
  END;

  CREATE TRIGGER IF NOT EXISTS appointments_no_overlap_update
  BEFORE UPDATE OF date, time, duration, status ON appointments
  WHEN NEW.status IN ('pending','confirmed')
  BEGIN
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM appointments a
      WHERE a.id != NEW.id AND a.date = NEW.date AND a.status IN ('pending','confirmed')
        AND (CAST(substr(a.time,1,2) AS INTEGER)*60 + CAST(substr(a.time,4,2) AS INTEGER))
              < (CAST(substr(NEW.time,1,2) AS INTEGER)*60 + CAST(substr(NEW.time,4,2) AS INTEGER) + NEW.duration)
        AND (CAST(substr(NEW.time,1,2) AS INTEGER)*60 + CAST(substr(NEW.time,4,2) AS INTEGER))
              < (CAST(substr(a.time,1,2) AS INTEGER)*60 + CAST(substr(a.time,4,2) AS INTEGER) + a.duration)
    ) THEN RAISE(ABORT, 'appointment_slot_conflict') END;
  END;
`) }, { version:2, up:()=>db.exec(`
  CREATE TABLE IF NOT EXISTS crm_customer_overrides (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS visitor_crm_records (visitor_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS visitor_crm_updated_idx ON visitor_crm_records(updated_at DESC);
  CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS conversation_sessions (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS conversation_sessions_updated_idx ON conversation_sessions(updated_at DESC);
`) }];
const appliedMigration = db.prepare('SELECT 1 FROM schema_migrations WHERE version=?');
const recordMigration = db.prepare('INSERT INTO schema_migrations(version) VALUES (?)');
for (const migration of migrations) {
  if (appliedMigration.get(migration.version)) continue;
  db.transaction(() => {
    migration.up();
    recordMigration.run(migration.version);
  }).immediate();
}

export function dataPath(section: keyof typeof DATA_DIRS, ...parts: string[]): string {
  const root = DATA_DIRS[section];
  const resolved = path.resolve(root, ...parts);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

export function assertPdf(buffer: Buffer): void {
  if (buffer.length < 8 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Geçerli bir PDF dosyası değil.');
  }
}

export function assertSafeFilename(input: string, fallback = 'file'): string {
  const base = path.basename(String(input || '')).normalize('NFKC');
  const clean = base.replace(/[^\p{L}\p{N}._() -]/gu, '_').replace(/^\.+/, '').slice(0, 160);
  return clean || fallback;
}
