'use strict';
/* Sauvegarde manuelle de la base (même format que la sauvegarde automatique du serveur : une par jour, la plus récente du jour remplace la précédente).
   Usage : node scripts/backup.js        Variables : DB_PATH, BACKUP_DIR (défaut ./backups), KEEP_DAYS (défaut 14) */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { runBackup } = require('../backup');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'marche.db');
if (!fs.existsSync(DB_PATH)) { console.error('Base introuvable : ' + DB_PATH); process.exit(1); }
const db = new DatabaseSync(DB_PATH); db.exec('PRAGMA busy_timeout = 10000');
try { const r = runBackup(db, process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'), Number(process.env.KEEP_DAYS) || 14); console.log('Sauvegarde OK : ' + r.file + ' (' + r.kb + ' Ko)' + (r.removed ? ', ' + r.removed + ' ancienne(s) supprimée(s)' : '')); }
catch (e) { console.error(e.message); process.exit(2); } finally { db.close(); }
