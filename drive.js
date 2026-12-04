'use strict';
/* Copie des sauvegardes sur Google Drive (hors du serveur). Aucune dépendance : API REST de Drive via fetch.
   Authentification OAuth2 avec un « refresh token » du compte Google de MASOVEX (voir scripts/drive-token.js et DEPLOY.md).
   Portée « drive.file » : l'application ne voit que le dossier et les fichiers qu'elle a elle-même créés. */
const fs = require('node:fs');
const path = require('node:path');

const cfg = () => ({
  id: process.env.GDRIVE_CLIENT_ID || '', secret: process.env.GDRIVE_CLIENT_SECRET || '', refresh: process.env.GDRIVE_REFRESH_TOKEN || '',
  folder: process.env.GDRIVE_FOLDER || 'MX-Market sauvegardes', keep: Number(process.env.GDRIVE_KEEP_DAYS) || 30,
  tokenUrl: process.env.GDRIVE_TOKEN_URL || 'https://oauth2.googleapis.com/token', api: (process.env.GDRIVE_API_BASE || 'https://www.googleapis.com').replace(/\/$/, '')
});
const enabled = () => { const c = cfg(); return !!(c.id && c.secret && c.refresh); };
const q = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function accessToken(c) {
  const r = await fetch(c.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, refresh_token: c.refresh, grant_type: 'refresh_token' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Connexion à Google refusée' + (j.error ? ' (' + j.error + ')' : '') + ' : vérifier GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET et GDRIVE_REFRESH_TOKEN');
  return j.access_token;
}
async function call(c, tok, method, url, opts = {}) {
  const r = await fetch(url.startsWith('http') ? url : c.api + url, { method, signal: AbortSignal.timeout(opts.timeout || 30000), headers: Object.assign({ Authorization: 'Bearer ' + tok }, opts.headers || {}), body: opts.body });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Google Drive : ' + ((j.error && (j.error.message || j.error)) || r.status));
  return j;
}
async function folderId(c, tok) {
  const found = await call(c, tok, 'GET', '/drive/v3/files?fields=files(id)&pageSize=1&q=' + encodeURIComponent("mimeType='application/vnd.google-apps.folder' and trashed=false and name='" + q(c.folder) + "'"));
  if (found.files && found.files.length) return found.files[0].id;
  const made = await call(c, tok, 'POST', '/drive/v3/files?fields=id', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: c.folder, mimeType: 'application/vnd.google-apps.folder' }) });
  return made.id;
}

/* Envoie le fichier (remplace celui du même jour s'il existe) puis supprime les copies de plus de GDRIVE_KEEP_DAYS jours. */
async function upload(file) {
  const c = cfg(); if (!enabled()) throw new Error('Google Drive non configuré');
  const name = path.basename(file), data = fs.readFileSync(file), tok = await accessToken(c), fid = await folderId(c, tok);
  const same = await call(c, tok, 'GET', '/drive/v3/files?fields=files(id)&q=' + encodeURIComponent("'" + fid + "' in parents and trashed=false and name='" + q(name) + "'"));
  let id;
  if (same.files && same.files.length) {
    id = same.files[0].id;
    await call(c, tok, 'PATCH', '/upload/drive/v3/files/' + id + '?uploadType=media&fields=id', { headers: { 'Content-Type': 'application/octet-stream' }, body: data, timeout: 120000 });
  } else {
    const b = 'mx' + Date.now().toString(36), head = Buffer.from('--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name, parents: [fid] }) + '\r\n--' + b + '\r\nContent-Type: application/octet-stream\r\n\r\n');
    const body = Buffer.concat([head, data, Buffer.from('\r\n--' + b + '--')]);
    id = (await call(c, tok, 'POST', '/upload/drive/v3/files?uploadType=multipart&fields=id', { headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body, timeout: 120000 })).id;
  }
  let removed = 0; const limit = Date.now() - c.keep * 86400e3;
  const all = await call(c, tok, 'GET', '/drive/v3/files?fields=files(id,name)&pageSize=1000&q=' + encodeURIComponent("'" + fid + "' in parents and trashed=false"));
  for (const f of all.files || []) {
    const m = /^marche-(\d{4}-\d{2}-\d{2})\.db$/.exec(f.name || ''); if (!m || Date.parse(m[1] + 'T23:59:59Z') >= limit) continue;
    await call(c, tok, 'DELETE', '/drive/v3/files/' + f.id); removed++;
  }
  return { id, name, removed };
}

/* Envoi + trace de l'état (lue par l'administration et par le contrôle de lancement). Ne lève jamais d'erreur. */
const statusFile = dir => path.join(dir, 'drive-status.json');
function lastStatus(dir) { try { return JSON.parse(fs.readFileSync(statusFile(dir), 'utf8')); } catch (e) { return null; } }
async function syncFile(file, dir, log = console) {
  if (!enabled()) return null;
  let st;
  try { const r = await upload(file); st = { ok: true, at: Date.now(), name: r.name, removed: r.removed }; log.log('[drive] ' + r.name + ' envoyé sur Google Drive' + (r.removed ? ', ' + r.removed + ' ancienne(s) supprimée(s)' : '')); }
  catch (e) { st = { ok: false, at: Date.now(), error: String(e.message || e).slice(0, 300) }; log.error('[drive] ÉCHEC : ' + st.error); }
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(statusFile(dir), JSON.stringify(st)); } catch (e) {}
  return st;
}
module.exports = { enabled, upload, syncFile, lastStatus };
