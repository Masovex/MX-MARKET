'use strict';
/* Sauvegarde quotidienne : UNE seule sauvegarde par jour (marche-AAAA-MM-JJ.db), faite en fin de journée (23 h 55 par défaut,
   heure du Burkina = UTC), remplacée si on la relance le même jour, avec les KEEP_DAYS derniers jours conservés.
   Copie cohérente à chaud (VACUUM INTO) + contrôle d'intégrité avant de remplacer quoi que ce soit. */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dayStamp = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const fileFor = (dir, t) => path.join(dir, 'marche-' + dayStamp(t) + '.db');

function runBackup(db, dir, keepDays) {
  fs.mkdirSync(dir, { recursive: true });
  const out = fileFor(dir), tmp = out + '.tmp';
  try { fs.unlinkSync(tmp); } catch (e) {}
  db.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");
  const chk = new DatabaseSync(tmp); const r = chk.prepare('PRAGMA integrity_check').get(); chk.close();
  if (!r || Object.values(r)[0] !== 'ok') { try { fs.unlinkSync(tmp); } catch (e) {} throw new Error('sauvegarde corrompue, ancienne copie conservée'); }
  fs.renameSync(tmp, out);                                  // remplace la sauvegarde du jour seulement si la nouvelle est saine
  let removed = 0; const limit = Date.now() - (keepDays || 14) * 86400e3;
  for (const f of fs.readdirSync(dir)) {
    if (!/^marche-.*\.db$/.test(f)) continue; const p = path.join(dir, f), m = f.match(/^marche-(\d{4}-\d{2}-\d{2})\.db$/);
    const when = m ? Date.parse(m[1] + 'T23:59:59Z') : fs.statSync(p).mtimeMs;
    if (when < limit) { fs.unlinkSync(p); removed++; }
  }
  return { file: out, kb: Math.round(fs.statSync(out).size / 1024), removed };
}

/* Planifie la sauvegarde chaque jour à HH:MM UTC (BACKUP_AT, défaut 23:55). Au démarrage, une sauvegarde est faite
   si aucune n'existe pour aujourd'hui ou hier (serveur éteint à l'heure prévue). BACKUP=off désactive. */
function schedule(db, log = console) {
  if (String(process.env.BACKUP || '').toLowerCase() === 'off') { log.warn('[sauvegarde] désactivée (BACKUP=off)'); return; }
  const dir = process.env.BACKUP_DIR || path.join(__dirname, 'backups'), keep = Number(process.env.KEEP_DAYS) || 14;
  const m = /^(\d{1,2}):(\d{2})$/.exec(process.env.BACKUP_AT || '23:55'), hh = m ? Math.min(23, +m[1]) : 23, mm = m ? Math.min(59, +m[2]) : 55;
  const drive = require('./drive');
  const go = why => { try { const r = runBackup(db, dir, keep); log.log('[sauvegarde] ' + why + ' : ' + r.file + ' (' + r.kb + ' Ko)' + (r.removed ? ', ' + r.removed + ' ancienne(s) supprimée(s)' : '')); drive.syncFile(r.file, dir, log); } catch (e) { log.error('[sauvegarde] ÉCHEC : ' + e.message); } };
  const next = () => { const n = new Date(); const t = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), hh, mm); return (t > Date.now() ? t : t + 86400e3) - Date.now(); };
  const arm = () => { const tm = setTimeout(() => { go('fin de journée'); arm(); }, next()); tm.unref(); };
  const recent = fs.existsSync(dir) && [fileFor(dir), fileFor(dir, Date.now() - 86400e3)].some(f => fs.existsSync(f));
  if (!recent) go('au démarrage');
  else if (drive.enabled()) {            // copie Google Drive en retard (échec précédent ou serveur éteint) : on renvoie la dernière sauvegarde
    const st = drive.lastStatus(dir), f = fileFor(dir) && listBackups(dir)[0];
    if (f && (!st || !st.ok || Date.now() - st.at > 26 * 3600e3)) drive.syncFile(path.join(dir, f.name), dir, log);
  }
  arm(); log.log('[sauvegarde] une par jour à ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ' (UTC), ' + keep + ' jours conservés dans ' + dir);
}
function lastBackup(dir) {
  try { const f = fs.readdirSync(dir).filter(x => /^marche-\d{4}-\d{2}-\d{2}\.db$/.test(x)).sort().pop(); return f ? f.slice(7, 17) : null; } catch (e) { return null; }
}
const backupDir = () => process.env.BACKUP_DIR || path.join(__dirname, 'backups');

/* Liste des sauvegardes (la plus récente d'abord). */
function listBackups(dir) {
  try {
    return fs.readdirSync(dir).filter(f => /^marche-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse()
      .map(f => { const st = fs.statSync(path.join(dir, f)); return { name: f, date: f.slice(7, 17), size: st.size, saved_at: Math.round(st.mtimeMs) }; });
  } catch (e) { return []; }
}
const validName = n => /^marche-\d{4}-\d{2}-\d{2}\.db$/.test(String(n));

/* Restauration en deux temps : (1) on contrôle la sauvegarde, on garde une copie de la base actuelle et on prépare le remplacement ;
   (2) au redémarrage de l'application, applyPendingRestore remplace le fichier avant que la base soit ouverte. */
function stageRestore(db, dbPath, dir, name) {
  if (!validName(name)) throw new Error('Nom de sauvegarde invalide');
  const src = path.join(dir, name); if (!fs.existsSync(src)) throw new Error('Sauvegarde introuvable');
  const chk = new DatabaseSync(src, { readOnly: true });
  try {
    if (Object.values(chk.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('Sauvegarde endommagée');
    const names = chk.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name);
    for (const t of ['users', 'merchants', 'orders', 'products']) if (!names.includes(t)) throw new Error('Ce fichier n\'est pas une sauvegarde MX-Market');
  } finally { chk.close(); }
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15), safe = path.join(dir, 'avant-restauration-' + ts + '.db');
  db.exec("VACUUM INTO '" + safe.replace(/'/g, "''") + "'");
  fs.readdirSync(dir).filter(f => /^avant-restauration-.*\.db$/.test(f)).sort().reverse().slice(3).forEach(f => { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} });
  const base = path.dirname(dbPath);
  fs.copyFileSync(src, path.join(base, 'restore.staged.db'));
  fs.writeFileSync(path.join(base, 'restore.pending'), JSON.stringify({ name, at: Date.now() }));
  return { safety: path.basename(safe) };
}
function applyPendingRestore(dbPath) {
  if (dbPath === ':memory:') return false;
  const base = path.dirname(dbPath), marker = path.join(base, 'restore.pending'), staged = path.join(base, 'restore.staged.db');
  if (!fs.existsSync(marker)) return false;
  try {
    if (fs.existsSync(staged)) {
      for (const sfx of ['-wal', '-shm', '']) { try { fs.unlinkSync(dbPath + sfx); } catch (e) {} }
      fs.renameSync(staged, dbPath); console.log('[restauration] base remplacée par la sauvegarde choisie');
    }
  } finally { try { fs.unlinkSync(marker); } catch (e) {} }
  return true;
}
module.exports = { runBackup, schedule, dayStamp, lastBackup, backupDir, listBackups, validName, stageRestore, applyPendingRestore };
