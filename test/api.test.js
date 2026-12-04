'use strict';
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { create } = require('../server');
const { db } = require('../db');

let base; const server = create();
test.before(async () => { await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port; });
test.after(() => server.close());

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body, noCsrf) {
    const h = { 'Content-Type': 'application/json' }; if (!noCsrf) h['X-Requested-With'] = 'marche'; if (this.cookie) h.Cookie = this.cookie;
    const r = await fetch(base + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0].replace(/^sid=$/, '');
    return { status: r.status, json: await r.json().catch(() => null) };
  }
  get(p) { return this.req('GET', p); } post(p, b) { return this.req('POST', p, b || {}); } patch(p, b) { return this.req('PATCH', p, b); }
}
function mkAdmin() {
  const salt = 'ab'.repeat(8);
  db.prepare("INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at) VALUES ('22670000000','Admin','admin',?,?,?)").run(crypto.scryptSync('adminpass', salt, 64).toString('hex'), salt, Date.now());
}
const S = {};
const ALL = ['identity', 'phone', 'location', 'activity', 'charter'];
async function adminLogin() { const a = new Client(); assert.equal((await a.post('/api/login', { phone: '70000000', password: 'adminpass' })).status, 200); return a; }

test('inscription commerçant : boutique créée seule, essai d\'un mois, visible du public', async () => {
  mkAdmin(); const admin = await adminLogin();
  S.zone = (await admin.post('/api/a/zones', { name: 'Ville test' })).json.id; assert.ok(S.zone);
  const cats = (await admin.get('/api/categories')).json; S.shopCat = cats.shop.find(c => !c.restricted).id; S.pharm = cats.shop.find(c => c.restricted).id; S.prodCat = cats.product.find(c => !c.restricted).id; S.prodRestricted = cats.product.find(c => c.restricted).id;
  const plans = (await new Client().get('/api/plans')).json.plans; assert.deepEqual(plans.map(p => p.code), ['trial', 'quarter', 'year']);
  const form = { name: 'Awa Ouédraogo', phone: '70000001', password: 'shop1234', shop_name: 'Boutique Awa', address: 'Marché', zone_id: S.zone, category_id: S.shopCat, pay_number: '70112233', pay_label: 'Orange Money', accept_charter: true };
  const anon = new Client();
  assert.equal((await anon.post('/api/register-merchant', Object.assign({}, form, { accept_charter: false }))).status, 400);
  assert.equal((await anon.post('/api/register-merchant', Object.assign({}, form, { category_id: S.pharm }))).status, 400);   // catégorie réglementée : via l'administration
  assert.equal((await anon.post('/api/register-merchant', Object.assign({}, form, { pay_label: 'Inconnu' }))).status, 400);
  const shop = new Client(); assert.equal((await shop.post('/api/register-merchant', form)).status, 201);
  const me = (await shop.get('/api/me')).json.user; assert.equal(me.role, 'merchant'); assert.equal(me.merchant.plan, 'trial'); assert.equal(me.merchant.sub_active, true);
  const days = (me.merchant.sub_until - Date.now()) / 86400e3; assert.ok(days > 27 && days < 32);
  assert.equal((await new Client().post('/api/register-merchant', form)).status, 409);                                            // numéro déjà pris
  const p = await shop.post('/api/m/products', { name: 'Riz', unit: 'kg', price: 800, stock: 10, category_id: S.prodCat }); assert.equal(p.status, 201); S.p = p.json.id;
  assert.equal((await shop.post('/api/m/products', { name: 'Sans catégorie', price: 1, stock: 1 })).status, 400);
  assert.equal((await shop.post('/api/m/products', { name: 'Paracétamol', price: 500, stock: 5, category_id: S.prodRestricted })).status, 403);
  assert.equal((await shop.patch('/api/m/me', { description: 'Céréales' })).status, 200);
  assert.equal((await shop.post('/api/contacts', { kind: 'pay', label: 'Moov Money', number: '70998877' })).status, 201);                          // numéros multiples
  assert.equal((await shop.post('/api/contacts', { kind: 'pay', label: 'Moov Money', number: '70998877' })).status, 409);
  assert.equal((await shop.post('/api/contacts', { kind: 'phone', label: 'WhatsApp', number: '70998878' })).status, 201);
  assert.equal((await shop.post('/api/password', { current: 'mauvais1', next: 'nouveau123' })).status, 403);
  const pub = (await new Client().get('/api/merchants?zone_id=' + S.zone)).json.merchants; assert.equal(pub.length, 1); S.m = pub[0].id;
  const page = (await new Client().get('/api/merchants/' + S.m + '/products')).json;
  assert.equal(page.merchant.pay.length, 2); assert.equal(page.merchant.pay[1].label, 'Moov Money'); assert.equal(page.merchant.pay[1].number, '22670998877'); assert.equal(page.merchant.phones[0].label, 'WhatsApp'); assert.equal(page.products.length, 1);
});

test('commande : paiement direct au commerçant, retrait ou livraison, annuaire des livreurs', async () => {
  const admin = await adminLogin();
  assert.equal((await admin.post('/api/a/couriers', { name: 'Issa Livreur', phone: '70000010', password: 'rider123', zone_id: S.zone, vehicle: 'Moto' })).status, 201);
  const rider = new Client(); await rider.post('/api/login', { phone: '70000010', password: 'rider123' });
  const client = new Client(); assert.equal((await client.post('/api/register', { name: 'Fati', phone: '70000020', password: 'client123' })).status, 201);
  const shop = new Client(); await shop.post('/api/login', { phone: '70000001', password: 'shop1234' });
  assert.equal((await new Client().get('/api/couriers?zone_id=' + S.zone)).status, 401);                                         // annuaire réservé aux connectés
  const list = (await client.get('/api/couriers?zone_id=' + S.zone)).json.couriers; assert.equal(list.length, 1); assert.equal(list[0].phone, '22670000010');
  assert.equal((await rider.patch('/api/c/me', { available: false })).status, 200);
  assert.equal((await client.get('/api/couriers?zone_id=' + S.zone)).json.couriers.length, 0);                                    // indisponible : masqué
  await rider.patch('/api/c/me', { available: true });
  const base1 = { merchant_id: S.m, items: [{ product_id: S.p, qty: 2 }] };
  assert.equal((await client.post('/api/orders', Object.assign({}, base1, { mode: 'delivery', payment_method: 'cash' }))).status, 400);          // adresse obligatoire en livraison
  assert.equal((await client.post('/api/orders', Object.assign({}, base1, { mode: 'pickup', payment_method: 'mobile_money' }))).status, 400);     // référence obligatoire
  const r1 = await client.post('/api/orders', Object.assign({}, base1, { mode: 'delivery', address: 'Quartier X', payment_method: 'mobile_money', payment_ref: 'MP123456' })); assert.equal(r1.status, 201);
  const o = r1.json.order; assert.equal(o.total, 1600); assert.equal(o.delivery_fee, undefined); assert.equal(o.mode, 'delivery'); assert.equal(o.merchant_pay.length, 2); assert.equal(o.payment_status, 'pending');
  assert.equal((await shop.get('/api/m/products')).json.products[0].stock, 8);
  const seen = (await shop.get('/api/m/orders')).json.orders[0]; assert.equal(seen.address, 'Quartier X'); assert.equal(seen.contact_phone, '22670000020'); assert.equal(seen.payment_ref, 'MP123456');
  assert.equal((await shop.post('/api/m/orders/' + o.id + '/accept')).status, 200);
  assert.equal((await shop.post('/api/m/orders/' + o.id + '/payment-received')).status, 200);
  assert.equal((await shop.post('/api/m/orders/' + o.id + '/payment-received')).status, 409);
  assert.equal((await shop.post('/api/m/orders/' + o.id + '/ready')).status, 200);
  const done = await shop.post('/api/m/orders/' + o.id + '/complete'); assert.equal(done.status, 200); assert.equal(done.json.order.status, 'delivered'); assert.equal(done.json.order.payment_status, 'paid');
  assert.equal((await shop.post('/api/m/orders/' + o.id + '/complete')).status, 409);
  const r2 = await client.post('/api/orders', Object.assign({}, base1, { mode: 'pickup', payment_method: 'cash' })); assert.equal(r2.status, 201);
  await shop.post('/api/m/orders/' + r2.json.order.id + '/accept'); const d2 = await shop.post('/api/m/orders/' + r2.json.order.id + '/complete'); assert.equal(d2.json.order.payment_status, 'paid');
  assert.equal((await client.get('/api/orders/mine')).json.orders.length, 2);
});

test('commande rapide sans compte : compte léger, isolation, anti-abus, passage en compte complet', async () => {
  const guest = new Client(), other = new Client(), base2 = { merchant_id: S.m, items: [{ product_id: S.p, qty: 1 }], mode: 'pickup', payment_method: 'cash' };
  assert.equal((await guest.post('/api/orders', Object.assign({}, base2, { contact_phone: '70777777' }))).status, 400);                 // nom obligatoire
  assert.equal((await guest.post('/api/orders', Object.assign({}, base2, { guest_name: 'Moussa' }))).status, 400);                      // téléphone obligatoire
  assert.equal((await guest.post('/api/orders', Object.assign({}, base2, { guest_name: 'Moussa', contact_phone: '70000020' }))).status, 409); // numéro d'un vrai compte : on ne le détourne pas
  const r = await guest.post('/api/orders', Object.assign({}, base2, { guest_name: 'Moussa', contact_phone: '70777777' })); assert.equal(r.status, 201); assert.equal(r.json.guest, true);
  const me = (await guest.get('/api/me')).json.user; assert.equal(me.is_guest, true); assert.equal(me.phone, ''); assert.equal(me.role, 'client');
  assert.equal((await guest.get('/api/orders/mine')).json.orders.length, 1);
  assert.equal((await other.get('/api/orders/mine')).status, 401);                                                                      // un autre visiteur ne voit rien
  assert.equal((await guest.get('/api/couriers?zone_id=' + S.zone)).status, 200);
  assert.equal((await guest.post('/api/password', { current: 'abcdef', next: 'ghijkl' })).status, 400);
  assert.equal((await new Client().post('/api/login', { phone: '70777777', password: 'abcdef' })).status, 401);                          // le compte léger n'est pas connectable
  const again = await guest.post('/api/orders', Object.assign({}, base2, { contact_phone: '70777777' })); assert.equal(again.status, 201); assert.equal(again.json.guest, false);
  assert.equal((await guest.post('/api/orders', Object.assign({}, base2, { contact_phone: '70777777' }))).status, 201);
  assert.equal((await guest.post('/api/orders', Object.assign({}, base2, { contact_phone: '70777777' }))).status, 429);                   // trop de commandes en cours
  assert.equal((await guest.post('/api/guest/upgrade', { phone: '70000020', password: 'abcdef' })).status, 409);
  assert.equal((await guest.post('/api/guest/upgrade', { phone: '70777777', password: 'abcdef' })).status, 200);
  const full = new Client(); assert.equal((await full.post('/api/login', { phone: '70777777', password: 'abcdef' })).status, 200);
  assert.equal((await full.get('/api/orders/mine')).json.orders.length, 3);                                                              // l'historique est conservé
  const shop = new Client(); await shop.post('/api/login', { phone: '70000001', password: 'shop1234' });
  for (const o of (await shop.get('/api/m/orders')).json.orders.filter(o => o.contact_phone === '22670777777')) await shop.post('/api/m/orders/' + o.id + '/reject', { reason: 'test' });
  assert.equal((await new Client().post('/api/orders', Object.assign({}, base2, { guest_name: 'Xavier', contact_phone: '70888888', merchant_id: 99999 }))).status, 404);
});

test('refus et annulation rendent le stock', async () => {
  const client = new Client(), shop = new Client(); await client.post('/api/login', { phone: '70000020', password: 'client123' }); await shop.post('/api/login', { phone: '70000001', password: 'shop1234' });
  const before = (await shop.get('/api/m/products')).json.products[0].stock;
  const o1 = (await client.post('/api/orders', { merchant_id: S.m, items: [{ product_id: S.p, qty: 2 }], mode: 'pickup', payment_method: 'cash' })).json.order;
  assert.equal((await shop.post('/api/m/orders/' + o1.id + '/reject', { reason: 'Rupture' })).status, 200);
  const o2 = (await client.post('/api/orders', { merchant_id: S.m, items: [{ product_id: S.p, qty: 2 }], mode: 'pickup', payment_method: 'cash' })).json.order;
  assert.equal((await client.post('/api/orders/' + o2.id + '/cancel')).status, 200);
  assert.equal((await shop.get('/api/m/products')).json.products[0].stock, before);
  assert.equal((await client.post('/api/orders', { merchant_id: S.m, items: [{ product_id: S.p, qty: 999 }], mode: 'pickup', payment_method: 'cash' })).status, 400);
});

test('abonnement : expiration, paiement, confirmation, refus, offre de mois', async () => {
  const admin = await adminLogin(), shop = new Client(), client = new Client(); await shop.post('/api/login', { phone: '70000001', password: 'shop1234' }); await client.post('/api/login', { phone: '70000020', password: 'client123' });
  const sub = (await shop.get('/api/m/subscription')).json; assert.deepEqual(sub.plans.map(p => p.code), ['quarter', 'year']);
  assert.equal((await shop.post('/api/m/subscription/pay', { plan_code: 'trial', reference: 'ABCD1234' })).status, 400);
  assert.equal((await shop.post('/api/m/subscription/pay', { plan_code: 'quarter', reference: 'ab' })).status, 400);
  // l'abonnement expire : la boutique disparaît et ne reçoit plus de commandes
  db.prepare('UPDATE merchants SET sub_until = ? WHERE id = ?').run(Date.now() - 1000, S.m);
  assert.equal((await new Client().get('/api/merchants?zone_id=' + S.zone)).json.merchants.length, 0);
  assert.equal((await new Client().get('/api/merchants/' + S.m + '/products')).status, 404);
  assert.equal((await client.post('/api/orders', { merchant_id: S.m, items: [{ product_id: S.p, qty: 1 }], mode: 'pickup', payment_method: 'cash' })).status, 404);
  assert.equal((await shop.get('/api/m/orders')).status, 200);                                                                   // le commerçant garde accès à son espace pour renouveler
  const pay = await shop.post('/api/m/subscription/pay', { plan_code: 'quarter', reference: 'OM-998877' }); assert.equal(pay.status, 201);
  assert.equal((await shop.post('/api/a/subscriptions/' + pay.json.id + '/confirm')).status, 403);                                // seul l'admin confirme
  const pend = (await admin.get('/api/a/subscriptions')).json.payments.find(p => p.id === pay.json.id); assert.equal(pend.status, 'pending'); assert.equal(pend.amount, 15000);
  assert.equal((await admin.post('/api/a/subscriptions/' + pay.json.id + '/confirm')).status, 200);
  assert.equal((await admin.post('/api/a/subscriptions/' + pay.json.id + '/confirm')).status, 409);
  const m = db.prepare('SELECT * FROM merchants WHERE id = ?').get(S.m); assert.equal(m.plan, 'quarter'); const d = (m.sub_until - Date.now()) / 86400e3; assert.ok(d > 88 && d < 93);
  assert.equal((await new Client().get('/api/merchants?zone_id=' + S.zone)).json.merchants.length, 1);                            // de nouveau visible
  const p2 = await shop.post('/api/m/subscription/pay', { plan_code: 'year', reference: 'OM-111222' }); assert.equal((await admin.post('/api/a/subscriptions/' + p2.json.id + '/reject', { reason: 'Introuvable' })).status, 200);
  assert.equal((await admin.post('/api/a/merchants/' + S.m + '/grant', { months: 2 })).status, 200);
  assert.equal((await admin.post('/api/a/merchants/' + S.m + '/verify', { verified: true })).status, 200);
  assert.equal((await admin.patch('/api/a/plans/quarter', { price: 12000 })).status, 200); assert.equal((await new Client().get('/api/plans')).json.plans.find(p => p.code === 'quarter').price, 12000);
  const st = (await admin.get('/api/a/stats')).json; assert.equal(st.subs_revenue, 15000); assert.equal(st.subs_to_confirm, 0);
});

test('administration : création assistée d\'une boutique avec conditions, catégories', async () => {
  const admin = await adminLogin();
  const f = { name: 'Pharmacien', phone: '70000750', password: 'pharma123', zone_id: S.zone, shop_name: 'Pharmacie du Centre', address: 'Centre', category_id: S.pharm, checks: ALL };
  assert.equal((await admin.post('/api/a/merchants', Object.assign({}, f, { checks: ['identity'] }))).status, 400);
  assert.equal((await admin.post('/api/a/merchants', f)).status, 400);                                                           // autorisation d'exercer exigée
  assert.equal((await admin.post('/api/a/merchants', Object.assign({}, f, { checks: ALL.concat('authorization'), pay_number: '70555000' }))).status, 201);
  const pharm = new Client(); await pharm.post('/api/login', { phone: '70000750', password: 'pharma123' });
  assert.equal((await pharm.post('/api/m/products', { name: 'Paracétamol', price: 500, stock: 5, category_id: S.prodRestricted })).status, 201);   // autorisé pour une pharmacie
  assert.equal((await admin.post('/api/a/categories', { kind: 'shop', name: 'Atelier test' })).status, 201);
  const list = (await admin.get('/api/a/merchants')).json.merchants; assert.ok(list.every(m => m.sub_until > 0)); assert.equal(list.find(m => m.name === 'Pharmacie du Centre').verified, 1);
});

test('sécurité : rôles, CSRF, isolement, verrouillage', async () => {
  const anon = new Client(), client = new Client(), other = new Client(), shop = new Client(), rider = new Client();
  assert.equal((await anon.get('/api/a/stats')).status, 401);
  await client.post('/api/login', { phone: '70000020', password: 'client123' });
  assert.equal((await client.get('/api/a/stats')).status, 403);
  assert.equal((await client.get('/api/m/orders')).status, 403);
  assert.equal((await client.get('/api/m/subscription')).status, 403);
  assert.equal((await client.req('POST', '/api/logout', {}, true)).status, 403);                                                // sans en-tête anti-CSRF
  await other.post('/api/register', { name: 'Autre', phone: '70000030', password: 'other123' });
  const o = (await client.post('/api/orders', { merchant_id: S.m, items: [{ product_id: S.p, qty: 1 }], mode: 'pickup', payment_method: 'cash' })).json.order;
  assert.equal((await other.post('/api/orders/' + o.id + '/cancel')).status, 404);                                              // pas la commande d'un autre client
  assert.equal((await other.get('/api/orders/mine')).json.orders.length, 0);
  await shop.post('/api/login', { phone: '70000750', password: 'pharma123' });                                                    // autre boutique
  assert.equal((await shop.post('/api/m/orders/' + o.id + '/accept')).status, 404);                                              // pas sa commande
  assert.equal((await shop.patch('/api/m/products/' + S.p, { price: 1 })).status, 404);
  await rider.post('/api/login', { phone: '70000010', password: 'rider123' });
  assert.equal((await rider.get('/api/m/orders')).status, 403); assert.equal((await rider.get('/api/a/stats')).status, 403);
  assert.equal((await anon.post('/api/register', { name: 'X', phone: '123', password: 'abcdef' })).status, 400);
  assert.equal((await anon.post('/api/register', { name: 'Fati', phone: '70000020', password: 'client123' })).status, 409);
  for (let i = 0; i < 5; i++) await anon.post('/api/login', { phone: '70000030', password: 'mauvais' + i });
  assert.equal((await anon.post('/api/login', { phone: '70000030', password: 'other123' })).status, 429);                      // compte bloqué
  const r = await fetch(base + '/%2e%2e/%2e%2e/etc/passwd'); assert.ok(r.status === 404 || r.status === 403 || r.status === 200);
  assert.ok(!(await r.text()).includes('root:'));
  const h = await fetch(base + '/'); assert.match(h.headers.get('content-security-policy'), /default-src 'self'/);
});

test('données de test : chargement, isolation du public, suppression', async () => {
  const admin = new Client(); assert.equal((await admin.post('/api/login', { phone: '70000000', password: 'adminpass' })).status, 200);
  const before = (await new Client().get('/api/zones')).json.zones.length;
  const ordersBefore = (await admin.get('/api/a/orders')).json.orders.length;
  const load = await admin.post('/api/a/demo/load');
  assert.equal(load.status, 200); assert.equal(load.json.accounts.length, 5);
  assert.equal((await admin.post('/api/a/demo/load')).status, 409);
  assert.equal((await new Client().get('/api/zones')).json.zones.length, before);               // invisible pour le public
  const zs = (await admin.get('/api/zones')).json.zones, tz = zs.find(z => /TEST/.test(z.name));
  assert.ok(tz);                                                                                  // visible pour l'admin
  const ms = (await admin.get('/api/merchants?zone_id=' + tz.id)).json.merchants; assert.ok(ms.length >= 1);
  assert.equal((await new Client().get('/api/merchants?zone_id=' + tz.id)).json.merchants.length, 0);
  assert.equal((await new Client().get('/api/merchants/' + ms[0].id + '/products')).status, 404);
  assert.equal((await admin.get('/api/a/subscriptions')).json.payments.filter(p => p.status === 'pending').length, 1);
  const cli = new Client(); const acc = load.json.accounts.find(a => a.role === 'Client');
  assert.equal((await cli.post('/api/login', { phone: acc.phone, password: acc.password })).status, 200);
  assert.equal((await cli.get('/api/merchants/' + ms[0].id + '/products')).status, 200);       // visible pour le client de test
  const ord = (await admin.get('/api/a/orders')).json.orders; assert.ok(ord.length >= ordersBefore + 6);
  assert.equal((await admin.post('/api/a/demo/clear')).status, 200);
  assert.equal((await admin.get('/api/a/demo')).json.loaded, false);
  assert.equal((await admin.get('/api/zones')).json.zones.some(z => /TEST/.test(z.name)), false);
  assert.equal((await admin.get('/api/a/orders')).json.orders.length, ordersBefore);
});

test('images, recherche globale, numéros multiples et tableau de bord boutiquier', async () => {
  const shop = new Client(); assert.equal((await shop.post('/api/login', { phone: '70000001', password: 'shop1234' })).status, 200);
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(200, 7)]).toString('base64');
  assert.equal((await shop.post('/api/m/logo', { data: 'data:image/png;base64,AAAA' })).status, 400);                                   // trop petit / faux
  assert.equal((await shop.post('/api/m/logo', { data: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload=alert(1)/>').toString('base64') })).status, 400); // pas de SVG
  const fake = 'data:image/jpeg;base64,' + Buffer.alloc(300, 1).toString('base64'); assert.equal((await shop.post('/api/m/logo', { data: fake })).status, 400); // mauvais octets
  const lg = await shop.post('/api/m/logo', { data: png }); assert.equal(lg.status, 200); assert.ok(lg.json.logo_id);
  const lg2 = await shop.post('/api/m/logo', { data: png }); assert.notEqual(lg2.json.logo_id, lg.json.logo_id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM images WHERE id = ?').get(lg.json.logo_id).n, 0);                                     // l'ancienne image est supprimée
  const pi = await shop.post('/api/m/products/' + S.p + '/image', { data: png }); assert.equal(pi.status, 200);
  const raw = await fetch(base + '/img/' + pi.json.image_id); assert.equal(raw.status, 200); assert.equal(raw.headers.get('content-type'), 'image/png'); assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(base + '/img/999999')).status, 404);
  const adm = await adminLogin(); assert.equal((await adm.post('/api/a/merchants', { name: 'Autre', phone: '70000077', password: 'shop1234', shop_name: 'Autre Boutique', address: 'Ailleurs', zone_id: S.zone, category_id: S.shopCat, pay_number: '70000078', pay_label: 'Wave', checks: ALL })).status, 201);
  const other = new Client(); assert.equal((await other.post('/api/login', { phone: '70000077', password: 'shop1234' })).status, 200);
  assert.equal((await other.post('/api/m/products/' + S.p + '/image', { data: png })).status, 404);                                     // pas le produit d'un autre
  assert.equal((await new Client().post('/api/m/logo', { data: png })).status, 401);
  /* recherche sans zone, insensible aux accents et aux majuscules */
  const c = new Client();
  assert.ok((await c.get('/api/merchants')).json.merchants.length >= 2);
  assert.equal((await c.get('/api/merchants?q=' + encodeURIComponent('AUTRE boutique'))).json.merchants.length, 1);
  assert.equal((await c.get('/api/merchants?q=' + encodeURIComponent('cereales'))).json.merchants.length, 1);                           // description « Céréales »
  assert.equal((await c.get('/api/merchants?q=riz')).json.merchants.length, 1);                                                          // via un produit
  const pr = (await c.get('/api/products?q=RIZ')).json; assert.equal(pr.total, 1); assert.equal(pr.products[0].image_id, pi.json.image_id); assert.equal(pr.products[0].merchant_name, 'Boutique Awa');
  assert.equal((await c.get('/api/products?q=' + encodeURIComponent("%_'--"))).json.total, 0);                                           // caractères spéciaux sans effet
  /* numéros multiples : limite et suppression */
  const cs = (await shop.get('/api/contacts')).json; assert.equal(cs.pay.length, 2);
  for (const n of ['70111111', '70222222']) assert.equal((await shop.post('/api/contacts', { kind: 'pay', label: 'Wave', number: n })).status, 201);
  assert.equal((await shop.post('/api/contacts', { kind: 'pay', label: 'Wave', number: '70333333' })).status, 409);                      // maximum atteint
  assert.equal((await other.post('/api/contacts/' + cs.pay[0].id + '/delete')).status, 404);                                             // pas le contact d'un autre
  assert.equal((await shop.post('/api/contacts/' + cs.pay[0].id + '/delete')).status, 200);
  assert.equal((await new Client().get('/api/contacts')).status, 401);
  /* tableau de bord */
  const st = (await shop.get('/api/m/stats')).json; assert.equal(st.series.length, 14); assert.ok(st.today.orders >= 1); assert.ok(Array.isArray(st.top)); assert.equal(typeof st.avg_basket, 'number'); assert.equal(st.products.active, 1);
  assert.equal((await new Client().get('/api/m/stats')).status, 401);
  const cl = new Client(); await cl.post('/api/login', { phone: '70000020', password: 'client123' }); assert.equal((await cl.get('/api/m/stats')).status, 403);
  /* arrêt de la boutique : plus de produit visible */
  assert.equal((await fetch(base + '/healthz')).status, 200);
});

test('administration : réinitialisation du code oublié', async () => {
  require('../api').resetLimits();                                                                                                       // les tests précédents ont épuisé la limite de connexions
  const shopC = new Client(); assert.equal((await shopC.post('/api/login', { phone: '70000001', password: 'shop1234' })).status, 200);
  const uid = db.prepare('SELECT id FROM users WHERE phone = ?').get('22670000001').id;
  const adm = await adminLogin();
  assert.equal((await shopC.post('/api/a/users/' + uid + '/reset-password', {})).status, 403);                                           // pas un admin
  const r = await adm.post('/api/a/users/' + uid + '/reset-password', {}); assert.equal(r.status, 200); assert.match(r.json.code, /^[a-z2-9]{8}$/);
  assert.equal((await shopC.get('/api/m/me')).status, 401);                                                                               // sessions coupées
  assert.equal((await new Client().post('/api/login', { phone: '70000001', password: 'shop1234' })).status, 401);                        // ancien code refusé
  assert.equal((await new Client().post('/api/login', { phone: '70000001', password: r.json.code })).status, 200);
  const adminId = db.prepare("SELECT id FROM users WHERE role = 'admin'").get().id;
  assert.equal((await adm.post('/api/a/users/' + adminId + '/reset-password', {})).status, 400);                                         // pas un autre admin
  assert.ok(db.prepare("SELECT 1 FROM audit WHERE action = 'password_reset'").get());
});

test('abonnement des livreurs : essai, visibilité, paiement, confirmation, expiration', async () => {
  require('../api').resetLimits();
  const adm = await adminLogin();
  const zones = (await adm.get('/api/a/zones')).json.zones; const zone = zones[0].id;
  const cr = await adm.post('/api/a/couriers', { name: 'Livreur Abo', phone: '70123123', password: 'courier1', zone_id: zone, vehicle: 'Moto' }); assert.equal(cr.status, 201);
  const uid = cr.json.user_id;
  const listed = async () => (await adm.get('/api/couriers?zone_id=' + zone)).json.couriers.some(x => x.id === uid);
  assert.equal(await listed(), true);                                                                                                       // essai gratuit : visible
  const co = new Client(); assert.equal((await co.post('/api/login', { phone: '70123123', password: 'courier1' })).status, 200);
  const sub = (await co.get('/api/c/subscription')).json; assert.equal(sub.subscription.active, true); assert.equal(sub.subscription.plan, 'c_trial');
  assert.deepEqual(sub.plans.map(p => p.code), ['c_month', 'c_quarter', 'c_year']);                                                         // jamais les formules boutique
  assert.ok(!(await new Client().get('/api/plans')).json.plans.some(p => p.code.startsWith('c_')));                                         // et inversement
  assert.equal((await co.post('/api/c/subscription/pay', { plan_code: 'quarter', reference: 'REF12345' })).status, 400);                    // formule boutique refusée
  db.prepare('UPDATE couriers SET sub_until = ? WHERE user_id = ?').run(Date.now() - 1000, uid);
  assert.equal(await listed(), false);                                                                                                      // expiré : masqué
  const pay = await co.post('/api/c/subscription/pay', { plan_code: 'c_quarter', reference: 'REF12345' }); assert.equal(pay.status, 201);
  assert.equal(await listed(), false);                                                                                                      // pas avant confirmation
  assert.equal((await co.post('/api/a/courier-subs/' + pay.json.id + '/confirm')).status, 403);
  assert.equal((await adm.post('/api/a/courier-subs/' + pay.json.id + '/confirm')).status, 200);
  assert.equal((await adm.post('/api/a/courier-subs/' + pay.json.id + '/confirm')).status, 409);                                           // déjà traité
  assert.equal(await listed(), true);
  const days = (db.prepare('SELECT sub_until FROM couriers WHERE user_id = ?').get(uid).sub_until - Date.now()) / 86400e3; assert.ok(days > 85 && days < 95);
  const p2 = await co.post('/api/c/subscription/pay', { plan_code: 'c_month', reference: 'REF99999' });
  assert.equal((await adm.post('/api/a/courier-subs/' + p2.json.id + '/reject', { reason: 'introuvable' })).status, 200);
  assert.equal((await adm.post('/api/a/couriers/' + uid + '/grant', { months: 2 })).status, 200);
  const all = (await adm.get('/api/a/subscriptions')).json; assert.equal(all.courier_payments.length, 2); assert.ok(all.plans.some(p => p.kind === 'courier'));
  assert.equal((await adm.get('/api/a/couriers')).json.couriers.find(x => x.id === uid).plan, 'c_quarter');
});

test('mise en avant : cadeau de bienvenue, à la une, paiement, produits mis en avant, annonces', async () => {
  const require_ = require('../api'); require_.resetLimits();
  const adm = await adminLogin(); const zone = (await adm.get('/api/a/zones')).json.zones[0].id;
  const cat = db.prepare("SELECT id FROM categories WHERE kind = 'shop' LIMIT 1").get().id;
  const mk = async (phone, shop) => (await adm.post('/api/a/merchants', { name: shop, phone, password: 'shop1234', shop_name: shop, address: 'Rue 1', zone_id: zone, category_id: cat, pay_number: '70000099', pay_label: 'Wave', checks: ALL })).status;
  assert.equal(await mk('70444001', 'Boutique Une'), 201); assert.equal(await mk('70444002', 'Boutique Deux'), 201);
  const ids = db.prepare("SELECT m.id, m.name FROM merchants m WHERE m.name IN ('Boutique Une','Boutique Deux')").all();
  const une = ids.find(x => x.name === 'Boutique Une').id, deux = ids.find(x => x.name === 'Boutique Deux').id;
  const days = id => (db.prepare('SELECT promo_until FROM merchants WHERE id = ?').get(id).promo_until - Date.now()) / 86400e3;
  assert.ok(days(une) > 6.9 && days(une) < 7.1);                                                                                           // cadeau de bienvenue
  db.prepare('UPDATE merchants SET promo_until = 0 WHERE id = ?').run(deux);
  const pub = new Client(); let l = (await pub.get('/api/merchants?q=' + encodeURIComponent('Boutique'))).json.merchants;
  assert.ok(l.length >= 2);
  const sh = new Client(); assert.equal((await sh.post('/api/login', { phone: '70444002', password: 'shop1234' })).status, 200);
  const pr = await sh.post('/api/m/products', { name: 'Savon doré', unit: 'pièce', price: 300, stock: 10, category_id: S.prodCat }); assert.equal(pr.status, 201); const pid = pr.json.id;
  assert.equal((await sh.post('/api/m/products/' + pid + '/promo', { on: true })).status, 402);                                             // sans mise en avant
  const mp = (await sh.get('/api/m/promo')).json; assert.equal(mp.promo.active, false); assert.deepEqual(mp.plans.map(p => p.code), ['p_week', 'p_month']);
  assert.equal((await sh.post('/api/m/promo/pay', { plan_code: 'quarter', reference: 'REF000111' })).status, 400);
  const pay = await sh.post('/api/m/promo/pay', { plan_code: 'p_week', reference: 'REF000111' }); assert.equal(pay.status, 201);
  assert.equal((await sh.post('/api/a/promo-payments/' + pay.json.id + '/confirm')).status, 403);
  assert.equal((await adm.post('/api/a/promo-payments/' + pay.json.id + '/confirm')).status, 200); assert.equal((await adm.post('/api/a/promo-payments/' + pay.json.id + '/confirm')).status, 409);
  assert.ok(days(deux) > 6.9 && days(deux) < 7.1);
  assert.equal((await sh.post('/api/m/products/' + pid + '/promo', { on: true })).status, 200);
  const f = (await pub.get('/api/featured')).json; assert.ok(f.merchants.some(m => m.id === deux)); assert.ok(f.products.some(p => p.id === pid));
  l = (await pub.get('/api/merchants')).json.merchants; assert.equal(l.slice(0, l.filter(m => m.featured).length).every(m => m.featured), true);      // les « à la une » d'abord
  assert.equal((await pub.get('/api/products?q=' + encodeURIComponent('savon'))).json.products[0].featured, 1);
  const o = new Client(); await o.post('/api/login', { phone: '70444001', password: 'shop1234' }); assert.equal((await o.post('/api/m/products/' + pid + '/promo', { on: false })).status, 404); // pas le produit d'un autre
  for (let i = 0; i < 3; i++) { const x = await sh.post('/api/m/products', { name: 'Art ' + i, unit: 'u', price: 100, stock: 5, category_id: S.prodCat }); await sh.post('/api/m/products/' + x.json.id + '/promo', { on: true }).then(r => i < 2 ? assert.equal(r.status, 200) : assert.equal(r.status, 409)); }  // maximum 3
  db.prepare('UPDATE merchants SET promo_until = ? WHERE id = ?').run(Date.now() - 1000, deux);
  assert.ok(!(await pub.get('/api/featured')).json.merchants.some(m => m.id === deux));                                                    // expiré : plus à la une
  assert.equal((await adm.post('/api/a/merchants/' + deux + '/promo', { days: 3 })).status, 200); assert.ok(days(deux) > 2.9);
  /* annonces */
  assert.equal((await sh.post('/api/a/announcements', { text: 'Bonjour', audience: 'all' })).status, 403);
  assert.equal((await adm.post('/api/a/announcements', { text: 'Promo de fin d\'année pour les commerçants', audience: 'merchants' })).status, 201);
  assert.equal((await adm.post('/api/a/announcements', { text: 'Bienvenue sur MX-Market', audience: 'all' })).status, 201);
  assert.equal((await adm.post('/api/a/announcements', { text: 'Message invalide', audience: 'x' })).status, 400);
  assert.equal((await sh.get('/api/announcements')).json.announcements.length, 2); assert.equal((await pub.get('/api/announcements')).json.announcements.length, 1);
  const an = (await adm.get('/api/a/announcements')).json.announcements; assert.equal((await adm.post('/api/a/announcements/' + an[0].id + '/delete')).status, 200);
  const all = (await adm.get('/api/a/subscriptions')).json; assert.equal(all.promo_payments.length, 1); assert.ok(all.plans.some(p => p.kind === 'promo' && p.days === 7));
});

test('avis, notifications, code oublié et statistiques', async () => {
  require('../api').resetLimits();
  const http = require('node:http'); const got = [];
  const hook = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { got.push(JSON.parse(b)); res.end('ok'); }); });
  await new Promise(r => hook.listen(0, '127.0.0.1', r)); process.env.NOTIFY_WEBHOOK_URL = 'http://127.0.0.1:' + hook.address().port;
  try {
    const adm = await adminLogin();
    const sh = new Client(); assert.equal((await sh.post('/api/login', { phone: '70444002', password: 'shop1234' })).status, 200);
    const mid = db.prepare("SELECT id FROM merchants WHERE name = 'Boutique Deux'").get().id;
    const pid = db.prepare("SELECT id FROM products WHERE merchant_id = ? AND name = 'Savon doré'").get(mid).id;
    const cl = new Client(); assert.equal((await cl.post('/api/register', { name: 'Awa Traoré', phone: '70555101', password: 'client123' })).status, 201);
    const o = (await cl.post('/api/orders', { merchant_id: mid, items: [{ product_id: pid, qty: 1 }], mode: 'pickup', payment_method: 'cash' })).json.order;
    await new Promise(r => setTimeout(r, 150));
    assert.ok(got.some(g => g.event === 'order_placed' && g.to === '22670444002' && g.text.includes(o.code)));                                // la boutique est prévenue
    assert.equal((await cl.post('/api/orders/' + o.id + '/review', { rating: 5 })).status, 409);                                              // pas avant la livraison
    assert.equal((await sh.post('/api/m/orders/' + o.id + '/accept')).status, 200); assert.equal((await sh.post('/api/m/orders/' + o.id + '/complete')).status, 200);
    await new Promise(r => setTimeout(r, 150));
    assert.ok(got.some(g => g.event === 'order_delivered' && g.to === '22670555101'));                                                         // le client est prévenu
    assert.equal((await cl.post('/api/orders/' + o.id + '/review', { rating: 9 })).status, 400);
    assert.equal((await sh.post('/api/orders/' + o.id + '/review', { rating: 5 })).status, 403);                                               // pas la boutique
    assert.equal((await cl.post('/api/orders/' + o.id + '/review', { rating: 4, comment: 'Très bon accueil' })).status, 201);
    assert.equal((await cl.post('/api/orders/' + o.id + '/review', { rating: 5 })).status, 409);                                               // une seule fois
    const rv = (await new Client().get('/api/merchants/' + mid + '/reviews')).json; assert.equal(rv.count, 1); assert.equal(rv.rating, 4); assert.equal(rv.reviews[0].name, 'Awa');
    assert.equal((await new Client().get('/api/merchants/' + mid + '/products')).json.merchant.reviews, 1);
    assert.equal((await cl.get('/api/orders/mine')).json.orders[0].review.rating, 4);
    assert.equal((await adm.post('/api/a/reviews/' + rv.reviews[0].id + '/delete')).status, 200); assert.equal((await new Client().get('/api/merchants/' + mid + '/reviews')).json.count, 0);
    /* code oublié */
    const anon = new Client();
    assert.equal((await anon.post('/api/forgot', { phone: '70555101' })).status, 200); assert.equal((await anon.post('/api/forgot', { phone: '70999999' })).status, 200);   // même réponse, inconnu ou non
    assert.equal((await anon.post('/api/forgot', { phone: '70555101' })).status, 200);
    const rq = (await adm.get('/api/a/reset-requests')).json.requests; assert.equal(rq.length, 1); assert.equal(rq[0].phone, '22670555101');                    // pas de doublon
    assert.equal((await sh.get('/api/a/reset-requests')).status, 403);
    assert.equal((await adm.post('/api/a/users/' + rq[0].user_id + '/reset-password', {})).status, 200); assert.equal((await adm.get('/api/a/reset-requests')).json.requests.length, 0);
    /* statistiques */
    const st = (await adm.get('/api/a/stats')).json; assert.ok(st.orders_total >= 1 && st.orders_7d >= 1); assert.ok(st.sales_30d >= 300); assert.ok(Array.isArray(st.top_zones)); assert.equal(st.resets_open, 0);
  } finally { delete process.env.NOTIFY_WEBHOOK_URL; hook.close(); }
});


test('sauvegarde : une par jour, remplacée le même jour, anciennes purgées', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { runBackup, dayStamp } = require('../backup');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t(x)'); db.exec('INSERT INTO t VALUES (1)');
  fs.writeFileSync(path.join(dir, 'marche-2020-01-01.db'), 'vieux');
  const a = runBackup(db, dir, 14); db.exec('INSERT INTO t VALUES (2)'); const b = runBackup(db, dir, 14);
  assert.equal(a.file, b.file); assert.ok(a.file.endsWith('marche-' + dayStamp() + '.db'));
  assert.deepEqual(fs.readdirSync(dir), ['marche-' + dayStamp() + '.db']);
  const chk = new DatabaseSync(b.file); assert.equal(chk.prepare('SELECT count(*) c FROM t').get().c, 2); chk.close();
});

test('contrôle de lancement admin : liste des points, réservé à l\'admin', async () => {
  require('../api').resetLimits();
  assert.equal((await new Client().get('/api/a/launch-check')).status, 401);
  const admin = await adminLogin(); const r = (await admin.get('/api/a/launch-check')).json;
  assert.equal(r.items.length, 8); assert.equal(typeof r.ready, 'boolean'); assert.match(r.version, /^\d+\.\d+\.\d+$/);
  assert.equal(r.items.find(i => i.id === 'pay').ok, !!process.env.PAY_NUMBER);
  assert.ok(r.items.find(i => i.id === 'zones').ok);
});

/* ---------- v1.1 ---------- */
test('QR code : encodeur et liens courts /b/ID', async () => {
  const qr = require('../qr'); const m = qr.matrix('https://marche.masovex.com/b/12');
  assert.equal(m.length, 33); assert.equal(m[0].slice(0, 7).every(Boolean), true);                       // version 4, motif de repérage en haut à gauche
  assert.match(qr.svg('abc'), /^<svg[^>]*viewBox/); assert.throws(() => qr.svg('x'.repeat(400)));
  const admin = await adminLogin(); const mid = (await admin.get('/api/a/merchants')).json.merchants[0].id;
  const page = await fetch(base + '/b/' + mid); const html = await page.text();
  assert.equal(page.status, 200); assert.match(html, /og:title/); assert.match(html, new RegExp('/#/boutique/' + mid));
  const svg = await fetch(base + '/b/' + mid + '/qr.svg'); assert.equal(svg.headers.get('content-type'), 'image/svg+xml'); assert.match(await svg.text(), /<path/);
  assert.equal((await fetch(base + '/b/999999')).status, 404);
  const r = await fetch(base + '/r/ABCD23'); assert.match(await r.text(), /#\/commercant\/ABCD23/);
});

test('prix barré, seuil d\'alerte de stock et produits dormants', async () => {
  require('../api').resetLimits(); const admin = await adminLogin();
  const form = { name: 'Prix Test', phone: '70000040', password: 'shop1234', shop_name: 'Boutique Prix', address: 'Marché', zone_id: S.zone, category_id: S.shopCat, pay_number: '70000040', pay_label: 'Orange Money', accept_charter: true };
  const shop = new Client(); assert.equal((await shop.post('/api/register-merchant', form)).status, 201);
  const mk = b => shop.post('/api/m/products', Object.assign({ name: 'Savon', unit: 'pièce', price: 500, stock: 10, category_id: S.prodCat }, b));
  assert.equal((await mk({ old_price: 400 })).status, 400);                                                          // l'ancien prix doit être plus élevé
  const a = await mk({ old_price: 700, low_at: 12 }); assert.equal(a.status, 201);
  const list = (await shop.get('/api/m/products')).json.products.find(p => p.id === a.json.id); assert.equal(list.old_price, 700); assert.equal(list.low_at, 12);
  const mid = (await shop.get('/api/m/me')).json.merchant.id;
  assert.equal((await new Client().get('/api/merchants/' + mid + '/products')).json.products[0].old_price, 700);       // visible du public
  assert.equal((await shop.patch('/api/m/products/' + a.json.id, { price: 900 })).status, 200);                      // prix relevé : le prix barré disparaît
  assert.equal((await shop.get('/api/m/products')).json.products.find(p => p.id === a.json.id).old_price, null);
  const st = (await shop.get('/api/m/stats')).json; assert.ok(st.low_stock.some(x => x.id === a.json.id));            // 10 <= seuil 12
  assert.deepEqual(st.dormant, []);                                                                                   // aucune commande : pas de liste
});

test('parrainage : 1 mois offert au parrain au premier abonnement payant du filleul, une seule fois', async () => {
  require('../api').resetLimits(); const admin = await adminLogin();
  const base1 = { zone_id: S.zone, category_id: S.shopCat, pay_label: 'Orange Money', accept_charter: true };
  const A = new Client(); const ra = await A.post('/api/register-merchant', Object.assign({ name: 'Parrain', phone: '70000950', password: 'shop1234', shop_name: 'Boutique Parrain', address: 'Marché', pay_number: '70000950' }, base1)); assert.equal(ra.status, 201, JSON.stringify(ra.json));
  const ref = (await A.get('/api/m/referral')).json; assert.match(ref.code, /^[A-Z2-9]{6}$/); assert.equal(ref.referrals.length, 0);
  assert.equal((await A.get('/api/m/referral')).json.code, ref.code);                                                 // code stable
  const B = new Client(); assert.equal((await B.post('/api/register-merchant', Object.assign({ name: 'Filleul', phone: '70000951', password: 'shop1234', shop_name: 'Boutique Filleul', address: 'Marché', pay_number: '70000951', ref: ref.code.toLowerCase() }, base1))).status, 201);
  assert.equal((await A.get('/api/m/referral')).json.referrals.length, 1);
  const before = (await A.get('/api/me')).json.user.merchant.sub_until;
  const pay1 = await B.post('/api/m/subscription/pay', { plan_code: 'quarter', reference: 'OM-REF-0001' }); assert.equal(pay1.status, 201);
  assert.equal((await admin.post('/api/a/subscriptions/' + pay1.json.id + '/confirm')).status, 200);
  const after = (await A.get('/api/me')).json.user.merchant.sub_until; const gained = (after - before) / 86400e3; assert.ok(gained > 27 && gained < 32, 'gain ' + gained);
  assert.equal((await A.get('/api/m/referral')).json.months_earned, 1);
  const pay2 = await B.post('/api/m/subscription/pay', { plan_code: 'year', reference: 'OM-REF-0002' });
  assert.equal((await admin.post('/api/a/subscriptions/' + pay2.json.id + '/confirm')).status, 200);
  assert.equal((await A.get('/api/me')).json.user.merchant.sub_until, after);                                         // pas de seconde récompense
  const C = new Client(); assert.equal((await C.post('/api/register-merchant', Object.assign({ name: 'Autre', phone: '70000952', password: 'shop1234', shop_name: 'Boutique Autre', address: 'Marché', pay_number: '70000952', ref: 'ZZZZZZ' }, base1))).status, 201);   // code inconnu : ignoré
});

test('exports CSV réservés à l\'admin, protégés contre les formules', async () => {
  require('../api').resetLimits(); const admin = await adminLogin();
  for (const w of ['orders', 'merchants', 'payments']) {
    const r = await fetch(base + '/api/a/export/' + w, { headers: { Cookie: admin.cookie } }); const buf = Buffer.from(await r.arrayBuffer()), t = buf.toString('utf8');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/); assert.deepEqual([...buf.subarray(0, 3)], [0xEF, 0xBB, 0xBF]); assert.ok(t.split('\r\n').length >= 2);
  }
  assert.equal((await fetch(base + '/api/a/export/orders')).status, 401); assert.equal((await fetch(base + '/api/a/export/inconnu', { headers: { Cookie: admin.cookie } })).status, 404);
  db.prepare("UPDATE merchants SET name = '=1+1' WHERE id = (SELECT MIN(id) FROM merchants)").run();
  const t = await (await fetch(base + '/api/a/export/merchants', { headers: { Cookie: admin.cookie } })).text(); assert.match(t, /;'=1\+1;/);
});

test('sauvegardes admin : liste, immédiate, téléchargement ; restauration à deux temps', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { DatabaseSync } = require('node:sqlite'), bk = require('../backup');
  process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bka-')); require('../api').resetLimits(); const admin = await adminLogin();
  assert.equal((await admin.post('/api/a/backups/run')).status, 200);
  const l = (await admin.get('/api/a/backups')).json; assert.equal(l.backups.length, 1); assert.equal(l.can_restore, false);                 // base en mémoire : restauration indisponible ici
  const dl = await fetch(base + '/api/a/backups/' + l.backups[0].name, { headers: { Cookie: admin.cookie } }); assert.equal(dl.status, 200); assert.equal((await dl.arrayBuffer()).byteLength > 1000, true);
  assert.equal((await fetch(base + '/api/a/backups/..%2Fetc%2Fpasswd', { headers: { Cookie: admin.cookie } })).status, 404);
  assert.equal((await admin.post('/api/a/backups/' + l.backups[0].name + '/restore', { confirm: 'RESTAURER' })).status, 409);
  // restauration réelle sur des fichiers temporaires
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bkr-')), dbPath = path.join(dir, 'data', 'marche.db'), bdir = path.join(dir, 'backups'); fs.mkdirSync(path.dirname(dbPath));
  const live = new DatabaseSync(dbPath); live.exec('CREATE TABLE users(x); CREATE TABLE merchants(x); CREATE TABLE orders(x); CREATE TABLE products(x); CREATE TABLE marq(v)'); live.exec("INSERT INTO marq VALUES ('ancien')");
  const r = bk.runBackup(live, bdir, 14); live.exec("INSERT INTO marq VALUES ('nouveau')");
  assert.throws(() => bk.stageRestore(live, dbPath, bdir, '../x.db'), /invalide/); assert.throws(() => bk.stageRestore(live, dbPath, bdir, 'marche-2001-01-01.db'), /introuvable/);
  const st = bk.stageRestore(live, dbPath, bdir, path.basename(r.file)); assert.match(st.safety, /^avant-restauration-/); assert.ok(fs.existsSync(path.join(bdir, st.safety)));
  live.close(); assert.equal(bk.applyPendingRestore(dbPath), true); assert.equal(bk.applyPendingRestore(dbPath), false);
  const back = new DatabaseSync(dbPath); assert.deepEqual(back.prepare('SELECT v FROM marq').all().map(x => x.v), ['ancien']); back.close();       // retour à l'état de la sauvegarde
  const safe = new DatabaseSync(path.join(bdir, st.safety)); assert.equal(safe.prepare('SELECT COUNT(*) n FROM marq').get().n, 2); safe.close();     // copie de sécurité = base d'avant
  fs.writeFileSync(path.join(bdir, 'marche-2002-02-02.db'), 'pas une base'); assert.throws(() => bk.stageRestore(new DatabaseSync(':memory:'), dbPath, bdir, 'marche-2002-02-02.db'));
});

test('Google Drive : envoi de la sauvegarde (serveur simulé), remplacement du même jour, purge, statut', async () => {
  const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), drive = require('../drive');
  const files = [{ id: 'old1', name: 'marche-2020-01-01.db', parents: ['F1'] }], calls = []; let nextId = 1;
  const mock = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); let body = []; req.on('data', d => body.push(d)); req.on('end', () => {
      body = Buffer.concat(body); calls.push(req.method + ' ' + u.pathname); const j = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (u.pathname === '/token') return new URLSearchParams(body.toString()).get('refresh_token') === 'RT' ? j({ access_token: 'AT' }) : (res.writeHead(400, { 'Content-Type': 'application/json' }), res.end('{"error":"invalid_grant"}'));
      if (req.headers.authorization !== 'Bearer AT') { res.writeHead(401); return res.end('{}'); }
      if (u.pathname === '/drive/v3/files' && req.method === 'GET') {
        const qq = u.searchParams.get('q'); if (/folder/.test(qq)) return j({ files: [{ id: 'F1' }] });
        const m = /name='([^']+)'/.exec(qq); return j({ files: files.filter(f => (!m || f.name === m[1])).map(f => ({ id: f.id, name: f.name })) });
      }
      if (u.pathname === '/upload/drive/v3/files' && req.method === 'POST') { assert.match(req.headers['content-type'], /multipart\/related/); const meta = JSON.parse(/\r\n\r\n(\{.*?\})\r\n--/s.exec(body.toString('latin1'))[1]); assert.deepEqual(meta.parents, ['F1']); const f = { id: 'n' + nextId++, name: meta.name }; files.push(f); return j({ id: f.id }); }
      if (/^\/upload\/drive\/v3\/files\/\w+$/.test(u.pathname) && req.method === 'PATCH') return j({ id: u.pathname.split('/').pop() });
      if (/^\/drive\/v3\/files\/\w+$/.test(u.pathname) && req.method === 'DELETE') { const i = files.findIndex(f => f.id === u.pathname.split('/').pop()); if (i >= 0) files.splice(i, 1); res.writeHead(204); return res.end(); }
      res.writeHead(404); res.end('{}');
    });
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r)); const port = mock.address().port;
  Object.assign(process.env, { GDRIVE_CLIENT_ID: 'id', GDRIVE_CLIENT_SECRET: 'sec', GDRIVE_REFRESH_TOKEN: 'RT', GDRIVE_TOKEN_URL: 'http://127.0.0.1:' + port + '/token', GDRIVE_API_BASE: 'http://127.0.0.1:' + port });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-')), bk = require('../backup'), { DatabaseSync } = require('node:sqlite'), src = new DatabaseSync(':memory:'); src.exec('CREATE TABLE t(x)');
  const f = bk.runBackup(src, dir, 14).file, silent = { log() {}, error() {} };
  assert.equal(drive.enabled(), true);
  const st = await drive.syncFile(f, dir, silent); assert.equal(st.ok, true); assert.equal(st.removed, 1);                                // ancienne copie (2020) supprimée
  assert.ok(files.some(x => x.name === path.basename(f)) && !files.some(x => x.id === 'old1'));
  const n = files.length; const st2 = await drive.syncFile(f, dir, silent); assert.equal(st2.ok, true); assert.equal(files.length, n);   // même jour : remplacée, pas dupliquée
  assert.ok(calls.some(c => c.startsWith('PATCH ')));
  assert.equal(drive.lastStatus(dir).ok, true);
  process.env.GDRIVE_REFRESH_TOKEN = 'mauvais'; const bad = await drive.syncFile(f, dir, silent); assert.equal(bad.ok, false); assert.match(bad.error, /refus/); assert.equal(drive.lastStatus(dir).ok, false);
  // côté administration
  process.env.BACKUP_DIR = dir; process.env.GDRIVE_REFRESH_TOKEN = 'RT'; require('../api').resetLimits(); const admin = await adminLogin();
  const sync = await admin.post('/api/a/drive/sync'); assert.equal(sync.status, 200); assert.equal(sync.json.ok, true);
  const list = (await admin.get('/api/a/backups')).json; assert.equal(list.drive.enabled, true); assert.equal(list.drive.last.ok, true);
  assert.equal((await admin.get('/api/a/launch-check')).json.items.find(i => i.id === 'drive').ok, true);
  for (const k of ['GDRIVE_CLIENT_ID', 'GDRIVE_CLIENT_SECRET', 'GDRIVE_REFRESH_TOKEN']) delete process.env[k];
  assert.equal((await admin.post('/api/a/drive/sync')).status, 409); assert.equal((await admin.get('/api/a/launch-check')).json.items.find(i => i.id === 'drive').ok, false);
  mock.close();
});
