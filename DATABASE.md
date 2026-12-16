# Base de données

## État

Le dépôt contient du code navigateur qui se connecte à Supabase Auth et lit/écrit dans `profiles`. Il ne contient pas de définition de schéma, migration, configuration Supabase locale ou test de base de données. Le schéma Supabase distant n'a pas été consulté ; l'existence des tables citées dans la mission, leurs colonnes, leurs index et leurs politiques RLS ne sont pas confirmés.

## Règles de changement

- Ne supprimer, vider ou réinitialiser aucune table ni donnée.
- Ne pas recréer une table avant d'avoir inspecté le schéma réel et ses dépendances.
- Avant toute migration, documenter son caractère additif, les politiques RLS concernées, les dépendances et le retour arrière.
- Aucune migration n'est incluse dans cette phase.
- Le noyau central ne connaît pas les détails Supabase et ne contient aucune clé ni logique d'accès aux données.

## Logiciel 02

`database/index.js` fournit `DatabaseService`, le moteur mémoire, l'adaptateur Supabase et le registre de migrations. `database/disk-adapter.js` ajoute un stockage SQLite local et permanent via `node:sqlite` (Node.js >=22.5.0). Détails d'utilisation, sauvegarde/restauration et migrations locales : [docs/database.md](docs/database.md).

Le moteur mémoire offre collections, identifiants, index d'égalité, filtres, journalisation, versions et transactions synchrones avec commit/rollback. Il reste le choix par défaut pour compatibilité. L'adaptateur SQLite persiste collections, enregistrements, historique et audit dans un fichier; les écritures sont atomiques, les index de champs sont utilisés par les recherches d'égalité et la fermeture explicite via le module est testée. Ce stockage est local à un processus/fichier, non chiffré et sans réplication.

Les sauvegardes disque sont créées dans un chemin neuf, limitées au mode `0600` après écriture sur POSIX, puis vérifiées. La restauration ne fait qu'une fusion sans écrasement; les historiques locaux en conflit sont préservés et le remplacement complet est interdit. Les migrations locales additives ont un rollback transactionnel; un échec en cours de rollback préserve le schéma et l'enregistrement de migration.

L'adaptateur Supabase reçoit un client par injection, limite les tables autorisées et exige la configuration explicite des champs-clés. Les mutations sont bloquées par défaut. Les transactions distantes, sauvegardes/restaurations Supabase et migrations automatiques ne sont pas prises en charge. Le schéma réel demeure non inspecté; aucune donnée, table, politique ou migration distante n'a été consultée ou modifiée.
