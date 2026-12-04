'use strict';
/* Base de données SQLite (module intégré à Node 22.5+, aucune dépendance). */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'marche.db');
if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
require('./backup').applyPendingRestore(DB_PATH);      // restauration demandée depuis l'administration : appliquée avant l'ouverture
const db = new DatabaseSync(DB_PATH);
/* Recherche insensible aux accents et à la casse : fold('Éléphant') = 'elephant' */
const fold = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
db.function('fold', { deterministic: true }, fold);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('client','merchant','courier','admin')),
  pw_hash TEXT NOT NULL, pw_salt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, is_demo INTEGER NOT NULL DEFAULT 0, is_guest INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS zones (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, delivery_fee INTEGER NOT NULL CHECK (delivery_fee >= 0), active INTEGER NOT NULL DEFAULT 1, is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('shop','product')), name TEXT NOT NULL,
  restricted INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, UNIQUE(kind, name)
);
CREATE TABLE IF NOT EXISTS merchants (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id), name TEXT NOT NULL,
  zone_id INTEGER NOT NULL REFERENCES zones(id), address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','suspended')),
  is_open INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '', conditions TEXT NOT NULL DEFAULT '', category_id INTEGER REFERENCES categories(id),
  pay_number TEXT NOT NULL DEFAULT '', pay_label TEXT NOT NULL DEFAULT 'Mobile Money',
  plan TEXT NOT NULL DEFAULT 'trial', sub_until INTEGER NOT NULL DEFAULT 0, verified INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plans (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, months INTEGER NOT NULL, price INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS subscription_payments (
  id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), plan_code TEXT NOT NULL, months INTEGER NOT NULL, amount INTEGER NOT NULL,
  reference TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  created_at INTEGER NOT NULL, decided_at INTEGER, note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS courier_payments (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), plan_code TEXT NOT NULL, months INTEGER NOT NULL, amount INTEGER NOT NULL,
  reference TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  created_at INTEGER NOT NULL, decided_at INTEGER, note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS promo_payments (
  id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), plan_code TEXT NOT NULL, days INTEGER NOT NULL, amount INTEGER NOT NULL,
  reference TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  created_at INTEGER NOT NULL, decided_at INTEGER, note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY, text TEXT NOT NULL, audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','clients','merchants','couriers')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id), merchant_id INTEGER NOT NULL REFERENCES merchants(id),
  client_id INTEGER NOT NULL REFERENCES users(id), rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), comment TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_merchant ON reviews(merchant_id);
CREATE TABLE IF NOT EXISTS reset_requests (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done'))
);
CREATE TABLE IF NOT EXISTS couriers (
  user_id INTEGER PRIMARY KEY REFERENCES users(id), zone_id INTEGER NOT NULL REFERENCES zones(id), vehicle TEXT NOT NULL DEFAULT '', available INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, merchant_id INTEGER NOT NULL REFERENCES merchants(id), name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK (price >= 0), stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0), active INTEGER NOT NULL DEFAULT 1,
  category_id INTEGER REFERENCES categories(id)
);
CREATE INDEX IF NOT EXISTS products_merchant ON products(merchant_id);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, client_id INTEGER NOT NULL REFERENCES users(id),
  merchant_id INTEGER NOT NULL REFERENCES merchants(id), zone_id INTEGER NOT NULL REFERENCES zones(id),
  courier_id INTEGER REFERENCES users(id),
  mode TEXT NOT NULL DEFAULT 'pickup' CHECK (mode IN ('pickup','delivery')),
  status TEXT NOT NULL CHECK (status IN ('placed','accepted','ready','on_the_way','delivered','cancelled','rejected')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','mobile_money')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid','pending','paid')),
  payment_ref TEXT NOT NULL DEFAULT '',
  subtotal INTEGER NOT NULL, delivery_fee INTEGER NOT NULL, total INTEGER NOT NULL,
  address TEXT NOT NULL, landmark TEXT NOT NULL DEFAULT '', lat REAL, lng REAL, contact_phone TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '', cash_collected INTEGER NOT NULL DEFAULT 0, cash_settled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_client ON orders(client_id);
CREATE INDEX IF NOT EXISTS orders_merchant ON orders(merchant_id, status);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status, zone_id);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL, qty INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, at INTEGER NOT NULL, actor_id INTEGER, event TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('pay','phone')),
  label TEXT NOT NULL, number TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS contacts_user ON contacts(user_id);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT ''
);
`);

/* Catégories par défaut (modifiables par l'administration). restricted = réservé aux boutiques disposant d'une autorisation d'exercer. */
(function seedCategories() {
  const cols = t => db.prepare('PRAGMA table_info(' + t + ')').all().map(c => c.name);
  if (!cols('users').includes('is_demo')) db.exec('ALTER TABLE users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  if (!cols('zones').includes('is_demo')) db.exec('ALTER TABLE zones ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  const addCol = (t, c, def) => { if (!cols(t).includes(c)) db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + def); };
  addCol('users', 'is_guest', 'INTEGER NOT NULL DEFAULT 0');
  addCol('merchants', 'pay_number', "TEXT NOT NULL DEFAULT ''"); addCol('merchants', 'pay_label', "TEXT NOT NULL DEFAULT 'Mobile Money'"); addCol('merchants', 'plan', "TEXT NOT NULL DEFAULT 'trial'");
  addCol('merchants', 'verified', 'INTEGER NOT NULL DEFAULT 0'); addCol('couriers', 'available', 'INTEGER NOT NULL DEFAULT 1'); addCol('orders', 'mode', "TEXT NOT NULL DEFAULT 'pickup'");
  if (!cols('merchants').includes('sub_until')) { db.exec('ALTER TABLE merchants ADD COLUMN sub_until INTEGER NOT NULL DEFAULT 0'); db.prepare('UPDATE merchants SET sub_until = ?').run(Date.now() + 30 * 86400e3); }
  /* Abonnement des livreurs : les livreurs existants reçoivent 1 mois d'essai à la migration. */
  addCol('plans', 'kind', "TEXT NOT NULL DEFAULT 'merchant'");
  if (!cols('couriers').includes('sub_until')) { db.exec("ALTER TABLE couriers ADD COLUMN plan TEXT NOT NULL DEFAULT 'c_trial'"); db.exec('ALTER TABLE couriers ADD COLUMN sub_until INTEGER NOT NULL DEFAULT 0'); db.prepare('UPDATE couriers SET sub_until = ?').run(Date.now() + 30 * 86400e3); }
  { const cp = db.prepare("INSERT OR IGNORE INTO plans(code, name, months, price, position, kind) VALUES (?,?,?,?,?,'courier')");
    cp.run('c_trial', 'Essai gratuit', 1, 0, 10); cp.run('c_month', 'Mensuel', 1, 1000, 11); cp.run('c_quarter', 'Trimestriel', 3, 2500, 12); cp.run('c_year', 'Annuel', 12, 9000, 13); }
  /* Mise en avant : « à la une » pour les boutiques (promo_until) et produits choisis (promo). */
  addCol('merchants', 'promo_until', 'INTEGER NOT NULL DEFAULT 0'); addCol('products', 'promo', 'INTEGER NOT NULL DEFAULT 0'); addCol('plans', 'days', 'INTEGER NOT NULL DEFAULT 0');
  { const pp = db.prepare("INSERT OR IGNORE INTO plans(code, name, months, days, price, position, kind) VALUES (?,?,0,?,?,?,'promo')");
    pp.run('p_week', 'Mise en avant 7 jours', 7, 2000, 20); pp.run('p_month', 'Mise en avant 30 jours', 30, 6000, 21); }
  /* Cadeau de bienvenue : toute nouvelle boutique est « à la une » pendant 7 jours (déclencheur à l'insertion). */
  db.exec("CREATE TRIGGER IF NOT EXISTS welcome_boost AFTER INSERT ON merchants BEGIN UPDATE merchants SET promo_until = CAST(strftime('%s','now') AS INTEGER) * 1000 + 7 * 86400000 WHERE id = NEW.id; END");
  /* v1.1 : parrainage, prix barré, seuil d'alerte de stock. */
  addCol('merchants', 'ref_code', 'TEXT'); addCol('products', 'old_price', 'INTEGER'); addCol('products', 'low_at', 'INTEGER NOT NULL DEFAULT 5');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS merchants_ref ON merchants(ref_code) WHERE ref_code IS NOT NULL');
  db.exec('CREATE TABLE IF NOT EXISTS referrals (id INTEGER PRIMARY KEY, referrer_id INTEGER NOT NULL REFERENCES merchants(id), referred_id INTEGER NOT NULL UNIQUE REFERENCES merchants(id), created_at INTEGER NOT NULL, rewarded_at INTEGER)');
  addCol('merchants', 'logo_id', 'INTEGER'); addCol('products', 'image_id', 'INTEGER');
  /* Reprise des anciens numéros de paiement uniques vers la table des contacts (numéros multiples). */
  db.exec("INSERT INTO contacts(user_id, kind, label, number) SELECT user_id, 'pay', pay_label, pay_number FROM merchants WHERE pay_number != '' AND user_id NOT IN (SELECT user_id FROM contacts WHERE kind = 'pay')");
  if (!db.prepare("SELECT 1 FROM plans WHERE kind = 'merchant' LIMIT 1").get()) {
    /* Tarifs de départ À DÉFINIR par MASOVEX (modifiables dans Administration > Abonnements). */
    const p = db.prepare('INSERT INTO plans(code, name, months, price, position) VALUES (?,?,?,?,?)');
    p.run('trial', 'Essai gratuit', 1, 0, 0); p.run('quarter', 'Trimestriel', 3, 15000, 1); p.run('year', 'Annuel', 12, 50000, 2);
  }
  if (!cols('merchants').includes('category_id')) db.exec('ALTER TABLE merchants ADD COLUMN category_id INTEGER REFERENCES categories(id)');
  if (!cols('products').includes('category_id')) db.exec('ALTER TABLE products ADD COLUMN category_id INTEGER REFERENCES categories(id)');
  if (db.prepare('SELECT 1 FROM categories LIMIT 1').get()) return;
  const add = db.prepare('INSERT INTO categories(kind, name, restricted, position) VALUES (?,?,?,?)');
  const shops = [['Boutique de quartier / alimentation générale', 0], ['Marché : légumes, fruits, céréales', 0], ['Boucherie, volaille et poisson', 0], ['Restauration et plats préparés', 0], ['Boulangerie et pâtisserie', 0],
    ['Boissons et eau', 0], ['Pharmacie et santé (autorisation exigée)', 1], ['Hygiène, beauté et cosmétiques', 0], ['Quincaillerie et matériaux', 0], ['Agriculture : semences, engrais, intrants', 0],
    ['Vêtements, tissus et couture', 0], ['Téléphonie et électronique', 0], ['Papeterie et fournitures scolaires', 0], ['Maison et ménage', 0], ['Autres', 0]];
  const prods = [['Céréales, farines et légumineuses', 0], ['Légumes et tubercules', 0], ['Fruits', 0], ['Viande et volaille', 0], ['Poisson', 0], ['Huiles, condiments et épices', 0], ['Produits laitiers et œufs', 0],
    ['Boissons', 0], ['Pain et pâtisserie', 0], ['Plats préparés', 0], ['Hygiène et entretien', 0], ['Médicaments et santé (autorisation exigée)', 1], ['Quincaillerie et matériaux', 0],
    ['Semences, engrais et intrants', 0], ['Vêtements et tissus', 0], ['Téléphonie et électronique', 0], ['Papeterie et scolaire', 0], ['Maison et ménage', 0], ['Autres', 0]];
  shops.forEach((c, i) => add.run('shop', c[0], c[1], i)); prods.forEach((c, i) => add.run('product', c[0], c[1], i));
})();

/** Exécute fn dans une transaction ; annule tout si fn lève une erreur. */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
}
module.exports = { db, tx, fold };
