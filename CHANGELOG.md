# Journal des versions

Numérotation [SemVer 2.0.0](https://semver.org/lang/fr/) : MAJEUR.MINEUR.CORRECTIF
- CORRECTIF : correction sans nouvelle fonction (0.1.1)
- MINEUR : nouvelle fonction compatible (0.2.0)
- MAJEUR : changement incompatible ou lancement officiel (1.0.0)

## 1.2.0
- Copie automatique de chaque sauvegarde sur Google Drive (hors du serveur) : dossier créé par l'application, 30 jours conservés, état et envoi manuel dans Admin → Données, point ajouté à la carte « Prêt pour le lancement ». Script `scripts/drive-token.js` pour obtenir l'autorisation.

## 1.1.0
- QR code + lien court `/b/ID` + affiche imprimable pour chaque boutique ; lien d'invitation `/r/CODE`.
- Parrainage des commerçants (1 mois offert au parrain au premier abonnement payant du filleul, 12 mois maximum).
- Prix barré (promotion) sur les produits ; seuil d'alerte de stock par produit ; produits sans vente en 30 jours.
- Exports CSV (commandes, boutiques, paiements) et page Données et sauvegardes : téléchargement et restauration depuis l'administration.

## 1.0.0 — version de lancement officiel
- Tableau de bord admin : carte « Prêt pour le lancement » (numéro Mobile Money, HTTPS, zones, livreurs, tarifs, données de test, sauvegarde) avec l'action à faire pour chaque point.
- Guide d'utilisation et DEPLOY.md à jour (sauvegarde quotidienne, quantité directe, liste de contrôle).

## 0.1.0 — première version complète
Boutiques, commandes, paiement direct (espèces / Mobile Money), abonnements marchands et livreurs, mises en avant et annonces,
avis clients, notifications par webhook, code oublié, statistiques admin, conditions d'utilisation, sauvegarde quotidienne
automatique, quantité modifiable directement (image, nom ou chiffre du produit).
