'use strict';
/* Serveur HTTP : API JSON + application web (dossier public/). Aucune dépendance. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handle, serveImage } = require('./api');
const { db } = require('./db');
const qr = require('./qr');

const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

function headers(res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let rel; try { rel = decodeURIComponent(pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';           /* application monopage */
  const file = path.normalize(path.join(PUB, rel));
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Introuvable'); }
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' || file.endsWith('sw.js') || ext === '.js' || ext === '.css' || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=86400' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}
/* Liens courts à partager : /b/12 (boutique, avec aperçu WhatsApp), /b/12/qr.svg (QR code), /r/CODE (invitation de parrainage) */
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function origin(req) {
  const proto = process.env.NODE_ENV === 'production' ? 'https' : (process.env.TRUST_PROXY && req.headers['x-forwarded-proto']) || 'http';
  return proto + '://' + ((process.env.TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host || 'localhost');
}
function sharePage(req, res, to, title, desc) {
  const o = origin(req), url = o + to;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  res.end('<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title>' +
    '<meta property="og:title" content="' + esc(title) + '"><meta property="og:description" content="' + esc(desc) + '"><meta property="og:image" content="' + o + '/logo.jpg"><meta property="og:type" content="website"><meta property="og:url" content="' + esc(url) + '">' +
    '<meta http-equiv="refresh" content="0;url=' + esc(to) + '"></head><body style="font-family:system-ui;padding:24px"><p>Ouverture de MX-Market… <a href="' + esc(to) + '">Cliquez ici si rien ne se passe</a>.</p></body></html>');
}
function shortLinks(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let m = /^\/b\/(\d{1,9})(\/qr\.svg)?$/.exec(pathname);
  if (m) {
    const shop = db.prepare("SELECT m.id, m.name, m.description FROM merchants m WHERE m.id = ? AND m.status = 'approved'").get(Number(m[1]));
    if (!shop) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Boutique introuvable'); return true; }
    if (m[2]) { res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' }); res.end(qr.svg(origin(req) + '/b/' + shop.id)); return true; }
    sharePage(req, res, '/#/boutique/' + shop.id, shop.name + ' sur MX-Market', shop.description || 'Commandez en ligne chez ' + shop.name + ' : paiement direct à la boutique, retrait ou livraison.'); return true;
  }
  m = /^\/r\/([A-Za-z0-9]{4,12})$/.exec(pathname);
  if (m) { sharePage(req, res, '/#/commercant/' + m[1].toUpperCase(), 'Ouvrez votre boutique sur MX-Market', '1 mois d\'essai gratuit, vos clients vous paient directement. Invitation d\'un commerçant MX-Market.'); return true; }
  return false;
}
function create() {
  return http.createServer((req, res) => {
    headers(res);
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') { try { db.prepare('SELECT 1').get(); res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok'); } catch (e) { res.writeHead(503); return res.end('db'); } }
    const im = /^\/img\/(\d{1,9})$/.exec(url.pathname);
    if (im && (req.method === 'GET' || req.method === 'HEAD')) return serveImage(req, res, Number(im[1]));
    if (shortLinks(req, res, url.pathname)) return;
    if (url.pathname.startsWith('/api/')) return handle(req, res, url);
    serveStatic(req, res, url.pathname);
  });
}
if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = create();
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.TRUST_PROXY) console.warn('[avertissement] TRUST_PROXY non défini : derrière un proxy HTTPS, les limites anti-abus verront toutes les requêtes comme une seule adresse.');
    if (!process.env.PAY_NUMBER) console.warn('[avertissement] PAY_NUMBER vide : les commerçants ne verront pas où payer leur abonnement.');
  }
  server.requestTimeout = 30000; server.headersTimeout = 15000; server.keepAliveTimeout = 65000;
  server.listen(port, process.env.HOST || '0.0.0.0', () => console.log('MX-Market by MASOVEX : http://localhost:' + port));
  require('./backup').schedule(db);                                  // une sauvegarde par jour, en fin de journée
  /* arrêt propre (Docker, systemd) : on finit les requêtes en cours puis on referme la base */
  let stopping = false;
  const stop = sig => { if (stopping) return; stopping = true; console.log('[arrêt] ' + sig); server.close(() => { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch (e) {} process.exit(0); }); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
  process.on('unhandledRejection', e => console.error('[promesse]', e));
}
module.exports = { create };
