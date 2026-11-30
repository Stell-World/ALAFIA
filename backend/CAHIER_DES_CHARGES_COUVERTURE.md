# Suivi du cahier des charges backend

Référence : `Alafia_Cahier_des_charges_Backend.docx`, version 1.0 du 14 novembre 2026.

Cet état est une revue du code du dépôt au 27 novembre 2026. Estimation d’avancement backend : **92 %**. Les parcours principaux sont implémentés et les 13 migrations ainsi que les 9 tests ont réussi sur un cluster jetable PostgreSQL 18 local. Les points non comptés comme validés comprennent le workflow CI distant, le staging, la recette conjointe frontend/API et les intégrations réelles des fournisseurs. Aucun staging n’a été déployé.

| Domaine | État du code | Reste à faire ou preuve nécessaire |
| --- | --- | --- |
| Serveur, configuration, migrations | 13 migrations appliquées avec succès sur PostgreSQL 18 temporaire; `npm run check` (50 fichiers JS); tests smoke réussis pour liveness, readiness, CORS, en-têtes et erreurs JSON; CI configurée pour PostgreSQL 16 | Premier run CI non observé; recette runtime; staging |
| Authentification et sessions | Intégration PostgreSQL réussie : inscription, rôle non escaladable, session persistante/révoquée, login, reset à usage unique et révocation des sessions; code téléphone local émis, validé et non réutilisable | Fournisseurs e-mail/SMS réels et recette des cookies/CORS avec le frontend |
| Assistant et conversations | Gemini côté serveur, réponses FR, détection locale de signes urgents (douleur thoracique, respiration, hémorragie, perte de connaissance, convulsions, intoxication, suicide, signes neurologiques) avant appel IA; tests sur formulations françaises; historique propriétaire facultatif | Revue clinique du filtre; ajouter langue(s) décidées; règles de consentement et de rétention |
| Données patient | Intégration PostgreSQL réussie pour consentement santé et retrait/effacement, grossesse, rendez-vous, IDOR mesures/rendez-vous, import v1 transactionnel/idempotent avec validation stricte des dates calendaires; création rendez-vous + rappel plateforme disponible atomiquement | Tester le nouveau champ `createReminder`; adapter les noms/champs aux vraies clés legacy et vérifier le résultat de migration sur un échantillon approuvé |
| Documents patient | Test PostgreSQL réussi sur PDF synthétique après la migration 013 : consentement upload, stockage AES-256-GCM, téléchargement déchiffré par propriétaire, refus IDOR, suppression de documents et effacement de compte avec nettoyage du fichier; test d’échec de suppression puis reprise réussie par le worker | Parcours bloqué en production avant stockage persistant privé, clé et ClamAV; valider le scan antivirus et la restauration du stockage |
| Professionnels | Test PostgreSQL réussi avec dépôt réel de PDFs synthétiques : consentement obligatoire, stockage chiffré, téléchargement propriétaire/refus IDOR, candidature incomplète refusée, approbation auditée et notifiée, annuaire vérifié sans contacts; remplacement et rollback forcé vérifiés sans perdre les anciens justificatifs | ClamAV/stockage persistant production, test de toutes transitions admin; confirmer le contrôle premium des contacts |
| Vérification admin | Test PostgreSQL réussi : refus d’une candidature incomplète, dépôt avec consentement de justificatifs synthétiques, rôle admin revérifié en DB, approbation auditée/notification neutre, apparition dans l’annuaire sans contact | Tester toutes les transitions et provisionner un admin staging de façon contrôlée; valider le scan antivirus séparément |
| Abonnement et paiement | Intégration PostgreSQL réussie : compte FREE, checkout sandbox carte et Mobile Money, prix fixe, idempotence, signature/rejeu, activation, remboursement, expiration et annulation immédiate/en fin de période | Prestataire réel, cycle de vie et durée décidés, remboursements/contestations et règles de verrouillage premium restent à valider |
| Notifications et rappels | Test PostgreSQL réussi : refus avant consentement, activation avec consentement téléphone vérifié, worker plateforme/SMS/WhatsApp, statuts neutres `SENT`/`SIMULATED`, lecture réservée au propriétaire et traitement idempotent | Prestataires réels, Web Push, tentatives/livraison fournisseur et vérification des fuseaux en recette |
| Contrat API | Contrat OpenAPI inclut l’import v1; validation Redocly CLI OpenAPI 3.1 sans avertissement intégrée au script local et à la CI; 68 opérations ont des `operationId` uniques; routes publiques déclarées explicitement; ambiguïté entre paramètres de justificatifs corrigée dans le contrat; revue des routes montées contre le contrat; pagination page/limit sur les listes principales; CORS origines exactes; contrôle d’Origin; politique de compatibilité additive documentée dans OpenAPI et README | Confirmer les schémas et réponses avec la responsable frontend |
| Données, opérations et conformité | Hash bcrypt, isolation par propriétaire dans les routes, secrets d’exemple seulement, logs sans corps santé, documents privés; intégration PostgreSQL réussie pour export JSON, suppression confirmée et cascade des données/fichier chiffré | Politique de conservation, sauvegarde/restauration testée, alertes/métriques et évaluation réglementaire |
| Déploiement et intégration frontend | `render.yaml` préparé pour API et PostgreSQL; portail patient local construit; `npm run build` et `npm run lint` réussissent sans avertissement; configuration Render documentée | Aucun staging déployé; configurer `VITE_ALAFIA_API_URL`, vérifier les cookies inter-domaines et faire la recette conjointe frontend/API |
| Critères d’acceptation | Sur PostgreSQL 18 local jetable : 9 tests réussis, 0 ignoré, couvrant auth/reset/vérification téléphone, historique IA propriétaire, données patient, documents patients/pros chiffrés/IDOR et rollback, deux checkouts et annulation/expiration, webhooks, export/effacement, professionnels et rappels; `npm run check` (50 JS), validation OpenAPI, lint/build frontend réussis | Observer le workflow CI sur PostgreSQL 16; recette staging, antivirus réel et fournisseurs externes restent à valider |

## État du dépôt frontend et import local

Le frontend était un écran Vite; un portail patient a été créé dans `../frontend` et compilé. Il couvre les parcours patients de base, mais ne constitue pas encore la recette finale avec la personne responsable de l’ancien frontend.

Un contrat d’import v1 est implémenté sur `POST /api/patients/me/import`, avec le schéma dans OpenAPI et la migration `012_create_local_data_imports.sql`. Il accepte mesures, médicaments, grossesse, rendez-vous et profil santé si un consentement santé explicite existe. Les petits lots sont transactionnels; l’identifiant de lot est idempotent et les éléments sont dédoublonnés par identifiant local lorsqu’il existe, sinon par contenu normalisé. Les profils/grossesses existants ne sont pas écrasés. La nouvelle interface ne supprime aucune donnée locale et exclut volontairement documents, conversations et préférences de contact.

Le navigateur ne peut analyser que ses données pour l’origine courante. La personne qui possède l’ancien frontend doit vérifier les vraies clés et champs `localStorage`; l’adaptateur actuel reconnaît certains noms courants et affiche les entrées ignorées. Exécuter un import de démonstration sur une copie des données puis vérifier tous les comptages avant de considérer la migration legacy validée. La migration SQL n’a pas été appliquée à la base locale/staging.

## Conditions de démonstration

- Les paiements ne débitent aucun compte; le webhook `sandbox` sert uniquement à vérifier le parcours serveur.
- SMS et WhatsApp ne sont pas envoyés. Les notifications affichent le statut `SIMULATED`.
- Les documents locaux peuvent être `NOT_SCANNED`; utiliser uniquement des fichiers de démonstration non sensibles. En production, dépôt bloqué sans ClamAV et stockage persistant configurés.
- La durée de l’offre et l’accès aux coordonnées professionnelles restent des décisions produit non confirmées.

## Prochaine validation

1. Pousser la branche pour observer la CI PostgreSQL dédiée et corriger tout échec de migration/intégration.
2. Recetter localement avec des comptes fictifs et vérifier les propriétaires/rôles depuis deux comptes.
3. Connecter le frontend, puis exécuter la recette API end-to-end convenue avec sa responsable.
4. Ajouter les résultats observés à ce fichier sans marquer « couvert » sur la seule base d’une route présente.
