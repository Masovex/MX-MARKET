'use strict';
/* Données de TEST, chargées et supprimées par l'administrateur.
   Elles sont marquées is_demo : invisibles pour le public et pour les vrais clients, supprimables d'un clic. */
const crypto = require('node:crypto');
const { db, tx } = require('./db');

const SHOPS = [
  { name: 'Boutique exemple A', phone: '22600000001', pay: '22600000091', zone: 0, cat: 'Boutique de quartier%', products: [['Riz local', 'sac 5 kg', 4500, 20, 'Céréales%'], ['Huile végétale', 'bouteille 1 L', 1500, 30, 'Huiles%'], ['Sucre', 'kg', 800, 40, 'Huiles%'], ['Savon', 'pièce', 250, 100, 'Hygiène%'], ['Eau potable', 'sachet 1,5 L', 300, 80, 'Boissons']] },
  { name: 'Boutique exemple B', phone: '22600000002', pay: '22600000092', zone: 1, cat: 'Marché%', products: [['Mil', 'kg', 400, 60, 'Céréales%'], ['Haricots', 'kg', 700, 40, 'Céréales%'], ['Tomates', 'tas', 200, 50, 'Légumes%'], ['Mangues', 'kg', 500, 30, 'Fruits']] }
];
const isLoaded = () => !!db.prepare('SELECT 1 FROM users WHERE is_demo = 1 LIMIT 1').get();

function genPassword() { const A = 'abcdefghjkmnpqrstuvwxyz23456789'; const b = crypto.randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += A[b[i] % A.length]; return s; }
function addUser(phone, name, role, pw) {
  if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw new Error('Le numéro de test ' + phone.slice(3) + ' est déjà utilisé par un vrai compte.');
  const salt = crypto.randomBytes(16).toString('hex');
  return Number(db.prepare('INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at, is_demo) VALUES (?,?,?,?,?,?,1)').run(phone, name, role, crypto.scryptSync(pw, salt, 64).toString('hex'), salt, Date.now()).lastInsertRowid);
}
const catId = (kind, like) => { const r = db.prepare('SELECT id FROM categories WHERE kind = ? AND name LIKE ? ORDER BY position LIMIT 1').get(kind, like); return r ? r.id : null; };

/** Charge les données de test. fixedPassword : mot de passe commun (usage local) ; sinon un mot de passe aléatoire par compte. */
function load(fixedPassword) {
  if (isLoaded()) throw new Error('Les données de test sont déjà chargées.');
  return tx(() => {
    const day = 86400e3, t0 = Date.now(), accounts = [];
    const pw = () => fixedPassword || genPassword();
    const zone = n => Number(db.prepare('INSERT INTO zones(name, delivery_fee, is_demo) VALUES (?,0,1)').run(n).lastInsertRowid);
    const zones = [zone('Zone test A (TEST)'), zone('Zone test B (TEST)')];
    const keep = (role, label, phone, p) => accounts.push({ role, label, phone: phone.slice(3), password: p });
    const merchants = [];
    SHOPS.forEach((s, i) => {
      const p = pw(), uid = addUser(s.phone, s.name + ' (gérant)', 'merchant', p); keep('Boutique', s.name + ' (TEST)', s.phone, p);
      const cond = JSON.stringify({ checks: ['identity', 'phone', 'location', 'activity', 'charter'], note: 'Boutique de test' });
      const mid = Number(db.prepare("INSERT INTO merchants(user_id, name, zone_id, address, description, conditions, category_id, status, created_at, plan, sub_until, verified) VALUES (?,?,?,?,?,?,?, 'approved', ?, ?,?,1)")
        .run(uid, s.name + ' (TEST)', zones[s.zone], 'Adresse de test', 'Boutique fictive pour essayer la plateforme.', cond, catId('shop', s.cat), t0, i ? 'trial' : 'year', t0 + (i ? 12 : 330) * day).lastInsertRowid);
      db.prepare("INSERT INTO contacts(user_id, kind, label, number, position) VALUES (?,'pay',?,?,0)").run(uid, i ? 'Moov Money' : 'Orange Money', s.pay);
      if (!i) { db.prepare("INSERT INTO contacts(user_id, kind, label, number, position) VALUES (?,'pay','Wave',?,1)").run(uid, '22600000093'); db.prepare("INSERT INTO contacts(user_id, kind, label, number, position) VALUES (?,'phone','WhatsApp',?,0)").run(uid, '22600000094'); }
      merchants.push({ id: mid, products: s.products.map(x => Number(db.prepare('INSERT INTO products(merchant_id, name, unit, price, stock, category_id) VALUES (?,?,?,?,?,?)').run(mid, x[0], x[1], x[2], x[3], catId('product', x[4])).lastInsertRowid)) });
    });
    [['22600000010', 'Livreur test 1', 'Moto'], ['22600000011', 'Livreur test 2', 'Tricycle']].forEach(([ph, nm, veh]) => {
      const p = pw(), u = addUser(ph, nm, 'courier', p); keep('Livreur', nm, ph, p);
      db.prepare('INSERT INTO couriers(user_id, zone_id, vehicle, plan, sub_until) VALUES (?,?,?,?,?)').run(u, zones[0], veh, 'c_trial', Date.now() + 30 * 86400e3);
      db.prepare("INSERT INTO contacts(user_id, kind, label, number, position) VALUES (?,'pay','Orange Money',?,0)").run(u, ph);
    });
    const lp = pw(), client = addUser('22600000020', 'Client test', 'client', lp); keep('Client', 'Client test', '22600000020', lp);

    /* commandes d'exemple (boutique A) pour que les écrans ne soient pas vides */
    const A = merchants[0], prods = A.products.map(id => db.prepare('SELECT * FROM products WHERE id = ?').get(id));
    const mk = (status, mode, method, pstatus, ago, items) => {
      const sub = items.reduce((s, [i, q]) => s + prods[i].price * q, 0), code = 'T' + crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5), at = t0 - ago;
      const oid = Number(db.prepare(`INSERT INTO orders(code, client_id, merchant_id, zone_id, mode, status, payment_method, payment_status, payment_ref, subtotal, delivery_fee, total, address, landmark, contact_phone, note, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?)`).run(code, client, A.id, zones[0], mode, status, method, pstatus, method === 'mobile_money' ? 'TEST1234' : '', sub, sub, mode === 'delivery' ? 'Secteur 2' : '', mode === 'delivery' ? 'Près du marché' : '', '22600000020', 'Commande de test', at, at).lastInsertRowid);
      for (const [i, q] of items) db.prepare('INSERT INTO order_items(order_id, product_id, name, unit, price, qty) VALUES (?,?,?,?,?,?)').run(oid, prods[i].id, prods[i].name, prods[i].unit, prods[i].price, q);
      db.prepare('INSERT INTO order_events(order_id, at, actor_id, event) VALUES (?,?,?,?)').run(oid, at, client, 'placed');
    };
    mk('delivered', 'pickup', 'cash', 'paid', 2 * day, [[0, 1], [3, 2]]);
    mk('delivered', 'delivery', 'mobile_money', 'paid', 1 * day, [[1, 2], [2, 1]]);
    mk('ready', 'delivery', 'mobile_money', 'paid', 2 * 3600e3, [[0, 2]]);
    mk('accepted', 'pickup', 'cash', 'unpaid', 90 * 60e3, [[1, 1], [3, 5]]);
    mk('placed', 'delivery', 'mobile_money', 'pending', 20 * 60e3, [[4, 6]]);
    mk('cancelled', 'pickup', 'cash', 'unpaid', 3 * day, [[3, 1]]);
    /* un paiement d'abonnement en attente, pour voir l'écran de confirmation */
    db.prepare("INSERT INTO subscription_payments(merchant_id, plan_code, months, amount, reference, created_at) SELECT ?, code, months, price, 'TEST-ABONNEMENT', ? FROM plans WHERE code = 'quarter'").run(merchants[1].id, t0 - 3600e3);
    return accounts;
  });
}

/** Supprime toutes les données de test, et uniquement elles. */
function clear() {
  return tx(() => {
    const du = '(SELECT id FROM users WHERE is_demo = 1)', dm = '(SELECT m.id FROM merchants m JOIN users u ON u.id = m.user_id WHERE u.is_demo = 1)';
    db.exec(`DELETE FROM orders WHERE client_id IN ${du} OR merchant_id IN ${dm};
      DELETE FROM subscription_payments WHERE merchant_id IN ${dm};
      DELETE FROM products WHERE merchant_id IN ${dm};
      DELETE FROM merchants WHERE user_id IN ${du};
      DELETE FROM courier_payments WHERE user_id IN ${du};
      DELETE FROM couriers WHERE user_id IN ${du};
      DELETE FROM users WHERE is_demo = 1;
      DELETE FROM images WHERE id NOT IN (SELECT logo_id FROM merchants WHERE logo_id IS NOT NULL) AND id NOT IN (SELECT image_id FROM products WHERE image_id IS NOT NULL);
      DELETE FROM zones WHERE is_demo = 1 AND id NOT IN (SELECT zone_id FROM merchants) AND id NOT IN (SELECT zone_id FROM couriers) AND id NOT IN (SELECT zone_id FROM orders);`);
  });
}
module.exports = { load, clear, isLoaded };
