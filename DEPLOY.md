# Mise en ligne de MX-Market by MASOVEX

## Ce qu'il vous faut
1. Un petit serveur Linux (VPS) avec 1 Go de RAM minimum, Ubuntu 22.04/24.04.
2. Un nom de domaine (ex. `marche.masovex.com`) dont l'enregistrement DNS « A » pointe vers l'adresse IP du serveur.
3. Un compte Mobile Money MASOVEX pour recevoir les abonnements.

## Méthode recommandée : Docker (HTTPS automatique)
```bash
# sur le serveur
curl -fsSL https://get.docker.com | sh
# copier le dossier du projet sur le serveur (scp, ou décompresser mx-market.zip dans /opt/mx-market)
cd /opt/mx-market
cp .env.example .env && nano .env        # DOMAIN, PAY_NUMBER, SUPPORT_PHONE
docker compose up -d --build
docker compose exec app node scripts/create-admin.js 70XXXXXX "Votre Nom" "un-code-secret-long"
```
Ouvrez `https://votre-domaine` : le certificat HTTPS est obtenu automatiquement (ports 80 et 443 ouverts).
La base est dans le volume Docker `data`, sauvegardée automatiquement par l'application : **une seule sauvegarde par jour**, faite en fin de journée (23 h 55), dans le volume `backups` (`marche-AAAA-MM-JJ.db`, 14 jours conservés).

## Sans Docker
Node.js 22.13 ou plus récent requis. Copier le projet dans `/opt/mx-market`, créer `.env`, puis installer `deploy/mx-market.service` (systemd) et `deploy/nginx.conf` + `certbot` pour le HTTPS. Sauvegarde : `crontab -e` → `0 2 * * * cd /opt/mx-market && node --no-warnings scripts/backup.js`.

## Avant d'ouvrir au public (liste de contrôle)
- [ ] Supprimer les données de test : connexion admin → Tableau de bord → « Effacer les données de test ».
- [ ] Définir les prix des abonnements (Admin → Abonnements → Tarifs). Les montants par défaut sont des exemples.
- [ ] Renseigner `PAY_NUMBER` : sinon les commerçants ne savent pas où payer leur abonnement.
- [ ] Créer les zones, les livreurs et vérifier les catégories.
- [ ] Tester avec 2 téléphones : un commerçant, un client (commande, paiement, livraison).
- [ ] Activer la copie des sauvegardes sur Google Drive (voir plus haut) ; sinon, copier une sauvegarde hors du serveur chaque semaine (`docker compose cp app:/backups ./sauvegardes`).
- [ ] Faire surveiller `https://votre-domaine/healthz` (UptimeRobot, gratuit) pour être alerté en cas de panne.
- [ ] Vérifier les obligations locales sur les données personnelles (déclaration auprès de l'autorité compétente) et relire la page « Règles et confidentialité ».

## Mise à jour
```bash
cd /opt/mx-market && (remplacer les fichiers) && docker compose up -d --build
```
Les données ne sont jamais touchées : les nouvelles colonnes sont ajoutées automatiquement au démarrage.

## Sauvegarde sur Google Drive (copie hors du serveur)
Chaque sauvegarde du jour est envoyée automatiquement sur le Google Drive de MASOVEX, dans un dossier « MX-Market sauvegardes » que l'application crée elle-même (elle ne voit rien d'autre dans votre Drive). 30 jours sont conservés. À faire **une seule fois** (15 minutes) :
1. Sur https://console.cloud.google.com, connecté avec le compte Google de MASOVEX : **créer un projet** (ex. « MX-Market »), puis **API et services → Bibliothèque → Google Drive API → Activer**.
2. **Écran de consentement OAuth** : type « Externe », nom « MX-Market », votre e-mail. Ajouter la portée `.../auth/drive.file`. **Important : cliquer sur « Publier l'application »** (état « En production »). Sinon l'autorisation expire au bout de 7 jours. Google affichera « application non vérifiée » : c'est normal pour un usage personnel, cliquer sur « Paramètres avancés → Accéder ».
3. **Identifiants → Créer des identifiants → ID client OAuth → type « Application de bureau »**. Noter l'**ID client** et le **Code secret du client**.
4. Sur un ordinateur avec Node.js : `node scripts/drive-token.js ID_CLIENT SECRET_CLIENT`. Ouvrir l'adresse affichée, accepter, puis copier les 3 lignes `GDRIVE_…` affichées dans le fichier `.env` du serveur.
5. Redémarrer (`docker compose up -d`), puis **Admin → Données → Envoyer sur Drive maintenant** : le dossier apparaît dans le Drive. La carte « Prêt pour le lancement » passe au vert.
En cas d'échec, l'état et la raison s'affichent dans Admin → Données ; une copie manquée est renvoyée automatiquement au redémarrage suivant. Pour restaurer une copie du Drive : la télécharger, la copier dans le dossier des sauvegardes (nom `marche-AAAA-MM-JJ.db`), puis Admin → Données → Restaurer.

## Restaurer une sauvegarde
**Le plus simple : depuis l'administration** (Données → Sauvegardes → Restaurer, puis taper RESTAURER). L'application garde d'abord une copie de la base actuelle (`avant-restauration-….db`, dans le dossier des sauvegardes), puis redémarre toute seule en quelques secondes. Cela suppose qu'un superviseur relance l'application : c'est le cas avec Docker (`restart: unless-stopped`) et systemd (`Restart=always`). Lancée à la main dans un terminal, l'application s'arrête : la relancer, la restauration s'applique au démarrage.

En ligne de commande (si l'application ne démarre plus) :
Les sauvegardes sont dans le volume `backups` (un fichier par jour : `marche-AAAA-MM-JJ.db`). Pour revenir à un jour précis :
```bash
cd /opt/mx-market
docker compose cp app:/backups ./sauvegardes                 # (facultatif) voir les fichiers disponibles : ls sauvegardes/backups
docker compose stop app
# garder d'abord une copie de la base actuelle, au cas où
docker compose cp app:/data/marche.db ./avant-restauration.db
# remplacer la base par la sauvegarde choisie
docker compose cp ./sauvegardes/backups/marche-AAAA-MM-JJ.db app:/data/marche.db
# supprimer les fichiers temporaires de l'ancienne base et rendre le fichier à l'application
docker compose run --rm --no-deps --user root --entrypoint sh app -c "rm -f /data/marche.db-wal /data/marche.db-shm; chown node:node /data/marche.db"
docker compose start app
```
Puis ouvrir le site et vérifier le Tableau de bord. Les commandes faites **après** la date de la sauvegarde sont perdues : prévenir les commerçants si besoin.
**Sans Docker** : arrêter le service, copier la sauvegarde sur `data/marche.db`, supprimer `data/marche.db-wal` et `data/marche.db-shm`, redémarrer.

## Limites connues (à traiter ensuite)
- Les numéros de téléphone ne sont pas vérifiés par SMS (commande rapide sans compte) : prévoir un code SMS/WhatsApp.
- Les rappels d'abonnement sont envoyés d'un clic par l'administrateur (WhatsApp pré-rédigé), pas automatiquement.
- Une seule instance du serveur (SQLite) : largement suffisant pour des milliers de commandes par jour.

## Notifications SMS / WhatsApp (facultatif)
Le bip d'une nouvelle commande ne fonctionne que page ouverte. Pour prévenir le commerçant et le client en dehors de l'application, branchez une passerelle :
1. Choisissez un prestataire SMS ou WhatsApp Business (ou un outil comme n8n / Make qui l'appelle).
2. Créez chez lui une adresse qui reçoit un POST JSON `{"event":"order_placed","to":"22670000000","text":"…","app":"MX-Market"}`.
3. Renseignez `NOTIFY_WEBHOOK_URL` (et `NOTIFY_WEBHOOK_TOKEN` si besoin) dans `.env`, puis `docker compose up -d`.
Événements : `order_placed` (vers la boutique), `order_accepted`, `order_ready`, `order_delivered`, `order_rejected` (vers le client). Sans cette variable, rien n'est envoyé ; le bouton « Prévenir la boutique sur WhatsApp » reste disponible côté client.

