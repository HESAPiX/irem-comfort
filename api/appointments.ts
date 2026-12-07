import { Router, type Request, type Response } from 'express';
import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { db } from './local-store';
import { isAdminRequest } from './local-auth';

type Status = 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'rejected';
type Appointment = {
  id: string; serviceId: string; serviceName: string; duration: number; date: string; time: string;
  customerName: string; phone: string; email: string; company: string; note: string;
  status: Status; createdAt: string; updatedAt: string;
};
type Settings = {
  enabled: boolean; timezone: string; slotMinutes: number; minAdvanceHours: number; maxDaysAhead: number;
  workingHours: Record<string, { enabled: boolean; start: string; end: string }>;
  blockedDates: string[]; blockedSlots: string[];
};

const SERVICES: Record<string, { name: string; duration: number }> = {
  showroom: { name: 'Showroom / Koleksiyon Görüşmesi', duration: 45 },
  wholesale: { name: 'Toptan Satış Görüşmesi', duration: 30 },
  models: { name: 'Model & Numara Görüşmesi', duration: 30 },
  custom: { name: 'Özel Görüşme', duration: 30 },
};
const DEFAULT_SETTINGS: Settings = {
  enabled: true, timezone: 'Europe/Istanbul', slotMinutes: 30, minAdvanceHours: 2, maxDaysAhead: 60,
  workingHours: {
    '0': { enabled: false, start: '10:00', end: '15:00' },
    '1': { enabled: true, start: '09:00', end: '18:00' },
    '2': { enabled: true, start: '09:00', end: '18:00' },
    '3': { enabled: true, start: '09:00', end: '18:00' },
    '4': { enabled: true, start: '09:00', end: '18:00' },
    '5': { enabled: true, start: '09:00', end: '18:00' },
    '6': { enabled: false, start: '10:00', end: '15:00' },
  }, blockedDates: [], blockedSlots: [],
};
const router = Router();
const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const mins = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const todayIstanbul = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const nowIstanbulMinutes = () => mins(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()));
const validDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00+03:00`));
const dayOfDate = (v: string) => new Date(`${v}T12:00:00+03:00`).getDay();

function readSettings(): Settings {
  const row = db.prepare('SELECT payload FROM appointment_settings WHERE id=1').get() as { payload: string } | undefined;
  if (!row) return DEFAULT_SETTINGS;
  const value = JSON.parse(row.payload);
  return { ...DEFAULT_SETTINGS, ...value, timezone: 'Europe/Istanbul', workingHours: { ...DEFAULT_SETTINGS.workingHours, ...(value.workingHours || {}) } };
}

function listAppointments(): Appointment[] {
  const rows = db.prepare('SELECT * FROM appointments ORDER BY created_at DESC').all() as any[];
  return rows.map((r) => ({ id:r.id, serviceId:r.service_id, serviceName:r.service_name, duration:r.duration, date:r.date, time:r.time,
    customerName:r.customer_name, phone:r.phone, email:r.email, company:r.company, note:r.note, status:r.status,
    createdAt:r.created_at, updatedAt:r.updated_at }));
}

function availableSlots(date: string, serviceId: string, settings = readSettings(), appointments = listAppointments()): string[] {
  const service = SERVICES[serviceId];
  const hours = settings.workingHours[String(dayOfDate(date))];
  if (!service || !hours?.enabled || settings.blockedDates.includes(date)) return [];
  const dayDiff = Math.round((Date.parse(`${date}T12:00:00+03:00`) - Date.parse(`${todayIstanbul()}T12:00:00+03:00`)) / 86400000);
  if (dayDiff < 0 || dayDiff > settings.maxDaysAhead) return [];
  const slots: string[] = [];
  const start = mins(hours.start), end = mins(hours.end), step = Math.max(15, settings.slotMinutes);
  for (let minute = start; minute + service.duration <= end; minute += step) {
    const time = toTime(minute);
    const blockedByTime = settings.blockedSlots.includes(`${date} ${time}`);
    const occupied = appointments.some((a) => a.date === date && ['pending','confirmed'].includes(a.status)
      && mins(a.time) < minute + service.duration && minute < mins(a.time) + a.duration);
    const tooSoon = date === todayIstanbul() && minute < nowIstanbulMinutes() + settings.minAdvanceHours * 60;
    if (!blockedByTime && !occupied && !tooSoon) slots.push(time);
  }
  return slots;
}

async function sendAppointmentEmail(appointment: Appointment): Promise<void> {
  const pass = process.env.SMTP_PASS || '';
  const user = process.env.SMTP_USER || '';
  if (!pass || !user) return;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true, auth: { user, pass },
  });
  const safe = (x: string) => x.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!));
  const html = `<div style="font-family:Arial;max-width:620px;margin:auto;padding:24px"><h2>İrem Comfort — Randevu</h2><p><b>Görüşme:</b> ${safe(appointment.serviceName)}</p><p><b>Tarih/Saat:</b> ${safe(appointment.date)} ${safe(appointment.time)} (Europe/Istanbul)</p><p><b>Müşteri:</b> ${safe(appointment.customerName)}</p><p><b>Telefon:</b> ${safe(appointment.phone)}</p><p><b>E-posta:</b> ${safe(appointment.email || '-')}</p><p><b>Firma:</b> ${safe(appointment.company || '-')}</p><p><b>Not:</b> ${safe(appointment.note || '-')}</p></div>`;
  try {
    await transporter.sendMail({ from: `"İrem Comfort" <${user}>`, to: process.env.APPOINTMENT_ADMIN_EMAILS || user, subject: `[YENİ RANDEVU] ${appointment.date} ${appointment.time} — ${appointment.customerName}`, html });
    if (appointment.email) await transporter.sendMail({ from: `"İrem Comfort" <${user}>`, to: appointment.email, subject: 'İrem Comfort — Randevu talebiniz alındı', html });
  } catch (error) { console.error('Appointment email delivery failed.'); }
}

function isSlotConflict(error: unknown): boolean { return String((error as Error)?.message || '').includes('appointment_slot_conflict'); }

router.get('/', (req: Request, res: Response) => {
  if (req.query.action === 'slots') {
    const date = clean(req.query.date, 10), serviceId = clean(req.query.service, 30);
    if (!validDate(date) || !SERVICES[serviceId]) return res.status(400).json({ error: 'Geçersiz tarih veya hizmet.' });
    const settings = readSettings();
    return res.json({ enabled: settings.enabled, slots: settings.enabled ? availableSlots(date, serviceId, settings) : [], timezone: settings.timezone });
  }
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'Yönetici oturumu gerekli.' });
  return res.json({ appointments: listAppointments(), settings: readSettings(), services: Object.entries(SERVICES).map(([id, x]) => ({ id, ...x })) });
});

router.post('/', async (req: Request, res: Response) => {
  const settings = readSettings();
  if (!settings.enabled) return res.status(409).json({ error: 'Randevu sistemi şu anda kapalı.' });
  const body = req.body || {};
  const serviceId = clean(body.serviceId, 30), date = clean(body.date, 10), time = clean(body.time, 5), service = SERVICES[serviceId];
  const customerName = clean(body.customerName, 100), phone = clean(body.phone, 30), email = clean(body.email, 160);
  if (customerName.length < 2 || phone.length < 7) return res.status(400).json({ error: 'Ad soyad ve telefon zorunludur.' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'E-posta geçersiz.' });
  if (!service || !validDate(date) || !/^\d{2}:\d{2}$/.test(time)) return res.status(400).json({ error: 'Geçersiz tarih, saat veya hizmet.' });

  const appointment: Appointment = {
    id: randomUUID(), serviceId, serviceName: service.name, duration: service.duration, date, time,
    customerName, phone, email, company: clean(body.company, 120), note: clean(body.note, 800), status: 'pending',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  try {
    db.transaction(() => {
      const current = readSettings();
      if (!current.enabled || !availableSlots(date, serviceId, current).includes(time)) throw new Error('appointment_slot_conflict');
      db.prepare(`INSERT INTO appointments(id,service_id,service_name,duration,date,time,customer_name,phone,email,company,note,status,created_at,updated_at)
        VALUES(@id,@serviceId,@serviceName,@duration,@date,@time,@customerName,@phone,@email,@company,@note,@status,@createdAt,@updatedAt)`).run(appointment);
    }).immediate();
  } catch (error) {
    if (isSlotConflict(error)) return res.status(409).json({ error: 'Bu saat artık müsait değil. Lütfen başka bir saat seçin.' });
    console.error('Appointment creation failed.');
    return res.status(500).json({ error: 'Randevu kaydedilemedi.' });
  }
  void sendAppointmentEmail(appointment);
  return res.status(201).json({ success: true, appointment: { id: appointment.id, date, time, serviceName: service.name, status: appointment.status } });
});

router.patch('/', (req: Request, res: Response) => {
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'Yönetici oturumu gerekli.' });
  const body = req.body || {};
  try {
    if (body.action === 'settings') {
      const current = readSettings();
      const updated: Settings = { ...current, ...body.settings, timezone: 'Europe/Istanbul', workingHours: { ...current.workingHours, ...(body.settings?.workingHours || {}) } };
      db.prepare(`INSERT INTO appointment_settings(id,payload,updated_at) VALUES(1,?,?)
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`).run(JSON.stringify(updated), Date.now());
      return res.json({ success: true, settings: updated });
    }
    const id = clean(body.id, 64), status = body.status as Status;
    if (!['pending','confirmed','completed','cancelled','rejected'].includes(status)) return res.status(400).json({ error: 'Bilinmeyen işlem.' });
    const row = db.prepare('SELECT * FROM appointments WHERE id=?').get(id) as any;
    if (!row) return res.status(404).json({ error: 'Randevu bulunamadı.' });
    const updatedAt = new Date().toISOString();
    db.prepare('UPDATE appointments SET status=?,updated_at=? WHERE id=?').run(status, updatedAt, id);
    return res.json({ success: true, appointment: { id:row.id,serviceId:row.service_id,serviceName:row.service_name,duration:row.duration,date:row.date,time:row.time,customerName:row.customer_name,phone:row.phone,email:row.email,company:row.company,note:row.note,status,createdAt:row.created_at,updatedAt } });
  } catch (error) {
    if (isSlotConflict(error)) return res.status(409).json({ error: 'Bu saat başka bir randevuyla çakışıyor.' });
    console.error('Appointment update failed.');
    return res.status(500).json({ error: 'Randevu güncellenemedi.' });
  }
});

export default router;
