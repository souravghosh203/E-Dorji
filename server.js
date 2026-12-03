import { createServer } from 'node:http';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname, join } from 'node:path';
import { db, pool } from './src/db.js';
import { uploadImage, readImage, deleteImage, checkStorage } from './src/storage.js';

const scrypt = promisify(scryptCallback);
const root = process.cwd();
const dashboardUi = JSON.parse(readFileSync(resolve(root, 'src/data/dashboard-ui.json'), 'utf8'));
const readyMadeDemos = JSON.parse(readFileSync(resolve(root, 'src/data/ready-made-demos.json'), 'utf8'));
const showcaseProfiles = JSON.parse(readFileSync(resolve(root, 'src/data/artisan-showcase.json'), 'utf8'));
const directoryProfiles = JSON.parse(readFileSync(resolve(root, 'src/data/tailor-directory.json'), 'utf8'));
const envFile = resolve(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
  }
}
const production = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
const demoAccountsEnabled = !production || process.env.E_DORJI_ENABLE_DEMO_ACCOUNTS === 'true';
await pool.query('SELECT 1');

const nowIso = () => new Date().toISOString();
const slugify = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function garmentKind(value) {
  const index = [dashboardUi.en.garments, dashboardUi.bn.garments].map(garments => garments.indexOf(value)).find(found => found >= 0);
  if (index >= 0) return ['panjabi', 'blouse', 'salwar', 'kurti', 'custom'][index];
  const text = String(value || '').toLowerCase();
  if (text.includes('panjabi')) return 'panjabi';
  if (text.includes('blouse')) return 'blouse';
  if (text.includes('salwar') || text.includes('kameez')) return 'salwar';
  if (text.includes('kurti') || text.includes('dress')) return 'kurti';
  return 'custom';
}
function categoryKind(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('panjabi')) return 'panjabi';
  if (text.includes('blouse')) return 'blouse';
  if (text.includes('salwar') || text.includes('kameez')) return 'salwar';
  if (text.includes('kurti') || text.includes('dress')) return 'kurti';
  return 'custom';
}
async function fixedOrderAmount(tailorName, garment) {
  const tailorSlug = slugify(tailorName), kind = garmentKind(garment), requestedTitle = String(garment || '').trim().toLowerCase();
  const matchingDemos = readyMadeDemos.filter(item => slugify(item.tailor) === tailorSlug && String(item.title).trim().toLowerCase() === requestedTitle);
  if (matchingDemos.length) return Math.min(...matchingDemos.map(item => Number(item.price)).filter(price => Number.isFinite(price) && price > 0));

  const readyRows = await db.prepare(`SELECT r.title,r.category,r.price,u.name AS tailor_name
    FROM ready_made_products r JOIN users u ON u.id=r.user_id
    JOIN tailor_profiles p ON p.user_id=u.id
    WHERE u.is_admin=FALSE AND u.tailor_suspended=FALSE AND p.public=TRUE AND p.verification='verified'
    AND EXISTS (SELECT 1 FROM tailor_applications a WHERE a.user_id=u.id AND a.status='APPROVED')`).all();
  const matchingProduct = readyRows.filter(item => slugify(item.tailor_name) === tailorSlug && String(item.title).trim().toLowerCase() === requestedTitle);
  if (matchingProduct.length) return Math.min(...matchingProduct.map(item => Number(item.price)).filter(price => Number.isFinite(price) && price > 0));

  const featuredRows = await db.prepare('SELECT payload FROM featured_work').all();
  const rates = featuredRows.map(row => {
    const item = JSON.parse(row.payload);
    return { tailorSlug: slugify(item.tailorSlug || item.tailor?.slug), kind: item.craft?.kind || 'custom', price: Number(item.craft?.price) };
  }).filter(rate => rate.tailorSlug && Number.isFinite(rate.price) && rate.price > 0);
  const readyRates = readyRows.map(item => ({ tailorSlug: slugify(item.tailor_name), kind: categoryKind(item.category), price: Number(item.price) })).filter(rate => Number.isFinite(rate.price) && rate.price > 0);
  const allRates = [...rates, ...readyRates];
  const forTailor = allRates.filter(rate => rate.tailorSlug === tailorSlug);
  const matching = forTailor.filter(rate => kind === 'custom' || rate.kind === kind);
  const byCategory = allRates.filter(rate => kind === 'custom' || rate.kind === kind);
  const prices = (matching.length ? matching : forTailor.length ? forTailor : byCategory.length ? byCategory : allRates)
    .map(rate => rate.price).filter(price => Number.isFinite(price) && price > 0);
  return prices.length ? Math.min(...prices) : 0;
}
const hashToken = token => createHash('sha256').update(token).digest('hex');
const send = (res, status, payload, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(payload));
};
function cookie(req, name) {
  const item = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : '';
}
function setSessionCookie(res, token, maxAge) {
  res.setHeader('set-cookie', `ed_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}
function clearSessionCookie(res) { res.setHeader('set-cookie', 'ed_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); }
async function body(req, maxBytes = 32768) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > maxBytes) throw Object.assign(new Error('Request too large'), { status: 413 });
  }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}
async function publicUser(row) {
  if (!row) return null;
  const application = await db.prepare('SELECT status FROM tailor_applications WHERE user_id=? ORDER BY submitted_at DESC LIMIT 1').get(row.id);
  const approvedTailor = application?.status === 'APPROVED' && !row.tailor_suspended;
  return {
    id: row.id, name: row.name, email: row.email, phone: row.phone, city: row.city,
    address: row.address, avatarUrl: row.avatar_type ? `/api/avatar/${encodeURIComponent(row.id)}` : '', permissions: row.is_admin ? ['ADMIN'] : approvedTailor ? ['CUSTOMER', 'TAILOR'] : ['CUSTOMER'],
    accountType: row.is_admin ? 'ADMIN' : approvedTailor ? 'CUSTOMER + TAILOR' : 'CUSTOMER',
    tailorSuspended: Boolean(row.tailor_suspended), applicationStatus: application?.status || 'NOT_APPLIED',
  };
}
async function currentUser(req) {
  const token = cookie(req, 'ed_session');
  if (!token) return null;
  return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?')
    .get(hashToken(token), Date.now());
}
async function requireUser(req, res, admin = false) {
  const user = await currentUser(req);
  if (!user) { send(res, 401, { error: 'Please log in to continue.' }); return null; }
  if (admin && !user.is_admin) { send(res, 403, { error: 'Admin access required.' }); return null; }
  return user;
}
async function passwordHash(password, salt) { return (await scrypt(password, salt, 64)).toString('hex'); }
async function createAccount({ name, email, phone, city, address = '', password, isAdmin = false, isDemo = false }) {
  const salt = randomBytes(16).toString('hex');
  const digest = await passwordHash(password, salt);
  const id = randomBytes(16).toString('hex');
  await db.prepare('INSERT INTO users (id,name,email,phone,city,address,salt,password_hash,is_admin,is_demo,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, name, email, phone, city, address, salt, digest, isAdmin, isDemo, nowIso());
  return await db.prepare('SELECT * FROM users WHERE id=?').get(id);
}
async function issueSession(user, res) {
  const token = randomBytes(32).toString('base64url');
  const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
  await db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').run(hashToken(token), user.id, expires, nowIso());
  setSessionCookie(res, token, 7 * 24 * 60 * 60);
  return await publicUser(user);
}
async function notify(userId, kind, message) {
  const preferences = await db.prepare('SELECT preferences_json FROM notification_preferences WHERE user_id=?').get(userId);
  if (preferences && JSON.parse(preferences.preferences_json).inApp === false) return;
  await db.prepare('INSERT INTO notifications (id,user_id,kind,message,created_at) VALUES (?,?,?,?,?)')
    .run(randomBytes(12).toString('hex'), userId, kind, message, nowIso());
}
const audit = async (actor, action, subject) => db.prepare('INSERT INTO audit_logs (id,actor_id,action,subject_id,created_at) VALUES (?,?,?,?,?)').run(randomBytes(12).toString('hex'), actor?.id || null, action, subject || null, nowIso());

process.env.E_DORJI_ADMIN_NAME ||= 'Amrito Ghosh';
const adminEmail = String(process.env.E_DORJI_ADMIN_EMAIL || '').trim().toLowerCase();
const adminPassword = process.env.E_DORJI_ADMIN_PASSWORD || '';
if (production && (!adminEmail || !adminPassword)) throw new Error('Production requires E_DORJI_ADMIN_EMAIL and E_DORJI_ADMIN_PASSWORD in the host environment.');

async function seedData() {
  const seeded = async key => Boolean(await db.prepare('SELECT value FROM app_settings WHERE key=?').get(key));
  if (!await seeded('featured_work_seeded')) {
    const profiles = JSON.parse(readFileSync(resolve(root, 'src/data/artisan-showcase.json'), 'utf8'));
    for (const profile of profiles) {
      const { crafts, ...tailor } = profile;
      for (const craft of crafts) await db.prepare('INSERT INTO featured_work (id,payload,created_at) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').run(`seed-${tailor.slug}-${craft.id}`, JSON.stringify({ tailor, craft }), nowIso());
    }
    await db.prepare("INSERT INTO app_settings (key,value) VALUES ('featured_work_seeded','1') ON CONFLICT(key) DO NOTHING").run();
  }
  if (!await seeded('featured_work_photos_added')) {
    const profiles = JSON.parse(readFileSync(resolve(root, 'src/data/artisan-showcase.json'), 'utf8'));
    for (const profile of profiles) for (const craft of profile.crafts) {
      const seedId = `seed-${profile.slug}-${craft.id}`;
      const row = await db.prepare('SELECT payload FROM featured_work WHERE id=?').get(seedId);
      if (!row) continue;
      const payload = JSON.parse(row.payload);
      payload.craft.imageUrl ||= craft.imageUrl;
      payload.craft.imageCredit ||= craft.imageCredit;
      await db.prepare('UPDATE featured_work SET payload=? WHERE id=?').run(JSON.stringify(payload), seedId);
    }
    await db.prepare("INSERT INTO app_settings (key,value) VALUES ('featured_work_photos_added','1') ON CONFLICT(key) DO NOTHING").run();
  }
  if (!await seeded('featured_work_customer_photos_added')) {
    const profiles = JSON.parse(readFileSync(resolve(root, 'src/data/artisan-showcase.json'), 'utf8'));
    const bySlug = new Map(profiles.map(profile => [profile.slug, profile]));
    const featured = JSON.parse(readFileSync(resolve(root, 'src/data/featured-work-seed.json'), 'utf8'));
    for (const { tailorSlug, craft } of featured) {
      const profile = bySlug.get(tailorSlug); if (!profile) continue;
      const { crafts, ...tailor } = profile;
      await db.prepare('INSERT INTO featured_work (id,payload,created_at) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').run(`seed-${tailorSlug}-${craft.id}`, JSON.stringify({ tailor, craft }), nowIso());
    }
    await db.prepare("INSERT INTO app_settings (key,value) VALUES ('featured_work_customer_photos_added','1') ON CONFLICT(key) DO NOTHING").run();
  }
}

async function provisionAdmin() {
  if (!adminEmail || !adminPassword) return;
  const existing = await db.prepare('SELECT id,is_admin FROM users WHERE lower(email)=?').get(adminEmail);
  if (existing) {
    if (!existing.is_admin) throw new Error('E_DORJI_ADMIN_EMAIL belongs to a non-admin user; choose the existing administrator email.');
    return; // Never reset a migrated administrator password at startup.
  }
  await createAccount({ name: process.env.E_DORJI_ADMIN_NAME, email: adminEmail, phone: '', city: '', password: adminPassword, isAdmin: true });
}

await db.prepare('SELECT id FROM users LIMIT 0').all();
await checkStorage();
await seedData();
await provisionAdmin();

async function api(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  const method = req.method || 'GET';
  if (['/api/register', '/api/login', '/api/admin/login', '/api/password-reset/request', '/api/password-reset/complete', '/api/contact'].includes(path)) {
    const bucket = `${req.socket.remoteAddress}:${path}`;
    const now = Date.now();
    const current = loginLimits.get(bucket) || { count: 0, windowStartedAt: now, blockedUntil: 0 };
    if (current.blockedUntil > now) return send(res, 429, { error: 'Too many attempts. Please wait 30 seconds and try again.' });
    if (now - current.windowStartedAt >= 30_000) { current.count = 0; current.windowStartedAt = now; }
    current.count += 1; loginLimits.set(bucket, current);
    if (current.count > 12) {
      current.blockedUntil = now + 30_000;
      loginLimits.set(bucket, current);
      return send(res, 429, { error: 'Too many attempts. Please wait 30 seconds and try again.' });
    }
  }
  try {
    if (path === '/api/config' && method === 'GET') return send(res, 200, { demoAccountsEnabled });
    if (path === '/api/contact' && method === 'POST') {
      const data = await body(req, 8192);
      const name = String(data.name || '').trim();
      const email = String(data.email || '').trim().toLowerCase();
      const subject = String(data.subject || '').replace(/[\r\n]+/g, ' ').trim();
      const message = String(data.message || '').trim();
      if (name.length < 2 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || subject.length < 2 || subject.length > 160 || message.length < 10 || message.length > 5000) {
        return send(res, 400, { error: 'Enter a valid name, email address, subject, and message.' });
      }
      if (!process.env.E_DORJI_MAILER_URL || !process.env.E_DORJI_MAILER_TOKEN) {
        return send(res, 503, { error: 'Contact email delivery is not configured yet.' });
      }
      const delivery = await fetch(process.env.E_DORJI_MAILER_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.E_DORJI_MAILER_TOKEN}` },
        body: JSON.stringify({
          to: process.env.E_DORJI_CONTACT_EMAIL || 'admin@edorji.com',
          replyTo: email,
          template: 'contact-message',
          name,
          subject,
          message,
        }),
      });
      if (!delivery.ok) return send(res, 503, { error: 'Contact email delivery is temporarily unavailable.' });
      return send(res, 202, { ok: true });
    }
    if (path === '/api/health' && method === 'GET') {
      await pool.query('SELECT 1');
      await checkStorage();
      return send(res, 200, { ok: true, database: 'connected', storage: 'connected' });
    }
    if (path === '/api/register' && method === 'POST') {
      const data = await body(req);
      const name = String(data.name || '').trim();
      const email = String(data.email || '').trim().toLowerCase();
      const phone = String(data.phone || '').trim();
      const city = String(data.city || '').trim();
      const password = String(data.password || '');
      if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || phone.length < 7 || city.length < 2 || password.length < 6) return send(res, 400, { error: 'Enter valid account details and a password of at least 6 characters.' });
      if ([adminEmail, 'sourav.ghosh.demo@e-dorji.local', 'rafiq.islam.demo@e-dorji.local'].includes(email)) return send(res, 400, { error: 'That email address is reserved for a system account.' });
      if (await db.prepare('SELECT id FROM users WHERE lower(email)=?').get(email)) return send(res, 409, { error: 'An account with this email already exists.' });
      const user = await createAccount({ name, email, phone, city, address: String(data.address || '').trim(), password });
      await audit(user, 'customer.registered', user.id);
      await notify(user.id, 'registration', 'Your E-Dorji customer account is ready.');
      return send(res, 201, { ok: true });
    }
    if (path === '/api/demo/customer' && method === 'POST' && demoAccountsEnabled) {
      const secondDemo = url.searchParams.get('account') === 'rafiq';
      const demoAccount = secondDemo
        ? { name: 'Rafiq Islam', email: 'rafiq.islam.demo@e-dorji.local', phone: '+880 1700-000003', orderId: 'demo-order-rafiq' }
        : { name: 'Sourav Ghosh', email: 'sourav.ghosh.demo@e-dorji.local', phone: '+880 1700-000001', orderId: 'demo-order-sourav' };
      let user = await db.prepare('SELECT * FROM users WHERE lower(email)=?').get(demoAccount.email);
      if (user && !user.is_demo) return send(res, 409, { error: 'The customer demo account is unavailable.' });
      if (!user) user = await createAccount({ name: demoAccount.name, email: demoAccount.email, phone: demoAccount.phone, city: 'Dhaka', password: randomBytes(24).toString('base64url'), isDemo: true });
      if (!await db.prepare('SELECT id FROM orders WHERE customer_id=?').get(user.id)) {
        const time = nowIso();
        await db.prepare('INSERT INTO orders (id,customer_id,tailor_name,garment,budget,needed_by,notes,design,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(demoAccount.orderId, user.id, 'Kamal Hossain', 'Panjabi', 6500, '', 'Deep maroon Panjabi with a band collar and subtle gold buttons.', '{}', 'Production started', time, time);
        await db.prepare('INSERT INTO saved_tailors (user_id,tailor_name,created_at) VALUES (?,?,?)').run(user.id, 'Nusrat Jahan Chowdhury', time);
        await db.prepare('INSERT INTO saved_tailors (user_id,tailor_name,created_at) VALUES (?,?,?)').run(user.id, 'Kamal Hossain', time);
      }
      return send(res, 200, { user: await issueSession(user, res) });
    }
    if (path === '/api/demo/admin' && method === 'POST' && demoAccountsEnabled) {
      const admin = await db.prepare('SELECT * FROM users WHERE lower(email)=? AND is_admin=TRUE').get(adminEmail);
      if (!admin) return send(res, 503, { error: 'The local admin demo is not provisioned.' });
      await audit(admin, 'demo.admin_access', admin.id);
      return send(res, 200, { user: await issueSession(admin, res) });
    }
    if ((path === '/api/login' || path === '/api/admin/login') && method === 'POST') {
      const data = await body(req);
      const identity = String(data.email || '').trim().toLowerCase();
      const user = await db.prepare('SELECT * FROM users WHERE lower(email)=? OR lower(phone)=?').get(identity, identity);
      const validRole = user && (path === '/api/admin/login' ? Boolean(user.is_admin) : true);
      const candidate = user ? await passwordHash(String(data.password || ''), user.salt) : await passwordHash(String(data.password || ''), randomBytes(16).toString('hex'));
      if (!validRole || !timingSafeEqual(Buffer.from(candidate), Buffer.from(user?.password_hash || candidate.replace(/./g, '0')))) return send(res, 401, { error: 'Email or password is incorrect.' });
      await audit(user, 'login', user.id);
      return send(res, 200, { user: await issueSession(user, res) });
    }
    if (path === '/api/password-reset/request' && method === 'POST') {
      const data = await body(req), identity = String(data.identity || '').trim().toLowerCase();
      const user = await db.prepare('SELECT * FROM users WHERE (lower(email)=? OR lower(phone)=?) AND is_admin=FALSE').get(identity, identity);
      if (!user) return send(res, 202, { ok: true, delivery: false });
      const code = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, '0');
      const codeHash = hashToken(code);
      await db.prepare('INSERT INTO password_resets (email,code_hash,expires_at,attempts) VALUES (?,?,?,0) ON CONFLICT (lower(email)) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0').run(user.email.toLowerCase(), codeHash, Date.now() + 10 * 60 * 1000);
      if (process.env.E_DORJI_MAILER_URL && process.env.E_DORJI_MAILER_TOKEN) {
        const delivery = await fetch(process.env.E_DORJI_MAILER_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.E_DORJI_MAILER_TOKEN}` }, body: JSON.stringify({ to: user.email, template: 'password-reset', code, expiresInMinutes: 10 }) });
        if (!delivery.ok) return send(res, 503, { error: 'Password reset delivery is temporarily unavailable.' });
        return send(res, 202, { ok: true, delivery: 'email' });
      }
      if (!production) return send(res, 200, { ok: true, demoCode: code });
      await db.prepare('DELETE FROM password_resets WHERE lower(email)=?').run(user.email.toLowerCase());
      return send(res, 503, { error: 'Password recovery delivery is not configured.' });
    }
    if (path === '/api/password-reset/complete' && method === 'POST') {
      const data = await body(req), identity = String(data.identity || '').trim().toLowerCase(), code = String(data.code || '').trim(), password = String(data.password || '');
      if (password.length < 6) return send(res, 400, { error: 'Choose a password of at least 6 characters.' });
      const user = await db.prepare('SELECT * FROM users WHERE (lower(email)=? OR lower(phone)=?) AND is_admin=FALSE').get(identity, identity);
      const reset = user && await db.prepare('SELECT * FROM password_resets WHERE lower(email)=?').get(user.email.toLowerCase());
      if (!reset || reset.expires_at < Date.now() || reset.attempts >= 5 || hashToken(code) !== reset.code_hash) {
        if (reset && reset.attempts < 5) await db.prepare('UPDATE password_resets SET attempts=attempts+1 WHERE lower(email)=?').run(user.email.toLowerCase());
        return send(res, 400, { error: 'That code is invalid or expired. Request a new code and try again.' });
      }
      const salt = randomBytes(16).toString('hex'), digest = await passwordHash(password, salt);
      await db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(salt, digest, user.id);
      await db.prepare('DELETE FROM password_resets WHERE lower(email)=?').run(user.email.toLowerCase());
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      await notify(user.id, 'password_reset', 'Your password was changed. Please log in with your new password.');
      await audit(user, 'password.reset', user.id);
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/logout' && method === 'POST') {
      const token = cookie(req, 'ed_session');
      if (token) await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/session' && method === 'GET') {
      const user = await currentUser(req);
      return user ? send(res, 200, { user: await publicUser(user) }) : send(res, 200, { user: null });
    }
    const avatarMatch = path.match(/^\/api\/avatar\/([a-f\d]+)$/i);
    if (avatarMatch && method === 'GET') {
      const viewer = await requireUser(req, res); if (!viewer) return;
      if (viewer.id !== avatarMatch[1]) return send(res, 403, { error: 'You can only view your own account photo.' });
      const profile = await db.prepare('SELECT avatar_type,avatar_path FROM users WHERE id=?').get(avatarMatch[1]);
      if (!profile?.avatar_path || !profile.avatar_type) return send(res, 404, { error: 'Profile photo not found.' });
      const avatar = await readImage(profile.avatar_path);
      if (!avatar) return send(res, 404, { error: 'Profile photo not found.' });
      res.writeHead(200, { 'content-type': profile.avatar_type, 'cache-control': 'private, no-cache, must-revalidate', 'x-content-type-options': 'nosniff' });
      return res.end(avatar);
    }
    if (path === '/api/public-tailors' && method === 'GET') {
      const rows = await db.prepare(`SELECT u.name,u.city,p.shop_name,p.biography,p.services,p.portfolio,p.availability
        FROM users u JOIN tailor_profiles p ON p.user_id=u.id
        WHERE u.is_admin=FALSE AND u.tailor_suspended=FALSE
        AND EXISTS (SELECT 1 FROM tailor_applications a WHERE a.user_id=u.id AND a.status='APPROVED')
        ORDER BY lower(u.name)`).all();
      return send(res, 200, { tailors: rows.map(row => ({ name: row.name, slug: row.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), city: row.city, shopName: row.shop_name, biography: row.biography, services: JSON.parse(row.services), portfolio: JSON.parse(row.portfolio), availability: row.availability, verified: true })) });
    }
    const postReviewsMatch = path.match(/^\/api\/post-reviews\/(ready-made|craft|featured|tailor)\/([a-z\d-]{3,100})$/i);
    const legacyReadyReviewsMatch = path.match(/^\/api\/ready-made\/([a-z\d-]{3,80})\/reviews$/i);
    const reviewType = postReviewsMatch?.[1].toLowerCase() || (legacyReadyReviewsMatch ? 'ready-made' : '');
    const reviewPostId = postReviewsMatch?.[2] || legacyReadyReviewsMatch?.[1];
    if (reviewPostId && ['GET', 'POST'].includes(method)) {
      let exists = false;
      if (reviewType === 'ready-made') {
        exists = readyMadeDemos.some(item => item.id === reviewPostId) || Boolean(await db.prepare('SELECT id FROM ready_made_products WHERE id=?').get(reviewPostId));
      } else if (reviewType === 'featured' || reviewType === 'craft') {
        exists = Boolean(await db.prepare('SELECT id FROM featured_work WHERE id=?').get(reviewPostId));
      } else {
        exists = showcaseProfiles.some(profile => profile.slug === reviewPostId) || directoryProfiles.some(profile => profile.slug === reviewPostId) || Boolean((await db.prepare('SELECT name FROM users').all()).some(user => slugify(user.name) === reviewPostId));
      }
      if (!exists) return send(res, 404, { error: 'This post or tailor profile was not found.' });
      const productId = reviewType === 'ready-made' ? reviewPostId : `${reviewType}:${reviewPostId}`;
      if (method === 'POST') {
        const user = await requireUser(req, res); if (!user) return;
        if (user.is_admin || !(await publicUser(user)).permissions.includes('CUSTOMER')) return send(res, 403, { error: 'Log in with a customer account to leave feedback.' });
        const data = await body(req, 8192), rating = Number(data.rating), feedback = String(data.feedback || '').trim();
        if (!Number.isInteger(rating) || rating < 1 || rating > 5 || feedback.length < 3 || feedback.length > 1000) return send(res, 400, { error: 'Choose a 1–5 star rating and enter feedback between 3 and 1000 characters.' });
        const time = nowIso();
        await db.prepare(`INSERT INTO ready_made_reviews (id,product_id,user_id,rating,feedback,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?) ON CONFLICT(product_id,user_id) DO UPDATE SET rating=excluded.rating,feedback=excluded.feedback,updated_at=excluded.updated_at`)
          .run(randomBytes(12).toString('hex'), productId, user.id, rating, feedback, time, time);
      }
      const rows = await db.prepare(`SELECT r.id,r.rating,r.feedback,r.created_at,u.name
        FROM ready_made_reviews r JOIN users u ON u.id=r.user_id WHERE r.product_id=?
        ORDER BY r.created_at DESC`).all(productId);
      return send(res, 200, { reviews: rows.map(row => ({ id: row.id, rating: row.rating, feedback: row.feedback, name: row.name, createdAt: row.created_at })) });
    }
    const readyImageMatch = path.match(/^\/api\/ready-made\/([a-f\d]{24})\/image$/i);
    if (readyImageMatch && method === 'GET') {
      const image = await db.prepare('SELECT image_type,image_path FROM ready_made_products WHERE id=?').get(readyImageMatch[1]);
      if (!image?.image_path) return send(res, 404, { error: 'Product photo not found.' });
      const imageData = await readImage(image.image_path);
      if (!imageData) return send(res, 404, { error: 'Product photo not found.' });
      res.writeHead(200, { 'content-type': image.image_type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
      return res.end(imageData);
    }
    if (path === '/api/ready-made' && method === 'GET') {
      const rows = await db.prepare(`SELECT r.*,u.name AS tailor_name,u.city,p.shop_name,u.id AS tailor_id
        FROM ready_made_products r JOIN users u ON u.id=r.user_id
        JOIN tailor_profiles p ON p.user_id=u.id
        WHERE u.is_admin=FALSE AND u.tailor_suspended=FALSE
        AND EXISTS (SELECT 1 FROM tailor_applications a WHERE a.user_id=u.id AND a.status='APPROVED')
        ORDER BY r.created_at DESC`).all();
      return send(res, 200, { items: rows.map(readyMadeJson) });
    }
    if (path === '/api/admin/tailor-profiles' && method === 'GET') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const rows = await db.prepare(`SELECT u.id,u.name,u.email,u.phone,u.city,u.tailor_suspended,
          p.shop_name,p.biography,p.services,p.portfolio,p.availability,p.public,p.verification,
          (SELECT a.status FROM tailor_applications a WHERE a.user_id=u.id ORDER BY a.submitted_at DESC LIMIT 1) AS application_status
        FROM users u LEFT JOIN tailor_profiles p ON p.user_id=u.id
        WHERE p.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM tailor_applications a WHERE a.user_id=u.id)
        ORDER BY lower(u.name)`).all();
      return send(res, 200, { profiles: rows.map(row => ({ ...row, services: JSON.parse(row.services || '[]'), portfolio: JSON.parse(row.portfolio || '[]'), public: Boolean(row.public), tailorSuspended: Boolean(row.tailor_suspended) })) });
    }
    if (path === '/api/admin/ready-made' && method === 'GET') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const rows = await db.prepare(`SELECT r.*,u.name AS tailor_name,u.city,p.shop_name,u.id AS tailor_id
        FROM ready_made_products r JOIN users u ON u.id=r.user_id
        LEFT JOIN tailor_profiles p ON p.user_id=u.id ORDER BY r.created_at DESC`).all();
      return send(res, 200, { items: rows.map(readyMadeJson) });
    }
    const adminReadyMadeMatch = path.match(/^\/api\/admin\/ready-made\/([a-f\d]{24})$/i);
    if (adminReadyMadeMatch && method === 'DELETE') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const image = await db.prepare('SELECT image_path FROM ready_made_products WHERE id=?').get(adminReadyMadeMatch[1]);
      const result = await db.prepare('DELETE FROM ready_made_products WHERE id=?').run(adminReadyMadeMatch[1]);
      if (!result.changes) return send(res, 404, { error: 'Clothing post not found.' });
      if (image?.image_path) await deleteImage(image.image_path);
      await audit(admin, 'ready_made.admin_deleted', adminReadyMadeMatch[1]);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/tailor/ready-made' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      if (!(await publicUser(user)).permissions.includes('TAILOR')) return send(res, 403, { error: 'Only approved tailors can manage ready-made items.' });
      const rows = await db.prepare('SELECT r.*,u.name AS tailor_name,u.city,p.shop_name,u.id AS tailor_id FROM ready_made_products r JOIN users u ON u.id=r.user_id LEFT JOIN tailor_profiles p ON p.user_id=u.id WHERE r.user_id=? ORDER BY r.created_at DESC').all(user.id);
      return send(res, 200, { items: rows.map(readyMadeJson) });
    }
    if (path === '/api/tailor/ready-made' && method === 'POST') {
      const user = await requireUser(req, res); if (!user) return;
      if (!(await publicUser(user)).permissions.includes('TAILOR')) return send(res, 403, { error: 'Only approved tailors can manage ready-made items.' });
      const data = await body(req, 4_250_000);
      const title = String(data.title || '').trim().slice(0, 120), description = String(data.description || '').trim().slice(0, 1000);
      const category = String(data.category || '').trim(), time = String(data.time || '').trim().slice(0, 80), price = Math.floor(Number(data.price));
      const categories = ['Borka','Saree','Lungi','Panjabi','Girls’ dress','Other'];
      if (title.length < 2 || !categories.includes(category) || description.length < 12 || !time || !Number.isSafeInteger(price) || price < 1 || price > 10000000) return send(res, 400, { error: 'Enter the item name, category, description, price, and ready or making time.' });
      const imageMatch = String(data.imageData || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!imageMatch) return send(res, 400, { error: 'Upload a product photo in JPG, PNG, or WebP format.' });
      const imageBytes = Buffer.from(imageMatch[2], 'base64');
      const imageType = imageMatch[1] === 'jpeg' ? 'image/jpeg' : `image/${imageMatch[1]}`;
      const isJpeg = imageBytes[0] === 0xff && imageBytes[1] === 0xd8 && imageBytes[2] === 0xff;
      const isPng = imageBytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
      const isWebp = imageBytes.toString('ascii', 0, 4) === 'RIFF' && imageBytes.toString('ascii', 8, 12) === 'WEBP';
      if (!imageBytes.length || imageBytes.length > 3 * 1024 * 1024 || !(imageType === 'image/jpeg' ? isJpeg : imageType === 'image/png' ? isPng : isWebp)) return send(res, 400, { error: 'Use a valid product image smaller than 3 MB.' });
      const profile = await db.prepare('SELECT public FROM tailor_profiles WHERE user_id=?').get(user.id);
      if (!profile) return send(res, 409, { error: 'Save your tailor profile before publishing products.' });
      const id = randomBytes(12).toString('hex'), timeNow = nowIso();
      const imagePath = `ready-made/${id}`;
      await uploadImage(imagePath, imageType, imageBytes);
      await db.prepare('INSERT INTO ready_made_products (id,user_id,title,category,description,price,time,image_type,image_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(id,user.id,title,category,description,price,time,imageType,imagePath,timeNow,timeNow);
      await audit(user, 'ready_made.created', id);
      const row = await db.prepare('SELECT r.*,u.name AS tailor_name,u.city,p.shop_name,u.id AS tailor_id FROM ready_made_products r JOIN users u ON u.id=r.user_id LEFT JOIN tailor_profiles p ON p.user_id=u.id WHERE r.id=?').get(id);
      return send(res, 201, { item: readyMadeJson(row) });
    }
    const readyMadeMatch = path.match(/^\/api\/tailor\/ready-made\/([a-f\d]{24})$/i);
    if (readyMadeMatch && method === 'DELETE') {
      const user = await requireUser(req, res); if (!user) return;
      if (!(await publicUser(user)).permissions.includes('TAILOR')) return send(res, 403, { error: 'Only approved tailors can manage ready-made items.' });
      const image = await db.prepare('SELECT image_path FROM ready_made_products WHERE id=? AND user_id=?').get(readyMadeMatch[1], user.id);
      const result = await db.prepare('DELETE FROM ready_made_products WHERE id=? AND user_id=?').run(readyMadeMatch[1], user.id);
      if (!result.changes) return send(res, 404, { error: 'Ready-made item not found in your listings.' });
      if (image?.image_path) await deleteImage(image.image_path);
      await audit(user, 'ready_made.deleted', readyMadeMatch[1]);
      return send(res, 200, { ok: true });
    }
    const featuredImageMatch = path.match(/^\/api\/featured-work\/([a-z\d-]+)\/image$/i);
    if (featuredImageMatch && method === 'GET') {
      const image = await db.prepare('SELECT content_type,object_path FROM featured_images WHERE item_id=?').get(featuredImageMatch[1]);
      if (!image?.object_path) return send(res, 404, { error: 'Featured photo not found.' });
      const imageData = await readImage(image.object_path);
      if (!imageData) return send(res, 404, { error: 'Featured photo not found.' });
      res.writeHead(200, { 'content-type': image.content_type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
      return res.end(imageData);
    }
    if (path === '/api/featured-work' && method === 'GET') {
      const items = (await db.prepare('SELECT f.*,i.content_type AS image_type,i.object_path FROM featured_work f LEFT JOIN featured_images i ON i.item_id=f.id ORDER BY f.created_at,f.id').all()).map(featuredWorkJson);
      return send(res, 200, { items });
    }
    if (path === '/api/admin/featured-work' && method === 'GET') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const items = (await db.prepare('SELECT f.*,i.content_type AS image_type,i.object_path FROM featured_work f LEFT JOIN featured_images i ON i.item_id=f.id ORDER BY f.created_at,f.id').all()).map(featuredWorkJson);
      return send(res, 200, { items });
    }
    if (path === '/api/admin/featured-work' && method === 'POST') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const data = await body(req, 4_250_000);
      const name = String(data.tailorName || '').trim().slice(0, 100), shopName = String(data.shopName || '').trim().slice(0, 100);
      const city = String(data.city || '').trim().slice(0, 100), biography = String(data.biography || '').trim().slice(0, 1200);
      const experience = String(data.experience || '').trim().slice(0, 120), hours = String(data.hours || '').trim().slice(0, 120);
      const craftName = String(data.craftName || '').trim().slice(0, 120), description = String(data.description || '').trim().slice(0, 1200);
      const days = String(data.days || '').trim().slice(0, 80), price = Math.floor(Number(data.price));
      const kinds = ['panjabi','saree','blouse','kurti','salwar','sherwani'];
      const kind = kinds.includes(data.kind) ? data.kind : 'panjabi';
      const color = /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : '#236653';
      const accent = /^#[0-9a-f]{6}$/i.test(data.accent) ? data.accent : '#e6c17e';
      const imageCredit = String(data.imageCredit || 'Admin supplied photo').trim().slice(0, 120);
      if (name.length < 2 || shopName.length < 2 || city.length < 2 || biography.length < 12 || !hours || craftName.length < 2 || description.length < 12 || !days || !Number.isSafeInteger(price) || price < 1 || price > 10000000) return send(res, 400, { error: 'Complete the tailor, garment, price, and working-time details.' });
      const imageMatch = String(data.imageData || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!imageMatch) return send(res, 400, { error: 'Upload a real garment photo in JPG, PNG, or WebP format.' });
      const imageBytes = Buffer.from(imageMatch[2], 'base64');
      const imageType = imageMatch[1] === 'jpeg' ? 'image/jpeg' : `image/${imageMatch[1]}`;
      const isJpeg = imageBytes[0] === 0xff && imageBytes[1] === 0xd8 && imageBytes[2] === 0xff;
      const isPng = imageBytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
      const isWebp = imageBytes.toString('ascii', 0, 4) === 'RIFF' && imageBytes.toString('ascii', 8, 12) === 'WEBP';
      if (imageBytes.length > 3 * 1024 * 1024 || imageBytes.length === 0 || !(imageType === 'image/jpeg' ? isJpeg : imageType === 'image/png' ? isPng : isWebp)) return send(res, 400, { error: 'Use a valid JPG, PNG, or WebP photo smaller than 3 MB.' });
      const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
      if (!slug) return send(res, 400, { error: 'Enter a tailor name using letters or numbers.' });
      const id = randomBytes(12).toString('hex'), craft = { id, name: { en: craftName, bn: craftName }, description: { en: description, bn: description }, price, days: { en: days, bn: days }, kind, color, accent, imageUrl: `/api/featured-work/${id}/image`, imageCredit };
      const tailor = { slug, name: { en: name, bn: name }, shop: { en: shopName, bn: shopName }, city: { en: city, bn: city }, rating: 'New', experience: { en: experience || 'Featured local artisan', bn: experience || 'নির্বাচিত স্থানীয় কারিগর' }, bio: { en: biography, bn: biography }, hours: { en: hours, bn: hours } };
      const imagePath = `featured-work/${id}`;
      await uploadImage(imagePath, imageType, imageBytes);
      await db.transaction(async tx => {
        await tx.prepare('INSERT INTO featured_work (id,payload,created_at) VALUES (?,?,?)').run(id, JSON.stringify({ tailor, craft }), nowIso());
        await tx.prepare('INSERT INTO featured_images (item_id,content_type,object_path) VALUES (?,?,?)').run(id, imageType, imagePath);
      });
      await audit(admin, 'featured_work.created', id);
      return send(res, 201, { item: { id, tailor, craft } });
    }
    const featuredWorkMatch = path.match(/^\/api\/admin\/featured-work\/([a-z\d-]+)$/i);
    if (featuredWorkMatch && method === 'DELETE') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const image = await db.prepare('SELECT object_path FROM featured_images WHERE item_id=?').get(featuredWorkMatch[1]);
      const result = await db.prepare('DELETE FROM featured_work WHERE id=?').run(featuredWorkMatch[1]);
      if (!result.changes) return send(res, 404, { error: 'Featured work item not found.' });
      if (image?.object_path) await deleteImage(image.object_path);
      await audit(admin, 'featured_work.deleted', featuredWorkMatch[1]);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/profile' && method === 'PATCH') {
      const user = await requireUser(req, res); if (!user) return;
      const data = await body(req, 4_250_000);
      const name = String(data.name || '').trim(), phone = String(data.phone || '').trim(), city = String(data.city || '').trim(), address = String(data.address || '').trim();
      if (name.length < 2 || phone.length < 7 || city.length < 2) return send(res, 400, { error: 'Enter a valid name, phone number, and city.' });
      const oldAvatar = await db.prepare('SELECT avatar_path FROM users WHERE id=?').get(user.id);
      if (data.removeAvatar === true) {
        await db.prepare("UPDATE users SET name=?,phone=?,city=?,address=?,avatar_type='',avatar_path=NULL WHERE id=?").run(name, phone, city, address, user.id);
        if (oldAvatar?.avatar_path) await deleteImage(oldAvatar.avatar_path);
      } else if (data.avatarData) {
        const imageMatch = String(data.avatarData).match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
        if (!imageMatch) return send(res, 400, { error: 'Upload a JPG, PNG, or WebP profile photo.' });
        const image = Buffer.from(imageMatch[2], 'base64'), type = imageMatch[1] === 'jpeg' ? 'image/jpeg' : `image/${imageMatch[1]}`;
        const jpegOk = image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
        const pngOk = image.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
        const webpOk = image.toString('ascii',0,4) === 'RIFF' && image.toString('ascii',8,12) === 'WEBP';
        if (!image.length || image.length > 3 * 1024 * 1024 || !(type === 'image/jpeg' ? jpegOk : type === 'image/png' ? pngOk : webpOk)) return send(res, 400, { error: 'Use a valid profile photo smaller than 3 MB.' });
        const avatarPath = `avatars/${user.id}/${Date.now()}-${randomBytes(6).toString('hex')}`;
        await uploadImage(avatarPath, type, image);
        await db.prepare('UPDATE users SET name=?,phone=?,city=?,address=?,avatar_type=?,avatar_path=? WHERE id=?').run(name, phone, city, address, type, avatarPath, user.id);
        if (oldAvatar?.avatar_path) await deleteImage(oldAvatar.avatar_path);
      } else {
        await db.prepare('UPDATE users SET name=?,phone=?,city=?,address=? WHERE id=?').run(name, phone, city, address, user.id);
      }
      return send(res, 200, { user: await publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
    }
    if (path === '/api/password' && method === 'PATCH') {
      const user = await requireUser(req, res); if (!user) return;
      const data = await body(req), oldPassword = String(data.oldPassword || ''), newPassword = String(data.newPassword || '');
      if (newPassword.length < 6) return send(res, 400, { error: 'Choose a new password of at least 6 characters.' });
      const currentHash = await passwordHash(oldPassword, user.salt);
      if (!timingSafeEqual(Buffer.from(currentHash), Buffer.from(user.password_hash))) return send(res, 400, { error: 'Your current password is incorrect.' });
      const salt = randomBytes(16).toString('hex'), digest = await passwordHash(newPassword, salt);
      await db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(salt, digest, user.id);
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      const token = randomBytes(32).toString('base64url');
      await db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').run(hashToken(token), user.id, Date.now() + 7 * 86400000, nowIso());
      setSessionCookie(res, token, 7 * 86400);
      await notify(user.id, 'password_changed', 'Your password was changed successfully.');
      await audit(user, 'password.changed', user.id);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/account' && method === 'DELETE') {
      const user = await requireUser(req, res); if (!user) return;
      const data = await body(req), digest = await passwordHash(String(data.password || ''), user.salt);
      if (!timingSafeEqual(Buffer.from(digest), Buffer.from(user.password_hash))) return send(res, 400, { error: 'Password confirmation did not match.' });
      await audit(user, 'account.deleted', user.id);
      const avatar = await db.prepare('SELECT avatar_path FROM users WHERE id=?').get(user.id);
      const productImages = await db.prepare('SELECT image_path FROM ready_made_products WHERE user_id=?').all(user.id);
      await db.prepare('UPDATE audit_logs SET actor_id=NULL WHERE actor_id=?').run(user.id);
      await db.prepare('DELETE FROM users WHERE id=?').run(user.id);
      for (const imagePath of [avatar?.avatar_path, ...productImages.map(row => row.image_path)].filter(Boolean)) {
        try { await deleteImage(imagePath); } catch (error) { console.error('Supabase Storage cleanup pending:', error?.status || error?.name || 'Error'); }
      }
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/orders' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      let rows;
      if (user.is_admin) rows = await db.prepare('SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.customer_id ORDER BY o.created_at DESC').all();
      else if ((await publicUser(user)).permissions.includes('TAILOR') && url.searchParams.get('mode') === 'tailor') rows = await db.prepare('SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.customer_id WHERE lower(o.tailor_name)=lower(?) ORDER BY o.created_at DESC').all(user.name);
      else rows = await db.prepare('SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.customer_id=? ORDER BY o.created_at DESC').all(user.id);
      return send(res, 200, { orders: rows.map(orderJson) });
    }
    if (path === '/api/orders' && method === 'POST') {
      const user = await requireUser(req, res); if (!user) return;
      if (user.is_admin) return send(res, 403, { error: 'Admin accounts cannot place customer orders.' });
      const data = await body(req), tailorName = String(data.tailor || '').trim(), garment = String(data.garment || '').trim(), fabricProvider = String(data.fabricProvider || '');
      const budget = await fixedOrderAmount(tailorName, garment);
      const neededBy = String(data.neededBy || '').slice(0, 10), notes = String(data.notes || '').trim().slice(0, 4000);
      if (tailorName.length < 2 || garment.length < 2 || !['own', 'tailor'].includes(fabricProvider) || (neededBy && !/^\d{4}-\d{2}-\d{2}$/.test(neededBy))) return send(res, 400, { error: 'Choose a tailor, garment, and fabric provider, then check the requested date.' });
      if (!Number.isSafeInteger(budget) || budget < 1 || budget > 10000000) return send(res, 400, { error: 'A fixed price is not available for this tailor and garment yet.' });
      const design = JSON.stringify(data.design && typeof data.design === 'object' ? data.design : {});
      const orderId = randomBytes(16).toString('hex'), time = nowIso();
      await db.prepare('INSERT INTO orders (id,customer_id,tailor_name,garment,fabric_provider,budget,needed_by,notes,design,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(orderId, user.id, tailorName, garment, fabricProvider, budget, neededBy, notes, design, 'New request', time, time);
      const tailor = await db.prepare('SELECT id FROM users WHERE lower(name)=lower(?) AND is_admin=FALSE').get(tailorName);
      if (tailor) await notify(tailor.id, 'order_request', `New ${garment} request from ${user.name}.`);
      await audit(user, 'order.created', orderId);
      return send(res, 201, { order: orderJson(await db.prepare('SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.id=?').get(orderId)) });
    }
    const orderMatch = path.match(/^\/api\/orders\/([a-f\d]+)$/i);
    if (orderMatch && method === 'PATCH') {
      const user = await requireUser(req, res); if (!user) return;
      const order = await db.prepare('SELECT * FROM orders WHERE id=?').get(orderMatch[1]); if (!order) return send(res, 404, { error: 'Order not found.' });
      const data = await body(req), status = String(data.status || '');
      const isOwner = order.customer_id === user.id, isAssignedTailor = !user.is_admin && (await publicUser(user)).permissions.includes('TAILOR') && order.tailor_name.toLowerCase() === user.name.toLowerCase();
      const allowed = user.is_admin || isAssignedTailor ? ['New request','Proposal sent','Production started','Ready for fitting','Delivered','Cancelled'] : isOwner && order.status === 'New request' && status === 'Cancelled' ? ['Cancelled'] : [];
      if (!allowed.includes(status)) return send(res, 403, { error: 'You do not have permission to make that order update.' });
      await db.prepare('UPDATE orders SET status=?,updated_at=? WHERE id=?').run(status, nowIso(), order.id);
      if (!isOwner) await notify(order.customer_id, 'order_updated', `Your ${order.garment} order is now: ${status}.`);
      await audit(user, 'order.status_changed', order.id);
      return send(res, 200, { order: orderJson(await db.prepare('SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.id=?').get(order.id)) });
    }
    if (path === '/api/messages' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      if (!(await publicUser(user)).permissions.includes('TAILOR')) return send(res, 403, { error: 'Only approved tailors can view tailor messages.' });
      const rows = await db.prepare(`SELECT m.id,m.message,m.created_at,u.name AS customer_name,u.email AS customer_email
        FROM tailor_messages m JOIN users u ON u.id=m.customer_id
        WHERE m.tailor_id=? ORDER BY m.created_at DESC`).all(user.id);
      return send(res, 200, { messages: rows.map(row => ({ id: row.id, message: row.message, customerName: row.customer_name, customerEmail: row.customer_email, createdAt: row.created_at })) });
    }
    if (path === '/api/messages' && method === 'POST') {
      const user = await requireUser(req, res); if (!user) return;
      if (user.is_admin || !(await publicUser(user)).permissions.includes('CUSTOMER')) return send(res, 403, { error: 'Log in with a customer account to message a tailor.' });
      const data = await body(req), tailorSlug = String(data.tailor || '').trim(), message = String(data.message || '').trim().slice(0, 3000);
      if (!/^[a-z0-9-]{3,100}$/i.test(tailorSlug) || message.length < 2) return send(res, 400, { error: 'Choose a tailor and write a message of at least 2 characters.' });
      const approvedTailors = await db.prepare(`SELECT u.id,u.name FROM users u
        JOIN tailor_applications a ON a.user_id=u.id
        WHERE u.is_admin=FALSE AND u.tailor_suspended=FALSE AND a.status='APPROVED'`).all();
      const tailor = approvedTailors.find(item => slugify(item.name) === tailorSlug);
      if (!tailor) return send(res, 404, { error: 'This approved tailor profile cannot receive messages.' });
      const messageId = randomBytes(16).toString('hex'), createdAt = nowIso();
      await db.prepare('INSERT INTO tailor_messages (id,customer_id,tailor_id,message,created_at) VALUES (?,?,?,?,?)').run(messageId, user.id, tailor.id, message, createdAt);
      await notify(tailor.id, 'customer_message', `New message from ${user.name}.`);
      await audit(user, 'tailor.message_sent', messageId);
      return send(res, 201, { message: { id: messageId, createdAt } });
    }
    if (path === '/api/saved-tailors' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      return send(res, 200, { names: (await db.prepare('SELECT tailor_name FROM saved_tailors WHERE user_id=? ORDER BY created_at DESC').all(user.id)).map(row => row.tailor_name) });
    }
    if (path === '/api/saved-tailors' && method === 'PUT') {
      const user = await requireUser(req, res); if (!user) return;
      const data = await body(req), names = Array.isArray(data.names) ? [...new Set(data.names.map(name => String(name).trim()).filter(name => name.length > 1))].slice(0, 500) : [];
      await db.transaction(async tx => {
        await tx.prepare('DELETE FROM saved_tailors WHERE user_id=?').run(user.id);
        for (const name of names) await tx.prepare('INSERT INTO saved_tailors (user_id,tailor_name,created_at) VALUES (?,?,?) ON CONFLICT(user_id,tailor_name) DO NOTHING').run(user.id, name, nowIso());
      });
      return send(res, 200, { names });
    }
    if (path === '/api/measurements' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      const row = await db.prepare('SELECT values_json,updated_at FROM measurements WHERE user_id=?').get(user.id);
      return send(res, 200, { measurements: row ? JSON.parse(row.values_json) : {}, updatedAt: row?.updated_at || null });
    }
    if (path === '/api/measurements' && method === 'PUT') {
      const user = await requireUser(req, res); if (!user) return;
      const data = await body(req), values = data.measurements && typeof data.measurements === 'object' ? data.measurements : {};
      const filtered = Object.fromEntries(Object.entries(values).filter(([key, value]) => /^[a-zA-Z][\w -]{0,40}$/.test(key) && (value === '' || /^\d+(?:\.\d{1,2})?$/.test(String(value)))).slice(0, 40));
      await db.prepare('INSERT INTO measurements (user_id,values_json,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET values_json=excluded.values_json,updated_at=excluded.updated_at').run(user.id, JSON.stringify(filtered), nowIso());
      await notify(user.id, 'measurements_updated', 'Your measurements were saved privately to your account.');
      return send(res, 200, { measurements: filtered });
    }
    if (path === '/api/tailor-applications' && method === 'POST') {
      const user = await requireUser(req, res); if (!user) return;
      if (user.is_admin) return send(res, 403, { error: 'Admin accounts cannot submit public tailor applications.' });
      const existing = await db.prepare('SELECT * FROM tailor_applications WHERE user_id=? ORDER BY submitted_at DESC LIMIT 1').get(user.id);
      if (existing && ['SUBMITTED','UNDER_REVIEW','APPROVED'].includes(existing.status)) return send(res, 409, { error: 'You already have an active tailor application.' });
      if (user.tailor_suspended) return send(res, 403, { error: 'Your tailor access is suspended. Contact support before reapplying.' });
      const data = await body(req);
      if (data.consent !== true) return send(res, 400, { error: 'Confirm the application statement before submitting.' });
      const experience = Number(data.experience);
      const specialties = Array.isArray(data.specialties) ? [...new Set(data.specialties.map(s => String(s).trim()).filter(Boolean))].slice(0, 12) : [];
      const workshop = String(data.workshop || '').trim(), portfolio = String(data.portfolio || '').trim(), introduction = String(data.introduction || '').trim();
      if (!Number.isInteger(experience) || experience < 0 || experience > 70 || specialties.length === 0 || workshop.length < 3 || introduction.length < 30) return send(res, 400, { error: 'Complete experience, specialties, workshop, and a 30-character introduction.' });
      if (portfolio && !/^https:\/\//i.test(portfolio)) return send(res, 400, { error: 'Portfolio links must use HTTPS.' });
      const id = randomBytes(16).toString('hex');
      await db.prepare(`INSERT INTO tailor_applications (id,user_id,experience,specialties,workshop,portfolio,introduction,status,submitted_at)
        VALUES (?,?,?,?,?,?,?,'SUBMITTED',?)`).run(id, user.id, experience, JSON.stringify(specialties), workshop, portfolio, introduction, nowIso());
      await notify(user.id, 'application_submitted', 'Your tailor application was submitted for review.');
      await audit(user, 'tailor.application_submitted', id);
      return send(res, 201, { application: applicationJson(await db.prepare('SELECT * FROM tailor_applications WHERE id=?').get(id)) });
    }
    if (path === '/api/tailor-applications' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      const row = await db.prepare('SELECT * FROM tailor_applications WHERE user_id=? ORDER BY submitted_at DESC LIMIT 1').get(user.id);
      return send(res, 200, { application: row ? applicationJson(row) : null });
    }
    if (path === '/api/tailor-profile' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      if (!(await publicUser(user)).permissions.includes('TAILOR')) return send(res, 403, { error: 'Only approved tailors can manage a tailor profile.' });
      const profile = await db.prepare('SELECT * FROM tailor_profiles WHERE user_id=?').get(user.id);
      return send(res, 200, { profile: profile ? tailorProfileJson(profile) : { shopName: '', biography: '', services: [], portfolio: [], availability: 'available', public: false, verification: 'verified' } });
    }
    if (path === '/api/tailor-profile' && method === 'PATCH') {
      const user = await requireUser(req, res); if (!user) return;
      if (!(await publicUser(user)).permissions.includes('TAILOR')) return send(res, 403, { error: 'Only approved tailors can manage a tailor profile.' });
      const data = await body(req), shopName = String(data.shopName || '').trim().slice(0, 100), biography = String(data.biography || '').trim().slice(0, 3000);
      const services = Array.isArray(data.services) ? [...new Set(data.services.map(item => String(item).trim()).filter(Boolean))].slice(0, 40) : [];
      const portfolio = Array.isArray(data.portfolio) ? [...new Set(data.portfolio.map(item => String(item).trim()).filter(item => /^https:\/\//i.test(item)))].slice(0, 30) : [];
      const availability = ['available','limited','unavailable'].includes(data.availability) ? data.availability : 'available';
      await db.prepare(`INSERT INTO tailor_profiles (user_id,shop_name,biography,services,portfolio,availability,public,verification)
        VALUES (?,?,?,?,?,?,?,'verified') ON CONFLICT(user_id) DO UPDATE SET shop_name=excluded.shop_name,biography=excluded.biography,services=excluded.services,portfolio=excluded.portfolio,availability=excluded.availability,public=excluded.public`).run(user.id, shopName, biography, JSON.stringify(services), JSON.stringify(portfolio), availability, data.public === true);
      await notify(user.id, 'tailor_profile_updated', 'Your tailor profile was updated.');
      return send(res, 200, { profile: tailorProfileJson(await db.prepare('SELECT * FROM tailor_profiles WHERE user_id=?').get(user.id)) });
    }
    if (path === '/api/admin/applications' && method === 'GET') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const status = String(url.searchParams.get('status') || '').toUpperCase();
      const query = `SELECT a.*,u.name,u.email,u.phone,u.city FROM tailor_applications a JOIN users u ON u.id=a.user_id ${['SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','NEEDS_INFORMATION'].includes(status) ? 'WHERE a.status=?' : ''} ORDER BY a.submitted_at DESC`;
      const rows = status ? await db.prepare(query).all(status) : await db.prepare(query).all();
      return send(res, 200, { applications: rows.map(applicationJson) });
    }
    const reviewMatch = path.match(/^\/api\/admin\/applications\/([a-f\d]+)$/i);
    const noteMatch = path.match(/^\/api\/admin\/applications\/([a-f\d]+)\/notes$/i);
    if (noteMatch && method === 'PATCH') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const row = await db.prepare('SELECT * FROM tailor_applications WHERE id=?').get(noteMatch[1]);
      if (!row) return send(res, 404, { error: 'Application not found.' });
      const data = await body(req), note = String(data.internalNote || '').trim().slice(0, 2000);
      await db.prepare('UPDATE tailor_applications SET internal_note=? WHERE id=?').run(note, row.id);
      await audit(admin, 'tailor.application_note_updated', row.id);
      return send(res, 200, { ok: true, internalNote: note });
    }
    if (reviewMatch && method === 'PATCH') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const data = await body(req), status = String(data.status || '').toUpperCase();
      const allowed = ['UNDER_REVIEW','APPROVED','REJECTED','NEEDS_INFORMATION'];
      if (!allowed.includes(status)) return send(res, 400, { error: 'Choose a valid application status.' });
      const row = await db.prepare('SELECT * FROM tailor_applications WHERE id=?').get(reviewMatch[1]);
      if (!row) return send(res, 404, { error: 'Application not found.' });
      const message = String(data.message || '').trim().slice(0, 2000);
      await db.prepare('UPDATE tailor_applications SET status=?,review_message=?,internal_note=?,reviewed_at=? WHERE id=?').run(status, message, String(data.internalNote || '').trim().slice(0, 2000), nowIso(), row.id);
      if (status === 'APPROVED') {
        await db.prepare(`INSERT INTO tailor_profiles (user_id,verification) VALUES (?,'verified') ON CONFLICT(user_id) DO UPDATE SET verification='verified'`).run(row.user_id);
      }
      const messages = { UNDER_REVIEW: 'Your tailor application is under review.', APPROVED: 'Congratulations! Your tailor application is approved. Your account now has customer and tailor access.', REJECTED: message || 'Your tailor application was not approved. You can update it and apply again.', NEEDS_INFORMATION: message || 'The team needs more information to review your tailor application.' };
      await notify(row.user_id, `application_${status.toLowerCase()}`, messages[status]);
      await audit(admin, `tailor.application_${status.toLowerCase()}`, row.id);
      return send(res, 200, { application: applicationJson(await db.prepare('SELECT a.*,u.name,u.email,u.phone,u.city FROM tailor_applications a JOIN users u ON u.id=a.user_id WHERE a.id=?').get(row.id)) });
    }
    if (path === '/api/notifications' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      return send(res, 200, { notifications: await db.prepare('SELECT id,kind,message,created_at AS createdAt,read_at AS readAt FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(user.id) });
    }
    if (path === '/api/notifications/read' && method === 'POST') {
      const user = await requireUser(req, res); if (!user) return;
      await db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(nowIso(), user.id);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/notification-preferences' && method === 'GET') {
      const user = await requireUser(req, res); if (!user) return;
      const row = await db.prepare('SELECT preferences_json FROM notification_preferences WHERE user_id=?').get(user.id);
      return send(res, 200, { preferences: row ? JSON.parse(row.preferences_json) : { inApp: true, email: false, sms: false } });
    }
    if (path === '/api/notification-preferences' && method === 'PUT') {
      const user = await requireUser(req, res); if (!user) return;
      const data = await body(req), preferences = { inApp: data.inApp !== false, email: data.email === true, sms: data.sms === true };
      await db.prepare('INSERT INTO notification_preferences (user_id,preferences_json,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET preferences_json=excluded.preferences_json,updated_at=excluded.updated_at').run(user.id, JSON.stringify(preferences), nowIso());
      return send(res, 200, { preferences });
    }
    if (path === '/api/admin/summary' && method === 'GET') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const count = async (sql, ...args) => Number((await db.prepare(sql).get(...args)).count);
      const [customers, applications, pending, approved, rejected, suspended] = await Promise.all([
        count('SELECT COUNT(*) AS count FROM users WHERE is_admin=FALSE'), count('SELECT COUNT(*) AS count FROM tailor_applications'),
        count("SELECT COUNT(*) AS count FROM tailor_applications WHERE status IN ('SUBMITTED','UNDER_REVIEW')"),
        count("SELECT COUNT(*) AS count FROM tailor_applications WHERE status='APPROVED'"),
        count("SELECT COUNT(*) AS count FROM tailor_applications WHERE status='REJECTED'"),
        count('SELECT COUNT(*) AS count FROM users WHERE tailor_suspended=TRUE'),
      ]);
      return send(res, 200, { customers, applications, pending, approved, rejected, suspended });
    }
    if (path === '/api/admin/customers' && method === 'GET') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      return send(res, 200, { users: await Promise.all((await db.prepare('SELECT * FROM users WHERE is_admin=FALSE ORDER BY created_at DESC').all()).map(row => publicUser(row))) });
    }
    const customerMatch = path.match(/^\/api\/admin\/customers\/([a-f\d]+)$/i);
    if (customerMatch && method === 'PATCH') {
      const admin = await requireUser(req, res, true); if (!admin) return;
      const user = await db.prepare('SELECT * FROM users WHERE id=? AND is_admin=FALSE').get(customerMatch[1]);
      if (!user) return send(res, 404, { error: 'Customer account not found.' });
      const data = await body(req);
      if (data.isAdmin === true) {
        await db.prepare('UPDATE users SET is_admin=TRUE WHERE id=?').run(user.id);
        await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
        await audit(admin, 'customer.promoted_to_admin', user.id);
        return send(res, 200, { user: await publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
      }
      const suspended = Boolean(data.tailorSuspended);
      await db.prepare('UPDATE users SET tailor_suspended=? WHERE id=?').run(suspended, user.id);
      await notify(user.id, suspended ? 'tailor_suspended' : 'tailor_reactivated', suspended ? 'Your tailor access has been suspended. Your customer account remains active.' : 'Your tailor access has been reactivated.');
      await audit(admin, suspended ? 'tailor.suspended' : 'tailor.reactivated', user.id);
      return send(res, 200, { user: await publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
    }
    return send(res, 404, { error: 'Not found.' });
  } catch (error) {
    console.error('API request failed:', path, error?.code || error?.name || 'Error');
    return send(res, error.status || 500, { error: error.status ? error.message : 'The request could not be completed.' });
  }
}
const loginLimits = new Map();
function applicationJson(row) {
  return { id: row.id, userId: row.user_id, name: row.name, email: row.email, phone: row.phone, city: row.city, experience: row.experience, specialties: JSON.parse(row.specialties), workshop: row.workshop, portfolio: row.portfolio, introduction: row.introduction, status: row.status, reviewMessage: row.review_message, internalNote: row.internal_note, submittedAt: row.submitted_at, reviewedAt: row.reviewed_at };
}
function orderJson(row) {
  return { id: row.id, customerId: row.customer_id, customerName: row.customer_name, customerEmail: row.customer_email, tailor: row.tailor_name, garment: row.garment, fabricProvider: row.fabric_provider || 'own', budget: row.budget, neededBy: row.needed_by, notes: row.notes, design: JSON.parse(row.design || '{}'), status: row.status, createdAt: row.created_at, updatedAt: row.updated_at };
}
function tailorProfileJson(row) {
  return { shopName: row.shop_name, biography: row.biography, services: JSON.parse(row.services || '[]'), portfolio: JSON.parse(row.portfolio || '[]'), availability: row.availability, public: Boolean(row.public), verification: row.verification };
}
function featuredWorkJson(row) {
  const item = { id: row.id, ...JSON.parse(row.payload) };
  if (row.image_type) item.craft.imageUrl = `/api/featured-work/${encodeURIComponent(row.id)}/image`;
  return item;
}
function readyMadeJson(row) {
  return {
    id: row.id, title: row.title, category: row.category, description: row.description,
    price: row.price, time: row.time, imageUrl: `/api/ready-made/${encodeURIComponent(row.id)}/image`,
    tailor: { id: row.tailor_id, name: row.tailor_name, city: row.city, shop: row.shop_name || '', slug: row.tailor_name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }
  };
}

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.startsWith('/api/')) return api(req, res);
  if (path === '/admin/login' || path === '/admin/login/') req.url = '/admin-login.html';
  if (!production) return vite.middlewares(req, res, error => {
    if (error) { console.error(error); res.statusCode = 500; res.end('Vite error'); }
  });
  let filePath = resolve(root, 'dist', `.${new URL(req.url, 'http://localhost').pathname}`);
  if (!filePath.startsWith(resolve(root, 'dist'))) { res.writeHead(403); return res.end('Forbidden'); }
  if (new URL(req.url, 'http://localhost').pathname.endsWith('/')) filePath = join(filePath, 'index.html');
  try {
    const { readFile } = await import('node:fs/promises');
    const file = await readFile(filePath);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
    res.writeHead(200, { 'content-type': types[extname(filePath)] || 'application/octet-stream' }); res.end(file);
  } catch { res.writeHead(404); res.end('Not found'); }
});
const vite = !production ? await import('vite').then(({ createServer }) => createServer({ server: { middlewareMode: true }, appType: 'spa' })) : null;
const host = process.env.HOST || (production ? '0.0.0.0' : '127.0.0.1');
server.listen(Number(process.env.PORT) || 5173, host, () => {
  console.log(`E-Dorji ${production ? 'production' : 'development'} server listening on http://${host}:${process.env.PORT || 5173}`);
});
async function stop() { await vite?.close(); server.close(async () => { await db.close(); process.exit(0); }); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
