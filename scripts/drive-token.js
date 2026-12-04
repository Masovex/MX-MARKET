'use strict';
/* Obtenir le « refresh token » Google Drive (une seule fois, sur un ordinateur avec un navigateur).
   Usage : node scripts/drive-token.js ID_CLIENT SECRET_CLIENT
   (identifiants de type « Application de bureau » créés dans Google Cloud Console, voir DEPLOY.md) */
const http = require('node:http');
const [id, secret] = process.argv.slice(2);
if (!id || !secret) { console.error('Usage : node scripts/drive-token.js ID_CLIENT SECRET_CLIENT'); process.exit(1); }
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1'); const code = u.searchParams.get('code');
  if (!code) { res.writeHead(400); return res.end('Code absent'); }
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: 'http://127.0.0.1:' + server.address().port, grant_type: 'authorization_code' }) });
    const j = await r.json();
    if (!j.refresh_token) throw new Error(j.error_description || j.error || 'Pas de refresh token reçu (retirez l\'accès de l\'application dans votre compte Google puis recommencez)');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h2>C\'est fait ✔</h2><p>Vous pouvez fermer cette page et revenir au terminal.</p>');
    console.log('\nAjoutez ces lignes dans le fichier .env du serveur :\n\nGDRIVE_CLIENT_ID=' + id + '\nGDRIVE_CLIENT_SECRET=' + secret + '\nGDRIVE_REFRESH_TOKEN=' + j.refresh_token + '\n');
  } catch (e) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Erreur : ' + e.message); console.error('Erreur :', e.message); }
  setTimeout(() => process.exit(0), 300);
});
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: id, redirect_uri: 'http://127.0.0.1:' + port, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent' });
  console.log('Ouvrez cette adresse dans votre navigateur, connectez-vous avec le compte Google de MASOVEX et acceptez :\n\n' + url + '\n');
});
