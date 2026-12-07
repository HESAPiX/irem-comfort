import fs from 'node:fs';
import path from 'node:path';
import { db } from './local-store';

export function publicSettings(value: any): any {
  const copy = JSON.parse(JSON.stringify(value || {}));
  delete copy.adminPassword;
  delete copy.githubToken;
  delete copy.githubRepo;
  delete copy.githubBranch;
  if (copy.systemConfig && typeof copy.systemConfig === 'object') {
    delete copy.systemConfig.githubToken;
    delete copy.systemConfig.githubRepo;
    delete copy.systemConfig.githubBranch;
    delete copy.systemConfig.vercelDeployHook;
  }
  if (copy.emailConfig && typeof copy.emailConfig === 'object') {
    const passSet = Boolean(process.env.SMTP_PASS);
    copy.emailConfig = {
      ...copy.emailConfig,
      smtpPass: '',
      smtpPassConfigured: passSet,
      smtpHost: process.env.SMTP_HOST || copy.emailConfig.smtpHost || 'smtp.gmail.com',
      smtpPort: Number(process.env.SMTP_PORT || copy.emailConfig.smtpPort || 465),
      smtpUser: process.env.SMTP_USER || copy.emailConfig.smtpUser || '',
      smtpSecure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : Boolean(copy.emailConfig.smtpSecure),
    };
  }
  return copy;
}

export function getSettings(): any {
  const row = db.prepare('SELECT payload FROM site_settings WHERE id=1').get() as { payload: string } | undefined;
  if (row) return JSON.parse(row.payload);
  const seedPath = process.env.IREM_SETTINGS_IMPORT_FILE;
  if (seedPath) {
    const absolute = path.resolve(seedPath);
    const parsed = JSON.parse(fs.readFileSync(absolute, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Settings seed must be a JSON object.');
    saveSettings(parsed);
    return parsed;
  }
  return {};
}

export function saveSettings(value: any): any {
  const safe = JSON.parse(JSON.stringify(value || {}));
  delete safe.adminPassword;
  delete safe.githubToken;
  delete safe.githubRepo;
  delete safe.githubBranch;
  if (safe.systemConfig && typeof safe.systemConfig === 'object') {
    delete safe.systemConfig.githubToken;
    delete safe.systemConfig.githubRepo;
    delete safe.systemConfig.githubBranch;
    delete safe.systemConfig.vercelDeployHook;
  }
  if (safe.emailConfig && typeof safe.emailConfig === 'object') {
    delete safe.emailConfig.smtpPass;
  }
  const updatedAt = Math.max(Number(safe._updatedAt) || 0, Date.now());
  safe._updatedAt = updatedAt;
  db.prepare(`INSERT INTO site_settings(id,payload,updated_at) VALUES(1,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`)
    .run(JSON.stringify(safe), updatedAt);
  return safe;
}
