'use strict';
/* Usage : node scripts/create-admin.js 70000000 "Nom Prénom" "code-secret" */
const crypto = require('node:crypto');
const { db } = require('../db');
const [phoneArg, name, pw] = process.argv.slice(2);
if (!phoneArg || !name || !pw) { console.error('Usage : node scripts/create-admin.js <téléphone> "<nom>" "<code secret (6+ caractères)>"'); process.exit(1); }
const d = phoneArg.replace(/\D/g, ''); const phone = d.length === 8 ? '226' + d : d;
if (!/^226\d{8}$/.test(phone) || pw.length < 6) { console.error('Numéro (8 chiffres) ou code secret (6+ caractères) invalide'); process.exit(1); }
const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
const ex = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
if (ex) db.prepare("UPDATE users SET role = 'admin', name = ?, pw_hash = ?, pw_salt = ?, active = 1, failed = 0, locked_until = 0 WHERE id = ?").run(name, hash, salt, ex.id);
else db.prepare("INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at) VALUES (?,?, 'admin', ?,?,?)").run(phone, name, hash, salt, Date.now());
console.log('Administrateur prêt :', phone);
