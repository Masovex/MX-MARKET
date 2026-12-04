'use strict';
/* Charge les données de TEST en local (mot de passe commun demo1234), plus un administrateur de test.
   Usage : node scripts/seed-demo.js   (ne jamais utiliser en production) */
const crypto = require('node:crypto');
const { db } = require('../db');
const demo = require('../demo');
if (!demo.isLoaded()) demo.load('demo1234');
if (!db.prepare('SELECT 1 FROM users WHERE phone = ?').get('22600000000')) {
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare("INSERT INTO users(phone, name, role, pw_hash, pw_salt, created_at, is_demo) VALUES ('22600000000','Admin test','admin',?,?,?,1)").run(crypto.scryptSync('demo1234', salt, 64).toString('hex'), salt, Date.now());
}
console.log('Données de test chargées.\nAdmin 00000000 · Boutique A 00000001 · Boutique B 00000002 · Livreurs 00000010 et 00000011 · Client 00000020 (code secret demo1234)');
