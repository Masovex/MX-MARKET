'use strict';
/* API JSON de la plateforme : comptes, catalogue, commandes, livraison, administration. */
const crypto = require('node:crypto');
const { db, tx, fold } = require('./db');

const PROD = process.env.NODE_ENV === 'production';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const now = () => Date.now();

class ApiError extends Error { constructor(status, code, msg) { super(msg || code); this.status = status; this.code = code; } }
const bad = (msg, code) => new ApiError(400, code || 'invalid', msg);

/* ---------- utilitaires ---------- */
function send(res, status, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(body);
}
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new ApiError(413, 'too_large', 'Requête trop volumineuse')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); }
      catch (e) { reject(bad('JSON invalide')); }
    });
    req.on('error', reject);
  });
}
function str(v, min, max, label) {
  if (typeof v !== 'string') throw bad(label + ' manquant');
  const s = v.trim().replace(/[\u0000-\u001f\u007f]/g, ' ');
  if (s.length < min || s.length > max) throw bad(label + ' : entre ' + min + ' et ' + max + ' caractères');
  return s;
}
function optStr(v, max, label) { if (v === undefined || v === null || v === '') return ''; return str(v, 0, max, label); }
function int(v, min, max, label) {
  const n = typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(label + ' invalide');
  return n;
}
function normPhone(v) {
  let d = String(v || '').replace(/[^\d]/g, '');
  if (d.length === 11 && d.startsWith('226')) return d;
  if (d.length === 8) return '226' + d;
  throw bad('Numéro de téléphone invalide (8 chiffres du Burkina Faso)', 'phone');
}
function password(v) {
  if (typeof v !== 'string' || v.length < 6 || v.length > 72) throw bad('Le code secret doit contenir au moins 6 caractères');
  return v;
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }
function audit(actor, action, detail) { db.prepare('INSERT INTO audit(at, actor_id, action, detail) VALUES (?,?,?,?)').run(now(), actor ? actor.id : null, action, detail || ''); }

/* limitation du nombre de tentatives par adresse IP */
const hits = new Map();
function limit(ip, key, max, windowMs) {
  const k = key + '|' + ip, t = now(), arr = (hits.get(k) || []).filter(x => t - x < windowMs);
  if (arr.length >= max) throw new ApiError(429, 'rate_limited', 'Trop de tentatives, réessayez dans quelques minutes');
  arr.push(t); hits.set(k, arr);
}
setInterval(() => { const t = now(); for (const [k, a] of hits) if (!a.some(x => t - x < 3600e3)) hits.delete(k); }, 600e3).unref();

/* ---------- session ---------- */
function parseCookies(req) {
  const o = {}; (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); }); return o;
}
function cookie(token, maxAge) {
  return 'sid=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAge + (PROD ? '; Secure' : '');
}
function currentUser(req) {
  const tok = parseCookies(req).sid; if (!tok || !/^[0-9a-f]{64}$/.test(tok)) return null;
  const row = db.prepare('SELECT u.id, u.phone, u.name, u.role, u.active, u.is_demo, u.is_guest, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(sha(tok));
  if (!row || row.expires_at < now() || !row.active) return null;
  return row;
}
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha(token), userId, now() + SESSION_MS);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  return token;
}

/* ---------- formatage ---------- */
const STATUS_FR = { placed: 'Envoyée', accepted: 'Acceptée', ready: 'Prête', on_the_way: 'En route', delivered: 'Terminée', cancelled: 'Annulée', rejected: 'Refusée' };
function orderShape(o, role) {
  const items = db.prepare('SELECT product_id, name, unit, price, qty FROM order_items WHERE order_id = ?').all(o.id);
  const m = db.prepare('SELECT m.name AS name, m.address AS address, m.user_id AS uid, u.phone AS phone FROM merchants m JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(o.merchant_id) || {};
  const client = db.prepare('SELECT name, phone FROM users WHERE id = ?').get(o.client_id) || {};
  const out = {
    id: o.id, code: o.code, status: o.status, status_label: STATUS_FR[o.status], merchant_id: o.merchant_id, merchant_name: m.name, merchant_address: m.address, merchant_phone: m.phone,
    zone_id: o.zone_id, mode: o.mode, payment_method: o.payment_method, payment_status: o.payment_status, payment_ref: o.payment_ref, subtotal: o.subtotal, total: o.total,
    note: o.note, reason: o.reason, created_at: o.created_at, updated_at: o.updated_at, items,
    address: o.address, landmark: o.landmark, lat: o.lat, lng: o.lng, contact_phone: o.contact_phone
  };
  if (role === 'client') out.merchant_pay = m.uid ? contactSet(m.uid).pay : [];
  if (role === 'merchant' || role === 'admin') out.client_name = client.name;
  if (role === 'admin') out.client_phone = client.phone;
  if (role === 'client' && o.status === 'delivered') { const rv = db.prepare('SELECT rating, comment FROM reviews WHERE order_id = ?').get(o.id); out.review = rv || null; }
  return out;
}
const money = n => Number(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ') + ' FCFA';
const LOG = (orderId, actor, event) => db.prepare('INSERT INTO order_events(order_id, at, actor_id, event) VALUES (?,?,?,?)').run(orderId, now(), actor ? actor.id : null, event);
function restoreStock(orderId) {
  for (const it of db.prepare('SELECT product_id, qty FROM order_items WHERE order_id = ?').all(orderId)) db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(it.qty, it.product_id);
}
/* Notifications : si NOTIFY_WEBHOOK_URL est défini, chaque événement est envoyé en POST JSON {event, to, text} à votre passerelle
   (SMS, WhatsApp Business, n8n, Make, fonction Twilio…). Sans cette variable, rien n'est envoyé : l'application reste utilisable. */
function notify(event, phone, text) {
  const url = process.env.NOTIFY_WEBHOOK_URL; if (!url || !phone) return;
  const h = { 'Content-Type': 'application/json' }; if (process.env.NOTIFY_WEBHOOK_TOKEN) h.Authorization = 'Bearer ' + process.env.NOTIFY_WEBHOOK_TOKEN;
  fetch(url, { method: 'POST', headers: h, body: JSON.stringify({ event, to: phone, text, app: 'MX-Market' }), signal: AbortSignal.timeout(5000) }).catch(e => console.error('notify:', e.message));
}
const CLIENT_MSG = { accepted: 'a été acceptée', ready: 'est prête', delivered: 'est livrée. Merci ! Laissez un avis dans « Mes commandes ».', rejected: 'a été refusée' };
function move(orderId, from, to, actor, extra) {
  const sets = ['status = ?', 'updated_at = ?'], args = [to, now()];
  for (const k of Object.keys(extra || {})) { sets.push(k + ' = ?'); args.push(extra[k]); }
  args.push(orderId, ...from);
  const r = db.prepare('UPDATE orders SET ' + sets.join(', ') + ' WHERE id = ? AND status IN (' + from.map(() => '?').join(',') + ')').run(...args);
  if (!r.changes) throw new ApiError(409, 'bad_state', 'Cette commande ne peut plus passer à cet état');
  LOG(orderId, actor, to);
  if (CLIENT_MSG[to]) { const o = db.prepare('SELECT o.code, o.contact_phone, m.name FROM orders o JOIN merchants m ON m.id = o.merchant_id WHERE o.id = ?').get(orderId); if (o) notify('order_' + to, o.contact_phone, 'MX-Market : votre commande #' + o.code + ' chez ' + o.name + ' ' + CLIENT_MSG[to]); }
}
function getOrder(id) { const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id); if (!o) throw new ApiError(404, 'not_found', 'Commande introuvable'); return o; }

/** Vérifie qu'une catégorie existe, est active, du bon type, et accessible à cette boutique. */
function checkCategory(v, kind, merchant) {
  const id = int(v, 1, 1e9, 'catégorie'), cat = db.prepare('SELECT * FROM categories WHERE id = ? AND kind = ? AND active = 1').get(id, kind);
  if (!cat) throw bad('Catégorie inconnue');
  if (kind === 'product' && cat.restricted) {
    const mc = merchant && merchant.category_id ? db.prepare('SELECT restricted FROM categories WHERE id = ?').get(merchant.category_id) : null;
    if (!mc || !mc.restricted) throw new ApiError(403, 'restricted', 'Cette catégorie est réservée aux boutiques disposant d\'une autorisation d\'exercer');
  }
  return id;
}
function myMerchant(u) {
  const m = db.prepare('SELECT * FROM merchants WHERE user_id = ?').get(u.id);
  if (!m) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  if (m.status !== 'approved') throw new ApiError(403, 'not_approved', 'Boutique non validée');
  return m;
}
/** Compte léger créé à la volée pour une commande sans inscription (non connectable par téléphone). */
function createGuest(name) {
  const salt = crypto.randomBytes(16).toString('hex'), phone = 'g' + crypto.randomBytes(5).toString('hex');
  const id = Number(db.prepare("INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at, is_guest) VALUES (?,?,'client',?,?,?,1)").run(phone, name, crypto.randomBytes(32).toString('hex'), salt, now()).lastInsertRowid);
  return { id, is_demo: 0 };
}
const PAY_LABELS = ['Orange Money', 'Moov Money', 'Wave', 'Coris Money', 'Autre'];
/** Numéros multiples : comptes de paiement (kind 'pay') et téléphones supplémentaires (kind 'phone'), pour boutiques et livreurs. */
const MAX_CONTACTS = { pay: 4, phone: 3 };
function contactSet(uid) {
  const rows = db.prepare('SELECT id, kind, label, number FROM contacts WHERE user_id = ? ORDER BY position, id').all(uid);
  return { pay: rows.filter(r => r.kind === 'pay').map(r => ({ id: r.id, label: r.label, number: r.number })), phones: rows.filter(r => r.kind === 'phone').map(r => ({ id: r.id, label: r.label, number: r.number })) };
}
function addContact(uid, kind, label, number) {
  const n = db.prepare('SELECT COUNT(*) n FROM contacts WHERE user_id = ? AND kind = ?').get(uid, kind).n;
  if (n >= MAX_CONTACTS[kind]) throw new ApiError(409, 'max', kind === 'pay' ? 'Maximum ' + MAX_CONTACTS.pay + ' comptes de paiement' : 'Maximum ' + MAX_CONTACTS.phone + ' numéros supplémentaires');
  const num = normPhone(number);
  if (db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND kind = ? AND number = ? AND label = ?').get(uid, kind, num, label)) throw new ApiError(409, 'exists', 'Ce numéro est déjà enregistré');
  return Number(db.prepare('INSERT INTO contacts(user_id, kind, label, number, position) VALUES (?,?,?,?,?)').run(uid, kind, label, num, n).lastInsertRowid);
}
/* Images : stockées en base (JPEG/PNG/WebP réduits par le navigateur avant envoi). Le contenu est vérifié par ses premiers octets. */
const IMG_MAX = 350 * 1024;
function parseImage(v) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(typeof v === 'string' ? v : '');
  if (!m) throw bad('Image invalide (JPEG, PNG ou WebP)');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 100 || buf.length > IMG_MAX) throw bad('Image trop lourde (maximum 350 Ko)');
  const ok = m[1] === 'image/jpeg' ? buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF : m[1] === 'image/png' ? buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47])) : buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP';
  if (!ok) throw bad('Le fichier n\'est pas une vraie image');
  return { mime: m[1], buf };
}
function saveImage(img) { return Number(db.prepare('INSERT INTO images(mime, data, created_at) VALUES (?,?,?)').run(img.mime, img.buf, now()).lastInsertRowid); }
function dropImage(id) { if (id) db.prepare('DELETE FROM images WHERE id = ?').run(id); }
function serveImage(req, res, id) {
  const r = db.prepare('SELECT mime, data FROM images WHERE id = ?').get(id);
  if (!r) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Introuvable'); }
  res.writeHead(200, { 'Content-Type': r.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Length': r.data.length });
  res.end(req.method === 'HEAD' ? undefined : Buffer.from(r.data));
}
/** Filtre de recherche : tous les mots saisis doivent apparaître (sans tenir compte des accents ni des majuscules). */
function searchClause(q, cols, args) {
  const words = fold(q).split(/\s+/).filter(Boolean).slice(0, 5); let sql = '';
  for (const w of words) { sql += ' AND (' + cols.map(c => "fold(" + c + ") LIKE ? ESCAPE '\\'").join(' OR ') + ')'; const like = '%' + w.replace(/[\\%_]/g, x => '\\' + x) + '%'; cols.forEach(() => args.push(like)); }
  return sql;
}
function addMonths(ts, n) { const d = new Date(ts); d.setMonth(d.getMonth() + n); return d.getTime(); }
function subInfo(m) { const t = now(); return { plan: m.plan, until: m.sub_until, active: m.sub_until > t, days_left: Math.max(0, Math.ceil((m.sub_until - t) / 86400e3)) }; }
function courierTrialMonths() { const p = db.prepare("SELECT months FROM plans WHERE code = 'c_trial'").get(); return p ? p.months : 1; }
function trialMonths() { const p = db.prepare("SELECT months FROM plans WHERE code = 'trial'").get(); return p ? p.months : 1; }
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function orderCode() { let s = ''; const b = crypto.randomBytes(6); for (let i = 0; i < 6; i++) s += CODE_CHARS[b[i] % CODE_CHARS.length]; return s; }

/* ---------- routes ---------- */
const routes = [];
function route(method, pattern, roles, fn, bodyLimit) { routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn, bodyLimit }); }
const R = (...r) => r;

/* public */
route('GET', '/api/config', null, () => ({ pay_number: process.env.PAY_NUMBER || '', pay_label: process.env.PAY_LABEL || 'Mobile Money', support_phone: process.env.SUPPORT_PHONE || '22673722066', pay_labels: PAY_LABELS }));
route('GET', '/api/plans', null, () => ({ plans: db.prepare('SELECT code, name, months, price FROM plans WHERE active = 1 AND kind = \'merchant\' ORDER BY position').all() }));
const seesDemo = u => !!u && (u.role === 'admin' || !!u.is_demo);
route('GET', '/api/zones', null, c => ({ zones: db.prepare('SELECT id, name FROM zones WHERE active = 1 AND (is_demo = 0 OR ?) ORDER BY name').all(seesDemo(c.user) ? 1 : 0) }));
const visibleShop = c => " m.status = 'approved' AND m.sub_until > " + now() + " AND (zz.is_demo = 0 OR " + (seesDemo(c.user) ? 1 : 0) + ")";
const rotation = () => Math.floor(now() / 86400e3);   // l'ordre des boutiques « à la une » tourne chaque jour
/* À la une : boutiques et produits mis en avant, visibles et en stock. */
route('GET', '/api/featured', null, c => {
  const z = c.url.searchParams.get('zone_id'), args = [], zs = z ? ' AND m.zone_id = ?' : ''; if (z) args.push(int(z, 1, 1e9, 'zone'));
  const t = now(), rot = rotation();
  const merchants = db.prepare("SELECT m.id, m.name, m.address, m.description, m.is_open, m.zone_id, m.category_id, m.logo_id, m.verified, 1 AS featured, c.name AS category, zz.name AS zone FROM merchants m LEFT JOIN categories c ON c.id = m.category_id JOIN zones zz ON zz.id = m.zone_id WHERE" + visibleShop(c) + " AND m.promo_until > " + t + zs + " ORDER BY (m.id * 7919 + " + rot + ") % 97 LIMIT 8").all(...args);
  const products = db.prepare("SELECT p.id, p.name, p.unit, p.price, p.old_price, p.stock, p.image_id, p.category_id, m.id AS merchant_id, m.name AS merchant_name, m.is_open, m.zone_id, m.logo_id, 1 AS featured FROM products p JOIN merchants m ON m.id = p.merchant_id JOIN zones zz ON zz.id = m.zone_id WHERE p.active = 1 AND p.promo = 1 AND p.stock > 0 AND" + visibleShop(c) + " AND m.promo_until > " + t + zs + " ORDER BY (p.id * 7919 + " + rot + ") % 97 LIMIT 8").all(...args);
  return { merchants, products };
});
/* Annonces de MASOVEX, par public (clients, commerçants, livreurs). */
route('GET', '/api/announcements', null, c => {
  const aud = c.user ? (c.user.role === 'merchant' ? 'merchants' : c.user.role === 'courier' ? 'couriers' : 'clients') : 'clients';
  return { announcements: db.prepare("SELECT id, text FROM announcements WHERE audience IN ('all', ?) ORDER BY id DESC LIMIT 3").all(aud) };
});
route('GET', '/api/merchants', null, c => {
  const sp = c.url.searchParams, z = sp.get('zone_id'), cat = sp.get('category_id'), q = (sp.get('q') || '').slice(0, 60), args = [];
  const lim = Math.min(Number(sp.get('limit')) || 60, 100), off = Math.max(Number(sp.get('offset')) || 0, 0);
  let sql = "SELECT m.id, m.name, m.address, m.description, m.is_open, m.zone_id, m.category_id, m.logo_id, m.verified, (m.promo_until > " + now() + ") AS featured, (SELECT ROUND(AVG(rating), 1) FROM reviews r WHERE r.merchant_id = m.id) AS rating, (SELECT COUNT(*) FROM reviews r WHERE r.merchant_id = m.id) AS reviews, c.name AS category, zz.name AS zone FROM merchants m LEFT JOIN categories c ON c.id = m.category_id JOIN zones zz ON zz.id = m.zone_id WHERE" + visibleShop(c);
  if (z) { sql += ' AND m.zone_id = ?'; args.push(int(z, 1, 1e9, 'zone')); }
  if (cat) { sql += ' AND m.category_id = ?'; args.push(int(cat, 1, 1e9, 'catégorie')); }
  if (q) sql += searchClause(q, ['m.name', 'm.address', 'm.description', 'c.name', 'zz.name', "(SELECT group_concat(p.name, ' ') FROM products p WHERE p.merchant_id = m.id AND p.active = 1)"], args);
  const total = db.prepare('SELECT COUNT(*) n FROM (' + sql + ')').get(...args).n;
  return { total, merchants: db.prepare(sql + ' ORDER BY featured DESC, m.is_open DESC, CASE WHEN featured THEN (m.id * 7919 + ' + rotation() + ') % 97 ELSE 0 END, m.name LIMIT ? OFFSET ?').all(...args, lim, off) };
});
route('GET', '/api/products', null, c => {
  const sp = c.url.searchParams, z = sp.get('zone_id'), cat = sp.get('category_id'), q = (sp.get('q') || '').slice(0, 60), args = [];
  const lim = Math.min(Number(sp.get('limit')) || 40, 100), off = Math.max(Number(sp.get('offset')) || 0, 0);
  let sql = "SELECT p.id, p.name, p.unit, p.price, p.old_price, p.stock, p.image_id, p.category_id, pc.name AS category, m.id AS merchant_id, m.name AS merchant_name, m.is_open, m.zone_id, m.logo_id, (p.promo = 1 AND m.promo_until > " + now() + ") AS featured FROM products p JOIN merchants m ON m.id = p.merchant_id LEFT JOIN categories pc ON pc.id = p.category_id JOIN zones zz ON zz.id = m.zone_id WHERE p.active = 1 AND" + visibleShop(c);
  if (z) { sql += ' AND m.zone_id = ?'; args.push(int(z, 1, 1e9, 'zone')); }
  if (cat) { sql += ' AND p.category_id = ?'; args.push(int(cat, 1, 1e9, 'catégorie')); }
  if (q) sql += searchClause(q, ['p.name', 'pc.name', 'm.name'], args);
  const total = db.prepare('SELECT COUNT(*) n FROM (' + sql + ')').get(...args).n;
  return { total, products: db.prepare(sql + ' ORDER BY (p.stock > 0) DESC, featured DESC, m.is_open DESC, p.name, p.price LIMIT ? OFFSET ?').all(...args, lim, off) };
});
route('GET', '/api/categories', null, () => {
  const q = k => db.prepare('SELECT id, name, restricted FROM categories WHERE kind = ? AND active = 1 ORDER BY position, name').all(k);
  return { shop: q('shop'), product: q('product') };
});
route('GET', '/api/merchants/:id/products', null, c => {
  const m = db.prepare("SELECT m.id, m.user_id, m.name, m.address, m.description, m.is_open, m.zone_id, m.logo_id, m.verified, m.sub_until, (m.promo_until > " + now() + ") AS featured, (SELECT ROUND(AVG(rating), 1) FROM reviews r WHERE r.merchant_id = m.id) AS rating, (SELECT COUNT(*) FROM reviews r WHERE r.merchant_id = m.id) AS reviews, u.phone AS phone FROM merchants m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.status = 'approved'").get(int(c.params.id, 1, 1e9, 'boutique'));
  if (!m || m.sub_until <= now()) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  const z = db.prepare('SELECT is_demo FROM zones WHERE id = ?').get(m.zone_id);
  if (z && z.is_demo && !seesDemo(c.user)) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  delete m.sub_until; const cs = contactSet(m.user_id); delete m.user_id; m.pay = cs.pay; m.phones = cs.phones;
  return { merchant: m, products: db.prepare('SELECT p.id, p.name, p.unit, p.price, p.old_price, p.stock, p.image_id, p.category_id, c.name AS category FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.merchant_id = ? AND p.active = 1 ORDER BY COALESCE(c.position, 999), p.name').all(m.id) };
});

/* comptes */
route('POST', '/api/register', null, c => {
  limit(c.ip, 'reg', 10, 3600e3);
  const name = str(c.body.name, 2, 60, 'Nom'), phone = normPhone(c.body.phone), pw = password(c.body.password);
  const salt = crypto.randomBytes(16).toString('hex');
  try { db.prepare("INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at) VALUES (?,?,'client',?,?,?)").run(phone, name, hashPw(pw, salt), salt, now()); }
  catch (e) { if (/UNIQUE/.test(String(e.message))) throw new ApiError(409, 'exists', 'Ce numéro a déjà un compte'); throw e; }
  const u = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
  return { status: 201, headers: { 'Set-Cookie': cookie(createSession(u.id), SESSION_MS / 1000) }, body: { ok: true } };
});
const REF_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', REF_CAP = 12;
function refCodeOf(m) {
  if (m.ref_code) return m.ref_code;
  for (let k = 0; k < 20; k++) {
    let code = ''; for (let i = 0; i < 6; i++) code += REF_ALPHA[crypto.randomInt(REF_ALPHA.length)];
    try { db.prepare('UPDATE merchants SET ref_code = ? WHERE id = ?').run(code, m.id); return code; } catch (e) { if (!/UNIQUE/.test(String(e.message))) throw e; }
  }
  throw new Error('code de parrainage');
}
/* Quand un filleul paie son premier abonnement (confirmé par l'administration), son parrain gagne 1 mois (12 au maximum). */
function rewardReferrer(referredId) {
  const r = db.prepare('SELECT * FROM referrals WHERE referred_id = ? AND rewarded_at IS NULL').get(referredId); if (!r) return;
  if (db.prepare('SELECT COUNT(*) n FROM referrals WHERE referrer_id = ? AND rewarded_at IS NOT NULL').get(r.referrer_id).n >= REF_CAP) return;
  const ref = db.prepare('SELECT m.id, m.sub_until, u.phone FROM merchants m JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(r.referrer_id); if (!ref) return;
  db.prepare('UPDATE merchants SET sub_until = ? WHERE id = ?').run(addMonths(Math.max(now(), ref.sub_until), 1), ref.id);
  db.prepare('UPDATE referrals SET rewarded_at = ? WHERE id = ?').run(now(), r.id);
  notify('referral_reward', ref.phone, 'MX-Market : un commerçant que vous avez parrainé vient de s\'abonner. Merci ! 1 mois offert a été ajouté à votre abonnement.');
}
route('GET', '/api/m/referral', R('merchant'), c => {
  const m = myMerchant(c.user), code = refCodeOf(m);
  const list = db.prepare('SELECT mm.name, r.created_at, r.rewarded_at FROM referrals r JOIN merchants mm ON mm.id = r.referred_id WHERE r.referrer_id = ? ORDER BY r.id DESC').all(m.id);
  return { code, referrals: list, months_earned: list.filter(x => x.rewarded_at).length, cap: REF_CAP };
});
route('POST', '/api/register-merchant', null, c => {
  limit(c.ip, 'regm', 5, 3600e3);
  const b = c.body, name = str(b.name, 2, 60, 'Votre nom'), phone = normPhone(b.phone), pw = password(b.password), shop = str(b.shop_name, 2, 80, 'Nom de la boutique'), addr = str(b.address, 3, 200, 'Adresse');
  if (b.accept_charter !== true) throw bad('Vous devez accepter les règles de la plateforme');
  const pay = normPhone(b.pay_number), label = PAY_LABELS.includes(b.pay_label) ? b.pay_label : null; if (!label) throw bad('Choisissez l\'opérateur Mobile Money');
  const zone = db.prepare('SELECT id FROM zones WHERE id = ? AND active = 1 AND is_demo = 0').get(int(b.zone_id, 1, 1e9, 'zone')); if (!zone) throw bad('Zone inconnue');
  const cat = db.prepare("SELECT id, restricted FROM categories WHERE id = ? AND kind = 'shop' AND active = 1").get(int(b.category_id, 1, 1e9, 'catégorie')); if (!cat) throw bad('Catégorie de boutique inconnue');
  if (cat.restricted) throw bad('Cette catégorie exige une autorisation d\'exercer : contactez l\'administration pour ouvrir votre boutique');
  const salt = crypto.randomBytes(16).toString('hex'), t = now();
  const uid = tx(() => {
    let id;
    try { id = Number(db.prepare("INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at) VALUES (?,?,'merchant',?,?,?)").run(phone, name, hashPw(pw, salt), salt, t).lastInsertRowid); }
    catch (e) { if (/UNIQUE/.test(String(e.message))) throw new ApiError(409, 'exists', 'Ce numéro a déjà un compte'); throw e; }
    const mid = Number(db.prepare("INSERT INTO merchants(user_id, name, zone_id, address, conditions, category_id, status, created_at, plan, sub_until) VALUES (?,?,?,?,?,?, 'approved', ?, 'trial', ?)")
      .run(id, shop, zone.id, addr, JSON.stringify({ checks: ['charter'], note: 'Inscription en ligne' }), cat.id, t, addMonths(t, trialMonths())).lastInsertRowid);
    const code = String(b.ref || '').trim().toUpperCase().slice(0, 12), sponsor = code && db.prepare('SELECT id FROM merchants WHERE ref_code = ?').get(code);
    if (sponsor) db.prepare('INSERT INTO referrals(referrer_id, referred_id, created_at) VALUES (?,?,?)').run(sponsor.id, mid, t);
    addContact(id, 'pay', label, pay);
    return id;
  });
  return { status: 201, headers: { 'Set-Cookie': cookie(createSession(uid), SESSION_MS / 1000) }, body: { ok: true } };
});
route('POST', '/api/login', null, c => {
  limit(c.ip, 'login', 30, 600e3);
  const phone = normPhone(c.body.phone), pw = password(c.body.password);
  const u = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
  const fail = new ApiError(401, 'credentials', 'Numéro ou code secret incorrect');
  if (!u || !u.active) { hashPw(pw, 'x'); throw fail; }
  if (u.locked_until > now()) throw new ApiError(429, 'locked', 'Compte bloqué quelques minutes après trop d\'essais');
  const ok = crypto.timingSafeEqual(Buffer.from(hashPw(pw, u.pw_salt), 'hex'), Buffer.from(u.pw_hash, 'hex'));
  if (!ok) {
    const f = u.failed + 1;
    db.prepare('UPDATE users SET failed = ?, locked_until = ? WHERE id = ?').run(f >= 5 ? 0 : f, f >= 5 ? now() + 15 * 60e3 : 0, u.id);
    throw fail;
  }
  db.prepare('UPDATE users SET failed = 0, locked_until = 0 WHERE id = ?').run(u.id);
  return { headers: { 'Set-Cookie': cookie(createSession(u.id), SESSION_MS / 1000) }, body: { ok: true } };
});
route('POST', '/api/logout', null, c => {
  const tok = parseCookies(c.req).sid; if (tok) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(tok));
  return { headers: { 'Set-Cookie': cookie('', 0) }, body: { ok: true } };
});
route('GET', '/api/me', null, c => {
  if (!c.user) return { user: null };
  const u = { id: c.user.id, name: c.user.name, phone: c.user.is_guest ? '' : c.user.phone, role: c.user.role, is_guest: !!c.user.is_guest };
  if (u.role === 'merchant') { const m = db.prepare('SELECT id, name, status, is_open, zone_id, plan, sub_until, promo_until, verified, logo_id FROM merchants WHERE user_id = ?').get(u.id); u.merchant = m || null; if (m) u.merchant.sub_active = m.sub_until > now(); }
  if (u.role === 'courier') u.courier = db.prepare('SELECT zone_id, vehicle, available, plan, sub_until FROM couriers WHERE user_id = ?').get(u.id) || null;
  return { user: u };
});

/* client */
route('POST', '/api/orders', null, c => {
  if (c.user && c.user.role !== 'client') throw new ApiError(403, 'forbidden', 'Accès refusé');
  const b = c.body, mid = int(b.merchant_id, 1, 1e9, 'boutique');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw bad('Panier vide ou trop grand');
  const mode = b.mode === 'delivery' ? 'delivery' : 'pickup';
  const address = mode === 'delivery' ? str(b.address, 3, 200, 'Adresse de livraison') : '', landmark = optStr(b.landmark, 200, 'Repère'), note = optStr(b.note, 300, 'Note');
  const phone = normPhone(b.contact_phone || (c.user && !c.user.is_guest ? c.user.phone : ''));
  const method = b.payment_method;
  let guestName = null;
  if (!c.user) {
    limit(c.ip, 'guestorder', 8, 3600e3); guestName = str(b.guest_name, 2, 60, 'Votre nom');
    if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw new ApiError(409, 'account_exists', 'Ce numéro a déjà un compte : connectez-vous pour commander.');
  }
  if (!c.user || c.user.is_guest) {
    const n = db.prepare("SELECT COUNT(*) n FROM orders o JOIN users u ON u.id = o.client_id WHERE u.is_guest = 1 AND o.contact_phone = ? AND o.status IN ('placed','accepted','ready')").get(phone).n;
    if (n >= 3) throw new ApiError(429, 'too_many', 'Vous avez déjà des commandes en cours avec ce numéro. Attendez qu\'elles soient traitées.');
  }
  if (method !== 'cash' && method !== 'mobile_money') throw bad('Mode de paiement invalide');
  const ref = method === 'mobile_money' ? str(b.payment_ref, 4, 40, 'Référence de paiement') : '';
  let lat = null, lng = null;
  if (mode === 'delivery' && b.lat !== undefined && b.lat !== null) { lat = Number(b.lat); lng = Number(b.lng); if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) { lat = lng = null; } }
  let guestId = null;
  const out = tx(() => {
    const usr = c.user || createGuest(guestName); if (!c.user) guestId = usr.id;
    const m = db.prepare("SELECT * FROM merchants WHERE id = ? AND status = 'approved'").get(mid);
    if (!m || m.sub_until <= now()) throw new ApiError(404, 'not_found', 'Boutique introuvable');
    if (!m.is_open) throw new ApiError(409, 'closed', 'Cette boutique est fermée pour le moment');
    if (method === 'mobile_money' && !db.prepare("SELECT 1 FROM contacts WHERE user_id = ? AND kind = 'pay'").get(m.user_id)) throw bad('Cette boutique n\'accepte pas le paiement Mobile Money');
    const z = db.prepare('SELECT * FROM zones WHERE id = ? AND active = 1').get(m.zone_id);
    if (z && z.is_demo && !usr.is_demo) throw new ApiError(404, 'not_found', 'Boutique introuvable');
    if (!z) throw new ApiError(409, 'zone', 'Zone indisponible');
    const seen = new Set(); let subtotal = 0; const lines = [];
    for (const it of b.items) {
      const pid = int(it && it.product_id, 1, 1e9, 'produit'), qty = int(it && it.qty, 1, 50, 'quantité');
      if (seen.has(pid)) throw bad('Produit en double dans le panier'); seen.add(pid);
      const p = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ? AND active = 1').get(pid, m.id);
      if (!p) throw new ApiError(409, 'product', 'Un produit n\'est plus disponible');
      const r = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?').run(qty, pid, qty);
      if (!r.changes) throw new ApiError(409, 'stock', 'Stock insuffisant pour « ' + p.name + ' »');
      subtotal += p.price * qty; lines.push({ p, qty });
    }
    let code;
    for (let i = 0; i < 8; i++) { code = orderCode(); if (!db.prepare('SELECT 1 FROM orders WHERE code = ?').get(code)) break; }
    const t = now();
    const info = db.prepare(`INSERT INTO orders(code, client_id, merchant_id, zone_id, mode, status, payment_method, payment_status, payment_ref, subtotal, delivery_fee, total, address, landmark, lat, lng, contact_phone, note, created_at, updated_at)
      VALUES (?,?,?,?,?, 'placed', ?,?,?, ?,0,?, ?,?,?,?,?,?, ?,?)`).run(code, usr.id, m.id, z.id, mode, method, method === 'cash' ? 'unpaid' : 'pending', ref, subtotal, subtotal, address, landmark, lat, lng, phone, note, t, t);
    const oid = Number(info.lastInsertRowid);
    for (const l of lines) db.prepare('INSERT INTO order_items(order_id, product_id, name, unit, price, qty) VALUES (?,?,?,?,?,?)').run(oid, l.p.id, l.p.name, l.p.unit, l.p.price, l.qty);
    LOG(oid, usr, 'placed');
    { const mm = db.prepare('SELECT u.phone, m.name FROM merchants m JOIN users u ON u.id = m.user_id WHERE m.id = ?').get(mid); const oo = getOrder(oid); if (mm) notify('order_placed', mm.phone, 'MX-Market : nouvelle commande #' + oo.code + ' de ' + money(oo.total) + ' pour ' + mm.name + '. Ouvrez l\'application pour l\'accepter.'); }
    return { status: 201, body: { order: orderShape(getOrder(oid), 'client'), guest: !c.user } };
  });
  if (guestId) out.headers = { 'Set-Cookie': cookie(createSession(guestId), SESSION_MS / 1000) };
  return out;
});
route('POST', '/api/guest/upgrade', R('client'), c => {
  limit(c.ip, 'upgrade', 10, 3600e3);
  if (!c.user.is_guest) throw bad('Votre compte est déjà complet');
  const phone = normPhone(c.body.phone), pw = password(c.body.password), salt = crypto.randomBytes(16).toString('hex');
  try { db.prepare('UPDATE users SET phone = ?, pw_hash = ?, pw_salt = ?, is_guest = 0 WHERE id = ?').run(phone, hashPw(pw, salt), salt, c.user.id); }
  catch (e) { if (/UNIQUE/.test(String(e.message))) throw new ApiError(409, 'exists', 'Ce numéro a déjà un compte'); throw e; }
  return { ok: true };
});
route('GET', '/api/orders/mine', R('client'), c => ({ orders: db.prepare('SELECT * FROM orders WHERE client_id = ? ORDER BY id DESC LIMIT 50').all(c.user.id).map(o => orderShape(o, 'client')) }));
route('POST', '/api/orders/:id/cancel', R('client'), c => tx(() => {
  const o = getOrder(int(c.params.id, 1, 1e9, 'commande'));
  if (o.client_id !== c.user.id) throw new ApiError(404, 'not_found', 'Commande introuvable');
  move(o.id, ['placed'], 'cancelled', c.user, { reason: 'Annulée par le client' }); restoreStock(o.id);
  return { order: orderShape(getOrder(o.id), 'client') };
}));

/* boutique */
route('GET', '/api/m/orders', R('merchant'), c => {
  const m = myMerchant(c.user), hist = c.url.searchParams.get('history') === '1';
  const rows = hist ? db.prepare("SELECT * FROM orders WHERE merchant_id = ? AND status IN ('delivered','cancelled','rejected') ORDER BY id DESC LIMIT 50").all(m.id)
    : db.prepare("SELECT * FROM orders WHERE merchant_id = ? AND status IN ('placed','accepted','ready') ORDER BY id").all(m.id);
  return { orders: rows.map(o => orderShape(o, 'merchant')) };
});
route('POST', '/api/m/orders/:id/accept', R('merchant'), c => tx(() => { const m = myMerchant(c.user), o = getOrder(int(c.params.id, 1, 1e9, 'commande')); if (o.merchant_id !== m.id) throw new ApiError(404, 'not_found', 'Commande introuvable'); move(o.id, ['placed'], 'accepted', c.user); return { order: orderShape(getOrder(o.id), 'merchant') }; }));
route('POST', '/api/m/orders/:id/ready', R('merchant'), c => tx(() => { const m = myMerchant(c.user), o = getOrder(int(c.params.id, 1, 1e9, 'commande')); if (o.merchant_id !== m.id) throw new ApiError(404, 'not_found', 'Commande introuvable'); move(o.id, ['accepted'], 'ready', c.user); return { order: orderShape(getOrder(o.id), 'merchant') }; }));
route('POST', '/api/m/orders/:id/complete', R('merchant'), c => tx(() => {
  const m = myMerchant(c.user), o = getOrder(int(c.params.id, 1, 1e9, 'commande')); if (o.merchant_id !== m.id) throw new ApiError(404, 'not_found', 'Commande introuvable');
  move(o.id, ['accepted', 'ready'], 'delivered', c.user, o.payment_method === 'cash' ? { payment_status: 'paid' } : {}); return { order: orderShape(getOrder(o.id), 'merchant') };
}));
route('POST', '/api/m/orders/:id/payment-received', R('merchant'), c => tx(() => {
  const m = myMerchant(c.user), o = getOrder(int(c.params.id, 1, 1e9, 'commande')); if (o.merchant_id !== m.id) throw new ApiError(404, 'not_found', 'Commande introuvable');
  if (o.payment_method !== 'mobile_money' || o.payment_status !== 'pending' || ['cancelled', 'rejected'].includes(o.status)) throw new ApiError(409, 'bad_state', 'Aucun paiement à confirmer');
  db.prepare("UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?").run(now(), o.id); LOG(o.id, c.user, 'payment_received'); return { order: orderShape(getOrder(o.id), 'merchant') };
}));
route('POST', '/api/m/orders/:id/reject', R('merchant'), c => tx(() => {
  const m = myMerchant(c.user), o = getOrder(int(c.params.id, 1, 1e9, 'commande')); if (o.merchant_id !== m.id) throw new ApiError(404, 'not_found', 'Commande introuvable');
  move(o.id, ['placed', 'accepted'], 'rejected', c.user, { reason: optStr(c.body.reason, 200, 'Motif') || 'Refusée par la boutique' }); restoreStock(o.id);
  return { order: orderShape(getOrder(o.id), 'merchant') };
}));
route('PATCH', '/api/m/me', R('merchant'), c => {
  const m = myMerchant(c.user), b = c.body, name = b.name === undefined ? m.name : str(b.name, 2, 80, 'Nom de la boutique');
  const address = b.address === undefined ? m.address : optStr(b.address, 200, 'Adresse'), description = b.description === undefined ? m.description : optStr(b.description, 300, 'Description');
  const open = b.is_open === undefined ? m.is_open : (b.is_open ? 1 : 0);
  db.prepare('UPDATE merchants SET name = ?, address = ?, description = ?, is_open = ? WHERE id = ?').run(name, address, description, open, m.id); return { ok: true };
});
route('GET', '/api/m/me', R('merchant'), c => { const m = myMerchant(c.user), cs = contactSet(c.user.id); return { merchant: { id: m.id, name: m.name, address: m.address, description: m.description, status: m.status, is_open: m.is_open, logo_id: m.logo_id, verified: m.verified, subscription: subInfo(m), pay: cs.pay, phones: cs.phones, main_phone: c.user.phone }, pay_labels: PAY_LABELS, max: MAX_CONTACTS }; });
route('POST', '/api/m/logo', R('merchant'), c => {
  limit(c.ip, 'img', 60, 3600e3);
  const m = myMerchant(c.user); const img = c.body.data ? parseImage(c.body.data) : null;
  return tx(() => { const id = img ? saveImage(img) : null; db.prepare('UPDATE merchants SET logo_id = ? WHERE id = ?').run(id, m.id); dropImage(m.logo_id); return { logo_id: id }; });
}, 700 * 1024);
route('POST', '/api/m/products/:id/image', R('merchant'), c => {
  limit(c.ip, 'img', 60, 3600e3);
  const m = myMerchant(c.user), p = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(int(c.params.id, 1, 1e9, 'produit'), m.id);
  if (!p) throw new ApiError(404, 'not_found', 'Produit introuvable');
  const img = c.body.data ? parseImage(c.body.data) : null;
  return tx(() => { const id = img ? saveImage(img) : null; db.prepare('UPDATE products SET image_id = ? WHERE id = ?').run(id, p.id); dropImage(p.image_id); return { image_id: id }; });
}, 700 * 1024);
/* numéros multiples (boutiques et livreurs) */
route('GET', '/api/contacts', R('merchant', 'courier'), c => Object.assign(contactSet(c.user.id), { pay_labels: PAY_LABELS, max: MAX_CONTACTS, main_phone: c.user.phone }));
route('POST', '/api/contacts', R('merchant', 'courier'), c => {
  const kind = c.body.kind; if (kind !== 'pay' && kind !== 'phone') throw bad('Type invalide');
  let label; if (kind === 'pay') { if (!PAY_LABELS.includes(c.body.label)) throw bad('Choisissez l\'opérateur'); label = c.body.label; } else label = optStr(c.body.label, 20, 'Libellé') || 'Autre numéro';
  return { status: 201, body: { id: tx(() => addContact(c.user.id, kind, label, c.body.number)) } };
});
route('POST', '/api/contacts/:id/delete', R('merchant', 'courier'), c => {
  const r = db.prepare('DELETE FROM contacts WHERE id = ? AND user_id = ?').run(int(c.params.id, 1, 1e9, 'numéro'), c.user.id);
  if (!r.changes) throw new ApiError(404, 'not_found', 'Numéro introuvable'); return { ok: true };
});
/* tableau de bord de la boutique : chiffres des 30 derniers jours (jours en heure du Burkina Faso = UTC) */
route('GET', '/api/m/reviews-summary', R('merchant'), c => db.prepare('SELECT ROUND(AVG(rating), 1) AS rating, COUNT(*) AS count FROM reviews WHERE merchant_id = ?').get(myMerchant(c.user).id));
route('GET', '/api/m/stats', R('merchant'), c => {
  const m = myMerchant(c.user), t = now(), D = 86400e3, d0 = t - (t % D), since = d0 - 29 * D;
  const rows = db.prepare('SELECT id, status, total, payment_method, payment_status, mode, contact_phone, created_at, updated_at FROM orders WHERE merchant_id = ? AND (created_at >= ? OR updated_at >= ?)').all(m.id, since, since);
  const live = r => r.status !== 'cancelled' && r.status !== 'rejected', sold = r => r.status === 'delivered';
  const series = []; for (let i = 13; i >= 0; i--) series.push({ day: d0 - i * D, orders: 0, sales: 0 });
  const slot = ts => series.find(x => ts >= x.day && ts < x.day + D);
  let o30 = 0, s30 = 0, n30 = 0, c30 = 0, cash = 0, mm = 0, pick = 0, del = 0, cancelled = 0, all30 = 0;
  const phones = new Map(), win = (ts, days) => ts >= d0 - (days - 1) * D; const sum = { today: [0, 0], week: [0, 0] };
  for (const r of rows) {
    if (r.created_at >= since) { all30++; if (!live(r)) cancelled++; else { o30++; phones.set(r.contact_phone, (phones.get(r.contact_phone) || 0) + 1); if (r.mode === 'delivery') del++; else pick++; const sl = slot(r.created_at); if (sl) sl.orders++; if (win(r.created_at, 1)) sum.today[0]++; if (win(r.created_at, 7)) sum.week[0]++; } }
    if (sold(r) && r.updated_at >= since) { s30 += r.total; n30++; if (r.payment_method === 'cash') cash += r.total; else mm += r.total; const sl = slot(r.updated_at); if (sl) sl.sales += r.total; if (win(r.updated_at, 1)) sum.today[1] += r.total; if (win(r.updated_at, 7)) sum.week[1] += r.total; }
  }
  const top = db.prepare("SELECT i.name, SUM(i.qty) qty, SUM(i.qty * i.price) amount FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.merchant_id = ? AND o.created_at >= ? AND o.status NOT IN ('cancelled','rejected') GROUP BY i.product_id, i.name ORDER BY amount DESC LIMIT 5").all(m.id, since);
  const prods = db.prepare('SELECT COUNT(*) n, SUM(active) a, SUM(CASE WHEN active = 1 AND image_id IS NULL THEN 1 ELSE 0 END) noimg FROM products WHERE merchant_id = ?').get(m.id);
  const low = db.prepare('SELECT id, name, stock, low_at FROM products WHERE merchant_id = ? AND active = 1 AND stock <= low_at ORDER BY stock, name LIMIT 8').all(m.id);
  const dormant = o30 ? db.prepare("SELECT p.id, p.name, p.stock FROM products p WHERE p.merchant_id = ? AND p.active = 1 AND p.stock > 0 AND NOT EXISTS (SELECT 1 FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = p.id AND o.created_at >= ? AND o.status NOT IN ('cancelled','rejected')) ORDER BY p.stock DESC, p.name LIMIT 8").all(m.id, since) : [];
  const cnt = st => db.prepare('SELECT COUNT(*) n FROM orders WHERE merchant_id = ? AND status IN (' + st.map(() => '?').join(',') + ')').get(m.id, ...st).n;
  return {
    to_process: cnt(['placed']), in_progress: cnt(['accepted', 'ready']), payments_to_confirm: db.prepare("SELECT COUNT(*) n FROM orders WHERE merchant_id = ? AND payment_method = 'mobile_money' AND payment_status = 'pending' AND status NOT IN ('cancelled','rejected')").get(m.id).n,
    today: { orders: sum.today[0], sales: sum.today[1] }, week: { orders: sum.week[0], sales: sum.week[1] }, month: { orders: o30, delivered: n30, sales: s30 },
    avg_basket: n30 ? Math.round(s30 / n30) : 0, cancel_rate: all30 ? Math.round(cancelled * 100 / all30) : 0, cash_sales: cash, mm_sales: mm, pickup: pick, delivery: del,
    customers: phones.size, returning: [...phones.values()].filter(n => n > 1).length, series, top, low_stock: low, dormant, products: { total: prods.n || 0, active: prods.a || 0, without_image: prods.noimg || 0 }, subscription: subInfo(m)
  };
});
route('GET', '/api/m/subscription', R('merchant'), c => {
  const m = myMerchant(c.user);
  return { subscription: subInfo(m), plans: db.prepare("SELECT code, name, months, price FROM plans WHERE active = 1 AND code != 'trial' AND kind = 'merchant' AND price > 0 ORDER BY position").all(),
    payments: db.prepare('SELECT id, plan_code, months, amount, reference, status, note, created_at FROM subscription_payments WHERE merchant_id = ? ORDER BY id DESC LIMIT 20').all(m.id),
    pay_number: process.env.PAY_NUMBER || '', pay_label: process.env.PAY_LABEL || 'Mobile Money', support_phone: process.env.SUPPORT_PHONE || '22673722066' };
});
route('POST', '/api/m/subscription/pay', R('merchant'), c => {
  limit(c.ip, 'subpay', 10, 3600e3);
  const m = myMerchant(c.user), plan = db.prepare("SELECT * FROM plans WHERE code = ? AND active = 1 AND kind = 'merchant' AND code != 'trial' AND price > 0").get(String(c.body.plan_code || '')); if (!plan) throw bad('Formule inconnue');
  const ref = str(c.body.reference, 4, 40, 'Référence du paiement');
  if (db.prepare("SELECT COUNT(*) n FROM subscription_payments WHERE merchant_id = ? AND status = 'pending'").get(m.id).n >= 3) throw new ApiError(409, 'pending', 'Vous avez déjà des paiements en attente de confirmation');
  const r = db.prepare('INSERT INTO subscription_payments(merchant_id, plan_code, months, amount, reference, created_at) VALUES (?,?,?,?,?,?)').run(m.id, plan.code, plan.months, plan.price, ref, now());
  return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
const PROMO_MAX_PRODUCTS = 3;
route('GET', '/api/m/promo', R('merchant'), c => {
  const m = myMerchant(c.user), t = now();
  return { promo: { until: m.promo_until, active: m.promo_until > t, days_left: Math.max(0, Math.ceil((m.promo_until - t) / 86400e3)) }, max_products: PROMO_MAX_PRODUCTS,
    plans: db.prepare("SELECT code, name, days, price FROM plans WHERE active = 1 AND kind = 'promo' AND price > 0 ORDER BY position").all(),
    products: db.prepare('SELECT id, name, price, stock, image_id, promo FROM products WHERE merchant_id = ? AND active = 1 ORDER BY promo DESC, name').all(m.id),
    payments: db.prepare('SELECT id, plan_code, days, amount, reference, status, note, created_at FROM promo_payments WHERE merchant_id = ? ORDER BY id DESC LIMIT 20').all(m.id),
    pay_number: process.env.PAY_NUMBER || '', pay_label: process.env.PAY_LABEL || 'Mobile Money', support_phone: process.env.SUPPORT_PHONE || '22673722066' };
});
route('POST', '/api/m/promo/pay', R('merchant'), c => {
  limit(c.ip, 'subpay', 10, 3600e3);
  const m = myMerchant(c.user), plan = db.prepare("SELECT * FROM plans WHERE code = ? AND active = 1 AND kind = 'promo' AND price > 0").get(String(c.body.plan_code || '')); if (!plan) throw bad('Formule inconnue');
  const ref = str(c.body.reference, 4, 40, 'Référence du paiement');
  if (db.prepare("SELECT COUNT(*) n FROM promo_payments WHERE merchant_id = ? AND status = 'pending'").get(m.id).n >= 3) throw new ApiError(409, 'pending', 'Vous avez déjà des paiements en attente de confirmation');
  const r = db.prepare('INSERT INTO promo_payments(merchant_id, plan_code, days, amount, reference, created_at) VALUES (?,?,?,?,?,?)').run(m.id, plan.code, plan.days, plan.price, ref, now());
  return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
route('POST', '/api/m/products/:id/promo', R('merchant'), c => tx(() => {
  const m = myMerchant(c.user), p = db.prepare('SELECT id, promo FROM products WHERE id = ? AND merchant_id = ?').get(int(c.params.id, 1, 1e9, 'produit'), m.id); if (!p) throw new ApiError(404, 'not_found', 'Produit introuvable');
  const on = c.body.on ? 1 : 0;
  if (on) {
    if (m.promo_until <= now()) throw new ApiError(402, 'no_promo', 'Prenez d\'abord une mise en avant pour afficher un produit à la une');
    if (!p.promo && db.prepare('SELECT COUNT(*) n FROM products WHERE merchant_id = ? AND promo = 1').get(m.id).n >= PROMO_MAX_PRODUCTS) throw new ApiError(409, 'limit', 'Maximum ' + PROMO_MAX_PRODUCTS + ' produits à la une');
  }
  db.prepare('UPDATE products SET promo = ? WHERE id = ?').run(on, p.id); return { ok: true };
}));
route('POST', '/api/orders/:id/review', R('client'), c => tx(() => {
  const o = getOrder(int(c.params.id, 1, 1e9, 'commande')); if (o.client_id !== c.user.id) throw new ApiError(404, 'not_found', 'Commande introuvable');
  if (o.status !== 'delivered') throw new ApiError(409, 'bad_state', 'Vous pourrez donner votre avis une fois la commande livrée');
  const rating = int(c.body.rating, 1, 5, 'Note'), comment = optStr(c.body.comment, 300, 'Commentaire') || '';
  if (db.prepare('SELECT 1 FROM reviews WHERE order_id = ?').get(o.id)) throw new ApiError(409, 'exists', 'Vous avez déjà donné votre avis sur cette commande');
  db.prepare('INSERT INTO reviews(order_id, merchant_id, client_id, rating, comment, created_at) VALUES (?,?,?,?,?,?)').run(o.id, o.merchant_id, c.user.id, rating, comment, now()); return { status: 201, body: { ok: true } };
}));
route('GET', '/api/merchants/:id/reviews', null, c => {
  const id = int(c.params.id, 1, 1e9, 'boutique');
  const agg = db.prepare('SELECT ROUND(AVG(rating), 1) AS rating, COUNT(*) AS n FROM reviews WHERE merchant_id = ?').get(id);
  const rows = db.prepare('SELECT r.id, r.rating, r.comment, r.created_at, u.name FROM reviews r JOIN users u ON u.id = r.client_id WHERE r.merchant_id = ? ORDER BY r.id DESC LIMIT 15').all(id);
  return { rating: agg.rating, count: agg.n, reviews: rows.map(r => ({ id: r.id, rating: r.rating, comment: r.comment, created_at: r.created_at, name: String(r.name || 'Client').split(' ')[0] })) };
});
route('POST', '/api/a/reviews/:id/delete', R('admin'), c => {
  const r = db.prepare('DELETE FROM reviews WHERE id = ?').run(int(c.params.id, 1, 1e9, 'avis')); if (!r.changes) throw new ApiError(404, 'not_found', 'Avis introuvable'); audit(c.user, 'review_delete', c.params.id); return { ok: true };
});
/* Code oublié : demande publique, traitée par l'administration (pas d'e-mail ni de SMS pour l'instant). Réponse toujours identique. */
route('POST', '/api/forgot', null, c => {
  limit(c.ip, 'forgot', 5, 3600e3);
  const phone = normPhone(c.body.phone), u = db.prepare("SELECT id FROM users WHERE phone = ? AND role != 'admin' AND is_guest = 0").get(phone);
  if (u && !db.prepare("SELECT 1 FROM reset_requests WHERE user_id = ? AND status = 'open'").get(u.id)) db.prepare('INSERT INTO reset_requests(user_id, created_at) VALUES (?,?)').run(u.id, now());
  return { ok: true };
});
route('GET', '/api/a/reset-requests', R('admin'), () => ({ requests: db.prepare("SELECT q.id, q.created_at, u.id AS user_id, u.name, u.phone, u.role FROM reset_requests q JOIN users u ON u.id = q.user_id WHERE q.status = 'open' ORDER BY q.id").all() }));
route('POST', '/api/password', R('client', 'merchant', 'courier', 'admin'), c => {
  limit(c.ip, 'pw', 10, 600e3);
  if (c.user.is_guest) throw bad('Créez d\'abord votre compte avec votre numéro');
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(c.user.id), cur = password(c.body.current), nw = password(c.body.next);
  if (!crypto.timingSafeEqual(Buffer.from(hashPw(cur, u.pw_salt), 'hex'), Buffer.from(u.pw_hash, 'hex'))) throw new ApiError(403, 'credentials', 'Code secret actuel incorrect');
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?').run(hashPw(nw, salt), salt, u.id); audit(c.user, 'password_change', u.phone); return { ok: true };
});
route('GET', '/api/m/products', R('merchant'), c => ({ products: db.prepare('SELECT id, name, unit, price, old_price, low_at, stock, active, category_id, image_id FROM products WHERE merchant_id = ? ORDER BY active DESC, name').all(myMerchant(c.user).id) }));
/* Prix barré : doit être supérieur au prix actuel, sinon on refuse (saisie) ou on l'efface (le commerçant a relevé son prix). */
function oldPrice(v, price, silent) {
  if (v === undefined || v === null || v === '' || Number(v) === 0) return null;
  const o = int(v, 1, 100000000, 'Ancien prix'); if (o > price) return o;
  if (silent) return null; throw bad('L\'ancien prix (barré) doit être supérieur au prix actuel');
}
route('POST', '/api/m/products', R('merchant'), c => {
  const m = myMerchant(c.user), name = str(c.body.name, 2, 80, 'Nom'), unit = optStr(c.body.unit, 20, 'Unité');
  const price = int(c.body.price, 0, 100000000, 'Prix'), stock = int(c.body.stock, 0, 100000, 'Stock');
  const cat = checkCategory(c.body.category_id, 'product', m), old = oldPrice(c.body.old_price, price), low = c.body.low_at !== undefined ? int(c.body.low_at, 0, 1000, 'Seuil d\'alerte') : 5;
  const r = db.prepare('INSERT INTO products(merchant_id, name, unit, price, old_price, low_at, stock, category_id) VALUES (?,?,?,?,?,?,?,?)').run(m.id, name, unit, price, old, low, stock, cat);
  return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
route('PATCH', '/api/m/products/:id', R('merchant'), c => {
  const m = myMerchant(c.user), p = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(int(c.params.id, 1, 1e9, 'produit'), m.id);
  if (!p) throw new ApiError(404, 'not_found', 'Produit introuvable');
  const b = c.body;
  const newPrice = b.price !== undefined ? int(b.price, 0, 100000000, 'Prix') : p.price;
  const old = b.old_price !== undefined ? oldPrice(b.old_price, newPrice) : oldPrice(p.old_price, newPrice, true);
  db.prepare('UPDATE products SET name = ?, unit = ?, price = ?, old_price = ?, low_at = ?, stock = ?, active = ?, category_id = ? WHERE id = ?').run(
    b.name !== undefined ? str(b.name, 2, 80, 'Nom') : p.name, b.unit !== undefined ? optStr(b.unit, 20, 'Unité') : p.unit,
    newPrice, old, b.low_at !== undefined ? int(b.low_at, 0, 1000, 'Seuil d\'alerte') : p.low_at, b.stock !== undefined ? int(b.stock, 0, 100000, 'Stock') : p.stock,
    b.active !== undefined ? (b.active ? 1 : 0) : p.active, b.category_id !== undefined ? checkCategory(b.category_id, 'product', m) : p.category_id, p.id);
  return { ok: true };
});

/* livreur */
function myCourier(u) { const c = db.prepare('SELECT * FROM couriers WHERE user_id = ?').get(u.id); if (!c) throw new ApiError(404, 'not_found', 'Profil livreur introuvable'); return c; }
route('GET', '/api/c/me', R('courier'), c => { const cr = myCourier(c.user), cs = contactSet(c.user.id); return { subscription: subInfo(cr), courier: { zone_id: cr.zone_id, vehicle: cr.vehicle, available: cr.available, pay: cs.pay, phones: cs.phones, main_phone: c.user.phone }, pay_labels: PAY_LABELS, max: MAX_CONTACTS }; });
route('PATCH', '/api/c/me', R('courier'), c => {
  const cr = myCourier(c.user), b = c.body;
  db.prepare('UPDATE couriers SET vehicle = ?, available = ? WHERE user_id = ?').run(b.vehicle !== undefined ? optStr(b.vehicle, 40, 'Véhicule') : cr.vehicle, b.available !== undefined ? (b.available ? 1 : 0) : cr.available, c.user.id); return { ok: true };
});
route('GET', '/api/c/subscription', R('courier'), c => {
  const cr = myCourier(c.user);
  return { subscription: subInfo(cr), plans: db.prepare("SELECT code, name, months, price FROM plans WHERE active = 1 AND kind = 'courier' AND code != 'c_trial' AND price > 0 ORDER BY position").all(),
    payments: db.prepare('SELECT id, plan_code, months, amount, reference, status, note, created_at FROM courier_payments WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(c.user.id),
    pay_number: process.env.PAY_NUMBER || '', pay_label: process.env.PAY_LABEL || 'Mobile Money', support_phone: process.env.SUPPORT_PHONE || '22673722066' };
});
route('POST', '/api/c/subscription/pay', R('courier'), c => {
  limit(c.ip, 'subpay', 10, 3600e3); myCourier(c.user);
  const plan = db.prepare("SELECT * FROM plans WHERE code = ? AND active = 1 AND kind = 'courier' AND code != 'c_trial' AND price > 0").get(String(c.body.plan_code || '')); if (!plan) throw bad('Formule inconnue');
  const ref = str(c.body.reference, 4, 40, 'Référence du paiement');
  if (db.prepare("SELECT COUNT(*) n FROM courier_payments WHERE user_id = ? AND status = 'pending'").get(c.user.id).n >= 3) throw new ApiError(409, 'pending', 'Vous avez déjà des paiements en attente de confirmation');
  const r = db.prepare('INSERT INTO courier_payments(user_id, plan_code, months, amount, reference, created_at) VALUES (?,?,?,?,?,?)').run(c.user.id, plan.code, plan.months, plan.price, ref, now());
  return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
/* Annuaire : les livreurs disponibles, avec leurs contacts. Le prix de la course se négocie directement avec eux. */
route('GET', '/api/couriers', R('client', 'merchant', 'courier', 'admin'), c => {
  const z = c.url.searchParams.get('zone_id'), args = [seesDemo(c.user) ? 1 : 0];
  let sql = 'SELECT u.id, u.name, u.phone, cr.vehicle, cr.zone_id, z.name AS zone FROM couriers cr JOIN users u ON u.id = cr.user_id JOIN zones z ON z.id = cr.zone_id WHERE u.active = 1 AND cr.available = 1 AND cr.sub_until > ' + now() + ' AND (z.is_demo = 0 OR ?)';
  if (z) { sql += ' AND cr.zone_id = ?'; args.push(int(z, 1, 1e9, 'zone')); }
  return { couriers: db.prepare(sql + ' ORDER BY u.name').all(...args).map(x => Object.assign(x, contactSet(x.id))) };
});

/* administration */
const demo = require('./demo');
route('GET', '/api/a/demo', R('admin'), () => ({ loaded: demo.isLoaded() }));
route('POST', '/api/a/demo/load', R('admin'), c => {
  let accounts; try { accounts = demo.load(); } catch (e) { throw new ApiError(409, 'demo', e.message); }
  audit(c.user, 'demo_load', ''); return { accounts };
});
route('POST', '/api/a/demo/clear', R('admin'), c => { demo.clear(); audit(c.user, 'demo_clear', ''); return { ok: true }; });
/* Exports CSV (ouvrables dans Excel : séparateur « ; », accents conservés) */
const csvCell = v => { let t = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[";\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const csvDate = ts => ts ? new Date(ts).toISOString().replace('T', ' ').slice(0, 16) : '';
const csv = (head, rows) => '﻿' + [head].concat(rows).map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
const EXPORTS = {
  orders: () => csv(['N°', 'Date', 'Boutique', 'Zone', 'Client (téléphone)', 'Mode', 'Statut', 'Paiement', 'Paiement reçu', 'Sous-total', 'Livraison', 'Total'],
    db.prepare("SELECT o.code, o.created_at, m.name AS shop, z.name AS zone, o.contact_phone, o.mode, o.status, o.payment_method, o.payment_status, o.subtotal, o.delivery_fee, o.total FROM orders o JOIN merchants m ON m.id = o.merchant_id JOIN zones z ON z.id = o.zone_id ORDER BY o.id").all()
      .map(o => [o.code, csvDate(o.created_at), o.shop, o.zone, o.contact_phone, o.mode === 'delivery' ? 'Livraison' : 'Retrait', ({ placed: 'Reçue', accepted: 'Acceptée', ready: 'Prête', on_the_way: 'En route', delivered: 'Livrée', cancelled: 'Annulée', rejected: 'Refusée' })[o.status] || o.status,
        o.payment_method === 'cash' ? 'Espèces' : 'Mobile Money', o.payment_status === 'paid' ? 'Oui' : 'Non', o.subtotal, o.delivery_fee, o.total])),
  merchants: () => csv(['N°', 'Boutique', 'Gérant', 'Téléphone', 'Zone', 'Catégorie', 'Statut', 'Formule', 'Abonnement jusqu\'au', 'À la une jusqu\'au', 'Vérifiée', 'Inscrite le', 'Code parrainage'],
    db.prepare("SELECT m.id, m.name, u.name AS owner, u.phone, z.name AS zone, c.name AS category, m.status, m.plan, m.sub_until, m.promo_until, m.verified, m.created_at, m.ref_code FROM merchants m JOIN users u ON u.id = m.user_id JOIN zones z ON z.id = m.zone_id LEFT JOIN categories c ON c.id = m.category_id ORDER BY m.id").all()
      .map(m => [m.id, m.name, m.owner, m.phone, m.zone, m.category || '', ({ approved: 'Active', pending: 'En attente', suspended: 'Suspendue' })[m.status] || m.status, m.plan, csvDate(m.sub_until), m.promo_until > Date.now() ? csvDate(m.promo_until) : '', m.verified ? 'Oui' : 'Non', csvDate(m.created_at), m.ref_code || ''])),
  payments: () => {
    const st = { pending: 'À confirmer', confirmed: 'Confirmé', rejected: 'Refusé' }, rows = [];
    db.prepare("SELECT p.id, p.plan_code, p.amount, p.reference, p.status, p.created_at, p.decided_at, m.name AS who FROM subscription_payments p JOIN merchants m ON m.id = p.merchant_id").all().forEach(p => rows.push(['Abonnement boutique', p.id, p.who, p.plan_code, p.amount, p.reference, st[p.status], p.created_at, p.decided_at]));
    db.prepare("SELECT p.id, p.plan_code, p.amount, p.reference, p.status, p.created_at, p.decided_at, u.name AS who FROM courier_payments p JOIN users u ON u.id = p.user_id").all().forEach(p => rows.push(['Abonnement livreur', p.id, p.who, p.plan_code, p.amount, p.reference, st[p.status], p.created_at, p.decided_at]));
    db.prepare("SELECT p.id, p.plan_code, p.amount, p.reference, p.status, p.created_at, p.decided_at, m.name AS who FROM promo_payments p JOIN merchants m ON m.id = p.merchant_id").all().forEach(p => rows.push(['Mise en avant', p.id, p.who, p.plan_code, p.amount, p.reference, st[p.status], p.created_at, p.decided_at]));
    rows.sort((a, b) => a[7] - b[7]);
    return csv(['Type', 'N°', 'Qui', 'Formule', 'Montant (FCFA)', 'Référence', 'État', 'Date', 'Décidé le'], rows.map(r => r.slice(0, 7).concat([csvDate(r[7]), csvDate(r[8])])));
  }
};
route('GET', '/api/a/export/:what', R('admin'), c => {
  const f = EXPORTS[c.params.what]; if (!f) throw new ApiError(404, 'not_found', 'Export inconnu');
  audit(c.user, 'export', c.params.what);
  return { raw: f(), headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="mx-market-' + c.params.what + '-' + new Date().toISOString().slice(0, 10) + '.csv"' } };
});
/* Sauvegardes : liste, sauvegarde immédiate, téléchargement, restauration (appliquée au redémarrage de l'application) */
const bkp = require('./backup'), drive = require('./drive');
route('GET', '/api/a/backups', R('admin'), () => ({ backups: bkp.listBackups(bkp.backupDir()), at: process.env.BACKUP_AT || '23:55', keep: Number(process.env.KEEP_DAYS) || 14, off: String(process.env.BACKUP || '').toLowerCase() === 'off', can_restore: process.env.DB_PATH !== ':memory:', drive: { enabled: drive.enabled(), folder: process.env.GDRIVE_FOLDER || 'MX-Market sauvegardes', last: drive.lastStatus(bkp.backupDir()) } }));
route('POST', '/api/a/drive/sync', R('admin'), async c => {
  if (!drive.enabled()) throw new ApiError(409, 'drive', 'Google Drive n\'est pas configuré (voir DEPLOY.md)');
  const r = bkp.runBackup(db, bkp.backupDir(), Number(process.env.KEEP_DAYS) || 14), st = await drive.syncFile(r.file, bkp.backupDir(), { log() {}, error() {} });
  audit(c.user, 'drive_sync', st.ok ? 'ok' : 'échec'); return { ok: st.ok, status: st };
});
route('POST', '/api/a/backups/run', R('admin'), c => { const r = bkp.runBackup(db, bkp.backupDir(), Number(process.env.KEEP_DAYS) || 14); audit(c.user, 'backup_run', r.file.split(/[\\/]/).pop()); return { ok: true, kb: r.kb }; });
route('GET', '/api/a/backups/:name', R('admin'), c => {
  if (!bkp.validName(c.params.name)) throw new ApiError(404, 'not_found', 'Sauvegarde introuvable');
  let raw; try { raw = require('node:fs').readFileSync(require('node:path').join(bkp.backupDir(), c.params.name)); } catch (e) { throw new ApiError(404, 'not_found', 'Sauvegarde introuvable'); }
  audit(c.user, 'backup_download', c.params.name);
  return { raw, headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="' + c.params.name + '"' } };
});
route('POST', '/api/a/backups/:name/restore', R('admin'), c => {
  if (process.env.DB_PATH === ':memory:') throw new ApiError(409, 'restore', 'Restauration indisponible avec une base en mémoire');
  if (!bkp.validName(c.params.name)) throw new ApiError(404, 'not_found', 'Sauvegarde introuvable');
  if (String(c.body.confirm || '').trim().toUpperCase() !== 'RESTAURER') throw bad('Tapez RESTAURER pour confirmer');
  let r; try { r = bkp.stageRestore(db, process.env.DB_PATH || require('node:path').join(__dirname, 'data', 'marche.db'), bkp.backupDir(), c.params.name); } catch (e) { throw new ApiError(409, 'restore', e.message); }
  audit(c.user, 'backup_restore', c.params.name);
  setTimeout(() => process.kill(process.pid, 'SIGTERM'), 600);          // l'hébergeur (Docker / systemd) relance l'application, qui applique alors la restauration
  return { ok: true, safety: r.safety, restarting: true };
});
route('GET', '/api/a/launch-check', R('admin'), () => {
  const q = (sql, ...a) => db.prepare(sql).get(...a).n, bk = require('./backup'), last = bk.lastBackup(bk.backupDir()), off = String(process.env.BACKUP || '').toLowerCase() === 'off';
  const ok = (id, label, good, todo) => ({ id, label, ok: !!good, todo: good ? '' : todo });
  const items = [
    ok('pay', 'Numéro Mobile Money de MASOVEX renseigné', process.env.PAY_NUMBER, 'Renseigner PAY_NUMBER dans le fichier .env, puis redémarrer.'),
    ok('https', 'Site protégé par HTTPS', PROD && process.env.TRUST_PROXY, 'Mettre NODE_ENV=production et TRUST_PROXY=1 derrière Caddy/nginx (voir DEPLOY.md).'),
    ok('zones', 'Au moins une zone de livraison réelle', q('SELECT COUNT(*) n FROM zones WHERE is_demo = 0 AND active = 1'), 'Créer vos zones : Admin → Zones.'),
    ok('couriers', 'Au moins un livreur réel', q('SELECT COUNT(*) n FROM couriers cr JOIN users u ON u.id = cr.user_id WHERE u.is_demo = 0 AND u.active = 1'), 'Ajouter vos livreurs : Admin → Livreurs.'),
    ok('prices', 'Tarifs d\'abonnement actifs (à vérifier dans Admin → Abonnements)', q("SELECT COUNT(*) n FROM plans WHERE kind = 'merchant' AND price > 0 AND active = 1"), 'Régler les prix : Admin → Abonnements → Tarifs.'),
    ok('demo', 'Données de démonstration effacées', !require('./demo').isLoaded(), 'Cliquer sur « Effacer les données de test ».'),
    ok('drive', 'Copie des sauvegardes hors du serveur (Google Drive)', drive.enabled() && (drv => drv && drv.ok && Date.now() - drv.at < 3 * 86400e3)(drive.lastStatus(bk.backupDir())), drive.enabled() ? 'La dernière copie sur Drive a échoué ou est trop ancienne : voir Admin → Données.' : 'Configurer GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET et GDRIVE_REFRESH_TOKEN (voir DEPLOY.md).'),
    ok('backup', 'Sauvegarde automatique active', !off && last, off ? 'Retirer BACKUP=off du fichier .env.' : 'Attendre la première sauvegarde (au démarrage ou à 23 h 55) et vérifier le dossier des sauvegardes.'),
  ];
  return { items, ready: items.every(i => i.ok), last_backup: last, version: require('./package.json').version };
});
route('GET', '/api/a/stats', R('admin'), () => {
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const t = Date.now(), day = t - 86400e3;
  return {
    orders_today: q('SELECT COUNT(*) n FROM orders WHERE created_at > ?', day).n,
    active: q("SELECT COUNT(*) n FROM orders WHERE status IN ('placed','accepted','ready')").n,
    delivered_total: q("SELECT COUNT(*) n FROM orders WHERE status = 'delivered'").n,
    merchants: q("SELECT COUNT(*) n FROM merchants WHERE status = 'approved'").n,
    subs_paid: q("SELECT COUNT(*) n FROM merchants WHERE status = 'approved' AND sub_until > ? AND plan != 'trial'", t).n,
    subs_trial: q("SELECT COUNT(*) n FROM merchants WHERE status = 'approved' AND sub_until > ? AND plan = 'trial'", t).n,
    subs_expiring: q("SELECT COUNT(*) n FROM merchants WHERE status = 'approved' AND sub_until > ? AND sub_until < ?", t, t + 7 * 86400e3).n,
    subs_expired: q("SELECT COUNT(*) n FROM merchants WHERE status = 'approved' AND sub_until <= ?", t).n,
    subs_to_confirm: q("SELECT COUNT(*) n FROM subscription_payments WHERE status = 'pending'").n + q("SELECT COUNT(*) n FROM courier_payments WHERE status = 'pending'").n + q("SELECT COUNT(*) n FROM promo_payments WHERE status = 'pending'").n,
    subs_revenue: q("SELECT COALESCE(SUM(amount),0) n FROM subscription_payments WHERE status = 'confirmed'").n,
    couriers: q('SELECT COUNT(*) n FROM couriers c JOIN users u ON u.id = c.user_id WHERE u.active = 1').n,
    clients: q("SELECT COUNT(*) n FROM users WHERE role = 'client'").n,
    resets_open: q("SELECT COUNT(*) n FROM reset_requests WHERE status = 'open'").n,
    orders_total: q('SELECT COUNT(*) n FROM orders').n, orders_7d: q('SELECT COUNT(*) n FROM orders WHERE created_at > ?', t - 7 * 86400e3).n,
    sales_30d: q("SELECT COALESCE(SUM(total),0) n FROM orders WHERE status = 'delivered' AND updated_at > ?", t - 30 * 86400e3).n,
    new_merchants_7d: q("SELECT COUNT(*) n FROM merchants WHERE created_at > ?", t - 7 * 86400e3).n,
    revenue_total: q("SELECT COALESCE(SUM(amount),0) n FROM subscription_payments WHERE status = 'confirmed'").n + q("SELECT COALESCE(SUM(amount),0) n FROM courier_payments WHERE status = 'confirmed'").n + q("SELECT COALESCE(SUM(amount),0) n FROM promo_payments WHERE status = 'confirmed'").n,
    rating_avg: q('SELECT ROUND(AVG(rating), 1) n FROM reviews').n, reviews_total: q('SELECT COUNT(*) n FROM reviews').n,
    top_zones: db.prepare("SELECT z.name, COUNT(*) AS orders FROM orders o JOIN zones z ON z.id = o.zone_id WHERE o.created_at > ? GROUP BY z.id ORDER BY orders DESC LIMIT 5").all(t - 30 * 86400e3)
  };
});
route('GET', '/api/a/orders', R('admin'), c => {
  const st = c.url.searchParams.get('status');
  const rows = st && STATUS_FR[st] ? db.prepare('SELECT * FROM orders WHERE status = ? ORDER BY id DESC LIMIT 100').all(st) : db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 100').all();
  return { orders: rows.map(o => orderShape(o, 'admin')) };
});
route('POST', '/api/a/orders/:id/cancel', R('admin'), c => tx(() => {
  const o = getOrder(int(c.params.id, 1, 1e9, 'commande'));
  move(o.id, ['placed', 'accepted', 'ready'], 'cancelled', c.user, { reason: optStr(c.body.reason, 200, 'Motif') || 'Annulée par l\'administration' }); restoreStock(o.id); audit(c.user, 'cancel_order', o.code);
  return { order: orderShape(getOrder(o.id), 'admin') };
}));
route('GET', '/api/a/merchants', R('admin'), () => ({ merchants: db.prepare('SELECT m.id, m.name, m.address, m.conditions, m.status, m.is_open, m.zone_id, m.category_id, m.plan, m.sub_until, m.promo_until, m.verified, m.user_id, m.logo_id, c.name AS category, u.phone, u.name AS owner, u.active FROM merchants m JOIN users u ON u.id = m.user_id LEFT JOIN categories c ON c.id = m.category_id ORDER BY m.id DESC').all().map(m => { let k = {}; try { k = JSON.parse(m.conditions); } catch (e) {} return Object.assign(m, contactSet(m.user_id), { conditions: { checks: k.checks || [], note: k.note || '' } }); }) }));
function createStaff(c, role, extra) {
  const name = str(c.body.name, 2, 60, 'Nom'), phone = normPhone(c.body.phone), pw = password(c.body.password), zone = int(c.body.zone_id, 1, 1e9, 'zone');
  if (!db.prepare('SELECT 1 FROM zones WHERE id = ?').get(zone)) throw bad('Zone inconnue');
  const salt = crypto.randomBytes(16).toString('hex');
  return tx(() => {
    let uid;
    try { uid = Number(db.prepare('INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at) VALUES (?,?,?,?,?,?)').run(phone, name, role, hashPw(pw, salt), salt, now()).lastInsertRowid); }
    catch (e) { if (/UNIQUE/.test(String(e.message))) throw new ApiError(409, 'exists', 'Ce numéro a déjà un compte'); throw e; }
    extra(uid, zone); audit(c.user, 'create_' + role, phone); return uid;
  });
}
const CHECK_LABELS = { identity: 'pièce d\'identité', phone: 'numéro joignable', location: 'lieu de vente', activity: 'activité constatée', charter: 'règles de la plateforme', authorization: 'autorisation d\'exercer' };
const CHECKS_REQUIRED = ['identity', 'phone', 'location', 'activity', 'charter'], CHECKS_OPTIONAL = ['ifu', 'rccm', 'payout'];
route('POST', '/api/a/merchants', R('admin'), c => {
  const shop = str(c.body.shop_name, 2, 80, 'Nom de la boutique'), addr = str(c.body.address, 3, 200, 'Adresse'), note = optStr(c.body.note, 300, 'Note');
  const catId = int(c.body.category_id, 1, 1e9, 'catégorie'), cat = db.prepare("SELECT * FROM categories WHERE id = ? AND kind = 'shop' AND active = 1").get(catId);
  if (!cat) throw bad('Catégorie de boutique inconnue');
  const given = Array.isArray(c.body.checks) ? c.body.checks.filter(k => typeof k === 'string') : [];
  const need = cat.restricted ? CHECKS_REQUIRED.concat('authorization') : CHECKS_REQUIRED;
  const missing = need.filter(k => !given.includes(k)); if (missing.length) throw new ApiError(400, 'conditions', 'Conditions à cocher : ' + missing.map(k => CHECK_LABELS[k] || k).join(', '));
  const kept = given.filter(k => need.includes(k) || CHECKS_OPTIONAL.includes(k));
  const cond = JSON.stringify({ checks: kept, note });
  const pay = c.body.pay_number ? normPhone(c.body.pay_number) : '', label = PAY_LABELS.includes(c.body.pay_label) ? c.body.pay_label : 'Orange Money';
  const id = createStaff(c, 'merchant', (uid, zone) => { db.prepare("INSERT INTO merchants(user_id, name, zone_id, address, conditions, category_id, status, created_at, plan, sub_until, verified) VALUES (?,?,?,?,?,?, 'approved', ?, 'trial', ?, 1)").run(uid, shop, zone, addr, cond, catId, now(), addMonths(now(), trialMonths())); if (pay) addContact(uid, 'pay', label, pay); });
  return { status: 201, body: { user_id: id } };
});
route('GET', '/api/a/categories', R('admin'), () => ({ categories: db.prepare('SELECT id, kind, name, restricted, active FROM categories ORDER BY kind, position, name').all() }));
route('POST', '/api/a/categories', R('admin'), c => {
  const kind = c.body.kind; if (!['shop', 'product'].includes(kind)) throw bad('Type invalide'); const name = str(c.body.name, 2, 80, 'Nom');
  try { const r = db.prepare('INSERT INTO categories(kind, name, restricted, position) VALUES (?,?,?,?)').run(kind, name, c.body.restricted ? 1 : 0, 100); audit(c.user, 'category_add', kind + ':' + name); return { status: 201, body: { id: Number(r.lastInsertRowid) } }; }
  catch (e) { if (/UNIQUE/.test(String(e.message))) throw new ApiError(409, 'exists', 'Cette catégorie existe déjà'); throw e; }
});
route('PATCH', '/api/a/categories/:id', R('admin'), c => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(int(c.params.id, 1, 1e9, 'catégorie')); if (!cat) throw new ApiError(404, 'not_found', 'Catégorie introuvable');
  db.prepare('UPDATE categories SET name = ?, active = ? WHERE id = ?').run(c.body.name !== undefined ? str(c.body.name, 2, 80, 'Nom') : cat.name, c.body.active !== undefined ? (c.body.active ? 1 : 0) : cat.active, cat.id);
  audit(c.user, 'category_edit', String(cat.id)); return { ok: true };
});

route('POST', '/api/a/merchants/:id/status', R('admin'), c => {
  const st = c.body.status; if (!['approved', 'suspended'].includes(st)) throw bad('Statut invalide');
  const r = db.prepare('UPDATE merchants SET status = ? WHERE id = ?').run(st, int(c.params.id, 1, 1e9, 'boutique')); if (!r.changes) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  audit(c.user, 'merchant_' + st, c.params.id); return { ok: true };
});
route('GET', '/api/a/couriers', R('admin'), () => ({ couriers: db.prepare('SELECT u.id, u.name, u.phone, u.active, c.zone_id, c.vehicle, c.available, c.plan, c.sub_until FROM couriers c JOIN users u ON u.id = c.user_id ORDER BY u.id DESC').all() }));
route('POST', '/api/a/couriers', R('admin'), c => {
  const veh = optStr(c.body.vehicle, 40, 'Véhicule');
  const id = createStaff(c, 'courier', (uid, zone) => db.prepare('INSERT INTO couriers(user_id, zone_id, vehicle, plan, sub_until) VALUES (?,?,?,?,?)').run(uid, zone, veh, 'c_trial', addMonths(now(), courierTrialMonths())));
  return { status: 201, body: { user_id: id } };
});
route('POST', '/api/a/users/:id/active', R('admin'), c => {
  const id = int(c.params.id, 1, 1e9, 'utilisateur'); if (id === c.user.id) throw bad('Vous ne pouvez pas vous désactiver');
  const r = db.prepare('UPDATE users SET active = ? WHERE id = ?').run(c.body.active ? 1 : 0, id); if (!r.changes) throw new ApiError(404, 'not_found', 'Utilisateur introuvable');
  if (!c.body.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); audit(c.user, c.body.active ? 'user_on' : 'user_off', String(id)); return { ok: true };
});
route('POST', '/api/a/users/:id/reset-password', R('admin'), c => {
  const id = int(c.params.id, 1, 1e9, 'utilisateur');
  const u = db.prepare('SELECT id, phone, role FROM users WHERE id = ?').get(id);
  if (!u) throw new ApiError(404, 'not_found', 'Utilisateur introuvable');
  if (u.role === 'admin') throw bad('Le code d\'un administrateur ne peut pas être réinitialisé ici');
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'; let code = '';
  for (let i = 0; i < 8; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?').run(hashPw(code, salt), salt, id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  db.prepare("UPDATE reset_requests SET status = 'done' WHERE user_id = ?").run(id);
  audit(c.user, 'password_reset', u.phone); return { code, phone: u.phone };
});
route('GET', '/api/a/zones', R('admin'), () => ({ zones: db.prepare('SELECT id, name, delivery_fee, active FROM zones ORDER BY name').all() }));
route('POST', '/api/a/zones', R('admin'), c => {
  try { const r = db.prepare('INSERT INTO zones(name, delivery_fee) VALUES (?,?)').run(str(c.body.name, 2, 60, 'Nom'), int(c.body.delivery_fee === undefined ? 0 : c.body.delivery_fee, 0, 1000000, 'Frais')); audit(c.user, 'create_zone', c.body.name); return { status: 201, body: { id: Number(r.lastInsertRowid) } }; }
  catch (e) { if (/UNIQUE/.test(String(e.message))) throw new ApiError(409, 'exists', 'Cette zone existe déjà'); throw e; }
});
route('PATCH', '/api/a/zones/:id', R('admin'), c => {
  const z = db.prepare('SELECT * FROM zones WHERE id = ?').get(int(c.params.id, 1, 1e9, 'zone')); if (!z) throw new ApiError(404, 'not_found', 'Zone introuvable');
  db.prepare('UPDATE zones SET delivery_fee = ?, active = ? WHERE id = ?').run(c.body.delivery_fee !== undefined ? int(c.body.delivery_fee, 0, 1000000, 'Frais') : z.delivery_fee, c.body.active !== undefined ? (c.body.active ? 1 : 0) : z.active, z.id);
  audit(c.user, 'update_zone', String(z.id)); return { ok: true };
});
route('POST', '/api/a/merchants/:id/verify', R('admin'), c => {
  const r = db.prepare('UPDATE merchants SET verified = ? WHERE id = ?').run(c.body.verified ? 1 : 0, int(c.params.id, 1, 1e9, 'boutique')); if (!r.changes) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  audit(c.user, c.body.verified ? 'merchant_verified' : 'merchant_unverified', c.params.id); return { ok: true };
});
route('POST', '/api/a/merchants/:id/grant', R('admin'), c => tx(() => {
  const months = int(c.body.months, 1, 24, 'Durée'), m = db.prepare('SELECT * FROM merchants WHERE id = ?').get(int(c.params.id, 1, 1e9, 'boutique')); if (!m) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  db.prepare('UPDATE merchants SET sub_until = ? WHERE id = ?').run(addMonths(Math.max(now(), m.sub_until), months), m.id); audit(c.user, 'grant_months', m.id + ':' + months); return { ok: true };
}));
route('GET', '/api/a/subscriptions', R('admin'), () => ({
  payments: db.prepare("SELECT p.id, p.plan_code, p.months, p.amount, p.reference, p.status, p.note, p.created_at, m.name AS merchant, u.phone FROM subscription_payments p JOIN merchants m ON m.id = p.merchant_id JOIN users u ON u.id = m.user_id ORDER BY (p.status = 'pending') DESC, p.id DESC LIMIT 100").all(),
  courier_payments: db.prepare("SELECT p.id, p.plan_code, p.months, p.amount, p.reference, p.status, p.note, p.created_at, u.name AS courier, u.phone FROM courier_payments p JOIN users u ON u.id = p.user_id ORDER BY (p.status = 'pending') DESC, p.id DESC LIMIT 100").all(),
  promo_payments: db.prepare("SELECT p.id, p.plan_code, p.days, p.amount, p.reference, p.status, p.note, p.created_at, m.name AS merchant, u.phone FROM promo_payments p JOIN merchants m ON m.id = p.merchant_id JOIN users u ON u.id = m.user_id ORDER BY (p.status = 'pending') DESC, p.id DESC LIMIT 100").all(),
  plans: db.prepare('SELECT code, name, months, days, price, active, kind FROM plans ORDER BY kind DESC, position').all()
}));
route('POST', '/api/a/merchants/:id/promo', R('admin'), c => tx(() => {
  const days = int(c.body.days, 1, 365, 'Jours'), m = db.prepare('SELECT id, promo_until FROM merchants WHERE id = ?').get(int(c.params.id, 1, 1e9, 'boutique')); if (!m) throw new ApiError(404, 'not_found', 'Boutique introuvable');
  db.prepare('UPDATE merchants SET promo_until = ? WHERE id = ?').run(Math.max(now(), m.promo_until) + days * 86400e3, m.id); audit(c.user, 'grant_promo', m.id + ':' + days); return { ok: true };
}));
route('POST', '/api/a/promo-payments/:id/confirm', R('admin'), c => tx(() => {
  const p = db.prepare('SELECT * FROM promo_payments WHERE id = ?').get(int(c.params.id, 1, 1e9, 'paiement')); if (!p) throw new ApiError(404, 'not_found', 'Paiement introuvable');
  if (p.status !== 'pending') throw new ApiError(409, 'bad_state', 'Déjà traité');
  const m = db.prepare('SELECT promo_until FROM merchants WHERE id = ?').get(p.merchant_id);
  db.prepare('UPDATE merchants SET promo_until = ? WHERE id = ?').run(Math.max(now(), m.promo_until) + p.days * 86400e3, p.merchant_id);
  db.prepare("UPDATE promo_payments SET status = 'confirmed', decided_at = ? WHERE id = ?").run(now(), p.id); audit(c.user, 'promo_confirm', p.merchant_id + ':' + p.plan_code); return { ok: true };
}));
route('POST', '/api/a/promo-payments/:id/reject', R('admin'), c => tx(() => {
  const p = db.prepare('SELECT * FROM promo_payments WHERE id = ?').get(int(c.params.id, 1, 1e9, 'paiement')); if (!p) throw new ApiError(404, 'not_found', 'Paiement introuvable');
  if (p.status !== 'pending') throw new ApiError(409, 'bad_state', 'Déjà traité');
  db.prepare("UPDATE promo_payments SET status = 'rejected', decided_at = ?, note = ? WHERE id = ?").run(now(), optStr(c.body.reason, 200, 'Motif') || 'Paiement non retrouvé', p.id); audit(c.user, 'promo_reject', String(p.id)); return { ok: true };
}));
route('GET', '/api/a/announcements', R('admin'), () => ({ announcements: db.prepare('SELECT id, text, audience, created_at FROM announcements ORDER BY id DESC LIMIT 50').all() }));
route('POST', '/api/a/announcements', R('admin'), c => {
  const text = str(c.body.text, 5, 240, 'Message'), aud = String(c.body.audience || 'all'); if (!['all', 'clients', 'merchants', 'couriers'].includes(aud)) throw bad('Public invalide');
  const r = db.prepare('INSERT INTO announcements(text, audience, created_at) VALUES (?,?,?)').run(text, aud, now()); audit(c.user, 'announce', aud); return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
route('POST', '/api/a/announcements/:id/delete', R('admin'), c => {
  const r = db.prepare('DELETE FROM announcements WHERE id = ?').run(int(c.params.id, 1, 1e9, 'annonce')); if (!r.changes) throw new ApiError(404, 'not_found', 'Annonce introuvable'); audit(c.user, 'announce_delete', c.params.id); return { ok: true };
});
route('POST', '/api/a/couriers/:id/grant', R('admin'), c => tx(() => {
  const months = int(c.body.months, 1, 24, 'Mois'), cr = db.prepare('SELECT * FROM couriers WHERE user_id = ?').get(int(c.params.id, 1, 1e9, 'livreur')); if (!cr) throw new ApiError(404, 'not_found', 'Livreur introuvable');
  db.prepare('UPDATE couriers SET sub_until = ? WHERE user_id = ?').run(addMonths(Math.max(now(), cr.sub_until), months), cr.user_id); audit(c.user, 'grant_months_courier', cr.user_id + ':' + months); return { ok: true };
}));
route('POST', '/api/a/courier-subs/:id/confirm', R('admin'), c => tx(() => {
  const p = db.prepare('SELECT * FROM courier_payments WHERE id = ?').get(int(c.params.id, 1, 1e9, 'paiement')); if (!p) throw new ApiError(404, 'not_found', 'Paiement introuvable');
  if (p.status !== 'pending') throw new ApiError(409, 'bad_state', 'Déjà traité');
  const cr = db.prepare('SELECT * FROM couriers WHERE user_id = ?').get(p.user_id);
  db.prepare('UPDATE couriers SET sub_until = ?, plan = ? WHERE user_id = ?').run(addMonths(Math.max(now(), cr.sub_until), p.months), p.plan_code, p.user_id);
  db.prepare("UPDATE courier_payments SET status = 'confirmed', decided_at = ? WHERE id = ?").run(now(), p.id); audit(c.user, 'courier_sub_confirm', p.user_id + ':' + p.plan_code); return { ok: true };
}));
route('POST', '/api/a/courier-subs/:id/reject', R('admin'), c => tx(() => {
  const p = db.prepare('SELECT * FROM courier_payments WHERE id = ?').get(int(c.params.id, 1, 1e9, 'paiement')); if (!p) throw new ApiError(404, 'not_found', 'Paiement introuvable');
  if (p.status !== 'pending') throw new ApiError(409, 'bad_state', 'Déjà traité');
  db.prepare("UPDATE courier_payments SET status = 'rejected', decided_at = ?, note = ? WHERE id = ?").run(now(), optStr(c.body.reason, 200, 'Motif') || 'Paiement non retrouvé', p.id); audit(c.user, 'courier_sub_reject', String(p.id)); return { ok: true };
}));
route('POST', '/api/a/subscriptions/:id/confirm', R('admin'), c => tx(() => {
  const p = db.prepare('SELECT * FROM subscription_payments WHERE id = ?').get(int(c.params.id, 1, 1e9, 'paiement')); if (!p) throw new ApiError(404, 'not_found', 'Paiement introuvable');
  if (p.status !== 'pending') throw new ApiError(409, 'bad_state', 'Déjà traité');
  const m = db.prepare('SELECT * FROM merchants WHERE id = ?').get(p.merchant_id);
  db.prepare('UPDATE merchants SET sub_until = ?, plan = ? WHERE id = ?').run(addMonths(Math.max(now(), m.sub_until), p.months), p.plan_code, m.id);
  db.prepare("UPDATE subscription_payments SET status = 'confirmed', decided_at = ? WHERE id = ?").run(now(), p.id); audit(c.user, 'sub_confirm', m.id + ':' + p.plan_code);
  if (p.plan_code !== 'trial') rewardReferrer(m.id);
  return { ok: true };
}));
route('POST', '/api/a/subscriptions/:id/reject', R('admin'), c => tx(() => {
  const p = db.prepare('SELECT * FROM subscription_payments WHERE id = ?').get(int(c.params.id, 1, 1e9, 'paiement')); if (!p) throw new ApiError(404, 'not_found', 'Paiement introuvable');
  if (p.status !== 'pending') throw new ApiError(409, 'bad_state', 'Déjà traité');
  db.prepare("UPDATE subscription_payments SET status = 'rejected', decided_at = ?, note = ? WHERE id = ?").run(now(), optStr(c.body.reason, 200, 'Motif') || 'Paiement non retrouvé', p.id); audit(c.user, 'sub_reject', String(p.id)); return { ok: true };
}));
route('PATCH', '/api/a/plans/:code', R('admin'), c => {
  const p = db.prepare('SELECT * FROM plans WHERE code = ?').get(String(c.params.code)); if (!p) throw new ApiError(404, 'not_found', 'Formule introuvable');
  db.prepare('UPDATE plans SET price = ?, active = ? WHERE code = ?').run(c.body.price !== undefined ? int(c.body.price, 0, 10000000, 'Prix') : p.price, c.body.active !== undefined ? (c.body.active ? 1 : 0) : p.active, p.code);
  audit(c.user, 'plan_edit', p.code + ':' + c.body.price); return { ok: true };
});
route('GET', '/api/a/audit', R('admin'), () => ({ audit: db.prepare('SELECT a.at, a.action, a.detail, u.name AS actor FROM audit a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 100').all() }));

/* ---------- distribution ---------- */
async function handle(req, res, url) {
  try {
    const ip = (process.env.TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) {
      if (routes.some(x => x.re.test(url.pathname))) throw new ApiError(405, 'method', 'Méthode non autorisée');
      throw new ApiError(404, 'not_found', 'Route inconnue');
    }
    const user = currentUser(req);
    if (r.roles && (!user || !r.roles.includes(user.role))) throw new ApiError(user ? 403 : 401, user ? 'forbidden' : 'auth', user ? 'Accès refusé' : 'Connexion requise');
    let body = {};
    if (req.method !== 'GET') {
      if (req.headers['x-requested-with'] !== 'marche') throw new ApiError(403, 'csrf', 'Requête refusée');
      body = await readBody(req, r.bodyLimit);
    }
    const params = (url.pathname.match(r.re) || {}).groups || {};
    const out = await r.fn({ req, res, url, params, body, user, ip });
    if (out && out.raw !== undefined) { res.writeHead(200, Object.assign({ 'Cache-Control': 'no-store' }, out.headers)); return res.end(out.raw); }
    if (out && out.body !== undefined) return send(res, out.status || 200, out.body, out.headers);
    if (out && out.headers) return send(res, 200, out.body || { ok: true }, out.headers);
    return send(res, 200, out || { ok: true });
  } catch (e) {
    if (e instanceof ApiError) return send(res, e.status, { error: e.code, message: e.message });
    console.error('[erreur]', e); return send(res, 500, { error: 'server', message: 'Erreur interne' });
  }
}
module.exports = { handle, ApiError, serveImage, resetLimits: () => hits.clear() };
