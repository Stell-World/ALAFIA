# Alafia Santé+ — frontend

Portail patient React/Vite en français. Il utilise les routes REST du backend et les sessions par cookie.

Dans **Mon suivi**, l’import des données historiques se lance explicitement après connexion. Il ne lit que les clés `localStorage` dont le nom évoque mesures, médicaments, grossesse, rendez-vous ou profil santé. Le profil santé n’est importé que si l’ancien objet contient `healthDataConsent: true`. Les valeurs de format inconnu sont signalées comme ignorées; rien n’est supprimé côté navigateur. Vérifier les données côté serveur avant tout effacement manuel. Le schéma du backend est v1; si l’ancienne application emploie d’autres noms de clés/champs, ajouter un adaptateur correspondant avant d’utiliser l’import.

## Développement local

1. Copiez `.env.example` vers `.env` si l’API n’est pas sur `http://localhost:3000`.
2. Installez les dépendances avec `npm ci`.
3. Lancez `npm run dev`.

`VITE_ALAFIA_API_URL` indique l’origine du backend (ex. `http://localhost:3000`), sans suffixe `/api`. Le backend doit autoriser l’origine du frontend dans `FRONTEND_ORIGIN`; les cookies de session nécessitent `credentials` et CORS configuré pour cette origine.

## Déploiement Render

Créer un service **Static Site** avec le dossier `frontend` comme Root Directory, `npm ci` comme Build Command et `npm run build` comme Publish Directory `dist`. Définir `VITE_ALAFIA_API_URL` avec l’URL publique HTTPS du backend avant le build. Ajouter l’URL publique du frontend à `FRONTEND_ORIGIN` côté backend, puis redéployer les deux services.

Le paiement affiché est une simulation sandbox. Les notifications SMS/WhatsApp et les e-mails de vérification ne sont pas envoyés par cette interface locale. Le dépôt de justificatifs exige le stockage privé du backend correctement configuré.

Si frontend et backend utilisent deux domaines distincts, les cookies de session doivent être configurés pour le cross-site (`SESSION_SAME_SITE=none`, cookie `Secure` en production) et le navigateur doit les accepter. Un domaine personnalisé partagé ou un proxy `/api` sous le même domaine est préférable, car certains navigateurs bloquent les cookies tiers.
