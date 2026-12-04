# Backend Alafia / SANTÉ+

## Démarrage local

Dans ce dossier, crée `.env` à partir de `.env.example`, puis renseigne `GEMINI_API_KEY`, `DATABASE_URL` et une `SESSION_SECRET` aléatoire d’au moins 32 caractères. Ne partage pas ce fichier et ne le commite pas.

Installe les dépendances avec `npm install`; `npm run check` vérifie la syntaxe JavaScript sans accéder à la base et `npm run check:openapi` valide le contrat OpenAPI 3.1. Le contrôle ignore uniquement la règle qui interdit les URL `localhost`, utilisée ici volontairement pour le développement local. Démarre ensuite l’API avec `npm run dev`. `GET /health` confirme que le processus est démarré; `GET /api/health` vérifie aussi PostgreSQL et répond `503` si la base est indisponible. Render utilise cette dernière route comme contrôle de disponibilité.

## PostgreSQL et migrations

Crée une base PostgreSQL nommée `alafia` et un utilisateur dédié, puis adapte `DATABASE_URL`. Applique les migrations dans l’ordre avec `npm run migrate` depuis le dossier `backend`.

Le magasin de sessions crée automatiquement sa table `session` au premier accès. `DATABASE_SSL=false` convient à PostgreSQL local et à l’URL privée Render utilisée par ce Blueprint. Si tu utilises une URL publique/externe Render, active TLS avec `DATABASE_SSL=true`; garde les certificats vérifiés.

`npm run migrate` applique les migrations SQL dans l’ordre et enregistre celles déjà appliquées. Cette commande est également utilisée au démarrage du service Render configuré par `render.yaml`.

## Compatibilité du contrat API

Les routes actuelles restent sous `/api/*` pour préserver les intégrations frontend existantes. Les évolutions du contrat seront additives (nouveaux champs facultatifs, routes ou réponses documentées). Toute évolution qui casse une intégration sera publiée sous un nouveau préfixe versionné et les routes existantes seront conservées pendant la période de migration convenue avec l’équipe frontend. Le détail des routes et schémas est dans `openapi.yaml`.

## Authentification disponible

- `POST /api/auth/register` : `{ "role":"PATIENT", "firstName":"Awa", "lastName":"Diallo", "email":"awa@example.com", "phone":"+221700000000", "password":"une-phrase-secrete-longue" }`
- `POST /api/auth/login` : `{ "email":"awa@example.com", "password":"une-phrase-secrete-longue" }`
- `GET /api/auth/me` : profil public du compte connecté.
- `POST /api/auth/logout` : détruit la session et efface le cookie.
- `GET /api/auth/export` : télécharge un export JSON des données du compte connecté, avec les métadonnées des documents privés (les fichiers eux-mêmes restent accessibles par leurs routes de téléchargement). L’export est limité à 10 000 messages et 25 Mo.
- `DELETE /api/auth/account` avec `{ "password":"mot-de-passe-actuel" }` : supprime le compte et les données liées, puis révoque la session. Cette action est irréversible.
- `POST /api/auth/forgot-password` et `POST /api/auth/reset-password` : jeton à usage unique valable 15 minutes; en développement local seulement, le jeton est affiché dans le terminal. Aucun fournisseur de courriel n’est encore configuré pour Render.
- `POST /api/auth/verify-contact` : `{ "channel":"email" }` génère un code local; `{ "channel":"email", "code":"123456" }` le confirme. En production, un fournisseur de courriel/SMS est nécessaire.
- `POST /api/chat` : `{ "messages":[{"role":"user","content":"Bonjour"}], "preferredLanguage":"fr" }` renvoie `{ "reply":"..." }`. L’ancienne route `POST /api/assistant` avec `{ "message":"..." }` reste compatible.
- Pour enregistrer explicitement une conversation, envoyer `saveConversation: true` avec un compte connecté. La réponse inclut alors `conversationId`; les tours suivants peuvent envoyer cet identifiant.
- `GET /api/conversations` : liste jusqu’à 50 conversations du compte connecté.
- `POST /api/conversations` : crée une conversation avec `{ "title":"..." }`.
- `GET /api/conversations/:id` : récupère le titre et les messages, uniquement pour le propriétaire.
- `DELETE /api/conversations/:id` : supprime la conversation et ses messages.
- `GET /api/patients/me/measurements?page=1&limit=50` : liste les mesures du patient connecté.
- `POST /api/patients/me/measurements` : `{ "type":"weight", "value":65.4, "unit":"kg", "measuredAt":"2026-11-14T12:00:00Z", "note":"facultatif" }`.
- `PATCH /api/patients/me/measurements/:id` et `DELETE /api/patients/me/measurements/:id` : modifient ou suppriment uniquement une mesure appartenant au compte connecté.
- `POST /api/patients/me/import` : import v1 explicite/idempotent des mesures, médicaments, grossesse, rendez-vous et profil santé consenti. Requiert `{schemaVersion:1, importId:<UUID>}`; limite à 200 éléments par liste et 100 requêtes/heure. Chaque lot est transactionnel; les lots de l’interface sont petits pour tenir dans la limite JSON. Doublons identiques sont ignorés; un nouvel état de grossesse ou un profil existant n’est jamais écrasé. Le navigateur doit garder la source tant que la réponse n’a pas confirmé le résultat. Aucun document, message, secret, préférence de contact ni consentement SMS/WhatsApp n’est importé.
- `GET/POST /api/patients/me/medications` : lister ou créer un médicament saisi par le patient, avec des horaires facultatifs au format `HH:mm` et une note facultative.
- `PATCH/DELETE /api/patients/me/medications/:id` : modifier ou supprimer un élément appartenant au compte. Les horaires ne déclenchent pas encore de notification.
- `GET /api/patients/me/pregnancy` : retourner le suivi déclaré ou `pregnancy: null`.
- `PUT /api/patients/me/pregnancy` : enregistrer la date de découverte, la date de dernière consultation et les notes déclarées.
- `DELETE /api/patients/me/pregnancy` : supprimer le suivi du compte connecté.
- `GET/PATCH /api/patients/me/health-profile` : profil patient minimal. Les allergies et antécédents demandent un consentement explicite; son retrait efface ces deux listes. L’audit ne conserve pas le contenu médical.
- `GET/POST /api/patients/me/documents`, `GET/DELETE /api/patients/me/documents/:id` : documents privés du patient connecté. Le `POST` multipart utilise `file`, `type` (`MEDICAL_REPORT`, `PRESCRIPTION`, `EXAM_RESULT`, `OTHER`) et `consent=true`. Les fichiers sont contrôlés par signature, limités à 10 Mo et chiffrés; seuls leurs propriétaires peuvent les télécharger.
- `GET /api/patients/me/appointments` : lister les 100 prochains rendez-vous du compte.
- `POST /api/patients/me/appointments` : créer un rendez-vous avec `startsAt` ISO 8601, `timezone` IANA et `reason`; `location` et `reminderChannels` sont facultatifs. Ajouter `createReminder: true` crée aussi, dans la même transaction, un rappel plateforme une heure avant; le rendez-vous doit être à plus d’une heure.
- `PATCH/DELETE /api/patients/me/appointments/:id` : modifier ou supprimer un rendez-vous appartenant au compte. Les canaux de rappel restent des préférences et aucun message n’est envoyé pour le moment.
- `GET/PATCH /api/patients/me/notification-preferences` : choix des canaux et consentements séparés. SMS/WhatsApp exigent un téléphone vérifié et un consentement actif.
- `GET/POST /api/patients/me/reminders` : liste paginée et création de rappels ponctuels liés à une mesure de traitement, un rendez-vous ou une note personnalisée. `PATCH/DELETE /api/patients/me/reminders/:id` modifie ou annule un rappel encore planifié.
- `GET /api/notifications` et `POST /api/notifications/:id/read` : boîte de réception propre au compte, avec messages génériques qui n’affichent pas le contenu de santé.
- `GET/PUT /api/professionals/me/application`, `POST /api/professionals/me/application/submit` et `POST /api/professionals/me/application/documents/{IDENTITY|LICENSE|DIPLOMA}` avec les champs multipart `file` et `consent=true` : candidature professionnelle liée au compte. L’envoi exige e-mail/téléphone vérifiés, consentement enregistré, les informations requises et une pièce d’identité et autorisation professionnelle. Le compte reste PATIENT tant qu’un administrateur n’a pas validé la candidature.
- `POST /api/professionals/registration-requests` : contrat multipart du cahier (`profile` JSON, `consent=true`, `identityDocuments[]`, `diplomas[]`, `licenseDocuments[]` facultatif). Le dossier est soumis en une étape après vérification de l’e-mail et du téléphone.
- `GET/DELETE /api/professionals/me/application/documents/:id` : le professionnel lit ou supprime ses propres pièces; la suppression est autorisée seulement quand son dossier n’est pas en revue.
- Les justificatifs sont limités à PDF/JPEG/PNG de 10 Mo, contrôlés par signature de fichier, chiffrés en AES-256-GCM. Configure `DOCUMENT_ENCRYPTION_KEY` (32 octets en hexadécimal) et `PRIVATE_DOCUMENTS_DIR`. En production, le dépôt reste désactivé jusqu’à la configuration d’un stockage persistant privé et de ClamAV (`CLAMAV_HOST`, `CLAMAV_PORT`). Après vérification du stockage, configure `PRIVATE_DOCUMENTS_PERSISTENT=true`; protège/sauvegarde la clé séparément. En local sans ClamAV, les documents de démonstration sont `NOT_SCANNED` : n’utilise aucune pièce réelle.
- `GET /api/admin/professional-applications`, `POST /api/admin/professional-applications/:id/review` et `GET /api/admin/professional-documents/:id` : consultation des candidatures en attente, décision APPROVED/REJECTED et lecture chiffrée des pièces. Les rôles sont vérifiés dans PostgreSQL à chaque requête.
- Contrat du cahier : `GET/PATCH /api/professionals/me`; `GET /api/professionals/search?specialty=…&city=…&verified=true`; `GET /api/professionals/:id`. Seuls les dossiers APPROVED apparaissent dans l’annuaire et les coordonnées privées sont omises jusqu’à décision sur les règles premium.
- `GET /api/admin/professional-verifications?status=pending_verification&page=1&limit=25` et `POST /api/admin/professional-verifications/:id/{verify|reject|request-information|suspend}` : vérification admin en base, motifs et historique acteur/horodatage.
- Le worker vérifie les échéances toutes les 30 secondes. Le canal plateforme ajoute une notification à la boîte de réception; SMS/WhatsApp apparaissent comme `SIMULATED` et aucun envoi externe n’est effectué.
- `GET /api/subscriptions/me`, `POST /api/subscriptions/checkout`, `GET /api/subscriptions/payments/:id` et `POST /api/subscriptions/cancel` : parcours sandbox à 15 000 XOF, sans débit. La période de 30 jours est provisoire et doit être confirmée avant une intégration réelle.
- `POST /api/webhooks/payments/sandbox` : simulation de webhook signée HMAC SHA-256 avec `PAYMENT_SANDBOX_WEBHOOK_SECRET`, timestamp de cinq minutes maximum et déduplication par identifiant d’événement. Aucun fournisseur réel n’est raccordé.

Les sessions sont conservées côté serveur dans PostgreSQL. Le cookie est `HttpOnly`, limité à huit heures, `Secure` en production et utilise `SESSION_SAME_SITE`; utilise `none` uniquement avec HTTPS et des origines distinctes. Les nouveaux comptes publics ont toujours le rôle `PATIENT`; aucun rôle admin n’est attribué par inscription. Pour provisionner le premier administrateur, connecte-toi à PostgreSQL avec un compte DBA et exécute `UPDATE users SET role = 'ADMIN', updated_at = NOW() WHERE email = 'adresse-admin@example.com' AND role = 'PATIENT';` avec une adresse vérifiée et détenue par l’équipe. Ne rends jamais cette opération accessible au frontend. Les mots de passe sont hachés avec bcrypt. Le frontend doit envoyer les requêtes avec `credentials: 'include'`.

Les erreurs API suivent `{ "error": { "code": "…", "message": "…" } }`. Les logs d’erreur n’incluent ni corps de requête ni contenu de santé. `/health` vérifie le processus; `/api/health` vérifie l’API et sa connexion à PostgreSQL.

L’export et la suppression sont disponibles pour un compte connecté. L’effacement d’un document ou d’un compte ajoute d’abord les clés de fichiers privés à une file PostgreSQL; le serveur nettoie les fichiers chiffrés et réessaie les suppressions échouées après redémarrage. La file ne contient que des clés UUID et dates de création, sans nom ni métadonnée médicale.

## Déploiement Render

Le `render.yaml` à la racine décrit un service web et une base PostgreSQL dans la région Frankfurt. Render demande `FRONTEND_ORIGIN` et `GEMINI_API_KEY` comme valeurs secrètes; ne copie pas le contenu de `.env` dans Git. La configuration du Blueprint utilise le plan gratuit pour la prévisualisation. Les bases PostgreSQL gratuites Render expirent après 30 jours; choisis un plan payant si la base doit rester disponible après cette période. En production, configure `FRONTEND_ORIGIN` avec l’origine exacte du site frontend.

Le chat n’enregistre aucune conversation par défaut. La persistance est explicite via `saveConversation: true`; les endpoints d’historique et de données patient vérifient la propriété à chaque requête. Les mesures, horaires et dates sont stockés tels que saisis, sans calcul de diagnostic, recommandation de dose ou envoi de rappel. Les langues disponibles restent limitées au français jusqu’à décision produit. L’import localStorage v1 est implémenté mais sa migration doit être testée sur une copie réelle des données legacy avant de supprimer les données du navigateur. Les parcours d’upload restent désactivés en production tant que le stockage persistant et ClamAV ne sont pas configurés. Les fournisseurs réels, la mise en place d’admins, la règle premium pour les contacts, la politique de conservation/effacement et l’exploitation production restent à compléter avant lancement.

Le frontend métier local est disponible dans `../frontend`; ses consignes de build et de déploiement sont dans `../frontend/README.md`. Le contrat OpenAPI versionne l’import v1.

## Vérifications

`npm test` exécute les tests unitaires d’import, les règles d’urgence et les contrôles HTTP sans base. Le test PostgreSQL d’intégration n’est activé que si `ALAFIA_TEST_DATABASE_URL` cible une base dédiée nommée `alafia_test`; il vérifie l’auth/session/reset/vérification téléphone, l’isolation patient, le consentement profil santé, la grossesse, les rendez-vous, l’historique IA, l’idempotence de l’import, les checkouts carte et Mobile Money, les webhooks sandbox, le dépôt et le téléchargement de documents synthétiques chiffrés, la décision admin et l’annuaire professionnel, les préférences et consentements de notification, les rappels plateforme/SMS/WhatsApp simulés avec déduplication, l’export et l’effacement du compte. Le scanner retourne `NOT_SCANNED` dans cet environnement de test; ClamAV et le stockage persistant nécessitent une recette séparée avant production. La CI crée une base jetable et y applique les migrations avant les tests. N’utilise jamais l’URL de la base de production pour ce test.

`npm run check` contrôle la syntaxe JavaScript sans se connecter à PostgreSQL.
`npm run check:openapi` valide `openapi.yaml` avec Redocly CLI; la CI exécute également ce contrôle.
