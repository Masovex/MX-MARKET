/* MX-Market by MASOVEX : application web (client, boutique, livreur, administration). JavaScript simple, sans dépendance.
   Tout texte venant du serveur est inséré avec textContent : jamais de HTML construit à partir de données. */
(function () {
  'use strict';
  var app = document.getElementById('app');
  var S = { me: null, zones: [], cats: { shop: [], product: [] }, config: {}, cart: load('cart', null), zoneId: load('zone', null) };
  var timer = null;

  function load(k, d) { try { var v = localStorage.getItem('mdj_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('mdj_' + k, JSON.stringify(v)); } catch (e) {} }

  /* ---------- aides ---------- */
  function h(tag, props) {
    var el = document.createElement(tag), kids = Array.prototype.slice.call(arguments, 2);
    for (var k in (props || {})) {
      var v = props[k]; if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v; else if (k.slice(0, 2) === 'on') el[k] = v;
      else if (k === 'style') el.style.cssText = v; else if (k === 'text') el.textContent = v; else if (k === 'value') el.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v; else el.setAttribute(k, v === true ? '' : v);
    }
    (function add(list) { list.forEach(function (c) { if (Array.isArray(c)) return add(c); if (c === null || c === undefined || c === false) return; el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c))); }); })(kids);
    return el;
  }
  var money = function (n) { return Number(n || 0).toLocaleString('fr-FR') + ' FCFA'; };
  var when = function (t) { return new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }); };
  var phoneShow = function (p) { p = String(p || ''); return p.length === 11 ? '+226 ' + p.slice(3).replace(/(\d\d)(?=\d)/g, '$1 ') : p; };
  function api(method, path, body) {
    return fetch(path, { method: method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marche' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.message || 'Erreur'); e.code = j.error; e.status = r.status; throw e; } return j; }); });
  }
  var get = function (p) { return api('GET', p); }, post = function (p, b) { return api('POST', p, b || {}); }, patch = function (p, b) { return api('PATCH', p, b || {}); };
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  function errBox(msg) { return h('p', { class: 'err', role: 'alert', text: msg }); }
  function showErr(box, e) { box.textContent = e && e.message ? e.message : 'Erreur'; }
  function field(label, input, id) { input.id = id; return h('div', { class: 'field' }, h('label', { for: id, text: label }), input); }
  function ratingTxt(m) { return m.reviews ? '★ ' + String(m.rating).replace('.', ',') + ' (' + m.reviews + ' avis)' : ''; }
  function starsTxt(n) { return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n); }
  function priceBox(p) {
    return p.old_price && p.old_price > p.price ? h('span', { class: 'pricebox' }, h('s', { class: 'oldp', text: money(p.old_price) }), h('span', { class: 'price', text: money(p.price) }), h('span', { class: 'disc', text: '−' + Math.round((p.old_price - p.price) * 100 / p.old_price) + ' %' })) : h('span', { class: 'price', text: money(p.price) });
  }
  function badge(cls, text) { return h('span', { class: 'badge ' + cls, text: text }); }
  var PAY = { unpaid: 'Paiement en espèces', pending: 'Paiement à confirmer', paid: 'Payé' };
  var STEPS = ['placed', 'accepted', 'ready', 'delivered'];
  function waLink(p, text) { return 'https://wa.me/' + p + (text ? '?text=' + encodeURIComponent(text) : ''); }
  function contactLinks(p) { return p ? h('span', { class: 'contact' }, h('a', { class: 'btn sm line', href: 'tel:+' + p, text: 'Appeler' }), h('a', { class: 'btn sm line', href: waLink(p), target: '_blank', rel: 'noopener', text: 'WhatsApp' })) : null; }
  function dateShort(t) { return new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }); }
  function courierList(zoneId, host) {
    host.textContent = 'Chargement des livreurs…';
    get('/api/couriers' + (zoneId ? '?zone_id=' + zoneId : '')).then(function (r) {
      host.textContent = '';
      host.appendChild(h('p', { class: 'small muted', text: 'Contactez un livreur et convenez ensemble du prix de la course.' }));
      if (!r.couriers.length) host.appendChild(h('p', { class: 'empty', text: 'Aucun livreur disponible dans cette zone pour le moment.' }));
      r.couriers.forEach(function (c) {
        host.appendChild(h('div', { class: 'card courier' }, h('div', { class: 'row sb' }, h('b', { text: c.name }), h('span', { class: 'small muted', text: [c.vehicle, c.zone].filter(Boolean).join(' · ') })), phonesBlock(c.phone, c.phones),
          c.pay && c.pay.length ? h('div', { class: 'small muted', style: 'margin-top:6px', text: 'Paiement de la course : ' + c.pay.map(function (a) { return a.label + ' ' + phoneShow(a.number); }).join(' · ') }) : null));
      });
    }).catch(function (e) { host.textContent = ''; host.appendChild(errBox(e.message)); });
  }
  function mapLink(o) { return o.lat != null ? h('a', { href: 'https://www.openstreetmap.org/?mlat=' + o.lat + '&mlon=' + o.lng + '#map=17/' + o.lat + '/' + o.lng, target: '_blank', rel: 'noopener', text: 'Voir sur la carte' }) : null; }
  function telLink(p, label) { return p ? h('a', { href: 'tel:+' + p, text: label || phoneShow(p) }) : null; }
  function busy(btn, fn) { btn.disabled = true; return Promise.resolve().then(fn).then(function (r) { btn.disabled = false; return r; }, function (e) { btn.disabled = false; throw e; }); }

  /* ---------- images, numéros multiples ---------- */
  function foldTxt(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function kfmt(n) { n = Number(n || 0); var r; if (n >= 1e6) r = (Math.round(n / 1e5) / 10) + ' M'; else if (n >= 1e4) r = Math.round(n / 1000) + ' k'; else if (n >= 1e3) r = (Math.round(n / 100) / 10) + ' k'; else r = String(n); return r.replace('.', ','); }
  function imgUrl(id) { return '/img/' + id; }
  function avatar(name, logoId, cls) {
    var letter = String(name || '?').replace(/^(Boutique|Chez|Le|La|Les)\s+/i, '').charAt(0).toUpperCase() || '?';
    return logoId ? h('img', { class: 'av img ' + (cls || ''), src: imgUrl(logoId), alt: '', loading: 'lazy' }) : h('span', { class: 'av ' + (cls || ''), 'aria-hidden': 'true', text: letter });
  }
  function prodImg(p) { return p.image_id ? h('img', { class: 'pimg', src: imgUrl(p.image_id), alt: p.name, loading: 'lazy' }) : h('div', { class: 'pimg ph', 'aria-hidden': 'true', text: String(p.name || '?').charAt(0).toUpperCase() }); }
  /* Réduit la photo dans le navigateur (JPEG, 400 ou 800 px) avant l'envoi : économise les données mobiles. */
  function pickImage(file, max, ok, fail) {
    if (!file || !/^image\//.test(file.type)) return fail(new Error('Choisissez une image (photo)'));
    var fr = new FileReader();
    fr.onerror = function () { fail(new Error('Lecture de la photo impossible')); };
    fr.onload = function () {
      var im = new Image();
      im.onerror = function () { fail(new Error('Cette image ne peut pas être lue')); };
      im.onload = function () {
        var r = Math.min(1, max / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * r)), hh = Math.max(1, Math.round(im.height * r));
        var cv = document.createElement('canvas'); cv.width = w; cv.height = hh; var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, hh); cx.drawImage(im, 0, 0, w, hh);
        var q = 0.85, out = cv.toDataURL('image/jpeg', q);
        while (out.length > 440000 && q > 0.4) { q -= 0.1; out = cv.toDataURL('image/jpeg', q); }
        if (out.length > 440000) return fail(new Error('Photo trop lourde'));
        ok(out);
      };
      im.src = fr.result;
    };
    fr.readAsDataURL(file);
  }
  /* Bloc photo : aperçu + Ajouter/Changer/Retirer. opts : id, name, path, max, compact, onChange */
  function uploader(opts) {
    var box = h('div', { class: 'uploader' + (opts.compact ? ' compact' : '') }), prev = h('div', { class: 'up-prev' }), msg = h('div', { class: 'small' }), file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    var btn = h('button', { type: 'button', class: 'btn sm line', onclick: function () { file.click(); } }), del = h('button', { type: 'button', class: 'btn sm line', text: 'Retirer', onclick: function () { send(''); } });
    function paint() { prev.textContent = ''; prev.appendChild(opts.id ? h('img', { src: imgUrl(opts.id), alt: '' }) : h('span', { text: String(opts.name || '?').charAt(0).toUpperCase() })); btn.textContent = opts.id ? 'Changer la photo' : 'Ajouter une photo'; del.hidden = !opts.id; }
    function send(data) {
      msg.className = 'small muted'; msg.textContent = data ? 'Envoi…' : 'Suppression…';
      post(opts.path, { data: data }).then(function (r) { opts.id = r.logo_id || r.image_id || null; paint(); msg.textContent = ''; if (opts.onChange) opts.onChange(opts.id); }).catch(function (e) { msg.className = 'err'; msg.textContent = e.message; });
    }
    file.onchange = function () { var f = file.files[0]; file.value = ''; if (!f) return; msg.className = 'small muted'; msg.textContent = 'Préparation…'; pickImage(f, opts.max, send, function (e) { msg.className = 'err'; msg.textContent = e.message; }); };
    paint(); box.appendChild(prev); box.appendChild(h('div', { class: 'up-act' }, btn, del, msg, file)); return box;
  }
  function copyBtn(text) {
    var b = h('button', { type: 'button', class: 'btn sm line', text: 'Copier' });
    b.onclick = function () { function done() { b.textContent = 'Copié ✔'; setTimeout(function () { b.textContent = 'Copier'; }, 1500); } if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {}); };
    return b;
  }
  function payBlock(list) {
    if (!list || !list.length) return null;
    return h('div', { class: 'paylist' }, list.map(function (a) { return h('div', { class: 'payrow' }, h('span', { class: 'chipop', text: a.label }), h('b', { text: phoneShow(a.number) }), copyBtn(String(a.number).slice(3))); }));
  }
  function phonesBlock(main, extras) {
    var rows = [];
    if (main) rows.push(h('div', { class: 'prow' }, h('span', {}, h('b', { text: phoneShow(main) }), extras && extras.length ? h('small', { class: 'muted', text: ' · principal' }) : null), contactLinks(main)));
    (extras || []).forEach(function (x) { rows.push(h('div', { class: 'prow' }, h('span', {}, h('b', { text: phoneShow(x.number) }), h('small', { class: 'muted', text: ' · ' + x.label })), contactLinks(x.number))); });
    return h('div', { class: 'phones' }, rows);
  }
  /* Gestion des numéros multiples (boutique ou livreur) */
  function contactsEditor() {
    var host = h('div', { class: 'cedit' });
    function group(r, kind) {
      var list = kind === 'pay' ? r.pay : r.phones, max = r.max[kind], ul = h('div', { class: 'paylist' }), err = h('div');
      list.forEach(function (x) { ul.appendChild(h('div', { class: 'payrow' }, h('span', { class: 'chipop', text: x.label }), h('b', { text: phoneShow(x.number) }), h('button', { type: 'button', class: 'btn sm line', text: 'Retirer', onclick: function () { post('/api/contacts/' + x.id + '/delete').then(reload).catch(function (e) { alert(e.message); }); } }))); });
      if (!list.length) ul.appendChild(h('p', { class: 'small muted', style: 'margin:0', text: kind === 'pay' ? 'Aucun compte : les clients ne pourront payer qu\'en espèces.' : 'Aucun numéro supplémentaire.' }));
      var num = h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20, placeholder: '70 00 00 00', 'aria-label': 'Numéro' });
      var lab = kind === 'pay' ? h('select', { 'aria-label': 'Opérateur' }, r.pay_labels.map(function (x) { return h('option', { value: x, text: x }); })) : h('input', { type: 'text', maxlength: 20, placeholder: 'WhatsApp, bureau…', 'aria-label': 'Libellé' });
      var add = h('button', { type: 'submit', class: 'btn sm', text: 'Ajouter' });
      var form = h('form', { class: 'addrow', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; err.className = ''; busy(add, function () { return post('/api/contacts', { kind: kind, label: lab.value, number: num.value }); }).then(reload).catch(function (e) { err.className = 'err'; showErr(err, e); }); } }, lab, num, add);
      return h('div', { class: 'cgroup' }, h('h3', { text: kind === 'pay' ? 'Comptes de paiement (Mobile Money)' : 'Numéros supplémentaires' }), h('p', { class: 'small muted', style: 'margin:0 0 8px', text: kind === 'pay' ? 'Les clients paient directement sur ces comptes (jusqu\'à ' + max + ').' : 'Affichés avec votre numéro principal (jusqu\'à ' + max + ').' }), ul, list.length < max ? form : null, err);
    }
    function paint(r) { host.textContent = ''; host.appendChild(h('p', { class: 'small' }, 'Numéro principal (connexion et contact) : ', h('b', { text: phoneShow(r.main_phone) }))); host.appendChild(group(r, 'pay')); host.appendChild(group(r, 'phone')); }
    function reload() { return get('/api/contacts').then(paint).catch(function (e) { host.textContent = ''; host.appendChild(errBox(e.message)); }); }
    reload(); return host;
  }
  function beep() { try { var C = window.AudioContext || window.webkitAudioContext, a = new C(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = 0.08; o.start(); setTimeout(function () { o.stop(); a.close(); }, 350); } catch (e) {} }
  function refreshCartUI() {
    var n = cartCount(), a = app.querySelector('.tabs a[href="#/panier"]'); if (!a) return;
    var old = a.querySelector('.n'); if (old) old.remove(); if (n) a.appendChild(h('span', { class: 'n', text: n }));
  }

  /* ---------- mise en page ---------- */
  var NAV = {
    client: [['#/', 'Boutiques'], ['#/panier', 'Panier'], ['#/commandes', 'Mes commandes']],
    merchant: [['#/gerant/tableau', 'Tableau'], ['#/gerant', 'Commandes'], ['#/gerant/produits', 'Produits'], ['#/gerant/boutique', 'Ma boutique'], ['#/gerant/partage', 'Partager'], ['#/gerant/promotion', 'Promotion'], ['#/gerant/abonnement', 'Abonnement']],
    courier: [['#/livreur', 'Ma fiche'], ['#/livreur/abonnement', 'Abonnement']],
    admin: [['#/admin', 'Tableau'], ['#/admin/commandes', 'Commandes'], ['#/admin/abonnements', 'Abonnements'], ['#/admin/marchands', 'Boutiques'], ['#/admin/livreurs', 'Livreurs'], ['#/admin/zones', 'Zones'], ['#/admin/categories', 'Catégories'], ['#/admin/annonces', 'Annonces'], ['#/admin/donnees', 'Données'], ['#/admin/journal', 'Journal']]
  };
  function shell(content, current) {
    var role = S.me ? S.me.role : 'client', cartN = S.cart ? S.cart.items.reduce(function (a, i) { return a + i.qty; }, 0) : 0, sp = S.config.support_phone || '22673722066';
    var top = h('header', { class: 'top' }, h('div', { class: 'in' },
      h('a', { class: 'brand', href: '#/' }, h('img', { src: '/logo-mark.png', alt: 'MASOVEX' }), h('span', {}, 'MX-Market', h('small', { text: 'by MASOVEX' }))),
      h('span', { class: 'sp' }),
      S.me ? [h('span', { class: 'who', text: S.me.name }), h('a', { class: 'btn ghost', href: '#/compte', text: S.me.is_guest ? 'Créer mon compte' : 'Compte' }), h('button', { class: 'btn ghost', onclick: logout, text: 'Sortir' })] : [h('a', { class: 'btn ghost', href: '#/commercant', text: 'Vendre sur MX-Market' }), h('a', { class: 'btn ghost', href: '#/connexion', text: 'Connexion' })]));
    var items = S.me ? NAV[role] : NAV.client.slice(0, 2);
    var tabs = h('nav', { class: 'tabs', 'aria-label': 'Navigation' }, h('div', { class: 'in' }, items.map(function (it) {
      var a = h('a', { href: it[0], text: it[1] }); if (it[0] === current) a.setAttribute('aria-current', 'page');
      if (it[0] === '#/panier' && cartN) a.appendChild(h('span', { class: 'n', text: cartN }));
      return a;
    })));
    var banner = null, mm = S.me && S.me.role === 'merchant' ? S.me.merchant : null;
    if (mm) { var left = Math.ceil((mm.sub_until - Date.now()) / 864e5); if (left <= 0) banner = h('a', { class: 'banner bad', href: '#/gerant/abonnement', text: 'Votre abonnement a expiré : votre boutique n\'est plus visible. Renouveler →' }); else if (left <= 7) banner = h('a', { class: 'banner warn', href: '#/gerant/abonnement', text: 'Votre ' + (mm.plan === 'trial' ? 'essai gratuit' : 'abonnement') + ' se termine dans ' + left + ' jour(s). Renouveler →' }); }
    var cc = S.me && S.me.role === 'courier' ? S.me.courier : null;
    if (cc) { var cl = Math.ceil((cc.sub_until - Date.now()) / 864e5); if (cl <= 0) banner = h('a', { class: 'banner bad', href: '#/livreur/abonnement', text: 'Votre abonnement a expiré : vous n\'apparaissez plus dans la liste des livreurs. Renouveler →' }); else if (cl <= 7) banner = h('a', { class: 'banner warn', href: '#/livreur/abonnement', text: 'Votre ' + (cc.plan === 'c_trial' ? 'essai gratuit' : 'abonnement') + ' se termine dans ' + cl + ' jour(s). Renouveler →' }); }
    app.textContent = '';
    app.appendChild(top); if (banner) app.appendChild(banner);
    (S.ann || []).forEach(function (a) { app.appendChild(h('div', { class: 'banner ann', role: 'note', text: '📣 ' + a.text })); });
    app.appendChild(h('main', { id: 'main' }, content, h('p', { class: 'foot' }, h('img', { class: 'foot-logo', src: '/logo.jpg', alt: 'MASOVEX : Technology, Cybersecurity, Digital Solutions' }), h('br'), 'MX-Market by MASOVEX · v1.2.0 · All\'s possible !', h('br'), 'Besoin d\'aide ? ', h('a', { href: waLink(sp), target: '_blank', rel: 'noopener', text: 'WhatsApp ' + phoneShow(sp) }), ' · ', h('a', { href: '#/regles', text: 'Conditions et confidentialité' }))));
    app.appendChild(tabs);
  }
  function logout() { post('/api/logout').then(function () { S.me = null; go('#/'); route(); }); }

  /* ---------- authentification ---------- */
  function authView(mode) {
    var reg = mode === 'register';
    var name = h('input', { type: 'text', autocomplete: 'name', maxlength: 60, placeholder: 'Ex. : Awa Ouédraogo' });
    var phone = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel-national', placeholder: '70 00 00 00', maxlength: 20 });
    var pw = h('input', { type: 'password', autocomplete: reg ? 'new-password' : 'current-password', maxlength: 72, placeholder: reg ? '6 caractères ou plus' : 'Votre code secret' });
    var eye = h('button', { type: 'button', class: 'eye', 'aria-label': 'Afficher ou masquer le code secret', text: 'Afficher', onclick: function () { var show = pw.type === 'password'; pw.type = show ? 'text' : 'password'; eye.textContent = show ? 'Masquer' : 'Afficher'; } });
    var err = h('div', { 'aria-live': 'polite' }), btn = h('button', { class: 'btn red block lg', type: 'submit', text: reg ? 'Créer mon compte' : 'Me connecter' });
    function fieldG(label, id, input, pre, post) { input.id = id; return h('div', { class: 'field' }, h('label', { for: id, text: label }), pre || post ? h('div', { class: 'ig' }, pre ? h('span', { class: 'pre', text: pre }) : null, input, post || null) : input); }
    var form = h('form', { class: 'auth-form', novalidate: true, onsubmit: function (ev) {
      ev.preventDefault(); err.textContent = ''; err.className = '';
      busy(btn, function () { return post(reg ? '/api/register' : '/api/login', reg ? { name: name.value, phone: phone.value, password: pw.value } : { phone: phone.value, password: pw.value }); })
        .then(function () { return boot(); }).then(function () { go(S.me.role === 'merchant' ? '#/gerant/tableau' : S.me.role === 'courier' ? '#/livreur' : S.me.role === 'admin' ? '#/admin' : '#/'); route(); })
        .catch(function (e) { err.className = 'err'; showErr(err, e); });
    } }, reg ? fieldG('Votre nom', 'f-name', name) : null, fieldG('Numéro de téléphone', 'f-phone', phone, '+226'), fieldG(reg ? 'Code secret' : 'Code secret', 'f-pw', pw, null, eye), reg ? consentNote() : null, err, btn);
    var side = h('aside', { class: 'auth-side' }, h('a', { class: 'brand', href: '#/' }, h('img', { src: '/logo-mark.png', alt: 'MASOVEX' }), h('span', {}, 'MX-Market', h('small', { text: 'by MASOVEX' }))),
      h('div', { class: 'auth-pitch' }, h('h2', { text: 'Le marché de votre ville, livré chez vous.' }), h('ul', {}, h('li', { text: 'Commandez chez les commerçants de votre zone' }), h('li', { text: 'Payez à la livraison ou par Mobile Money' }), h('li', { text: 'Suivez votre commande jusqu\'à la porte' }))));
    var main = h('section', { class: 'auth-main' }, h('div', { class: 'auth-card' },
      h('img', { class: 'auth-logo', src: '/logo.jpg', alt: 'MASOVEX : Technology, Cybersecurity, Digital Solutions' }),
      h('h1', { text: reg ? 'Créer un compte' : 'Bon retour' }), h('p', { class: 'lead', text: reg ? 'Un compte client est gratuit. Les boutiques et les livreurs reçoivent leur accès de l\'administration.' : 'Clients, boutiques, livreurs et administration : connectez-vous ici.' }),
      form, reg ? null : h('p', { class: 'auth-alt' }, h('a', { href: '#/oubli', text: 'Code secret oublié ?' })), h('p', { class: 'auth-alt' }, reg ? 'Déjà inscrit ? ' : 'Pas encore de compte ? ', h('a', { href: reg ? '#/connexion' : '#/inscription', text: reg ? 'Se connecter' : 'Créer un compte' })),
      h('p', { class: 'auth-alt' }, reg ? null : h('span', {}, 'Vous êtes commerçant ? ', h('a', { href: '#/commercant', text: 'Ouvrir ma boutique' }))), h('p', { class: 'auth-alt' }, h('a', { href: '#/', text: '← Voir les boutiques' }))));
    clearInterval(timer); app.textContent = ''; app.appendChild(h('div', { class: 'auth' }, side, main)); phone.focus();
  }

  /* ---------- client ---------- */
  function homeView() {
    var st = S.home || (S.home = { tab: 'shops', q: '', shopCat: null, prodCat: null }), PAGE = 24, seq = 0, timerQ = null;
    var box = h('div'), shopsList = h('div', { class: 'grid g3' }), prodsList = h('div', { class: 'grid g4' }), more = h('div', { class: 'more' }), info = h('p', { class: 'small muted', style: 'margin:0 0 10px' }), barHost = h('div');
    var q = h('input', { type: 'search', id: 'q', placeholder: 'Rechercher un produit, une boutique, un quartier…', value: st.q, autocomplete: 'off', 'aria-label': 'Rechercher' });
    var sel = h('select', { id: 'zone', 'aria-label': 'Zone', onchange: function () { S.zoneId = Number(sel.value) || null; save('zone', S.zoneId); fill(); } }, h('option', { value: '', text: 'Toutes les zones' }), S.zones.map(function (z) { return h('option', { value: z.id, text: z.name, selected: z.id === S.zoneId }); }));
    q.oninput = function () { clearTimeout(timerQ); timerQ = setTimeout(function () { st.q = q.value.trim(); fill(); }, 250); };
    var tShops = h('button', { type: 'button', class: 'seg-b', role: 'tab', onclick: function () { setTab('shops'); } }), tProds = h('button', { type: 'button', class: 'seg-b', role: 'tab', onclick: function () { setTab('products'); } });
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Catégories' }), totals = { shops: 0, products: 0 }, counts = { shops: 0, products: 0 };
    box.appendChild(h('div', { class: 'hero' }, h('h1', { text: 'Tout le marché, en un seul endroit' }), h('p', { text: 'Trouvez un produit ou une boutique, commandez, payez directement le commerçant. Livraison possible.' }),
      h('div', { class: 'searchbar' }, h('span', { class: 'mag', 'aria-hidden': 'true', text: '🔍' }), q, h('div', { class: 'zsel' }, sel))));
    var featHost = h('div'); box.appendChild(featHost);
    box.appendChild(h('div', { class: 'browse' }, h('aside', { class: 'side' }, h('div', { class: 'seg', role: 'tablist' }, tShops, tProds), chips), h('section', { class: 'results' }, info, shopsList, prodsList, more)));
    if (!S.me || S.me.role === 'client') box.appendChild(h('div', { class: 'cta-merchant' }, h('div', {}, h('b', { text: 'Vous êtes commerçant ?' }), h('div', { class: 'small muted', text: 'Ouvrez votre boutique en ligne : 1 mois d\'essai gratuit, photos, tableau de bord et commandes en temps réel.' })), h('a', { class: 'btn red', href: '#/commercant', text: 'Ouvrir ma boutique' })));
    box.appendChild(barHost);
    function setTab(t) { st.tab = t; fill(); }
    function curCat() { return st.tab === 'shops' ? st.shopCat : st.prodCat; }
    function paintChips() {
      chips.textContent = ''; var list = st.tab === 'shops' ? S.cats.shop : S.cats.product, cur = curCat();
      [{ id: null, name: 'Toutes' }].concat(list).forEach(function (c) { chips.appendChild(h('button', { type: 'button', class: 'chip' + (c.id === cur ? ' on' : ''), 'aria-pressed': c.id === cur ? 'true' : 'false', text: c.name.replace(/ \(autorisation exigée\)/, ''), onclick: function () { if (st.tab === 'shops') st.shopCat = c.id; else st.prodCat = c.id; paintChips(); fill(); } })); });
    }
    function paintBar() { barHost.textContent = ''; var b = cartBar(); if (b) barHost.appendChild(b); refreshCartUI(); }
    function paint() {
      tShops.textContent = 'Boutiques' + (totals.shops ? ' (' + totals.shops + ')' : ''); tProds.textContent = 'Produits' + (totals.products ? ' (' + totals.products + ')' : '');
      tShops.setAttribute('aria-selected', st.tab === 'shops'); tProds.setAttribute('aria-selected', st.tab === 'products');
      shopsList.hidden = st.tab !== 'shops'; prodsList.hidden = st.tab !== 'products'; paintChips();
      var t = st.tab === 'shops' ? totals.shops : totals.products, c = st.tab === 'shops' ? counts.shops : counts.products;
      more.textContent = ''; if (c < t) more.appendChild(h('button', { class: 'btn line', type: 'button', text: 'Voir plus (' + (t - c) + ')', onclick: function () { load(false, st.tab); } }));
    }
    function shopCard(m) {
      return h('a', { class: 'card shop' + (m.featured ? ' feat' : ''), href: '#/boutique/' + m.id }, avatar(m.name, m.logo_id), h('div', { class: 'grow' }, m.featured ? h('span', { class: 'tag-star', text: '★ À la une' }) : null, h('div', { class: 'row sb' }, h('b', { text: m.name }), badge(m.is_open ? 'approved' : 'cancelled', m.is_open ? 'Ouverte' : 'Fermée')),
        m.reviews ? h('div', { class: 'rate small', text: ratingTxt(m) }) : null, h('p', { class: 'muted small', style: 'margin:4px 0 0', text: [m.category, m.zone, m.address].filter(Boolean).join(' · ') || 'Adresse non renseignée' }), m.description ? h('p', { class: 'small desc', text: m.description }) : null));
    }
    function productCard(p) {
      var qtyHost = h('div', { class: 'qtyhost' }), m = { id: p.merchant_id, name: p.merchant_name, zone_id: p.zone_id, is_open: p.is_open };
      function repaint() { qtyHost.textContent = ''; qtyHost.appendChild(qtyControl(m, p, repaint)); paintBar(); }
      qtyHost.appendChild(qtyControl(m, p, repaint));
      var img = prodImg(p); img.classList.add('tap'); img.addEventListener('click', function () { if (p.stock > 0 && m.is_open) openQtySheet(m, p, repaint); });
      return h('div', { class: 'card pcard' + (p.featured ? ' feat' : '') }, img, h('div', { class: 'pbody' }, p.featured ? h('span', { class: 'tag-star', text: '★ À la une' }) : null, h('b', { class: 'pname', text: p.name }), h('div', { class: 'small muted', text: [p.unit, p.stock > 0 && p.stock <= 5 ? 'Plus que ' + p.stock : ''].filter(Boolean).join(' · ') || ' ' }),
        h('a', { class: 'small shoplink', href: '#/boutique/' + p.merchant_id, text: p.merchant_name }), h('div', { class: 'row sb' }, priceBox(p), qtyHost)));
    }
    function load(reset, tab) {
      var my = ++seq, kind = tab, cat = kind === 'shops' ? st.shopCat : st.prodCat, off = reset ? 0 : counts[kind];
      var base = (S.zoneId ? 'zone_id=' + S.zoneId + '&' : '') + (st.q ? 'q=' + encodeURIComponent(st.q) + '&' : '');
      var reqs = [get('/api/' + (kind === 'shops' ? 'merchants' : 'products') + '?' + base + (cat ? 'category_id=' + cat + '&' : '') + 'limit=' + PAGE + '&offset=' + off)];
      if (reset) { var other = kind === 'shops' ? 'products' : 'merchants', oc = kind === 'shops' ? st.prodCat : st.shopCat; reqs.push(get('/api/' + other + '?' + base + (oc ? 'category_id=' + oc + '&' : '') + 'limit=1')); }
      return Promise.all(reqs).then(function (rs) {
        if (my !== seq && reset) return; var list = kind === 'shops' ? shopsList : prodsList, items = rs[0][kind === 'shops' ? 'merchants' : 'products'];
        if (reset) { list.textContent = ''; counts[kind] = 0; totals[kind] = rs[0].total; totals[kind === 'shops' ? 'products' : 'shops'] = rs[1].total; counts[kind === 'shops' ? 'products' : 'shops'] = 0; (kind === 'shops' ? prodsList : shopsList).textContent = ''; }
        items.forEach(function (x) { list.appendChild(kind === 'shops' ? shopCard(x) : productCard(x)); }); counts[kind] += items.length;
        if (!items.length && reset) list.appendChild(h('p', { class: 'empty', text: st.q ? 'Aucun résultat pour « ' + st.q + ' ».' + (totals[kind === 'shops' ? 'products' : 'shops'] ? ' Essayez l\'onglet ' + (kind === 'shops' ? 'Produits' : 'Boutiques') + '.' : '') : 'Rien à afficher pour ce choix.' }));
        info.textContent = totals[kind] + (kind === 'shops' ? ' boutique(s)' : ' produit(s)') + (st.q ? ' pour « ' + st.q + ' »' : '') + (S.zoneId ? '' : ' dans toutes les zones'); paint();
      }).catch(function (e) { shopsList.appendChild(errBox(e.message)); });
    }
    function loadFeatured() {
      featHost.textContent = ''; if (st.q) return;
      get('/api/featured' + (S.zoneId ? '?zone_id=' + S.zoneId : '')).then(function (f) {
        if (st.q || (!f.merchants.length && !f.products.length)) return; featHost.textContent = '';
        var row = h('div', { class: 'featrow' }); f.merchants.forEach(function (m) { row.appendChild(shopCard(m)); }); f.products.forEach(function (p) { row.appendChild(productCard(p)); });
        featHost.appendChild(h('section', { class: 'featbox' }, h('h2', { text: '★ À la une' }), row));
      }).catch(function () {});
    }
    function fill() { counts = { shops: 0, products: 0 }; loadFeatured(); return load(true, st.tab); }
    shell(box, '#/'); paintBar(); fill();
  }
  function cartCount() { return S.cart ? S.cart.items.reduce(function (a, i) { return a + i.qty; }, 0) : 0; }
  function cartTotal() { return S.cart ? S.cart.items.reduce(function (a, i) { return a + i.qty * i.price; }, 0) : 0; }
  function setQty(m, zoneId, p, d) {
    if (S.cart && S.cart.merchantId !== m.id && d > 0 && S.cart.items.length) {
      if (!window.confirm('Votre panier contient des articles de « ' + S.cart.merchantName + ' ». Le vider pour commander chez « ' + m.name + ' » ?')) return false;
      S.cart = null;
    }
    if (!S.cart) S.cart = { merchantId: m.id, merchantName: m.name, zoneId: zoneId, items: [] };
    var it = S.cart.items.filter(function (i) { return i.product_id === p.id; })[0];
    if (!it && d > 0) { S.cart.items.push({ product_id: p.id, name: p.name, unit: p.unit, price: p.price, qty: 0, stock: p.stock, image_id: p.image_id || null }); it = S.cart.items[S.cart.items.length - 1]; }
    if (it) { it.qty = Math.max(0, Math.min(it.qty + d, Math.min(p.stock, 50))); }
    S.cart.items = S.cart.items.filter(function (i) { return i.qty > 0; }); if (!S.cart.items.length) S.cart = null; save('cart', S.cart); return true;
  }
  function cartBar() {
    return S.cart && cartCount() ? h('div', { class: 'cartbar' }, h('a', { class: 'btn red block', href: '#/panier', text: 'Voir mon panier · ' + cartCount() + ' article(s) · ' + money(cartTotal()) })) : null;
  }
  function qtyControl(m, p, repaint) {
    var it = S.cart && S.cart.merchantId === m.id ? S.cart.items.filter(function (i) { return i.product_id === p.id; })[0] : null, q = it ? it.qty : 0;
    if (!(p.stock > 0 && m.is_open)) return badge('cancelled', m.is_open ? 'Rupture' : 'Fermée');
    return h('span', { class: 'qty' }, h('button', { 'aria-label': 'Retirer', onclick: function () { if (setQty(m, m.zone_id, p, -1)) repaint(); } }, '−'), h('button', { class: 'qn', 'aria-label': 'Choisir la quantité', title: 'Modifier la quantité', onclick: function () { openQtySheet(m, p, repaint); } }, String(q)), h('button', { 'aria-label': 'Ajouter', onclick: function () { if (setQty(m, m.zone_id, p, 1)) repaint(); } }, '+'));
  }
  function openQtySheet(m, p, repaint) {
    var max = Math.min(p.stock, 50), it = S.cart && S.cart.merchantId === m.id ? S.cart.items.filter(function (i) { return i.product_id === p.id; })[0] : null, cur = it ? it.qty : 0;
    var n = cur || 1, back = h('div', { class: 'sheet-back' }), inp = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: max, value: n, 'aria-label': 'Quantité' }), tot = h('b'), go = h('button', { class: 'btn red block' });
    function clamp(v) { v = Math.floor(Number(v)); if (!isFinite(v) || v < 0) v = 0; return Math.min(v, max); }
    function upd() { n = clamp(inp.value); inp.value = n; tot.textContent = money(n * p.price); go.textContent = n === 0 ? (cur ? 'Retirer du panier' : 'Fermer') : (cur ? 'Mettre à jour · ' : 'Ajouter · ') + money(n * p.price); }
    function close() { document.removeEventListener('keydown', esc); back.remove(); }
    function esc(e) { if (e.key === 'Escape') close(); }
    function step(d) { inp.value = clamp(clamp(inp.value) + d); upd(); }
    var chips = h('div', { class: 'chips' }, [1, 2, 5, 10].filter(function (c) { return c <= max; }).concat(max > 10 && max <= 50 ? [max] : []).map(function (c, i, a) { return h('button', { class: 'chip', onclick: function () { inp.value = c; upd(); } }, c === max && i === a.length - 1 && max > 10 ? 'Max ' + c : String(c)); }));
    inp.addEventListener('input', function () { tot.textContent = money(clamp(inp.value) * p.price); });
    inp.addEventListener('change', upd); inp.addEventListener('focus', function () { inp.select(); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    go.onclick = function () { upd(); if (n === cur || (n === 0 && !cur)) { close(); return; } if (setQty(m, m.zone_id, p, n - cur)) repaint(); close(); };
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    document.addEventListener('keydown', esc);
    back.appendChild(h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quantité de ' + p.name },
      h('div', { class: 'row', style: 'gap:12px;align-items:center' }, prodImg(p), h('div', { class: 'grow' }, h('b', { text: p.name }), h('div', { class: 'small muted', text: [p.unit, money(p.price), 'Stock : ' + p.stock].filter(Boolean).join(' · ') }))),
      h('div', { class: 'qbig' }, h('button', { 'aria-label': 'Moins', onclick: function () { step(-1); } }, '−'), inp, h('button', { 'aria-label': 'Plus', onclick: function () { step(1); } }, '+')),
      chips, h('div', { class: 'row sb', style: 'margin:10px 0' }, h('span', { text: 'Total' }), tot), go,
      h('button', { class: 'btn line block', style: 'margin-top:6px', onclick: close }, 'Annuler')));
    document.body.appendChild(back); upd(); inp.focus(); inp.select();
  }
  function merchantView(id) {
    var box = h('div', {}, h('p', { class: 'muted', text: 'Chargement…' }));
    shell(box, '#/');
    get('/api/merchants/' + id + '/products').then(function (r) {
      var m = r.merchant, list = h('div'), side = h('aside', { class: 'cartpanel' }), bar = h('div'), find = h('input', { type: 'search', placeholder: 'Chercher dans cette boutique…', 'aria-label': 'Chercher dans cette boutique' });
      function paintCart() {
        side.textContent = ''; var mine = S.cart && S.cart.merchantId === m.id && S.cart.items.length;
        side.appendChild(h('h2', { style: 'margin-top:0', text: 'Mon panier' }));
        if (!mine) side.appendChild(h('p', { class: 'small muted', text: 'Ajoutez des produits avec le bouton « + ».' }));
        else { side.appendChild(h('ul', { class: 'lines' }, S.cart.items.map(function (i) { return h('li', {}, h('span', { text: i.qty + ' × ' + i.name }), h('span', { text: money(i.qty * i.price) })); }))); side.appendChild(h('div', { class: 'total' }, h('span', { text: 'Total' }), h('span', { text: money(cartTotal()) }))); side.appendChild(h('a', { class: 'btn red block', style: 'margin-top:12px', href: '#/panier', text: 'Commander' })); }
        if (S.cart && S.cart.merchantId !== m.id) side.appendChild(h('p', { class: 'small muted', text: 'Votre panier contient des articles d\'une autre boutique.' }));
        bar.textContent = ''; var b = mine ? cartBar() : null; if (b) bar.appendChild(b); refreshCartUI();
      }
      function paint() {
        list.textContent = ''; var lastCat = null, qf = foldTxt(find.value), shown = 0, grid = null;
        r.products.forEach(function (p) {
          if (qf && foldTxt(p.name + ' ' + (p.category || '')).indexOf(qf) < 0) return; shown++;
          if (p.category !== lastCat || !grid) { lastCat = p.category; list.appendChild(h('h2', { class: 'cat', text: p.category || 'Autres' })); grid = h('div', { class: 'grid g4' }); list.appendChild(grid); }
          var qtyHost = h('div', { class: 'qtyhost' });
          (function (p, qtyHost) { function repaint() { qtyHost.textContent = ''; qtyHost.appendChild(qtyControl(m, p, repaint)); paintCart(); } qtyHost.appendChild(qtyControl(m, p, repaint));
            var img = prodImg(p); img.classList.add('tap'); img.addEventListener('click', function () { if (p.stock > 0 && m.is_open) openQtySheet(m, p, repaint); });
            grid.appendChild(h('div', { class: 'card pcard' }, img, h('div', { class: 'pbody' }, h('b', { class: 'pname tap', onclick: function () { if (p.stock > 0 && m.is_open) openQtySheet(m, p, repaint); }, text: p.name }), h('div', { class: 'small muted', text: [p.unit, p.stock > 0 && p.stock <= 5 ? 'Plus que ' + p.stock : ''].filter(Boolean).join(' · ') || ' ' }), h('div', { class: 'row sb' }, priceBox(p), qtyHost)))); })(p, qtyHost);
        });
        if (!r.products.length) list.appendChild(h('p', { class: 'empty', text: 'Cette boutique n\'a pas encore de produits.' }));
        else if (!shown) list.appendChild(h('p', { class: 'empty', text: 'Aucun produit ne correspond à « ' + find.value + ' ».' }));
      }
      find.oninput = paint;
      var head = h('div', { class: 'card shophead' }, avatar(m.name, m.logo_id, 'xl'), h('div', { class: 'grow' }, h('h1', { style: 'margin:0', text: m.name }), m.reviews ? h('div', { class: 'rate' }, ratingTxt(m)) : null, m.featured ? h('span', { class: 'tag-star', text: '★ À la une' }) : null, h('div', { class: 'row', style: 'margin:6px 0' }, m.verified ? badge('approved', 'Boutique vérifiée') : null, badge(m.is_open ? 'approved' : 'cancelled', m.is_open ? 'Ouverte' : 'Fermée')),
        m.address ? h('p', { class: 'muted small', style: 'margin:0', text: m.address }) : null, m.description ? h('p', { style: 'margin:8px 0 0', text: m.description }) : null));
      var contact = h('div', { class: 'card shopinfo' }, h('b', { text: 'Contacter la boutique' }), phonesBlock(m.phone, m.phones),
        m.pay && m.pay.length ? h('div', {}, h('b', { class: 'small', text: 'Paiement direct à la boutique' }), payBlock(m.pay), h('p', { class: 'small muted', style: 'margin:6px 0 0', text: 'Ou en espèces à la remise.' })) : h('p', { class: 'small muted', style: 'margin:10px 0 0', text: 'Paiement en espèces à la remise.' }));
      box.textContent = '';
      box.appendChild(h('a', { href: '#/', class: 'small', text: '← Toutes les boutiques' }));
      box.appendChild(h('div', { class: 'shoptop' }, head, contact));
      box.appendChild(h('div', { class: 'shoplay' }, h('div', { class: 'shopmain' }, h('div', { class: 'field', style: 'max-width:420px;margin:14px 0 0' }, find), list), side));
      box.appendChild(h('div', { id: 'avis' }, shopReviews(m.id)));
      box.appendChild(bar); paint(); paintCart();
    }).catch(function (e) { box.textContent = ''; box.appendChild(errBox(e.message)); });
  }
  function shopReviews(mid) {
    var host = h('section', { class: 'reviews' });
    get('/api/merchants/' + mid + '/reviews').then(function (r) {
      if (!r.count) return;
      host.appendChild(h('h2', { text: 'Avis des clients · ' + String(r.rating).replace('.', ',') + ' / 5 (' + r.count + ')' }));
      r.reviews.forEach(function (v) {
        host.appendChild(h('div', { class: 'card review' }, h('div', { class: 'row sb' }, h('b', { text: v.name }), h('span', { class: 'rate', text: starsTxt(v.rating) })), v.comment ? h('p', { style: 'margin:4px 0 0', text: v.comment }) : null, h('div', { class: 'small muted', text: dateShort(v.created_at) }),
          S.me && S.me.role === 'admin' ? act('Supprimer cet avis', 'bad', function () { return post('/api/a/reviews/' + v.id + '/delete'); }) : null));
      });
    }).catch(function () {});
    return host;
  }
  function reviewBox(o) {
    var box = h('div', { class: 'reviewbox' });
    if (o.review) { box.appendChild(h('p', { class: 'small', style: 'margin:8px 0 0' }, h('b', { text: 'Votre avis : ' }), h('span', { class: 'rate', text: starsTxt(o.review.rating) }), o.review.comment ? ' · ' + o.review.comment : '')); return box; }
    var rating = 0, stars = h('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Note sur 5' }), cm = h('input', { type: 'text', maxlength: 300, placeholder: 'Un commentaire (facultatif)' }), err = h('div'), send = h('button', { class: 'btn sm red', type: 'button', text: 'Envoyer mon avis', disabled: true });
    function paint() { stars.textContent = ''; for (var i = 1; i <= 5; i++) (function (n) { stars.appendChild(h('button', { type: 'button', class: 'star' + (n <= rating ? ' on' : ''), 'aria-label': n + ' sur 5', 'aria-checked': n === rating ? 'true' : 'false', role: 'radio', text: '★', onclick: function () { rating = n; send.disabled = false; paint(); } })); })(i); }
    paint();
    send.onclick = function () { err.textContent = ''; busy(send, function () { return post('/api/orders/' + o.id + '/review', { rating: rating, comment: cm.value }); }).then(route).catch(function (e) { err.className = 'err'; showErr(err, e); }); };
    box.appendChild(h('p', { class: 'small', style: 'margin:10px 0 4px' }, h('b', { text: 'Votre commande est livrée : donnez votre avis' }))); box.appendChild(stars); box.appendChild(cm); box.appendChild(err); box.appendChild(h('div', { style: 'margin-top:6px' }, send));
    return box;
  }
  function cartView() {
    var box = h('div'); box.appendChild(h('h1', { text: 'Mon panier' }));
    if (!S.cart || !S.cart.items.length) { box.appendChild(h('p', { class: 'empty', text: 'Votre panier est vide.' })); box.appendChild(h('a', { class: 'btn', href: '#/', text: 'Voir les boutiques' })); return shell(box, '#/panier'); }
    var c = S.cart, card = h('div', { class: 'card' }), ul = h('ul', { class: 'lines' });
    S.cart.items.forEach(function (i) {
      ul.appendChild(h('li', {}, h('span', { text: i.name + (i.unit ? ' (' + i.unit + ')' : '') }), h('span', { class: 'qty' },
        h('button', { onclick: function () { i.qty = Math.max(0, i.qty - 1); S.cart.items = S.cart.items.filter(function (x) { return x.qty > 0; }); if (!S.cart.items.length) S.cart = null; save('cart', S.cart); route(); } }, '−'), h('input', { class: 'qin', type: 'number', inputmode: 'numeric', min: 0, max: Math.min(i.stock, 50), value: i.qty, 'aria-label': 'Quantité de ' + i.name, onchange: function () { var v = Math.floor(Number(this.value)); if (!isFinite(v) || v < 0) v = i.qty; i.qty = Math.min(v, Math.min(i.stock, 50)); S.cart.items = S.cart.items.filter(function (x) { return x.qty > 0; }); if (!S.cart.items.length) S.cart = null; save('cart', S.cart); route(); }, onfocus: function () { this.select(); } }),
        h('button', { onclick: function () { if (i.qty < Math.min(i.stock, 50)) { i.qty++; save('cart', S.cart); route(); } } }, '+')), h('span', { class: 'price', text: money(i.qty * i.price) })));
    });
    card.appendChild(h('b', { text: c.merchantName })); card.appendChild(ul);
    card.appendChild(h('div', { class: 'total' }, h('span', { text: 'Total des produits' }), h('span', { text: money(cartTotal()) })));
    card.appendChild(h('p', { class: 'small muted', style: 'margin:8px 0 0', text: 'Frais de livraison éventuels : à convenir directement avec le livreur.' }));
    box.appendChild(card);
    box.appendChild(h('div', { style: 'margin-top:14px' }, h('a', { class: 'btn red block lg', href: '#/valider', text: 'Passer la commande' }), S.me ? null : h('p', { class: 'small muted', style: 'text-align:center;margin:10px 0 0' }, 'Pas besoin de compte : seulement votre nom et votre téléphone. ', h('a', { href: '#/connexion', text: 'J\'ai déjà un compte' }))));
    box.appendChild(h('p', { class: 'small', style: 'margin-top:10px' }, h('button', { class: 'btn line sm', onclick: function () { S.cart = null; save('cart', null); route(); }, text: 'Vider le panier' })));
    shell(box, '#/panier');
  }
  function checkoutView() {
    if (!S.cart || !S.cart.items.length) return go('#/panier');
    var c = S.cart, total = cartTotal(), geo = { lat: null, lng: null }, box = h('div', {}, h('p', { class: 'muted', text: 'Chargement…' }));
    shell(box, '#/panier');
    get('/api/merchants/' + c.merchantId + '/products').then(function (r) {
      var m = r.merchant;
      var addr = h('input', { type: 'text', maxlength: 200, placeholder: 'Quartier, rue, secteur…', autocomplete: 'street-address' }), land = h('input', { type: 'text', maxlength: 200, placeholder: 'Ex. : près de la mosquée, derrière le marché' });
      var gname = h('input', { type: 'text', maxlength: 60, autocomplete: 'name', placeholder: 'Ex. : Moussa Traoré' });
      var phone = h('input', { type: 'tel', inputmode: 'numeric', value: S.me && !S.me.is_guest ? String(S.me.phone).slice(3) : '', placeholder: '70 00 00 00', maxlength: 20 }), note = h('textarea', { maxlength: 300, placeholder: 'Précisions pour la boutique (facultatif)' });
      var geoMsg = h('span', { class: 'small muted' }), err = h('div'), ref = h('input', { type: 'text', maxlength: 40, placeholder: 'Référence reçue par SMS' });
      var mPick = h('input', { type: 'radio', name: 'mode', value: 'pickup', checked: true }), mDel = h('input', { type: 'radio', name: 'mode', value: 'delivery' });
      var payCash = h('input', { type: 'radio', name: 'pay', value: 'cash', checked: true }), payMm = h('input', { type: 'radio', name: 'pay', value: 'mobile_money' });
      var delBox = h('div', { hidden: true }), couriers = h('div', { style: 'margin-bottom:14px' }), mmBox = h('div', { hidden: true }), loaded = false;
      var geoBtn = h('button', { class: 'btn line sm', type: 'button', text: 'Utiliser ma position', onclick: function () {
        if (!navigator.geolocation) { geoMsg.textContent = 'Position indisponible sur cet appareil.'; return; }
        geoMsg.textContent = 'Recherche…';
        navigator.geolocation.getCurrentPosition(function (p) { geo.lat = p.coords.latitude; geo.lng = p.coords.longitude; geoMsg.textContent = 'Position enregistrée ✔'; }, function () { geoMsg.textContent = 'Position refusée : indiquez bien un repère.'; }, { enableHighAccuracy: true, timeout: 10000 });
      } });
      delBox.appendChild(field('Adresse de livraison', addr, 'f-addr')); delBox.appendChild(field('Repère proche', land, 'f-land')); delBox.appendChild(h('div', { class: 'row', style: 'margin-bottom:12px' }, geoBtn, geoMsg));
      delBox.appendChild(h('h2', { text: 'Choisir un livreur' })); delBox.appendChild(couriers);
      function syncMode() { delBox.hidden = !mDel.checked; if (mDel.checked && !loaded) { loaded = true; if (S.me) courierList(m.zone_id, couriers); else couriers.appendChild(h('p', { class: 'small muted', text: 'La liste des livreurs s\'affichera dès l\'envoi de votre commande : vous pourrez les appeler pour convenir du prix de la course.' })); } }
      mPick.onchange = syncMode; mDel.onchange = syncMode;
      mmBox.appendChild(h('p', { class: 'small' }, 'Envoyez ', h('b', { text: money(total) }), ' à ' + (m.pay.length > 1 ? 'l\'un des comptes' : 'ce compte') + ' de « ' + m.name + ' », puis saisissez la référence reçue par SMS. La boutique confirmera la réception.')); mmBox.appendChild(payBlock(m.pay));
      mmBox.appendChild(field('Référence du paiement', ref, 'f-ref'));
      payCash.onchange = function () { mmBox.hidden = !payMm.checked; }; payMm.onchange = payCash.onchange;
      var btn = h('button', { class: 'btn red block lg', type: 'submit', text: 'Envoyer la commande · ' + money(total) });
      var form = h('form', { class: 'card', onsubmit: function (ev) {
        ev.preventDefault(); err.textContent = ''; err.className = '';
        busy(btn, function () { return post('/api/orders', { merchant_id: c.merchantId, items: c.items.map(function (i) { return { product_id: i.product_id, qty: i.qty }; }), mode: mDel.checked ? 'delivery' : 'pickup', address: addr.value, landmark: land.value, guest_name: S.me ? undefined : gname.value, contact_phone: phone.value, note: note.value, payment_method: payMm.checked ? 'mobile_money' : 'cash', payment_ref: ref.value, lat: geo.lat, lng: geo.lng }); })
          .then(function () { S.cart = null; save('cart', null); return boot(); }).then(function () { go('#/commandes'); }).catch(function (e) { err.className = 'err'; showErr(err, e); });
      } },
        h('h2', { style: 'margin-top:0', text: 'Retrait ou livraison' }),
        h('div', { class: 'pick' }, h('label', {}, mPick, h('span', {}, h('b', { text: 'Je retire en boutique' }), h('div', { class: 'small muted', text: 'Gratuit : vous passez prendre votre commande' }))), h('label', {}, mDel, h('span', {}, h('b', { text: 'Je veux être livré' }), h('div', { class: 'small muted', text: 'Vous contactez un livreur et négociez avec lui' })))),
        delBox, S.me ? null : field('Votre nom', gname, 'f-gname'), field('Votre téléphone', phone, 'f-tel'), field('Note', note, 'f-note'),
        h('h2', { text: 'Paiement direct à la boutique' }),
        h('div', { class: 'pick' }, h('label', {}, payCash, h('span', {}, h('b', { text: 'Espèces' }), h('div', { class: 'small muted', text: 'Vous payez à la remise de la commande' }))), m.pay && m.pay.length ? h('label', {}, payMm, h('span', {}, h('b', { text: 'Mobile Money' }), h('div', { class: 'small muted', text: 'Vous envoyez l\'argent à la boutique maintenant' }))) : null),
        mmBox, err, btn);
      box.textContent = '';
      box.appendChild(h('a', { class: 'small', href: '#/panier', text: '← Panier' })); box.appendChild(h('h1', { text: 'Valider la commande' })); box.appendChild(h('p', { class: 'lead', text: c.merchantName + ' · ' + cartCount() + ' article(s) · ' + money(total) })); box.appendChild(form);
    }).catch(function (e) { box.textContent = ''; box.appendChild(errBox(e.message)); box.appendChild(h('a', { class: 'btn', href: '#/', text: 'Retour aux boutiques' })); });
  }
  function orderCard(o, role, actions) {
    var card = h('div', { class: 'card' }), idx = STEPS.indexOf(o.status), live = ['placed', 'accepted', 'ready'].indexOf(o.status) >= 0;
    card.appendChild(h('div', { class: 'row sb' }, h('b', { text: '#' + o.code }), badge(o.status, o.status_label)));
    card.appendChild(h('div', { class: 'muted small', text: when(o.created_at) + ' · ' + (role === 'merchant' ? 'Client : ' + (o.client_name || '') : o.merchant_name || '') }));
    if (idx >= 0) card.appendChild(h('div', { class: 'timeline', 'aria-hidden': 'true' }, STEPS.map(function (s, i) { return h('i', { class: i <= idx ? 'on' : '' }); })));
    card.appendChild(h('ul', { class: 'lines' }, o.items.map(function (i) { return h('li', {}, h('span', { text: i.qty + ' × ' + i.name + (i.unit ? ' (' + i.unit + ')' : '') }), h('span', { text: money(i.qty * i.price) })); })));
    card.appendChild(h('div', { class: 'total' }, h('span', { text: 'Total des produits' }), h('span', { text: money(o.total) })));
    card.appendChild(h('div', { class: 'row small', style: 'margin-top:8px' }, badge(o.mode === 'delivery' ? 'accepted' : 'ready', o.mode === 'delivery' ? 'Livraison' : 'Retrait en boutique'), badge(o.payment_status, PAY[o.payment_status]), o.payment_method === 'mobile_money' ? h('span', { class: 'muted', text: 'Mobile Money' + (o.payment_ref ? ' · réf. ' + o.payment_ref : '') }) : null));
    if (role === 'client' && o.payment_method === 'mobile_money' && o.payment_status === 'pending' && live) card.appendChild(h('p', { class: 'small', style: 'margin:8px 0 0', text: 'Votre paiement de ' + money(o.total) + ' envoyé à ' + (o.merchant_pay || []).map(function (a) { return a.label + ' ' + phoneShow(a.number); }).join(' ou ') + ' sera confirmé par la boutique.' }));
    if (o.mode === 'delivery' && o.address) card.appendChild(h('p', { class: 'small', style: 'margin:8px 0 0' }, h('b', { text: 'Livrer à : ' }), o.address + (o.landmark ? ' (' + o.landmark + ')' : ''), ' ', mapLink(o)));
    if (role === 'client') card.appendChild(h('div', { class: 'row small', style: 'margin-top:8px' }, h('span', { class: 'muted', text: 'Boutique : ' + phoneShow(o.merchant_phone) }), contactLinks(o.merchant_phone)));
    if (role === 'merchant' || role === 'admin') card.appendChild(h('div', { class: 'row small', style: 'margin-top:8px' }, h('span', { class: 'muted', text: 'Client : ' + phoneShow(o.contact_phone) }), contactLinks(o.contact_phone)));
    if (o.mode === 'delivery' && live && role !== 'admin') {
      var host = h('div', { style: 'margin-top:8px', hidden: true }), shown = false;
      var tb = h('button', { class: 'btn sm line', type: 'button', text: 'Voir les livreurs de la zone', onclick: function () { host.hidden = !host.hidden; if (!host.hidden && !shown) { shown = true; courierList(o.zone_id, host); } } });
      card.appendChild(h('div', { style: 'margin-top:10px' }, tb)); card.appendChild(host);
    }
    if (role === 'client' && o.status === 'placed') card.appendChild(h('div', { style: 'margin-top:8px' }, h('a', { class: 'btn sm line', target: '_blank', rel: 'noopener', href: waLink(o.merchant_phone, 'Bonjour, je viens de passer la commande #' + o.code + ' (' + money(o.total) + ') sur MX-Market. Pouvez-vous la confirmer ? Merci.'), text: '💬 Prévenir la boutique sur WhatsApp' })));
    if (role === 'client' && o.status === 'delivered') card.appendChild(reviewBox(o));
    if (o.note) card.appendChild(h('p', { class: 'small muted', style: 'margin:4px 0 0', text: 'Note : ' + o.note }));
    if (o.reason && (o.status === 'cancelled' || o.status === 'rejected')) card.appendChild(h('p', { class: 'small', style: 'color:var(--bad)', text: o.reason }));
    if (actions && actions.length) card.appendChild(h('div', { class: 'row', style: 'margin-top:10px' }, actions));
    return card;
  }
  function act(label, cls, fn) { var b = h('button', { class: 'btn sm ' + cls, text: label }); b.onclick = function () { busy(b, fn).then(route).catch(function (e) { alert(e.message); }); }; return b; }
  function listView(title, current, path, role, actionsFor, emptyMsg, extra) {
    var box = h('div', {}, h('h1', { text: title }), extra || null), list = h('div', { class: 'grid g2' }); box.appendChild(list); shell(box, current);
    return get(path).then(function (r) {
      var orders = r.orders; if (!orders.length) list.appendChild(h('p', { class: 'empty', text: emptyMsg }));
      orders.forEach(function (o) { list.appendChild(orderCard(o, role, actionsFor ? actionsFor(o) : null)); });
      var n = box.querySelector('[data-count]'); if (n) n.textContent = String(orders.length);
    }).catch(function (e) { list.appendChild(errBox(e.message)); });
  }
  function clientOrders() { listView('Mes commandes', '#/commandes', '/api/orders/mine', 'client', function (o) { return o.status === 'placed' ? [act('Annuler', 'line', function () { return post('/api/orders/' + o.id + '/cancel'); })] : null; }, 'Vous n\'avez pas encore commandé.', S.me && S.me.is_guest ? h('div', { class: 'card', style: 'margin-bottom:12px' }, h('b', { text: 'Gardez l\'accès à vos commandes' }), h('p', { class: 'small muted', style: 'margin:4px 0 10px', text: 'Vous avez commandé sans compte : vos commandes ne sont visibles que sur cet appareil. Créez votre compte en 10 secondes pour les retrouver partout.' }), h('a', { class: 'btn sm red', href: '#/compte', text: 'Créer mon compte' })) : null); }

  /* ---------- boutique ---------- */
  var mHist = false;
  function merchantOrders() {
    var m = S.me.merchant;
    if (!m || m.status !== 'approved') return shell(h('div', {}, h('h1', { text: 'Boutique' }), h('p', { class: 'empty', text: 'Votre boutique est suspendue. Contactez l\'administration.' })), '#/gerant');
    var openBtn = h('button', { class: 'btn sm ' + (m.is_open ? 'ok' : 'bad'), text: m.is_open ? 'Boutique ouverte' : 'Boutique fermée', onclick: function () { patch('/api/m/me', { is_open: !m.is_open }).then(function () { m.is_open = m.is_open ? 0 : 1; route(); }); } });
    var seg = h('div', { class: 'seg' }, h('button', { type: 'button', class: 'seg-b', 'aria-selected': String(!mHist), text: 'En cours', onclick: function () { mHist = false; route(); } }), h('button', { type: 'button', class: 'seg-b', 'aria-selected': String(mHist), text: 'Historique', onclick: function () { mHist = true; route(); } }));
    var board = h('div', { class: mHist ? 'grid g3' : 'board' }), box = h('div', {}, h('h1', { text: 'Commandes' }), h('div', { class: 'row', style: 'margin-bottom:14px' }, openBtn, seg), board);
    shell(box, '#/gerant');
    function actionsFor(o) {
      var a = [];
      if (o.status === 'placed') a.push(act('Accepter', 'ok', function () { return post('/api/m/orders/' + o.id + '/accept'); }), act('Refuser', 'bad', function () { return post('/api/m/orders/' + o.id + '/reject', { reason: 'Refusée par la boutique' }); }));
      if (o.payment_method === 'mobile_money' && o.payment_status === 'pending' && ['cancelled', 'rejected'].indexOf(o.status) < 0) a.push(act('Paiement reçu', 'ok', function () { return post('/api/m/orders/' + o.id + '/payment-received'); }));
      if (o.status === 'accepted') a.push(act('Commande prête', 'red', function () { return post('/api/m/orders/' + o.id + '/ready'); }));
      if (o.status === 'accepted' || o.status === 'ready') a.push(act(o.mode === 'delivery' ? 'Remise au livreur / client' : 'Remise au client', 'line', function () { return post('/api/m/orders/' + o.id + '/complete'); }));
      return a;
    }
    return get('/api/m/orders' + (mHist ? '?history=1' : '')).then(function (r) {
      if (mHist) { if (!r.orders.length) board.appendChild(h('p', { class: 'empty', text: 'Aucune commande terminée pour le moment.' })); r.orders.forEach(function (o) { board.appendChild(orderCard(o, 'merchant', null)); }); document.title = 'Historique · MX-Market'; return; }
      [['placed', 'Nouvelles'], ['accepted', 'En préparation'], ['ready', 'Prêtes à remettre']].forEach(function (c) {
        var items = r.orders.filter(function (o) { return o.status === c[0]; }), col = h('section', { class: 'col' }, h('h2', {}, c[1], h('span', { class: 'cnt', text: items.length })));
        if (!items.length) col.appendChild(h('p', { class: 'empty small', text: 'Rien ici' })); items.forEach(function (o) { col.appendChild(orderCard(o, 'merchant', actionsFor(o))); }); board.appendChild(col);
      });
      var np = r.orders.filter(function (o) { return o.status === 'placed'; }).length;
      if (S.seenNew !== undefined && np > S.seenNew) beep(); S.seenNew = np; document.title = (np ? '(' + np + ') ' : '') + 'Commandes · MX-Market';
    }).catch(function (e) { board.appendChild(errBox(e.message)); });
  }
  function dayLabel(t) { var d = new Date(t); return ('0' + d.getUTCDate()).slice(-2) + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2); }
  function splitBar(title, a, b) {
    var tot = a[1] + b[1], pa = tot ? Math.round(a[1] * 100 / tot) : 0, fa = h('i', { class: 'a' }), fb = h('i', { class: 'b' }); fa.style.width = pa + '%'; fb.style.width = (tot ? 100 - pa : 0) + '%';
    return h('div', { class: 'split' }, h('div', { class: 'small', style: 'font-weight:700;margin-bottom:6px', text: title }), h('div', { class: 'sbar' }, fa, fb), h('div', { class: 'row small', style: 'margin-top:6px;justify-content:space-between' }, h('span', {}, h('i', { class: 'dot a' }), a[0] + ' : ' + a[2]), h('span', {}, h('i', { class: 'dot b' }), b[0] + ' : ' + b[2])));
  }
  function merchantDashboard() {
    var m = S.me.merchant, box = h('div', {}, h('h1', { text: 'Tableau de bord' }), h('p', { class: 'lead', text: m ? m.name + ' · chiffres des 30 derniers jours' : '' }));
    shell(box, '#/gerant/tableau'); document.title = 'Tableau de bord · MX-Market';
    get('/api/m/stats').then(function (s) {
      var al = h('div', { class: 'alerts' });
      function a1(cls, text, href) { al.appendChild(h('a', { class: 'alert ' + cls, href: href, text: text })); }
      if (s.to_process) a1('hot', s.to_process + ' nouvelle(s) commande(s) à traiter →', '#/gerant');
      if (s.payments_to_confirm) a1('warn', s.payments_to_confirm + ' paiement(s) Mobile Money à confirmer →', '#/gerant');
      if (s.low_stock.length) a1('warn', s.low_stock.length + ' produit(s) presque en rupture →', '#/gerant/produits');
      if (!s.products.total) a1('info', 'Ajoutez vos premiers produits pour recevoir des commandes →', '#/gerant/produits');
      else if (s.products.without_image) a1('info', s.products.without_image + ' produit(s) sans photo : une photo fait vendre →', '#/gerant/produits');
      if (m && !m.logo_id) a1('info', 'Ajoutez le logo de votre boutique →', '#/gerant/boutique');
      if (!al.children.length) al.appendChild(h('div', { class: 'alert ok', text: 'Tout est à jour. Bonne journée de vente !' }));
      if (m) { var gc = growthCard(m); box.appendChild(gc); get('/api/m/reviews-summary').then(function (r) { gc.insertBefore(h('p', { class: 'small', style: 'margin:0 0 6px' }, h('b', { text: 'Avis clients : ' }), r.count ? String(r.rating).replace('.', ',') + ' / 5 (' + r.count + ' avis)' : 'aucun avis pour l\'instant. Après chaque livraison, vos clients peuvent noter votre boutique.'), gc.children[1]); }).catch(function () {}); }
      box.appendChild(al);
      var kp = [['Ventes aujourd\'hui', money(s.today.sales), s.today.orders + ' commande(s) reçue(s)'], ['Ventes sur 7 jours', money(s.week.sales), s.week.orders + ' commande(s)'], ['Ventes sur 30 jours', money(s.month.sales), s.month.delivered + ' commande(s) terminée(s)'], ['Panier moyen', money(s.avg_basket), 'par commande terminée'], ['Clients', String(s.customers), s.returning + ' ont commandé plusieurs fois'], ['Annulations', s.cancel_rate + ' %', 'des commandes reçues']];
      box.appendChild(h('div', { class: 'kpis' }, kp.map(function (k) { return h('div', { class: 'card kpi' }, h('span', { class: 'kl', text: k[0] }), h('b', { text: k[1] }), h('span', { class: 'ks', text: k[2] })); })));
      var max = Math.max.apply(null, s.series.map(function (x) { return x.sales; }).concat([1]));
      var chart = h('div', { class: 'bars', role: 'img', 'aria-label': 'Ventes des 14 derniers jours' }, s.series.map(function (d, i) {
        var f = h('i'); f.style.height = (d.sales ? Math.max(4, Math.round(d.sales * 100 / max)) : 0) + '%';
        var col = h('div', { class: 'bar' + (i === s.series.length - 1 ? ' today' : ''), title: dateShort(d.day) + ' : ' + money(d.sales) + ' · ' + d.orders + ' commande(s)' }, h('span', { class: 'v', text: d.sales ? kfmt(d.sales) : '' }), h('div', { class: 'f' }, f), h('span', { class: 'l', text: dayLabel(d.day) })); return col;
      }));
      var topMax = s.top.length ? s.top[0].amount : 1;
      var top = h('div', {}, s.top.length ? s.top.map(function (t) { var f = h('i'); f.style.width = Math.max(4, Math.round(t.amount * 100 / topMax)) + '%'; return h('div', { class: 'hb' }, h('div', { class: 'row sb small' }, h('b', { text: t.name }), h('span', { text: t.qty + ' vendu(s) · ' + money(t.amount) })), h('div', { class: 'track' }, f)); }) : h('p', { class: 'small muted', text: 'Les produits les plus vendus apparaîtront ici dès les premières commandes.' }));
      box.appendChild(h('div', { class: 'two' }, h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Ventes des 14 derniers jours' }), h('p', { class: 'small muted', style: 'margin:0 0 8px', text: 'Ventes = commandes terminées (remises au client).' }), chart), h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Produits les plus vendus' }), top)));
      var low = s.low_stock.length ? s.low_stock.map(function (x) { return h('div', { class: 'row sb small', style: 'padding:4px 0' }, h('span', { text: x.name }), badge(x.stock ? 'pending' : 'cancelled', x.stock ? 'Reste ' + x.stock : 'Rupture')); }) : h('p', { class: 'small muted', text: 'Aucun stock bas.' });
      if (s.dormant && s.dormant.length) box.appendChild(h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Produits qui ne se vendent pas (30 jours)' }), h('p', { class: 'small muted', style: 'margin:0 0 6px', text: 'Aucune commande sur ces produits ce mois-ci. Essayez un prix barré, une meilleure photo ou la mise à la une.' }),
        s.dormant.map(function (x) { return h('div', { class: 'row sb small', style: 'padding:4px 0' }, h('span', { text: x.name }), h('span', { class: 'muted', text: 'Stock : ' + x.stock })); }), h('a', { class: 'btn sm line', style: 'margin-top:8px', href: '#/gerant/produits', text: 'Modifier mes prix' }), ' ', h('a', { class: 'btn sm line', style: 'margin-top:8px', href: '#/gerant/promotion', text: 'Mise à la une' })));
      box.appendChild(h('div', { class: 'two' }, h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Comment vos clients paient et reçoivent' }),
        splitBar('Paiement (ventes 30 j)', ['Espèces', s.cash_sales, money(s.cash_sales)], ['Mobile Money', s.mm_sales, money(s.mm_sales)]), h('div', { style: 'height:14px' }), splitBar('Remise (commandes 30 j)', ['Retrait en boutique', s.pickup, String(s.pickup)], ['Livraison', s.delivery, String(s.delivery)])),
        h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Stock à surveiller' }), low, h('a', { class: 'btn sm line', style: 'margin-top:10px', href: '#/gerant/produits', text: 'Gérer mes produits' }))));
    }).catch(function (e) { box.appendChild(errBox(e.message)); });
  }
  function accountView() {
    if (S.me.is_guest) {
      var gp = h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20, placeholder: '70 00 00 00' }), gw = h('input', { type: 'password', autocomplete: 'new-password', maxlength: 72, placeholder: '6 caractères ou plus' }), ge = h('div'), gb = h('button', { class: 'btn red block lg', type: 'submit', text: 'Créer mon compte' });
      return shell(h('div', {}, h('h1', { text: 'Créer mon compte' }), h('p', { class: 'lead', text: 'Gardez vos commandes et commandez plus vite la prochaine fois. Il suffit d\'un numéro de téléphone et d\'un code secret.' }),
        h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); ge.className = ''; ge.textContent = ''; busy(gb, function () { return post('/api/guest/upgrade', { phone: gp.value, password: gw.value }); }).then(function () { return boot(); }).then(function () { go('#/commandes'); route(); }).catch(function (e) { ge.className = 'err'; showErr(ge, e); }); } },
          field('Numéro de téléphone', gp, 'g-phone'), field('Code secret', gw, 'g-pw'), consentNote(), ge, gb)), '');
    }
    var cur = h('input', { type: 'password', autocomplete: 'current-password', maxlength: 72 }), nw = h('input', { type: 'password', autocomplete: 'new-password', maxlength: 72 }), err = h('div'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Changer mon code secret' });
    shell(h('div', {}, h('h1', { text: 'Mon compte' }), h('p', { class: 'lead', text: S.me.name + ' · ' + phoneShow(S.me.phone) }),
      h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; busy(btn, function () { return post('/api/password', { current: cur.value, next: nw.value }); }).then(function () { cur.value = ''; nw.value = ''; err.className = 'ok'; err.textContent = 'Code secret modifié ✔'; }).catch(function (e) { err.className = ''; showErr(err, e); }); } },
        field('Code secret actuel', cur, 'a-cur'), field('Nouveau code secret (6 caractères ou plus)', nw, 'a-new'), err, btn)), '');
  }
  function shopProfile() {
    var box = h('div', {}, h('h1', { text: 'Ma boutique' }), h('p', { class: 'lead', text: 'Ces informations sont visibles par les clients.' }));
    shell(box, '#/gerant/boutique');
    get('/api/m/me').then(function (r) {
      var m = r.merchant, n = h('input', { type: 'text', maxlength: 80, value: m.name }), a = h('input', { type: 'text', maxlength: 200, value: m.address }), d = h('textarea', { maxlength: 300 });
      var err = h('div'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Enregistrer' }); d.value = m.description || '';
      var logo = uploader({ id: m.logo_id, name: m.name, path: '/api/m/logo', max: 400, onChange: function (id) { S.me.merchant.logo_id = id; } });
      var form = h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; err.className = ''; busy(btn, function () { return patch('/api/m/me', { name: n.value, address: a.value, description: d.value }); }).then(function () { S.me.merchant.name = n.value; err.className = 'ok'; err.textContent = 'Enregistré ✔'; }).catch(function (e) { err.className = 'err'; showErr(err, e); }); } },
        h('h2', { style: 'margin-top:0', text: 'Informations' }), field('Nom de la boutique', n, 'b-name'), field('Adresse', a, 'b-addr'), field('Description (produits vendus, horaires…)', d, 'b-desc'), err, btn);
      box.appendChild(h('div', { class: 'two' }, h('div', {}, h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Logo de la boutique' }), h('p', { class: 'small muted', style: 'margin:0 0 10px', text: 'Il s\'affiche dans la liste des boutiques et sur votre page.' }), logo), h('div', { style: 'height:12px' }), form),
        h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Numéros et comptes de paiement' }), h('p', { class: 'small muted', text: 'MASOVEX ne touche à aucun paiement de vos ventes : vos clients paient directement sur vos comptes.' }), contactsEditor())));
    }).catch(function (e) { box.appendChild(errBox(e.message)); });
  }

  function promoProducts(box, r) {
    box.appendChild(h('h2', { text: 'Produits à la une (' + r.max_products + ' maximum)' }));
    box.appendChild(h('p', { class: 'small muted', text: r.promo.active ? 'Cochez les produits à montrer sur la page d\'accueil, en tête des résultats.' : 'Disponible quand votre boutique est à la une.' }));
    if (!r.products.length) { box.appendChild(h('p', { class: 'empty', text: 'Ajoutez d\'abord des produits.' })); return; }
    var wrap = h('div', { class: 'card' }), msg = h('div'), n = r.products.filter(function (p) { return p.promo; }).length;
    r.products.forEach(function (p) {
      var cb = h('input', { type: 'checkbox', checked: !!p.promo, disabled: !r.promo.active });
      cb.onchange = function () { msg.className = ''; msg.textContent = ''; post('/api/m/products/' + p.id + '/promo', { on: cb.checked }).then(function () { p.promo = cb.checked ? 1 : 0; }).catch(function (e) { cb.checked = !cb.checked; msg.className = 'err'; showErr(msg, e); }); };
      wrap.appendChild(h('label', { class: 'row', style: 'padding:6px 0;gap:10px' }, cb, prodImg({ image_id: p.image_id, name: p.name }, 'sm'), h('span', { class: 'grow' }, h('b', { text: p.name }), h('span', { class: 'small muted', text: ' · ' + money(p.price) }))));
    });
    wrap.appendChild(msg); box.appendChild(wrap);
  }
  function growthCard(m) {
    var tips = ['Ajoutez une photo à chacun de vos produits : les clients achètent ce qu\'ils voient.', 'Partagez le lien de votre boutique dans vos statuts et groupes WhatsApp : c\'est gratuit et très efficace.', 'Répondez vite aux commandes : une boutique réactive voit ses clients revenir.', 'Mettez vos prix et vos stocks à jour chaque matin pour éviter les refus.', 'Annoncez vos nouveautés et promotions à vos clients fidèles par WhatsApp.', 'Un logo et une description claire rassurent : les boutiques complètes reçoivent plus de commandes.'];
    var t = Date.now(), trial = m.plan === 'trial', left = Math.max(0, Math.ceil((m.sub_until - t) / 864e5)), promo = m.promo_until > t, link = location.origin + '/#/boutique/' + m.id;
    var cp = h('button', { class: 'btn sm line', type: 'button', text: 'Copier le lien de ma boutique' }); cp.onclick = function () { function ok() { cp.textContent = 'Lien copié ✔'; } try { navigator.clipboard.writeText(link).then(ok, function () { window.prompt('Copiez ce lien', link); }); } catch (e) { window.prompt('Copiez ce lien', link); } };
    return h('div', { class: 'card growth' },
      h('div', { class: 'row sb' }, h('b', { text: trial ? '🎁 Essai gratuit : ' + (left > 0 ? left + ' jour(s) restant(s)' : 'terminé') : promo ? '★ Votre boutique est à la une' : '📈 Faites-vous remarquer' }), trial || !promo ? h('a', { class: 'btn sm red', href: trial ? '#/gerant/abonnement' : '#/gerant/promotion', text: trial ? 'Choisir un abonnement' : 'Passer à la une' }) : null),
      h('p', { class: 'small', style: 'margin:6px 0', text: promo ? 'Votre boutique apparaît en tête des résultats et sur la page d\'accueil jusqu\'au ' + dateShort(m.promo_until) + '.' + (trial ? ' C\'est votre cadeau de bienvenue : profitez-en pour ajouter produits et photos.' : '') : 'Les boutiques à la une passent en tête des résultats et sur la page d\'accueil : plus de visites, plus de commandes. ' + (trial ? 'Votre essai est gratuit, abonnez-vous pour continuer à vendre sans interruption.' : '') }),
      h('p', { class: 'small muted', style: 'margin:0 0 8px', text: '💡 Astuce du jour : ' + tips[Math.floor(t / 864e5) % tips.length] }), cp);
  }
  function waShare(text) { return 'https://wa.me/?text=' + encodeURIComponent(text); }
  function merchantShare() {
    var box = h('div', {}, h('h1', { text: 'Partager ma boutique' }), h('p', { class: 'lead', text: 'Faites connaître votre boutique : un lien et un QR code à partager, à imprimer et à afficher.' })); shell(box, '#/gerant/partage');
    Promise.all([get('/api/m/me'), get('/api/m/referral')]).then(function (rs) {
      var m = rs[0].merchant, rf = rs[1], link = location.origin + '/b/' + m.id, rlink = location.origin + '/r/' + rf.code;
      var msg = 'Bonjour ! Commandez chez ' + m.name + ' sur MX-Market : ' + link;
      box.appendChild(h('div', { class: 'card share' }, h('h2', { style: 'margin-top:0', text: 'Mon QR code' }),
        h('div', { class: 'sharebox' }, h('img', { class: 'qrimg', src: '/b/' + m.id + '/qr.svg', alt: 'QR code de ' + m.name, width: 200, height: 200 }),
          h('div', { class: 'grow' }, h('p', { class: 'small', style: 'margin-top:0', text: 'Vos clients scannent avec leur téléphone et arrivent directement sur votre boutique.' }), h('p', { class: 'linktxt', text: link }),
            h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, copyBtn(link), h('a', { class: 'btn sm ok', href: waShare(msg), target: '_blank', rel: 'noopener', text: 'Partager sur WhatsApp' }), h('a', { class: 'btn sm red', href: '#/gerant/affiche', text: 'Imprimer l\'affiche' }))))));
      var list = rf.referrals.length ? rf.referrals.map(function (x) { return h('div', { class: 'row sb small', style: 'padding:4px 0' }, h('span', { text: x.name }), x.rewarded_at ? badge('ok', '✔ 1 mois offert') : badge('pending', 'Inscrit, pas encore abonné')); }) : h('p', { class: 'small muted', text: 'Personne n\'a encore utilisé votre code.' });
      box.appendChild(h('div', { class: 'card share' }, h('h2', { style: 'margin-top:0', text: '🤝 Parrainer un commerçant' }),
        h('p', { class: 'small', text: 'Invitez un autre commerçant. Dès qu\'il prend son premier abonnement payant, vous gagnez 1 mois offert (' + rf.cap + ' mois au maximum).' }),
        h('div', { class: 'refcode', text: rf.code }), h('p', { class: 'linktxt', text: rlink }),
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, copyBtn(rlink), h('a', { class: 'btn sm ok', href: waShare('Ouvre ta boutique en ligne sur MX-Market, 1 mois d\'essai gratuit : ' + rlink), target: '_blank', rel: 'noopener', text: 'Inviter sur WhatsApp' })),
        h('div', { style: 'margin-top:12px' }, h('b', { class: 'small', text: 'Mes filleuls · ' + rf.months_earned + ' mois gagné(s)' }), list)));
    }).catch(function (e) { box.appendChild(errBox(e.message)); });
  }
  function merchantPoster() {
    get('/api/m/me').then(function (r) {
      var m = r.merchant, link = location.origin + '/b/' + m.id;
      clearInterval(timer); app.textContent = '';
      app.appendChild(h('div', { class: 'poster-wrap' },
        h('div', { class: 'noprint row', style: 'gap:8px;margin-bottom:12px' }, h('a', { class: 'btn sm line', href: '#/gerant/partage', text: '← Retour' }), h('button', { class: 'btn sm red', type: 'button', text: 'Imprimer', onclick: function () { window.print(); } })),
        h('div', { class: 'poster' }, h('img', { class: 'poster-logo', src: '/logo.jpg', alt: 'MASOVEX' }), h('div', { class: 'poster-shop', text: m.name }), h('div', { class: 'poster-cta', text: 'Commandez en ligne !' }),
          h('img', { class: 'poster-qr', src: '/b/' + m.id + '/qr.svg', alt: 'QR code' }), h('div', { class: 'poster-sub', text: 'Scannez avec votre téléphone' }), h('div', { class: 'poster-link', text: link }),
          h('div', { class: 'poster-pts', text: 'Paiement direct à la boutique · Retrait ou livraison' }), h('div', { class: 'poster-foot', text: 'MX-Market by MASOVEX · All\'s possible !' }))));
    }).catch(function (e) { app.appendChild(errBox(e.message)); });
  }
  function adminData() {
    var box = h('div', {}, h('h1', { text: 'Données et sauvegardes' })); shell(box, '#/admin/donnees');
    box.appendChild(h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Exporter vers Excel' }), h('p', { class: 'small muted', text: 'Fichiers CSV ouvrables avec Excel ou LibreOffice (accents conservés).' }),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, [['orders', 'Commandes'], ['merchants', 'Boutiques'], ['payments', 'Paiements d\'abonnement']].map(function (x) { return h('a', { class: 'btn sm line', href: '/api/a/export/' + x[0], download: '', text: '⬇ ' + x[1] }); }))));
    var bk = h('div', { class: 'card' }), msg = h('div', { 'aria-live': 'polite' }); box.appendChild(bk);
    function load() {
      get('/api/a/backups').then(function (r) {
        bk.textContent = ''; bk.appendChild(h('h2', { style: 'margin-top:0', text: 'Sauvegardes de la base' }));
        bk.appendChild(h('p', { class: 'small muted', text: r.off ? 'La sauvegarde automatique est désactivée.' : 'Une sauvegarde automatique par jour (' + r.at + ', heure du Burkina), ' + r.keep + ' jours conservés.' }));
        var now = h('button', { class: 'btn sm red', type: 'button', text: 'Sauvegarder maintenant' }); now.onclick = function () { busy(now, function () { return post('/api/a/backups/run'); }).then(load).catch(function (e) { msg.className = 'err'; showErr(msg, e); }); };
        bk.appendChild(now); bk.appendChild(msg);
        var dv = r.drive || {}, dl = dv.last, dbox = h('div', { class: 'drivebox' });
        if (!dv.enabled) dbox.appendChild(h('p', { class: 'small', text: '☁ Google Drive : non configuré. Sans copie hors du serveur, une panne du serveur ferait perdre aussi les sauvegardes. Voir DEPLOY.md (« Sauvegarde sur Google Drive »).' }));
        else {
          dbox.appendChild(h('p', { class: 'small', text: '☁ Google Drive (dossier « ' + dv.folder + ' ») : ' + (dl ? (dl.ok ? '✔ dernière copie le ' + new Date(dl.at).toLocaleString('fr-FR') : '✘ échec le ' + new Date(dl.at).toLocaleString('fr-FR') + ' : ' + dl.error) : 'aucune copie envoyée pour le moment') }));
          var dnow = h('button', { class: 'btn sm line', type: 'button', text: 'Envoyer sur Drive maintenant' }); dnow.onclick = function () { busy(dnow, function () { return post('/api/a/drive/sync'); }).then(load).catch(function (e) { msg.className = 'err'; showErr(msg, e); }); };
          dbox.appendChild(dnow);
        }
        bk.appendChild(dbox);
        if (!r.backups.length) bk.appendChild(h('p', { class: 'empty', text: 'Aucune sauvegarde pour le moment.' }));
        r.backups.forEach(function (b) {
          var zone = h('div'), row = h('div', { class: 'row sb', style: 'padding:6px 0;gap:8px;flex-wrap:wrap' }, h('span', {}, h('b', { text: b.date }), h('span', { class: 'small muted', text: ' · ' + Math.max(1, Math.round(b.size / 1024)).toLocaleString('fr-FR') + ' Ko' })));
          var acts = h('span', { class: 'row', style: 'gap:6px' }, h('a', { class: 'btn sm line', href: '/api/a/backups/' + b.name, download: '', text: 'Télécharger' }));
          if (r.can_restore) acts.appendChild(h('button', { class: 'btn sm bad', type: 'button', text: 'Restaurer', onclick: function () {
            zone.textContent = '';
            var inp = h('input', { type: 'text', placeholder: 'Tapez RESTAURER', 'aria-label': 'Confirmation' }), go = h('button', { class: 'btn sm bad', type: 'button', text: 'Confirmer la restauration' }), er = h('div');
            go.onclick = function () { busy(go, function () { return post('/api/a/backups/' + b.name + '/restore', { confirm: inp.value }); }).then(function (x) {
              zone.textContent = ''; zone.appendChild(h('p', { class: 'ok-note', text: '✔ Restauration préparée. Copie de sécurité de la base actuelle : ' + x.safety + '. L\'application redémarre : patientez quelques secondes, la page se rechargera.' })); setTimeout(function () { location.reload(); }, 12000);
            }).catch(function (e) { er.className = 'err'; showErr(er, e); }); };
            zone.appendChild(h('div', { class: 'warnbox' }, h('b', { text: 'Attention : toutes les commandes et inscriptions faites après le ' + b.date + ' seront perdues.' }), h('p', { class: 'small', style: 'margin:6px 0', text: 'Une copie de la base actuelle est gardée avant le remplacement.' }), inp, go, er)); inp.focus();
          } }));
          row.appendChild(acts); bk.appendChild(row); bk.appendChild(zone);
        });
      }).catch(function (e) { bk.appendChild(errBox(e.message)); });
    }
    load();
  }
  function adminAnnouncements() {
    var box = h('div', {}, h('h1', { text: 'Annonces' }), h('p', { class: 'lead', text: 'Messages affichés en haut de l\'application : promotions, nouveautés, rappels. Les 3 plus récents sont visibles.' })); shell(box, '#/admin/annonces');
    var txt = h('textarea', { rows: 3, maxlength: 240, placeholder: 'Ex. : Les commerçants qui s\'abonnent ce mois-ci reçoivent 7 jours à la une offerts.' }), aud = h('select', {}, [['all', 'Tout le monde'], ['merchants', 'Commerçants'], ['clients', 'Clients'], ['couriers', 'Livreurs']].map(function (a) { return h('option', { value: a[0], text: a[1] }); })), err = h('div'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Publier' }), list = h('div');
    box.appendChild(h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.className = ''; err.textContent = ''; busy(btn, function () { return post('/api/a/announcements', { text: txt.value, audience: aud.value }); }).then(route).catch(function (e) { err.className = 'err'; showErr(err, e); }); } }, field('Message', txt, 'an-text'), field('Pour qui ?', aud, 'an-aud'), err, btn));
    box.appendChild(h('h2', { text: 'Annonces publiées' })); box.appendChild(list);
    var names = { all: 'Tout le monde', merchants: 'Commerçants', clients: 'Clients', couriers: 'Livreurs' };
    get('/api/a/announcements').then(function (r) { if (!r.announcements.length) list.appendChild(h('p', { class: 'empty', text: 'Aucune annonce.' })); r.announcements.forEach(function (a) { list.appendChild(h('div', { class: 'card row sb' }, h('div', { class: 'grow' }, h('b', { text: a.text }), h('div', { class: 'small muted', text: names[a.audience] + ' · ' + when(a.created_at) })), act('Supprimer', 'bad', function () { return post('/api/a/announcements/' + a.id + '/delete'); }))); }); }).catch(function (e) { list.appendChild(errBox(e.message)); });
  }
  function merchantPromo() { subscriptionView({ hash: '#/gerant/promotion', base: '/api/m/promo', pay: '/api/m/promo/pay', title: 'Mise en avant', promo: true, okMsg: 'Votre boutique est à la une jusqu\'au ', koMsg: 'Votre mise en avant a pris fin le ', renew: 'Choisissez une durée pour repasser en tête.' }); }
  function merchantSubscription() { subscriptionView({ hash: '#/gerant/abonnement', base: '/api/m/subscription', who: 'boutique', okMsg: 'Votre boutique est visible jusqu\'au ', koMsg: 'Votre boutique n\'est plus visible des clients depuis le ' }); }
  function courierSubscription() { subscriptionView({ hash: '#/livreur/abonnement', base: '/api/c/subscription', who: 'fiche', okMsg: 'Vous apparaissez dans la liste des livreurs jusqu\'au ', koMsg: 'Vous n\'apparaissez plus dans la liste des livreurs depuis le ' }); }
  var PLAN_NAMES = { promo: 'Mise en avant', p_week: '7 jours', p_month: '30 jours', trial: 'Essai gratuit', quarter: 'Trimestriel', year: 'Annuel', c_trial: 'Essai gratuit', c_month: 'Mensuel', c_quarter: 'Trimestriel', c_year: 'Annuel' };
  function subscriptionView(o) {
    var box = h('div', {}, h('h1', { text: o.title || 'Mon abonnement' })); shell(box, o.hash);
    get(o.base).then(function (r) {
      var sub = r.subscription || { plan: 'promo', active: r.promo.active, until: r.promo.until, days_left: r.promo.days_left }, names = PLAN_NAMES;
      box.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sb' }, h('b', { text: names[sub.plan] || sub.plan }), badge(sub.active ? 'approved' : 'cancelled', sub.active ? 'Actif' : 'Expiré')),
        h('p', { style: 'margin:8px 0 0', text: !sub.until ? 'Vous n\'êtes pas à la une pour le moment. Les boutiques à la une passent en tête des résultats et sur la page d\'accueil.' : sub.active ? o.okMsg + dateShort(sub.until) + ' (' + sub.days_left + ' jour(s)).' : o.koMsg + dateShort(sub.until) + '. ' + (o.renew || 'Renouvelez pour être de nouveau visible.') })));
      var chosen = null, ref = h('input', { type: 'text', maxlength: 40, placeholder: 'Référence reçue par SMS' }), err = h('div'), btn = h('button', { class: 'btn red block lg', type: 'submit', text: 'J\'ai payé : envoyer la référence' }), picks = h('div', { class: 'pick' }), howto = h('p', { class: 'small' });
      function paint() { picks.textContent = ''; r.plans.forEach(function (p) {
        var rb = h('input', { type: 'radio', name: 'plan', value: p.code, checked: chosen === p.code }); rb.onchange = function () { chosen = p.code; paint(); };
        picks.appendChild(h('label', {}, rb, h('span', {}, h('b', { text: p.name + ' · ' + money(p.price) }), h('div', { class: 'small muted', text: (p.days ? p.days + ' jours' : p.months + ' mois') + (p.months >= 12 || p.days >= 30 ? ' · le plus avantageux' : '') }))));
      });
        var pl = r.plans.filter(function (x) { return x.code === chosen; })[0];
        howto.textContent = ''; if (pl) howto.appendChild(r.pay_number ? document.createTextNode('Envoyez ' + money(pl.price) + ' au ' + r.pay_label + ' ' + phoneShow(r.pay_number) + ' (MASOVEX), puis saisissez la référence reçue par SMS. Votre abonnement est activé dès que MASOVEX confirme le paiement.') : document.createTextNode('Demandez le numéro de paiement à MASOVEX au ' + phoneShow(r.support_phone) + ', envoyez ' + money(pl.price) + ', puis saisissez la référence reçue par SMS.')); }
      var form = h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; err.className = ''; if (!chosen) { err.className = 'err'; err.textContent = 'Choisissez une formule'; return; }
        busy(btn, function () { return post(o.pay || (o.base + '/pay'), { plan_code: chosen, reference: ref.value }); }).then(route).catch(function (e) { err.className = 'err'; showErr(err, e); }); } },
        h('h2', { style: 'margin-top:0', text: 'Renouveler ou prolonger' }), picks, howto, field('Référence du paiement', ref, 'sub-ref'), err, btn);
      paint(); box.appendChild(form);
      if (o.promo) promoProducts(box, r);
      box.appendChild(h('h2', { text: 'Mes paiements' }));
      if (!r.payments.length) box.appendChild(h('p', { class: 'empty', text: 'Aucun paiement pour le moment.' }));
      var st = { pending: ['pending', 'En attente de confirmation'], confirmed: ['approved', 'Confirmé'], rejected: ['cancelled', 'Refusé'] };
      r.payments.forEach(function (p) { box.appendChild(h('div', { class: 'card row sb' }, h('div', { class: 'grow' }, h('b', { text: (names[p.plan_code] || p.plan_code) + ' · ' + money(p.amount) }), h('div', { class: 'small muted', text: when(p.created_at) + ' · réf. ' + p.reference + (p.note ? ' · ' + p.note : '') })), badge(st[p.status][0], st[p.status][1]))); });
    }).catch(function (e) { box.appendChild(errBox(e.message)); });
  }
  function merchantSignup(ref) {
    var f = { name: h('input', { type: 'text', maxlength: 60, autocomplete: 'name', placeholder: 'Ex. : Awa Ouédraogo' }), phone: h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20, placeholder: '70 00 00 00' }), pw: h('input', { type: 'password', maxlength: 72, autocomplete: 'new-password', placeholder: '6 caractères ou plus' }),
      shop: h('input', { type: 'text', maxlength: 80, placeholder: 'Ex. : Boutique Awa' }), addr: h('input', { type: 'text', maxlength: 200, placeholder: 'Quartier, repère' }), zone: h('select', {}, h('option', { value: '', text: 'Choisir…' }), S.zones.map(function (z) { return h('option', { value: z.id, text: z.name }); })),
      cat: catSelect('shop', null, null), lab: h('select', {}, (S.config.pay_labels || ['Orange Money', 'Moov Money']).map(function (x) { return h('option', { value: x, text: x }); })), pay: h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20, placeholder: '70 00 00 00' }), ok: h('input', { type: 'checkbox' }) };
    var err = h('div', { 'aria-live': 'polite' }), btn = h('button', { class: 'btn red block lg', type: 'submit', text: 'Ouvrir ma boutique (1 mois gratuit)' });
    function fg(label, id, input, pre) { input.id = id; return h('div', { class: 'field' }, h('label', { for: id, text: label }), pre ? h('div', { class: 'ig' }, h('span', { class: 'pre', text: pre }), input) : input); }
    f.cat.options && Array.prototype.forEach.call(f.cat.options, function (o) { o.text = o.text.replace(' (autorisation exigée)', ' (via l\'administration)'); });
    var plansBox = h('div', { class: 'plans' });
    get('/api/plans').then(function (r) { var names = { trial: 'Essai gratuit', quarter: 'Trimestriel', year: 'Annuel' }; r.plans.forEach(function (p) { plansBox.appendChild(h('div', { class: 'plan' }, h('b', { text: names[p.code] || p.name }), h('span', { text: p.price ? money(p.price) : '0 FCFA' }), h('small', { text: p.months + ' mois' }))); }); });
    var form = h('form', { class: 'auth-form', novalidate: true, onsubmit: function (ev) {
      ev.preventDefault(); err.textContent = ''; err.className = '';
      busy(btn, function () { return post('/api/register-merchant', { ref: ref || undefined, name: f.name.value, phone: f.phone.value, password: f.pw.value, shop_name: f.shop.value, address: f.addr.value, zone_id: Number(f.zone.value) || null, category_id: Number(f.cat.value) || null, pay_label: f.lab.value, pay_number: f.pay.value, accept_charter: f.ok.checked }); })
        .then(function () { return boot(); }).then(function () { go('#/gerant/produits'); route(); }).catch(function (e) { err.className = 'err'; showErr(err, e); });
    } }, h('h2', { style: 'margin-top:0', text: 'Vous' }), fg('Votre nom', 'm-name', f.name), fg('Téléphone', 'm-phone', f.phone, '+226'), fg('Code secret', 'm-pw', f.pw),
      h('h2', { text: 'Votre boutique' }), fg('Nom de la boutique', 'm-shop', f.shop), fg('Adresse', 'm-addr', f.addr), h('div', { class: 'grid g2' }, h('div', { class: 'field' }, h('label', { for: 'm-zone', text: 'Zone' }), f.zone), h('div', { class: 'field' }, h('label', { for: 'm-cat', text: 'Catégorie' }), f.cat)),
      h('h2', { text: 'Où vos clients vous paient' }), h('p', { class: 'small muted', text: 'Les clients envoient l\'argent directement à votre compte Mobile Money. MASOVEX ne touche pas à vos ventes.' }), h('div', { class: 'grid g2' }, h('div', { class: 'field' }, h('label', { for: 'm-lab', text: 'Opérateur' }), f.lab), fg('Numéro Mobile Money', 'm-pay', f.pay, '+226')),
      h('label', { class: 'row', style: 'margin:6px 0 14px' }, f.ok, h('span', { class: 'small', text: 'J\'accepte les règles de la plateforme : produits licites et non périmés, prix affichés exacts, commandes honorées.' })), err, btn);
    f.zone.id = 'm-zone'; f.cat.id = 'm-cat'; f.lab.id = 'm-lab';
    var side = h('aside', { class: 'auth-side' }, h('a', { class: 'brand', href: '#/' }, h('img', { src: '/logo-mark.png', alt: 'MASOVEX' }), h('span', {}, 'MX-Market', h('small', { text: 'by MASOVEX' }))),
      h('div', { class: 'auth-pitch' }, h('h2', { text: 'Ouvrez votre boutique en ligne.' }), h('ul', {}, h('li', { text: 'Vos clients commandent chez vous, sans intermédiaire' }), h('li', { text: 'Ils vous paient directement sur votre compte' }), h('li', { text: 'Pour les livraisons, ils contactent un livreur et négocient avec lui' }))));
    var main = h('section', { class: 'auth-main' }, h('div', { class: 'auth-card wide' }, h('h1', { text: 'Ouvrir ma boutique' }), ref ? h('p', { class: 'refnote', text: '🤝 Vous êtes invité par un commerçant MX-Market (code ' + ref + ').' }) : null, h('p', { class: 'lead', text: '1 mois d\'essai gratuit, sans paiement. Ensuite, un abonnement trimestriel ou annuel.' }), plansBox, form,
      h('p', { class: 'auth-alt' }, 'Déjà inscrit ? ', h('a', { href: '#/connexion', text: 'Se connecter' })), h('p', { class: 'auth-alt' }, h('a', { href: '#/', text: '← Retour' }))));
    clearInterval(timer); app.textContent = ''; app.appendChild(h('div', { class: 'auth' }, side, main)); f.name.focus();
  }
  function catSelect(kind, current, id) {
    var sel = h('select', {}, h('option', { value: '', text: 'Choisir…' }), (S.cats[kind] || []).map(function (c) { return h('option', { value: c.id, text: c.name, selected: c.id === current }); })); if (id) sel.id = id; return sel;
  }
  function merchantProducts() {
    var box = h('div', {}, h('h1', { text: 'Mes produits' })), list = h('div', { class: 'grid g3' }), err = h('div'), all = [], photo = null;
    var n = h('input', { type: 'text', maxlength: 80 }), u = h('input', { type: 'text', maxlength: 20, placeholder: 'kg, sac, pièce…' }), p = h('input', { type: 'number', min: 0, inputmode: 'numeric' }), s = h('input', { type: 'number', min: 0, inputmode: 'numeric' }), op = h('input', { type: 'number', min: 0, inputmode: 'numeric', placeholder: 'Ex. : 1200' }), la = h('input', { type: 'number', min: 0, inputmode: 'numeric', placeholder: '5' });
    var catSel = catSelect('product', null, 'p-cat'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Ajouter le produit' }), pmsg = h('div', { class: 'small muted' });
    var fileIn = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Photo du produit' });
    fileIn.onchange = function () { var f = fileIn.files[0]; photo = null; if (!f) { pmsg.textContent = ''; return; } pmsg.className = 'small muted'; pmsg.textContent = 'Préparation de la photo…'; pickImage(f, 800, function (d) { photo = d; pmsg.textContent = 'Photo prête ✔'; }, function (e) { pmsg.className = 'err'; pmsg.textContent = e.message; }); };
    var find = h('input', { type: 'search', placeholder: 'Chercher dans mes produits…', 'aria-label': 'Chercher dans mes produits', oninput: function () { paintList(); } });
    box.appendChild(h('details', { class: 'fold', open: true }, h('summary', { text: 'Ajouter un produit' }), h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; err.className = ''; busy(btn, function () { return post('/api/m/products', { name: n.value, unit: u.value, price: Number(p.value), old_price: op.value === '' ? null : Number(op.value), low_at: la.value === '' ? undefined : Number(la.value), stock: Number(s.value), category_id: Number(catSel.value) || null }).then(function (r) { return photo ? post('/api/m/products/' + r.id + '/image', { data: photo }) : null; }); }).then(route).catch(function (e) { err.className = 'err'; showErr(err, e); }); } },
      h('div', { class: 'grid g3', style: 'margin-top:8px' }, field('Nom', n, 'p-name'), field('Unité', u, 'p-unit'), field('Prix (FCFA)', p, 'p-price'), field('Stock', s, 'p-stock'), field('Ancien prix barré (promo, facultatif)', op, 'p-old'), field('Alerte stock bas à partir de', la, 'p-low'), h('div', { class: 'field' }, h('label', { for: 'p-cat', text: 'Catégorie' }), catSel), h('div', { class: 'field' }, h('label', { text: 'Photo (facultatif)' }), fileIn, pmsg)), consentNote(), err, btn)));
    box.appendChild(h('div', { class: 'row sb', style: 'margin:18px 0 8px' }, h('h2', { style: 'margin:0', text: 'Catalogue' }), h('div', { class: 'field', style: 'margin:0;min-width:240px' }, find)));
    box.appendChild(list); shell(box, '#/gerant/produits');
    function paintList() {
      list.textContent = ''; var qf = foldTxt(find.value), shown = 0;
      all.forEach(function (x) {
        if (qf && foldTxt(x.name).indexOf(qf) < 0) return; shown++;
        var price = h('input', { type: 'number', min: 0, value: x.price, inputmode: 'numeric', 'aria-label': 'Prix' }), stock = h('input', { type: 'number', min: 0, value: x.stock, inputmode: 'numeric', 'aria-label': 'Stock' }), oldIn = h('input', { type: 'number', min: 0, value: x.old_price || '', inputmode: 'numeric', 'aria-label': 'Ancien prix barré', placeholder: 'Aucune promo' }), lowIn = h('input', { type: 'number', min: 0, value: x.low_at, inputmode: 'numeric', 'aria-label': 'Alerte stock bas' });
        var pc = catSelect('product', x.category_id, null), save1 = h('button', { class: 'btn sm', text: 'Enregistrer' }); save1.onclick = function () { busy(save1, function () { return patch('/api/m/products/' + x.id, { price: Number(price.value), old_price: oldIn.value === '' ? null : Number(oldIn.value), low_at: Number(lowIn.value), stock: Number(stock.value), category_id: Number(pc.value) || undefined }); }).then(function () { x.price = Number(price.value); x.old_price = oldIn.value === '' ? null : Number(oldIn.value); x.low_at = Number(lowIn.value); x.stock = Number(stock.value); save1.textContent = 'Enregistré ✔'; }).catch(function (e) { alert(e.message); }); };
        var tog = h('button', { class: 'btn sm line', text: x.active ? 'Masquer' : 'Réactiver' }); tog.onclick = function () { busy(tog, function () { return patch('/api/m/products/' + x.id, { active: !x.active }); }).then(route); };
        list.appendChild(h('div', { class: 'card pedit' }, h('div', { class: 'row sb' }, h('b', { text: x.name + (x.unit ? ' · ' + x.unit : '') }), x.active ? null : badge('cancelled', 'Masqué')),
          uploader({ id: x.image_id, name: x.name, path: '/api/m/products/' + x.id + '/image', max: 800, compact: true, onChange: function (id) { x.image_id = id; } }),
          h('div', { class: 'grid g2s', style: 'margin-top:8px' }, h('div', { class: 'field' }, h('label', { text: 'Prix (FCFA)' }), price), h('div', { class: 'field' }, h('label', { text: 'Stock' }), stock), h('div', { class: 'field' }, h('label', { text: 'Ancien prix barré' }), oldIn), h('div', { class: 'field' }, h('label', { text: 'Alerte stock bas ≤' }), lowIn)), h('div', { class: 'field' }, h('label', { text: 'Catégorie' }), pc), h('div', { class: 'row' }, save1, tog)));
      });
      if (!all.length) list.appendChild(h('p', { class: 'empty', text: 'Ajoutez votre premier produit ci-dessus.' })); else if (!shown) list.appendChild(h('p', { class: 'empty', text: 'Aucun produit ne correspond.' }));
    }
    get('/api/m/products').then(function (r) { all = r.products; paintList(); }).catch(function (e) { list.appendChild(errBox(e.message)); });
  }
  /* ---------- livreur ---------- */
  function courierAvailable() {
    var box = h('div', {}, h('h1', { text: 'Ma fiche de livreur' }), h('p', { class: 'lead', text: 'Les clients et les boutiques voient votre nom et vos numéros, et vous appellent pour convenir du prix de la course.' }));
    shell(box, '#/livreur');
    get('/api/c/me').then(function (r) {
      var c = r.courier, veh = h('input', { type: 'text', maxlength: 40, value: c.vehicle, placeholder: 'Moto, tricycle…' }), msg = h('div');
      var tog = h('button', { class: 'btn block lg ' + (c.available ? 'ok' : 'bad'), type: 'button', text: c.available ? 'Je suis disponible' : 'Je ne suis pas disponible' });
      tog.onclick = function () { busy(tog, function () { return patch('/api/c/me', { available: !c.available }); }).then(function () { c.available = c.available ? 0 : 1; route(); }); };
      box.appendChild(h('div', { class: 'two' }, h('div', {}, h('div', { class: 'card' }, h('p', { class: 'small muted', style: 'margin-top:0', text: c.available ? 'Vous apparaissez dans la liste des livreurs. Touchez le bouton pour vous masquer.' : 'Vous êtes masqué. Touchez le bouton pour réapparaître dans la liste.' }), tog),
        h('form', { class: 'card', style: 'margin-top:12px', onsubmit: function (ev) { ev.preventDefault(); msg.className = ''; busy(tog, function () { return patch('/api/c/me', { vehicle: veh.value }); }).then(function () { msg.className = 'ok'; msg.textContent = 'Enregistré ✔'; }).catch(function (e) { msg.className = 'err'; showErr(msg, e); }); } }, field('Mon véhicule', veh, 'c-veh'), msg, h('button', { class: 'btn red', type: 'submit', text: 'Enregistrer' }))),
        h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Mes numéros' }), h('p', { class: 'small muted', text: 'Ajoutez plusieurs numéros (WhatsApp, second téléphone) et vos comptes Mobile Money pour être payé facilement.' }), contactsEditor())));
    }).catch(function (e) { box.appendChild(errBox(e.message)); });
  }
  /* ---------- administration ---------- */
  function demoCard(onChange) {
    var card = h('div', { class: 'card', style: 'margin-top:16px;max-width:720px' }), body = h('div');
    card.appendChild(h('h2', { style: 'margin-top:0', text: 'Données de test' }));
    card.appendChild(h('p', { class: 'small muted', text: 'Pour essayer la plateforme : 2 zones, 2 boutiques avec produits, 1 livreur, 1 client et 7 commandes d\'exemple. Ces données sont invisibles pour le public et les vrais clients, et se suppriment d\'un clic.' }));
    card.appendChild(body);
    function paint(accounts) {
      get('/api/a/demo').then(function (r) {
        body.textContent = '';
        if (accounts) {
          body.appendChild(h('div', { class: 'ok', text: 'Données de test chargées. Notez ces accès : les codes secrets ne seront plus affichés.' }));
          body.appendChild(h('div', { class: 'scroll' }, h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Rôle', 'Nom', 'Téléphone', 'Code secret'].map(function (x) { return h('th', { text: x }); }))),
            h('tbody', {}, accounts.map(function (a) { return h('tr', {}, h('td', { text: a.role }), h('td', { text: a.label }), h('td', { text: a.phone }), h('td', {}, h('b', { text: a.password }))); })))));
          body.appendChild(h('p', { class: 'small muted', text: 'Astuce : ouvrez une fenêtre de navigation privée par rôle pour jouer le circuit complet. Le rôle administrateur peut déjà voir les zones et boutiques de test.' }));
        }
        var b = h('button', { class: 'btn ' + (r.loaded ? 'bad' : 'red'), text: r.loaded ? 'Supprimer les données de test' : 'Charger les données de test' });
        b.onclick = function () {
          b.disabled = true;
          (r.loaded ? post('/api/a/demo/clear').then(function () { return null; }) : post('/api/a/demo/load').then(function (x) { return x.accounts; }))
            .then(function (acc) { return loadZones().then(function () { paint(acc); if (onChange) onChange(); }); }).catch(function (e) { b.disabled = false; alert(e.message); });
        };
        body.appendChild(h('div', { style: 'margin-top:12px' }, b));
      });
    }
    paint(null); return card;
  }
  function reminderText(m) {
    var left = Math.ceil((m.sub_until - Date.now()) / 864e5), cfg = S.config || {}, pay = cfg.pay_number ? 'envoyez le montant au ' + (cfg.pay_label || 'Mobile Money') + ' ' + phoneShow(cfg.pay_number) + ', puis ' : '';
    return 'Bonjour ' + m.owner + ', ici MASOVEX (MX-Market). ' + (left > 0 ? 'L\'abonnement de votre boutique « ' + m.name + ' » se termine le ' + dateShort(m.sub_until) + ' (dans ' + left + ' jour(s)).' : 'L\'abonnement de votre boutique « ' + m.name + ' » est terminé depuis le ' + dateShort(m.sub_until) + ' : elle n\'est plus visible des clients.') + ' Pour renouveler : ' + pay + 'ouvrez MX-Market > Abonnement et saisissez la référence du paiement. Merci !';
  }
  function reminderRow(m) {
    var left = Math.ceil((m.sub_until - Date.now()) / 864e5);
    return h('div', { class: 'card row sb relance' }, h('div', { class: 'grow' }, h('b', { text: m.name }), h('div', { class: 'small muted', text: m.owner + ' · ' + phoneShow(m.phone) })), badge(left > 0 ? 'pending' : 'cancelled', left > 0 ? 'Expire dans ' + left + ' j' : 'Expiré'),
      h('span', { class: 'contact' }, h('a', { class: 'btn sm', href: waLink(m.phone, reminderText(m)), target: '_blank', rel: 'noopener', text: 'Relancer (WhatsApp)' }), h('a', { class: 'btn sm line', href: 'tel:+' + m.phone, text: 'Appeler' })));
  }
  function adminDash() {
    var plat = h('div'), rst = h('div');
    function platform(s) {
      plat.textContent = ''; plat.appendChild(h('h2', { text: 'Activité de la plateforme' }));
      var k = [['Boutiques actives', s.merchants], ['Livreurs actifs', s.couriers], ['Clients inscrits', s.clients], ['Commandes (total)', s.orders_total], ['Commandes sur 7 jours', s.orders_7d], ['Ventes livrées (30 j)', money(s.sales_30d)], ['Nouvelles boutiques (7 j)', s.new_merchants_7d], ['Revenus encaissés (MASOVEX)', money(s.revenue_total)], ['Note moyenne', s.reviews_total ? String(s.rating_avg).replace('.', ',') + ' / 5 (' + s.reviews_total + ' avis)' : '—']];
      plat.appendChild(h('div', { class: 'kpis k4' }, k.map(function (x) { return h('div', { class: 'card kpi' }, h('b', { text: typeof x[1] === 'number' ? x[1].toLocaleString('fr-FR') : x[1] }), h('span', { class: 'kl', text: x[0] })); })));
      if (s.top_zones && s.top_zones.length) plat.appendChild(h('div', { class: 'card' }, h('b', { text: 'Zones les plus actives (30 jours)' }), s.top_zones.map(function (z) { return h('div', { class: 'row sb small', style: 'padding:3px 0' }, h('span', { text: z.name }), h('span', { text: z.orders + ' commande(s)' })); })));
    }
    function resets(s) {
      rst.textContent = ''; if (!s.resets_open) return;
      get('/api/a/reset-requests').then(function (r) {
        rst.appendChild(h('h2', { text: 'Codes oubliés à traiter (' + r.requests.length + ')' }));
        r.requests.forEach(function (q) { rst.appendChild(h('div', { class: 'card row sb' }, h('div', { class: 'grow' }, h('b', { text: q.name }), h('div', { class: 'small muted', text: (q.role === 'merchant' ? 'Boutique' : q.role === 'courier' ? 'Livreur' : 'Client') + ' · ' + phoneShow(q.phone) + ' · ' + when(q.created_at) })), resetBtn(q.user_id, q.name, q.phone), contactLinks(q.phone))); });
      }).catch(function () {});
    }
    var launch = h('div');
    get('/api/a/launch-check').then(function (r) {
      var left = r.items.filter(function (i) { return !i.ok; });
      launch.appendChild(h('div', { class: 'card launch ' + (r.ready ? 'ready' : 'todo') },
        h('b', { text: r.ready ? '✅ Prêt pour le lancement officiel' : '🚀 Avant le lancement : ' + left.length + ' point(s) à régler' }),
        h('ul', { class: 'lcheck' }, r.items.map(function (i) { return h('li', { class: i.ok ? 'ok' : 'no' }, h('span', { text: (i.ok ? '✔ ' : '✘ ') + i.label }), i.ok ? null : h('div', { class: 'small muted', text: i.todo })); })),
        r.last_backup ? h('div', { class: 'small muted', text: 'Dernière sauvegarde : ' + r.last_backup + ' · version ' + r.version }) : null));
    }).catch(function () {});
    var box = h('div', {}, h('h1', { text: 'Tableau de bord' }), launch), g = h('div', { class: 'kpis k4' }), rel = h('div', { class: 'card' });
    function stats() {
      get('/api/a/stats').then(function (s) {
        g.textContent = ''; platform(s); resets(s);
        [['subs_to_confirm', 'Abonnements à confirmer'], ['subs_paid', 'Abonnés payants'], ['subs_trial', 'En période d\'essai'], ['subs_expiring', 'Expirent sous 7 jours'], ['subs_expired', 'Abonnements expirés'], ['subs_revenue', 'Abonnements encaissés (FCFA)'], ['orders_today', 'Commandes (24 h)'], ['active', 'Commandes en cours'], ['delivered_total', 'Commandes terminées'], ['merchants', 'Boutiques'], ['couriers', 'Livreurs'], ['clients', 'Clients']].forEach(function (k) {
          g.appendChild(h('div', { class: 'card kpi' }, h('b', { text: Number(s[k[0]]).toLocaleString('fr-FR') }), h('span', { class: 'kl', text: k[1] })));
        });
      }).catch(function (e) { g.appendChild(errBox(e.message)); });
      get('/api/a/merchants').then(function (r) {
        var t = Date.now(), list = r.merchants.filter(function (m) { return m.status === 'approved' && m.sub_until < t + 7 * 864e5; }).sort(function (a, b) { return a.sub_until - b.sub_until; });
        rel.textContent = ''; rel.appendChild(h('h2', { style: 'margin-top:0', text: 'À relancer (' + list.length + ')' })); rel.appendChild(h('p', { class: 'small muted', text: 'Boutiques dont l\'abonnement expire sous 7 jours ou est terminé. Le message WhatsApp est déjà rédigé : il suffit d\'envoyer.' }));
        if (!list.length) rel.appendChild(h('p', { class: 'empty', text: 'Personne à relancer pour le moment.' })); list.slice(0, 12).forEach(function (m) { rel.appendChild(reminderRow(m)); });
        if (list.length > 12) rel.appendChild(h('a', { href: '#/admin/marchands', text: 'Voir les ' + list.length + ' boutiques →' }));
      }).catch(function (e) { rel.appendChild(errBox(e.message)); });
    }
    box.appendChild(g); box.appendChild(rst); box.appendChild(h('div', { class: 'two', style: 'margin-top:16px' }, rel, demoCard(stats))); box.appendChild(plat); shell(box, '#/admin'); stats();
  }
  function adminOrders() {
    var filter = h('select', { 'aria-label': 'Statut', onchange: function () { sessionStorage.setItem('mdj_f', filter.value); route(); } }, h('option', { value: '', text: 'Tous les statuts' }),
      ['placed', 'accepted', 'ready', 'delivered', 'cancelled', 'rejected'].map(function (s) { return h('option', { value: s, text: { placed: 'Envoyée', accepted: 'Acceptée', ready: 'Prête', delivered: 'Terminée', cancelled: 'Annulée', rejected: 'Refusée' }[s], selected: sessionStorage.getItem('mdj_f') === s }); }));
    listView('Commandes', '#/admin/commandes', '/api/a/orders' + (sessionStorage.getItem('mdj_f') ? '?status=' + sessionStorage.getItem('mdj_f') : ''), 'admin', function (o) {
      var a = [];
      if (['placed', 'accepted', 'ready'].indexOf(o.status) >= 0) a.push(act('Annuler', 'bad', function () { return post('/api/a/orders/' + o.id + '/cancel', { reason: 'Annulée par l\'administration' }); }));
      return a;
    }, 'Aucune commande.', h('div', { class: 'field' }, filter));
  }
  function zoneSelect(id) { return h('select', { id: id }, S.zones.map(function (z) { return h('option', { value: z.id, text: z.name }); })); }
  var CHECKS = [
    ['identity', 'Pièce d\'identité valide vue (CNIB, passeport, permis ou carte consulaire)', true],
    ['phone', 'Numéro joignable testé (appel ou WhatsApp)', true],
    ['location', 'Lieu de vente visité, ou localisé avec un repère connu du quartier', true],
    ['activity', 'Activité réelle constatée (marchandises ou stock visibles)', true],
    ['charter', 'Règles de la plateforme expliquées et acceptées : pas de produit interdit ou périmé, prix affichés exacts, préparation rapide des commandes', true],
    ['authorization', 'Autorisation d\'exercer vue (pharmacie agréée…) : exigée pour cette catégorie', 'restricted'],
    ['ifu', 'IFU fourni (recommandé, non obligatoire pour un petit commerce)', false],
    ['rccm', 'RCCM fourni (si commerce formel)', false],
    ['payout', 'Numéro Mobile Money du commerçant noté pour les reversements', false]
  ];
  function staffForm(kind, extraField, path) {
    var isShop = kind === 'merchant';
    var name = h('input', { type: 'text', maxlength: 60 }), phone = h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20 }), pw = h('input', { type: 'text', maxlength: 72, autocomplete: 'off', placeholder: '6 caractères ou plus' }), zone = zoneSelect('s-zone'), extra = h('input', { type: 'text', maxlength: 200 });
    var addr = h('input', { type: 'text', maxlength: 200 }), note = h('input', { type: 'text', maxlength: 300, placeholder: 'Ex. : visité le 12/11, boutique près du marché' }), cat = isShop ? catSelect('shop', null, 's-cat') : null, boxes = {}, list = h('div');
    function paintChecks() {
      var restricted = false; if (cat) (S.cats.shop || []).forEach(function (c) { if (String(c.id) === cat.value && c.restricted) restricted = true; }); list.textContent = '';
      CHECKS.forEach(function (c) { if (c[2] === 'restricted' && !restricted) return; var cb = boxes[c[0]] || (boxes[c[0]] = h('input', { type: 'checkbox' })); list.appendChild(h('label', { class: 'row', style: 'align-items:flex-start;margin-bottom:8px' }, cb, h('span', { class: 'small', text: c[1] + (c[2] === true || c[2] === 'restricted' ? ' *' : '') }))); });
    }
    if (cat) { cat.onchange = paintChecks; paintChecks(); }
    var pay = h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20, placeholder: '70 00 00 00' });
    var err = h('div'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Créer le compte' });
    return h('form', { class: 'card', onsubmit: function (ev) {
      ev.preventDefault(); err.textContent = ''; var body = { name: name.value, phone: phone.value, password: pw.value, zone_id: Number(zone.value) };
      if (isShop) { body.shop_name = extra.value; body.address = addr.value; body.category_id = Number(cat.value) || null; body.note = note.value; body.pay_number = pay.value; body.checks = Object.keys(boxes).filter(function (k) { return boxes[k].checked && boxes[k].isConnected; }); } else body.vehicle = extra.value;
      busy(btn, function () { return post(path, body); }).then(route).catch(function (e) { showErr(err, e); });
    } }, h('b', { text: isShop ? 'Nouvelle boutique' : 'Nouveau livreur' }), h('div', { class: 'grid g2', style: 'margin-top:8px' }, field(isShop ? 'Nom du gérant' : 'Nom du livreur', name, 's-name'), field('Téléphone', phone, 's-phone'), field('Code secret provisoire', pw, 's-pw'), h('div', { class: 'field' }, h('label', { for: 's-zone', text: 'Zone' }), zone), field(extraField, extra, 's-extra'),
      isShop ? field('Adresse de la boutique', addr, 's-addr') : null, isShop ? field('Numéro Mobile Money du commerçant (facultatif)', pay, 's-pay') : null, isShop ? h('div', { class: 'field' }, h('label', { for: 's-cat', text: 'Catégorie de la boutique' }), cat) : null),
      isShop ? [h('h2', { text: 'Conditions d\'ouverture' }), h('p', { class: 'small muted', text: 'Les points marqués * sont obligatoires. Un petit commerce informel est accepté : l\'IFU et le RCCM sont recommandés, pas exigés.' }), list, field('Note de vérification (facultatif)', note, 's-note')] : null,
      h('p', { class: 'small muted', text: 'Remettez le code provisoire au commerçant : il le change dans « Compte » et gère ensuite sa fiche et ses produits lui-même.' }), err, btn);
  }
  function adminMerchants() {
    var names = { trial: 'Essai', quarter: 'Trimestriel', year: 'Annuel' }, filt = 'all', all = [];
    var box = h('div', {}, h('h1', { text: 'Boutiques' }), h('p', { class: 'lead', text: 'Les commerçants s\'inscrivent eux-mêmes sur « Ouvrir ma boutique ». Vous pouvez aussi créer une boutique à leur place.' }),
      h('details', { class: 'fold' }, h('summary', { text: 'Créer une boutique pour un commerçant' }), S.zones.length ? staffForm('merchant', 'Nom de la boutique', '/api/a/merchants') : h('p', { class: 'err', text: 'Créez d\'abord une zone.' })));
    var list = h('div', { class: 'grid g3', style: 'margin-top:14px' }), find = h('input', { type: 'search', placeholder: 'Chercher une boutique, un gérant, un numéro…', 'aria-label': 'Chercher', oninput: paint }), chips = h('div', { class: 'chips row-chips' });
    box.appendChild(h('div', { class: 'toolbar' }, h('div', { class: 'field', style: 'margin:0;flex:1;min-width:240px' }, find), chips)); box.appendChild(list); shell(box, '#/admin/marchands');
    function paintChips() { chips.textContent = ''; [['all', 'Toutes'], ['relance', 'À relancer'], ['expired', 'Expirées'], ['suspended', 'Suspendues']].forEach(function (c) { chips.appendChild(h('button', { type: 'button', class: 'chip' + (filt === c[0] ? ' on' : ''), text: c[1], onclick: function () { filt = c[0]; paintChips(); paint(); } })); }); }
    function paint() {
      list.textContent = ''; var t = Date.now(), qf = foldTxt(find.value), shown = 0;
      all.forEach(function (m) {
        var active = m.sub_until > t, st = m.status === 'approved' ? 'suspended' : 'approved';
        if (filt === 'relance' && !(m.status === 'approved' && m.sub_until < t + 7 * 864e5)) return; if (filt === 'expired' && active) return; if (filt === 'suspended' && m.status === 'approved') return;
        if (qf && foldTxt([m.name, m.owner, m.phone, m.category].join(' ')).indexOf(qf) < 0) return; shown++;
        list.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sb' }, h('div', { class: 'row' }, avatar(m.name, m.logo_id, 'sm'), h('b', { text: m.name })), badge(m.status !== 'approved' ? 'cancelled' : active ? 'approved' : 'pending', m.status !== 'approved' ? 'Suspendue' : active ? 'Abonnement actif' : 'Abonnement expiré')),
          h('p', { class: 'small muted', style: 'margin:4px 0', text: m.owner + ' · ' + phoneShow(m.phone) + (m.category ? ' · ' + m.category : '') }),
          h('p', { class: 'small', style: 'margin:0 0 6px', text: (names[m.plan] || m.plan) + ' jusqu\'au ' + dateShort(m.sub_until) + (m.verified ? ' · vérifiée' : ' · non vérifiée') + (m.promo_until > t ? ' · ★ à la une jusqu\'au ' + dateShort(m.promo_until) : '') + ' · ' + (m.pay && m.pay.length ? m.pay.map(function (a) { return a.label + ' ' + phoneShow(a.number); }).join(', ') : 'pas de compte de paiement') }),
          m.conditions && m.conditions.note ? h('p', { class: 'small muted', style: 'margin:0 0 6px', text: m.conditions.note }) : null,
          h('div', { class: 'row' }, act(m.verified ? 'Retirer « vérifiée »' : 'Marquer vérifiée', 'line', function () { return post('/api/a/merchants/' + m.id + '/verify', { verified: !m.verified }); }),
            act('Offrir 1 mois', 'line', function () { return post('/api/a/merchants/' + m.id + '/grant', { months: 1 }); }),
            act('Offrir 7 j à la une', 'line', function () { return post('/api/a/merchants/' + m.id + '/promo', { days: 7 }); }),
            m.user_id ? resetBtn(m.user_id, m.name, m.phone) : null,
            act(st === 'suspended' ? 'Suspendre' : 'Réactiver', st === 'suspended' ? 'bad' : 'ok', function () { return post('/api/a/merchants/' + m.id + '/status', { status: st }); }),
            m.sub_until < t + 7 * 864e5 && m.status === 'approved' ? h('a', { class: 'btn sm', href: waLink(m.phone, reminderText(m)), target: '_blank', rel: 'noopener', text: 'Relancer' }) : null)));
      });
      if (!shown) list.appendChild(h('p', { class: 'empty', text: 'Aucune boutique pour ce choix.' }));
    }
    paintChips(); get('/api/a/merchants').then(function (r) { all = r.merchants; paint(); }).catch(function (e) { list.appendChild(errBox(e.message)); });
  }
  function legalView() {
    var sp = S.config.support_phone || '22673722066';
    function ul(items) { return h('ul', {}, items.map(function (t) { return h('li', { text: t }); })); }
    shell(h('div', { class: 'legal' }, h('h1', { text: 'Conditions d\'utilisation et confidentialité' }), h('p', { class: 'lead', text: 'MX-Market by MASOVEX met en relation des commerçants, des livreurs et des clients. En l\'utilisant, vous acceptez ces conditions.' }),
      h('h2', { text: 'Rôle de la plateforme' }), ul(['MASOVEX n\'est ni vendeur, ni acheteur, ni transporteur : la vente se conclut entre le client et le commerçant, la course entre le client et le livreur.', 'Le client paie directement le commerçant (espèces ou Mobile Money sur un compte de la boutique). MASOVEX ne reçoit ni ne détient l\'argent des ventes et ne peut pas annuler ni rembourser un transfert Mobile Money.', 'Pour être livré, le client contacte un livreur de la liste et convient du prix de la course avec lui.']),
      h('h2', { text: 'Clients' }), ul(['L\'usage est gratuit. Donnez un numéro joignable et une adresse précise.', 'Une commande devient ferme quand le commerçant l\'accepte. Vérifiez le numéro avant d\'envoyer de l\'argent.', 'Pour un retour ou un remboursement, contactez d\'abord la boutique.', 'Les fausses commandes et les abus peuvent entraîner la suspension du compte.']),
      h('h2', { text: 'Commerçants' }), ul(['1 mois d\'essai gratuit, puis abonnement trimestriel ou annuel payé par Mobile Money, confirmé par MASOVEX. Aucune commission sur les ventes. Un abonnement entamé n\'est pas remboursé, sauf erreur de MASOVEX.', 'Nouvelle boutique : 7 jours « À la une » offerts. Ensuite la mise en avant est une option payante (7 ou 30 jours) qui ne garantit ni visites ni ventes.', 'Vendre uniquement des produits licites, authentiques et non périmés ; les médicaments exigent une autorisation d\'exercer. Sont interdits : armes, drogues, produits volés ou contrefaits, contenus pour adultes.', 'Afficher des prix et des stocks exacts, honorer les commandes acceptées, ne confirmer « Paiement reçu » qu\'après réception de l\'argent.', 'Une boutique qui trompe ses clients peut être suspendue, sans remboursement.']),
      h('h2', { text: 'Livreurs' }), ul(['1 mois d\'essai gratuit, puis abonnement mensuel, trimestriel ou annuel. Sans abonnement valide, le livreur n\'apparaît plus dans la liste.', 'Le livreur est indépendant : il est seul responsable de son véhicule, de son permis, de son assurance et des dommages pendant la course. Le prix est négocié avec le client, sans commission.']),
      h('h2', { text: 'Responsabilité' }), ul(['MASOVEX fournit un outil de mise en relation : elle n\'est pas responsable de la qualité des produits, des livraisons, du comportement des utilisateurs ni d\'un paiement Mobile Money mal adressé.', 'Le service peut être interrompu (maintenance, réseau). Les conditions et les tarifs peuvent évoluer ; les nouveaux tarifs ne s\'appliquent qu\'aux abonnements pris ensuite.', 'Droit applicable : droit burkinabè. Nous cherchons d\'abord une solution amiable.']),
      h('h2', { text: 'Vos données' }), ul(['Nous conservons votre nom, votre numéro de téléphone, vos adresses de livraison et l\'historique de vos commandes, uniquement pour faire fonctionner le service.', 'Votre numéro est vu par la boutique chez qui vous commandez et, si vous demandez une livraison, par les livreurs que vous contactez. Nous ne vendons jamais vos données.', 'Votre code secret est stocké sous forme chiffrée : personne, pas même MASOVEX, ne peut le lire.', 'L\'application utilise un cookie de connexion et mémorise sur votre appareil votre panier et votre zone. Aucun traceur publicitaire.', 'Vous pouvez demander à consulter, corriger ou supprimer vos données en nous contactant.']),
      h('h2', { text: 'Contact' }), h('p', {}, 'MASOVEX · ', h('a', { href: waLink(sp), target: '_blank', rel: 'noopener', text: 'WhatsApp ' + phoneShow(sp) }), ' · masovex6@gmail.com')), '');
  }
  function forgotView() {
    var sp = S.config.support_phone || '22673722066', ph = h('input', { type: 'tel', inputmode: 'numeric', maxlength: 20, placeholder: '70 00 00 00' }), err = h('div'), done = h('div'), btn = h('button', { class: 'btn red block lg', type: 'submit', text: 'Envoyer la demande' });
    var form = h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; busy(btn, function () { return post('/api/forgot', { phone: ph.value }); }).then(function () { form.hidden = true; done.appendChild(h('div', { class: 'card' }, h('h2', { style: 'margin-top:0', text: 'Demande envoyée' }), h('p', { text: 'Si ce numéro a un compte, l\'équipe MASOVEX vous enverra un code temporaire par WhatsApp ou par appel. Pour aller plus vite, écrivez-nous :' }), h('a', { class: 'btn red', target: '_blank', rel: 'noopener', href: waLink(sp, 'Bonjour, j\'ai oublié mon code secret MX-Market. Mon numéro : ' + ph.value), text: 'Écrire sur WhatsApp' }))); }).catch(function (e) { err.className = 'err'; showErr(err, e); }); } }, field('Votre numéro de téléphone', ph, 'fg-phone'), err, btn);
    shell(h('div', {}, h('h1', { text: 'Code secret oublié' }), h('p', { class: 'lead', text: 'Pour votre sécurité, un code temporaire vous est transmis par MASOVEX après vérification.' }), form, done, h('p', { class: 'auth-alt' }, h('a', { href: '#/connexion', text: '← Retour à la connexion' }))), '');
  }
  function consentNote() { return h('p', { class: 'small muted consent' }, 'En continuant, vous acceptez les ', h('a', { href: '#/regles', text: 'conditions d\'utilisation et de confidentialité' }), '.'); }
  function resetBtn(uid, name, phone) { return act('Code oublié', 'line', function () { return post('/api/a/users/' + uid + '/reset-password', {}).then(function (r) { alert('Nouveau code temporaire pour ' + name + ' : ' + r.code + '\nTransmettez-le à ' + phoneShow(r.phone) + ' ; conseillez-lui de le changer après connexion (Mon compte).'); }); }); }
  function adminCouriers() {
    var box = h('div', {}, h('h1', { text: 'Livreurs' }), S.zones.length ? staffForm('courier', 'Véhicule', '/api/a/couriers') : h('p', { class: 'err', text: 'Créez d\'abord une zone.' })), list = h('div', { class: 'grid g2', style: 'margin-top:14px' }); box.appendChild(list); shell(box, '#/admin/livreurs');
    get('/api/a/couriers').then(function (r) {
      r.couriers.forEach(function (c) {
        list.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sb' }, h('b', { text: c.name }), badge(c.active ? (c.available ? 'approved' : 'pending') : 'suspended', c.active ? (c.available ? 'Visible' : 'Masqué') : 'Désactivé')), h('p', { class: 'small muted', style: 'margin:4px 0', text: phoneShow(c.phone) + (c.vehicle ? ' · ' + c.vehicle : '') }), h('p', { class: 'small', style: 'margin:0 0 6px' }, c.sub_until > Date.now() ? 'Abonnement (' + (PLAN_NAMES[c.plan] || c.plan) + ') jusqu\'au ' + dateShort(c.sub_until) : h('b', { class: 'err', text: 'Abonnement expiré le ' + dateShort(c.sub_until) })),
          act(c.active ? 'Désactiver' : 'Réactiver', c.active ? 'bad' : 'ok', function () { return post('/api/a/users/' + c.id + '/active', { active: !c.active }); }), act('Offrir 1 mois', 'line', function () { return post('/api/a/couriers/' + c.id + '/grant', { months: 1 }); }), resetBtn(c.id, c.name, c.phone), c.sub_until < Date.now() + 7 * 864e5 ? h('a', { class: 'btn sm', href: waLink(c.phone, 'Bonjour ' + c.name + ', votre abonnement livreur MX-Market ' + (c.sub_until > Date.now() ? 'se termine le ' : 'a expiré le ') + dateShort(c.sub_until) + '. Renouvelez-le depuis « Abonnement » pour rester visible des clients. — MASOVEX'), target: '_blank', rel: 'noopener', text: 'Relancer' }) : null));
      });
    });
  }
  function adminZones() {
    var name = h('input', { type: 'text', maxlength: 60 }), err = h('div'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Ajouter la zone' });
    var box = h('div', {}, h('h1', { text: 'Zones' }), h('p', { class: 'lead', text: 'Une zone regroupe les boutiques et les livreurs d\'une même ville ou d\'un même secteur.' }), h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; err.className = ''; busy(btn, function () { return post('/api/a/zones', { name: name.value }); }).then(function () { return loadZones(); }).then(route).catch(function (e) { err.className = 'err'; showErr(err, e); }); } },
      field('Nom (ville, quartier)', name, 'z-name'), err, btn));
    var list = h('div', { class: 'grid g2', style: 'margin-top:14px' }); box.appendChild(list); shell(box, '#/admin/zones');
    get('/api/a/zones').then(function (r) {
      r.zones.forEach(function (z) {
        var tg = h('button', { class: 'btn sm line', text: z.active ? 'Fermer la zone' : 'Rouvrir' });
        tg.onclick = function () { busy(tg, function () { return patch('/api/a/zones/' + z.id, { active: !z.active }); }).then(loadZones).then(route); };
        list.appendChild(h('div', { class: 'card row sb' }, h('b', { text: z.name }), h('div', { class: 'row' }, badge(z.active ? 'approved' : 'suspended', z.active ? 'Ouverte' : 'Fermée'), tg)));
      });
    });
  }
  function adminCategories() {
    var box = h('div', {}, h('h1', { text: 'Catégories' }), h('p', { class: 'lead', text: 'Catégories des boutiques et des produits. Une catégorie « autorisation exigée » est réservée aux commerces autorisés (ex. pharmacie).' }));
    var kind = h('select', { id: 'c-kind' }, h('option', { value: 'shop', text: 'Boutiques' }), h('option', { value: 'product', text: 'Produits' })), name = h('input', { type: 'text', maxlength: 80 }), rs = h('input', { type: 'checkbox' }), err = h('div'), btn = h('button', { class: 'btn red', type: 'submit', text: 'Ajouter' });
    box.appendChild(h('form', { class: 'card', onsubmit: function (ev) { ev.preventDefault(); err.textContent = ''; busy(btn, function () { return post('/api/a/categories', { kind: kind.value, name: name.value, restricted: rs.checked }); }).then(function () { return get('/api/categories').then(function (c) { S.cats = c; }); }).then(route).catch(function (e) { showErr(err, e); }); } },
      h('div', { class: 'grid g2' }, h('div', { class: 'field' }, h('label', { for: 'c-kind', text: 'Type' }), kind), field('Nom', name, 'c-name')), h('label', { class: 'row', style: 'margin-bottom:12px' }, rs, h('span', { class: 'small', text: 'Autorisation d\'exercer exigée' })), err, btn));
    var list = h('div', { class: 'grid g2', style: 'margin-top:14px' }); box.appendChild(list); shell(box, '#/admin/categories');
    get('/api/a/categories').then(function (r) {
      r.categories.forEach(function (c) {
        list.appendChild(h('div', { class: 'card row sb' }, h('div', { class: 'grow' }, h('b', { text: c.name }), h('div', { class: 'small muted', text: (c.kind === 'shop' ? 'Boutiques' : 'Produits') + (c.restricted ? ' · autorisation exigée' : '') })),
          act(c.active ? 'Masquer' : 'Réactiver', c.active ? 'line' : 'ok', function () { return patch('/api/a/categories/' + c.id, { active: !c.active }).then(function () { return get('/api/categories').then(function (x) { S.cats = x; }); }); })));
      });
    });
  }
  function adminSubs() {
    var box = h('div', {}, h('h1', { text: 'Abonnements' })); shell(box, '#/admin/abonnements');
    get('/api/a/subscriptions').then(function (r) {
      var names = PLAN_NAMES, pend = r.payments.filter(function (p) { return p.status === 'pending'; }), done = r.payments.filter(function (p) { return p.status !== 'pending'; });
      box.appendChild(h('h2', { text: 'Paiements à confirmer (' + pend.length + ')' }));
      box.appendChild(h('p', { class: 'small muted', text: 'Vérifiez dans votre compte Mobile Money que la référence existe et que le montant est bon, puis confirmez : l\'abonnement du commerçant est prolongé aussitôt.' }));
      var g = h('div', { class: 'grid g2' }); box.appendChild(g);
      if (!pend.length) g.appendChild(h('p', { class: 'empty', text: 'Aucun paiement en attente.' }));
      pend.forEach(function (p) { g.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sb' }, h('b', { text: p.merchant }), h('span', { class: 'price', text: money(p.amount) })), h('p', { class: 'small muted', style: 'margin:4px 0', text: (names[p.plan_code] || p.plan_code) + ' · ' + p.months + ' mois · réf. ' + p.reference + ' · ' + when(p.created_at) }),
        h('div', { class: 'row' }, act('Confirmer', 'ok', function () { return post('/api/a/subscriptions/' + p.id + '/confirm'); }), act('Refuser', 'bad', function () { return post('/api/a/subscriptions/' + p.id + '/reject', { reason: 'Paiement non retrouvé' }); }), contactLinks(p.phone)))); });
      var cpend = r.courier_payments.filter(function (p) { return p.status === 'pending'; });
      box.appendChild(h('h2', { text: 'Paiements des livreurs à confirmer (' + cpend.length + ')' }));
      var cg = h('div', { class: 'grid g2' }); box.appendChild(cg);
      if (!cpend.length) cg.appendChild(h('p', { class: 'empty', text: 'Aucun paiement de livreur en attente.' }));
      cpend.forEach(function (p) { cg.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sb' }, h('b', { text: p.courier }), h('span', { class: 'price', text: money(p.amount) })), h('p', { class: 'small muted', style: 'margin:4px 0', text: (names[p.plan_code] || p.plan_code) + ' · ' + p.months + ' mois · réf. ' + p.reference + ' · ' + when(p.created_at) }),
        h('div', { class: 'row' }, act('Confirmer', 'ok', function () { return post('/api/a/courier-subs/' + p.id + '/confirm'); }), act('Refuser', 'bad', function () { return post('/api/a/courier-subs/' + p.id + '/reject', { reason: 'Paiement non retrouvé' }); }), contactLinks(p.phone)))); });
      var ppend = r.promo_payments.filter(function (p) { return p.status === 'pending'; });
      box.appendChild(h('h2', { text: 'Mises en avant à confirmer (' + ppend.length + ')' }));
      var pgp = h('div', { class: 'grid g2' }); box.appendChild(pgp);
      if (!ppend.length) pgp.appendChild(h('p', { class: 'empty', text: 'Aucune demande de mise en avant en attente.' }));
      ppend.forEach(function (p) { pgp.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sb' }, h('b', { text: p.merchant }), h('span', { class: 'price', text: money(p.amount) })), h('p', { class: 'small muted', style: 'margin:4px 0', text: p.days + ' jours à la une · réf. ' + p.reference + ' · ' + when(p.created_at) }),
        h('div', { class: 'row' }, act('Confirmer', 'ok', function () { return post('/api/a/promo-payments/' + p.id + '/confirm'); }), act('Refuser', 'bad', function () { return post('/api/a/promo-payments/' + p.id + '/reject', { reason: 'Paiement non retrouvé' }); }), contactLinks(p.phone)))); });
      box.appendChild(h('h2', { text: 'Tarifs des formules' }));
      box.appendChild(h('p', { class: 'small muted', text: 'Ces montants sont modifiables à tout moment. L\'essai gratuit est accordé automatiquement à l\'inscription.' }));
      var pg = h('div', { class: 'grid g2' }); box.appendChild(pg);
      r.plans.forEach(function (pl) {
        var price = h('input', { type: 'number', min: 0, value: pl.price, inputmode: 'numeric', 'aria-label': 'Prix' }), sv = h('button', { class: 'btn sm', text: 'Enregistrer' }); sv.onclick = function () { busy(sv, function () { return patch('/api/a/plans/' + pl.code, { price: Number(price.value) }); }).then(function () { sv.textContent = 'Enregistré ✔'; }).catch(function (e) { alert(e.message); }); };
        pg.appendChild(h('div', { class: 'card' }, h('b', { text: (pl.kind === 'courier' ? 'Livreur · ' : pl.kind === 'promo' ? 'À la une · ' : 'Boutique · ') + pl.name + ' · ' + (pl.days ? pl.days + ' jours' : pl.months + ' mois') }), pl.price === 0 && /trial$/.test(pl.code) ? h('p', { class: 'small muted', text: 'Gratuit : accordé à chaque nouvelle inscription.' }) : h('div', { class: 'field', style: 'margin-top:8px' }, h('label', { text: 'Prix (FCFA)' }), price), /trial$/.test(pl.code) ? null : sv));
      });
      box.appendChild(h('h2', { text: 'Historique' }));
      if (!done.length) box.appendChild(h('p', { class: 'empty', text: 'Rien pour l\'instant.' }));
      var st = { confirmed: ['approved', 'Confirmé'], rejected: ['cancelled', 'Refusé'] };
      r.courier_payments.filter(function (p) { return p.status !== 'pending'; }).forEach(function (p) { p.merchant = p.courier + ' (livreur)'; done.push(p); });
      done.forEach(function (p) { box.appendChild(h('div', { class: 'card row sb' }, h('div', { class: 'grow' }, h('b', { text: p.merchant + ' · ' + (names[p.plan_code] || p.plan_code) + ' · ' + money(p.amount) }), h('div', { class: 'small muted', text: when(p.created_at) + ' · réf. ' + p.reference })), badge(st[p.status][0], st[p.status][1]))); });
    }).catch(function (e) { box.appendChild(errBox(e.message)); });
  }
  function adminAudit() {
    var box = h('div', {}, h('h1', { text: 'Journal des actions' })), wrap = h('div', { class: 'card scroll' }); box.appendChild(wrap); shell(box, '#/admin/journal');
    get('/api/a/audit').then(function (r) {
      var t = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Date', 'Qui', 'Action', 'Détail'].map(function (x) { return h('th', { text: x }); }))), h('tbody', {}, r.audit.map(function (a) { return h('tr', {}, h('td', { text: when(a.at) }), h('td', { text: a.actor || '' }), h('td', { text: a.action }), h('td', { text: a.detail })); })));
      wrap.appendChild(r.audit.length ? t : h('p', { class: 'empty', text: 'Rien pour l\'instant.' }));
    });
  }

  /* ---------- routage ---------- */
  var POLL = { '#/commandes': 1, '#/gerant': 1, '#/gerant/tableau': 1, '#/admin/commandes': 1 };
  function route() {
    clearInterval(timer);
    var hash = location.hash || '#/', parts = hash.split('/'), role = S.me ? S.me.role : null;
    var need = function (r) { if (!S.me) { go('#/connexion'); return false; } if (role !== r) { go(home()); return false; } return true; };
    document.title = 'MX-Market by MASOVEX';
    function home() { return role === 'merchant' ? '#/gerant/tableau' : role === 'courier' ? '#/livreur' : role === 'admin' ? '#/admin' : '#/'; }
    if (hash === '#/' || hash === '#') { if (role && role !== 'client') return go(home()); return homeView(); }
    if (hash === '#/regles') return legalView();
    if (hash === '#/oubli') return forgotView();
    if (hash === '#/commercant') return merchantSignup();
    var rm = /^#\/commercant\/([A-Za-z0-9]{4,12})$/.exec(hash); if (rm) return merchantSignup(rm[1].toUpperCase());
    if (hash === '#/connexion') return authView('login');
    if (hash === '#/inscription') return authView('register');
    if (parts[1] === 'boutique' && parts[2]) return merchantView(Number(parts[2]));
    if (hash === '#/compte') { if (!S.me) return go('#/connexion'); return accountView(); }
    if (hash === '#/panier') return cartView();
    if (hash === '#/valider') return checkoutView();
    if (hash === '#/commandes') { if (!need('client')) return; clientOrders(); }
    else if (hash === '#/gerant') { if (!need('merchant')) return; merchantOrders(); }
    else if (hash === '#/gerant/tableau') { if (!need('merchant')) return; merchantDashboard(); }
    else if (hash === '#/gerant/produits') { if (!need('merchant')) return; merchantProducts(); }
    else if (hash === '#/gerant/promotion') { if (!need('merchant')) return; merchantPromo(); }
    else if (hash === '#/gerant/abonnement') { if (!need('merchant')) return; merchantSubscription(); }
    else if (hash === '#/gerant/partage') { if (!need('merchant')) return; merchantShare(); }
    else if (hash === '#/gerant/affiche') { if (!need('merchant')) return; merchantPoster(); }
    else if (hash === '#/admin/donnees') { if (!need('admin')) return; adminData(); }
    else if (hash === '#/gerant/boutique') { if (!need('merchant')) return; shopProfile(); }
    else if (hash === '#/livreur/abonnement') { if (!need('courier')) return; courierSubscription(); }
    else if (hash === '#/livreur') { if (!need('courier')) return; courierAvailable(); }
    else if (hash === '#/admin') { if (!need('admin')) return; adminDash(); }
    else if (hash === '#/admin/commandes') { if (!need('admin')) return; adminOrders(); }
    else if (hash === '#/admin/marchands') { if (!need('admin')) return; adminMerchants(); }
    else if (hash === '#/admin/livreurs') { if (!need('admin')) return; adminCouriers(); }
    else if (hash === '#/admin/zones') { if (!need('admin')) return; adminZones(); }
    else if (hash === '#/admin/categories') { if (!need('admin')) return; adminCategories(); }
    else if (hash === '#/admin/abonnements') { if (!need('admin')) return; adminSubs(); }
    else if (hash === '#/admin/annonces') { if (!need('admin')) return; adminAnnouncements(); }
    else if (hash === '#/admin/journal') { if (!need('admin')) return; adminAudit(); }
    else return go('#/');
    if (POLL[hash]) timer = setInterval(function () { var a = document.activeElement; if (document.hidden || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return; route(); }, 15000);
  }
  function loadZones() { return get('/api/zones').then(function (r) { S.zones = r.zones; if (S.zoneId && !S.zones.some(function (z) { return z.id === S.zoneId; })) S.zoneId = null; }); }
  function boot() {
    return get('/api/me').then(function (r) { S.me = r.user; return Promise.all([loadZones(), get('/api/categories').then(function (c) { S.cats = c; }), get('/api/config').then(function (c) { S.config = c; }), get('/api/announcements').then(function (a) { S.ann = a.announcements; }).catch(function () { S.ann = []; })]); });
  }
  window.addEventListener('hashchange', route);
  boot().then(route).catch(function (e) { app.textContent = ''; app.appendChild(h('p', { class: 'boot', text: 'Impossible de joindre le serveur. ' + e.message })); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(function () {});
})();
