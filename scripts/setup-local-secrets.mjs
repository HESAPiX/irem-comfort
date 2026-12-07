import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const envPath = path.resolve(process.env.IREM_ENV_FILE || '.env');
const settingsPath = path.resolve(process.env.IREM_SETTINGS_IMPORT_FILE || '/var/lib/irem-comfort/migration/site_settings.server.json');
if (!fs.existsSync(envPath)) throw new Error(`.env bulunamadı: ${envPath}`);
const original = fs.readFileSync(envPath, 'utf8');
const lines = original.split(/\r?\n/);
const values = new Map();
for (const line of lines) {
  const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
  if (match) values.set(match[1], match[2].replace(/^(['"])(.*)\1$/, '$2'));
}
const additions = [];
const add = (key, value) => {
  if (!values.has(key) || !values.get(key)) {
    additions.push(`${key}=${value}`);
    values.set(key, value);
  }
};

const sessionSecret = values.get('ADMIN_SESSION_SECRET') || '';
if (Buffer.byteLength(sessionSecret, 'utf8') < 32) {
  if (sessionSecret) throw new Error('Mevcut ADMIN_SESSION_SECRET 32 bayttan kısa. Üzerine yazılmadı; güvenli yeni değer belirleyin.');
  add('ADMIN_SESSION_SECRET', randomBytes(48).toString('base64'));
}
const adminPassword = values.get('ADMIN_PASSWORD') || '';
if (adminPassword.length < 12) throw new Error('ADMIN_PASSWORD en az 12 karakter olmalı. Mevcut değer değiştirilmedi.');
const existingKey = values.get('PRIVATE_CATALOG_ENCRYPTION_KEY') || '';
if (existingKey) {
  if (Buffer.from(existingKey, 'base64').length !== 32) throw new Error('PRIVATE_CATALOG_ENCRYPTION_KEY geçerli Base64 kodlu 32 bayt değil.');
} else add('PRIVATE_CATALOG_ENCRYPTION_KEY', randomBytes(32).toString('base64'));

// Preserve existing SMTP settings; if absent, migrate credentials from the protected
// server settings snapshot without printing any secret values.
if (fs.existsSync(settingsPath)) {
  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const email = settings.emailConfig || {};
  const mapping = {
    SMTP_HOST: email.smtpHost,
    SMTP_PORT: email.smtpPort,
    SMTP_USER: email.smtpUser,
    SMTP_PASS: email.smtpPass,
    SMTP_SECURE: email.smtpSecure === undefined ? undefined : String(Boolean(email.smtpSecure)),
  };
  for (const [key, value] of Object.entries(mapping)) {
    if (value !== undefined && value !== null && String(value) !== '') add(key, String(value));
  }
}

if (additions.length) {
  const separator = original.endsWith('\n') || original.length === 0 ? '' : '\n';
  fs.writeFileSync(envPath, original + separator + '\n# İrem Comfort local-only runtime secrets\n' + additions.join('\n') + '\n', { mode: 0o600 });
}
fs.chmodSync(envPath, 0o600);
console.log(JSON.stringify({
  envFile: envPath,
  updated: additions.length > 0,
  generatedSessionSecret: additions.some(x => x.startsWith('ADMIN_SESSION_SECRET=')),
  generatedPrivateCatalogKey: additions.some(x => x.startsWith('PRIVATE_CATALOG_ENCRYPTION_KEY=')),
  smtpVariablesPresent: ['SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASS'].every(k => Boolean(values.get(k))),
  envPermissions: '0600',
  note: 'Gizli değerler ekrana yazdırılmadı. Eski özel katalog anahtarı otomatik oluşturulmaz veya değiştirilmez.'
}));
