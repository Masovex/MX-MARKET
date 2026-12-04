# MX-Market by MASOVEX — v1.2.0

Version de référence : **v1.2.0**, numérotée selon [SemVer 2.0.0](https://semver.org/lang/fr/) (MAJEUR.MINEUR.CORRECTIF). La 1.0.0 est la première version prête pour le lancement officiel ; la 1.1.0 ajoute le partage par QR code, le parrainage, le prix barré, les exports Excel et la restauration depuis l'administration ; la 1.2.0 copie chaque sauvegarde sur Google Drive. Voir `CHANGELOG.md`.

MX-Market (par MASOVEX, comme MX-ERP) : place de marché en ligne pour la région du Djôrô (Burkina Faso).
MASOVEX met en relation les commerçants et les clients ; **la plateforme ne touche à aucun paiement d'achat**. Aucune dépendance npm.

## Contenu v1.2.0 · jalon 2
- **Photos** : logo de la boutique et photo de chaque produit (réduites dans le navigateur avant envoi).
- **Numéros multiples** : plusieurs comptes Mobile Money et numéros (WhatsApp…) pour boutiques et livreurs.
- **Recherche globale** : toutes les boutiques et tous les produits, recherche instantanée sans accents, filtres par zone et catégorie.
- **Tableau de bord boutiquier** : ventes du jour/7 j/30 j, courbe sur 14 jours, produits les plus vendus, stock bas, alertes ; commandes en colonnes avec alerte sonore.
- **Admin** : liste « À relancer » avec message WhatsApp d'abonnement pré-rédigé.
- **Hébergement** : Dockerfile, HTTPS automatique (Caddy), sauvegardes quotidiennes, arrêt propre, `/healthz`. Voir **DEPLOY.md**.

## Modèle
- **Commerçants** : ils s'inscrivent eux-mêmes (« Ouvrir ma boutique »), créent leur boutique et leurs produits. 1 mois d'essai gratuit, puis abonnement **trimestriel** ou **annuel** (tarifs modifiables dans Administration > Abonnements ; les montants par défaut sont à définir par MASOVEX).
- **Abonnement** : le commerçant envoie le montant au numéro Mobile Money de MASOVEX (variable `PAY_NUMBER`), saisit la référence ; l'administration confirme et l'abonnement est prolongé. Abonnement expiré = boutique masquée (le commerçant garde accès à son espace pour renouveler).
- **Clients** : ils commandent et **paient directement le commerçant** (Mobile Money vers son numéro, ou espèces). La boutique confirme « Paiement reçu ».
- **Livraison** : le client choisit « retrait en boutique » ou « livraison ». En livraison, les livreurs de la zone s'affichent avec leurs contacts (Appeler / WhatsApp) ; **le prix de la course se négocie entre eux**. La plateforme ne gère ni frais de livraison ni encaissement.
- **Administration** : crée zones, livreurs, catégories ; confirme les paiements d'abonnement ; marque les boutiques « vérifiées », en suspend, offre des mois ; peut aussi créer une boutique à la place d'un commerçant (avec liste de vérifications, obligatoire pour les catégories réglementées comme la pharmacie).

## Commande rapide (sans compte)
Un client peut commander avec seulement son nom et son téléphone. Un compte « invité » est créé et lié à l'appareil (cookie). Il voit ses commandes et la liste des livreurs, et peut à tout moment « Créer mon compte » (téléphone + code secret) sans perdre son historique.
Garde-fous : un numéro déjà inscrit doit se connecter (409) ; 3 commandes en cours max par numéro ; 8 commandes invitées/heure par adresse IP.
Limite : le numéro n'est pas vérifié (pas de SMS). À prévoir plus tard : code SMS/WhatsApp avant de montrer les contacts des livreurs.

## Démarrer
Prérequis : Node.js 22.5 ou plus récent.

    npm run admin -- 70XXXXXX "Votre nom" "code-secret"   # crée le compte administrateur
    npm start                                              # http://localhost:3000

Puis, connecté en administrateur : créer les **zones** (Gaoua, Dissihn…) et les **livreurs**. Les commerçants s'inscrivent seuls.

**Données de test :** Administration > Tableau de bord > Données de test : 2 zones, 2 boutiques avec produits, 2 livreurs, 1 client, 6 commandes et 1 paiement d'abonnement en attente. Codes secrets aléatoires affichés une seule fois. Invisibles pour le public, supprimables d'un clic.
`npm run seed:demo` charge les mêmes données en local (téléphones 00000000 à 00000020, code `demo1234`) : tests seulement, jamais en production.
`npm test` lance les tests automatiques.

## Mise en ligne
Serveur Node (VPS), pas un hébergement statique. Derrière un proxy HTTPS (Caddy ou nginx). Voir `.env.example` :
`NODE_ENV=production`, `TRUST_PROXY=1`, `PAY_NUMBER` (numéro Mobile Money MASOVEX pour les abonnements), `PAY_LABEL`, `SUPPORT_PHONE`.
Sauvegarder régulièrement `data/marche.db`.

## Sécurité
Mots de passe hachés (scrypt), sessions HttpOnly, protection CSRF, limitation de débit, verrouillage après 5 échecs, prix recalculés côté serveur, stock décrémenté atomiquement, cloisonnement entre rôles, journal des actions.

## Pas encore inclus
SMS/OTP, paiement automatique des abonnements (CinetPay, Ligdicash, PayDunya…), rappels d'expiration par WhatsApp/SMS, notifications sonores, photos de produits, avis clients, récupération de code secret oublié.

## Obligations légales à prévoir
Déclaration/autorisation CIL (loi n°001-2021), conditions générales d'utilisation et de vente d'abonnement, mentions légales, lieu d'hébergement des données. Les contacts des livreurs sont affichés aux utilisateurs connectés : recueillir leur accord.

## Contenu v1.2.0 · jalon 5
- **Avis clients** : note de 1 à 5 + commentaire après livraison (un par commande), moyenne affichée sur les boutiques, suppression possible par l'admin.
- **Notifications** : bouton WhatsApp prérempli côté client ; `NOTIFY_WEBHOOK_URL` pour brancher une passerelle SMS/WhatsApp (voir `DEPLOY.md`).
- **Quantité directe** : le client touche l'image, le nom ou le chiffre d'un produit pour ouvrir une fenêtre où il saisit la quantité (ou touche 1 · 2 · 5 · 10 · Max) avec le total en direct ; la quantité est aussi modifiable à la main dans le panier.
- **Sauvegardes automatiques** : une seule par jour, en fin de journée (23 h 55), fichier `marche-AAAA-MM-JJ.db`, 14 jours conservés (`BACKUP_AT`, `KEEP_DAYS`, `BACKUP=off`).
- **QR code et liens courts** : chaque boutique a un lien `/b/12` (avec aperçu WhatsApp) et un QR code, plus une affiche à imprimer (page « Partager »). Le QR est généré par l'application elle-même (`qr.js`, sans dépendance).
- **Parrainage** : chaque commerçant a un code et un lien `/r/CODE` ; quand son filleul prend son premier abonnement payant (confirmé par l'admin), il gagne 1 mois (12 au maximum).
- **Prix barré** : ancien prix facultatif par produit, affiché barré avec le pourcentage de réduction ; **alerte de stock bas** réglable par produit et liste des produits sans vente en 30 jours dans le tableau du commerçant.
- **Exports CSV** (Admin → Données) : commandes, boutiques, paiements, ouvrables dans Excel.
- **Sauvegardes dans l'administration** : liste, sauvegarde immédiate, téléchargement et **restauration** (confirmation « RESTAURER », copie de sécurité de la base actuelle, redémarrage automatique par Docker/systemd).
- **Copie sur Google Drive** : chaque sauvegarde du jour est envoyée sur le Drive de MASOVEX (dossier créé par l'application, 30 jours conservés), avec état et bouton « Envoyer maintenant » dans Admin → Données. Voir `DEPLOY.md`.
- **Code oublié** : lien sur l'écran de connexion, demandes traitées par l'admin depuis le Tableau.
- **Statistiques de la plateforme** sur le Tableau admin (activité, ventes, revenus, zones actives, notes).

## Contenu v1.2.0 · jalon 4
- **À la une** : boutiques et produits mis en avant (badge doré, tête des résultats, rubrique sur l'accueil, rotation quotidienne). Cadeau de bienvenue de 7 jours à toute nouvelle boutique (déclencheur SQL `welcome_boost`, modifiable dans `db.js`). Ensuite le commerçant prend 7 ou 30 jours (écran Promotion, paiement Mobile Money confirmé par l'admin ; prix de départ 2 000 / 6 000 FCFA, modifiables). Jusqu'à 3 produits à la une par boutique. L'admin peut offrir 7 jours.
- **Messages d'essai** : carte sur le Tableau du commerçant (jours restants, astuce du jour, lien de la boutique à copier).
- **Annonces** : l'admin publie des messages ciblés (tous, commerçants, clients, livreurs), affichés en haut de l'application.

## Contenu v1.2.0 · jalon 3
- **Abonnement des livreurs** : 1 mois d'essai à la création, puis Mensuel / Trimestriel / Annuel (prix de départ 1 000 / 2 500 / 9 000 FCFA, modifiables dans Administration > Abonnements). Paiement Mobile Money avec référence, confirmé par l'administrateur. Un livreur dont l'abonnement est expiré n'apparaît plus dans l'annuaire montré aux clients. Les livreurs existants reçoivent 1 mois d'essai à la mise à jour.
- **Logo MASOVEX** intégré : page de connexion, en-tête, pied de page, icônes de l'application (PWA, écran d'accueil).
- **Code oublié** : l'administrateur peut générer un code temporaire pour une boutique ou un livreur (boutons « Code oublié » dans Boutiques et Livreurs). Les sessions en cours sont fermées et l'action est inscrite au Journal.
- Un guide d'utilisation complet (client, commerçant, livreur, administrateur, FAQ) accompagne cette version.
- **Famille MX** : `brand/make-icons.py` génère les icônes d'un logiciel de la famille (`market`, `erp`, `site`) : marque MX commune + pastille de couleur avec pictogramme (MX-Market = rouge/panier, MX-ERP = bleu marine/engrenage, MX-Site = turquoise/code). Usage : `python3 brand/make-icons.py erp dossier_sortie` (Pillow requis).

## Conditions d'utilisation
La page `#/regles` (lien « Conditions et confidentialité » en bas de chaque écran) contient les conditions d'utilisation et la politique de confidentialité, avec une mention d'acceptation sous les formulaires d'inscription. Le texte complet (projet à faire valider par un juriste) est dans le document « Conditions d'utilisation et confidentialité MX-Market ».
# MX-MARKET
