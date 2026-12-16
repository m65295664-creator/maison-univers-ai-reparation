# Logiciel 02 — système de données

Version : `0.3.0`. API commune : `database/index.js`. Adaptateur disque Node : `database/disk-adapter.js`. Tests : `tests/database.test.js` et `tests/database-disk.test.js`.

## SQLite local permanent

Prérequis : Node.js `>=22.5.0` avec le module intégré `node:sqlite`. Aucun paquet npm externe n'est requis. `MemoryAdapter` reste le choix par défaut pour préserver le comportement historique ; le stockage sur disque doit être sélectionné explicitement :

```js
const { DatabaseService, createDiskAdapter } = require("./database");

const adapter = createDiskAdapter({ filePath: "./data/maison-univers.sqlite" });
const database = new DatabaseService(adapter);
database.createCollection("notes", { indexes: ["category"] });
database.put("notes", { id: "n1", category: "local", text: "Exemple" }, {
  actor: { id: "owner", roles: ["owner"] }
});
adapter.close();
```

Le parent du fichier est créé si besoin. L'adaptateur refuse d'adopter un fichier SQLite non vide sans son marqueur applicatif. SQLite utilise WAL, `synchronous=FULL`, timeout de verrouillage et transactions atomiques. Le fichier de base est limité aux permissions utilisateur sur les systèmes POSIX quand il est initialisé; le fichier de sauvegarde est ramené au mode `0600` après sa création et avant sa vérification. Cela ne chiffre ni la base ni les sauvegardes. Choisir un répertoire privé et ne pas placer les fichiers dans un dépôt public ou un répertoire web.

Les appels du service restent synchrones, comme `MemoryAdapter`. Les transactions reçoivent une façade limitée à une collection, valident en bloc et rollbackent en cas d'erreur. Les transactions asynchrones sont refusées. Les opérations d'écriture mettent à jour le journal d'audit et l'historique dans la même transaction que l'enregistrement.

## Sauvegarde et restauration locales

```js
const backupInfo = await database.backup("./backups/maison.sqlite", {
  actor: { id: "owner", roles: ["owner"] }
});
const restoreInfo = await database.restore(
  "./backups/maison.sqlite",
  {},
  { actor: { id: "owner", roles: ["owner"] } }
);
```

Une sauvegarde est écrite dans un nouveau chemin, n'écrase jamais un fichier existant et passe `PRAGMA integrity_check` avant d'être annoncée vérifiée. Sur POSIX, ses permissions sont fixées à `0600`; cette restriction n'est pas du chiffrement et les permissions sont appliquées après l'écriture SQLite. Sauvegarde et restauration exigent `owner` ou `admin`. La restauration fusionne sans remplacer les identifiants présents; lorsqu'un identifiant ou son historique existe déjà dans la cible, les données et l'historique locaux correspondants sont conservés sans importer l'historique source en conflit. Le mode de remplacement est interdit.

## Migrations locales

Les migrations du disque exigent un plan `up` additif et un plan `down` correspondant. Les opérations admises sont `create_collection` et `create_index`, avec rollback `drop_collection` ou `drop_index`. Elles sont persistées et appliquées dans une transaction. Une collection n'est rollbackée que si aucun enregistrement, historique ou événement d'audit n'y est rattaché; sinon le rollback échoue et préserve tout. Les migrations locales n'affectent pas Supabase.

L'accès disque vérifie le contexte d'acteur et ses rôles; les opérations de collection suivent `allowedRoles` (par défaut `owner`, `admin`, `service`) et les opérations administratives exigent explicitement `owner` ou `admin`. Il s'agit d'un contrôle local, pas d'un remplacement de l'authentification applicative.

## Contrats

`DatabaseService` délègue à un adaptateur (`MemoryAdapter` ou `SupabaseAdapter`). Les modules du noyau obtiennent ce service sous l'identifiant `database`, via `context.getService("database")`. Dépendances d'un module consommateur : `requires: ["database"]`.

Pour fermer un adaptateur possédé par le module à son arrêt, configurer `createDatabaseModule({ adapter, closeAdapterOnStop: true })`. Cette option est désactivée par défaut afin de ne pas fermer implicitement un adaptateur injecté et partagé.

Les appels du moteur mémoire sont synchrones et exigent un contexte explicite, par exemple `{ actor: { id: "local-owner", roles: ["owner"] } }`. Les rôles `owner`, `admin` et `service` sont permis par défaut; l'intégrateur peut fournir un ensemble plus restreint. Cette vérification locale n'est pas une identité ou une autorité de sécurité suffisante pour une application partagée.

## Stockage mémoire

La collection nommée est isolée et créée explicitement. Les options `idField` et `indexes` déclarent la clé et les index d'égalité. `list` fournit filtres simples (`$eq`, `$ne`, `$in`, `$gt`, `$gte`, `$lt`, `$lte`), recherche textuelle, tri et pagination. Les copies défensives évitent de modifier les enregistrements à travers les références retournées.

Les transactions mémoire sont synchrones et atomiques dans un processus. Une fonction asynchrone est refusée. Les journaux et versions sont en mémoire et ne sont pas résistants à un redémarrage. `backup()` renvoie un objet JSON exportable. Sur `MemoryAdapter` uniquement, `restore(backup)` fusionne sans écraser les identifiants présents; son remplacement complet requiert l'option explicite `{ replaceExisting: true }`. L'adaptateur disque refuse ce mode de remplacement. Les sauvegardes peuvent contenir des informations personnelles et doivent être protégées comme les données sources.

## Supabase

Le client doit être injecté et la liste de tables est limitée aux noms existants connus dans la mission, sans affirmer que le schéma distant a été vérifié. Les champs-clés des tables ne sont pas présumés : `keyFields` doit être fourni après inspection. Les lectures suivent le client Supabase fourni, donc ses politiques RLS. Les mutations exigent `allowMutations: true` explicite et restent soumises à RLS. Ne jamais injecter une clé `service_role` dans du code navigateur.

L'adaptateur n'offre pas de transaction atomique, de sauvegarde distante ou de restauration. Une migration doit suivre une procédure serveur distincte et validée.

## Migrations

Le registre accepte uniquement des opérations déclarées additives : `create_table`, `add_nullable_column`, `create_index`, `add_rls_policy`. Il ne les exécute pas. Toute autre action, notamment suppression, vidage et désactivation de RLS, est refusée.

## Limites / prochaine étape

`MemoryAdapter` reste volatil; `DiskAdapter` persiste localement dans un fichier SQLite, mais n'est ni distribué ni chiffré. Avant toute migration Supabase, obtenir une inspection autorisée du schéma et de RLS, produire une sauvegarde vérifiée, documenter les dépendances et le retour arrière, puis obtenir l'autorisation. Aucun accès Supabase ni aucune migration distante n'a eu lieu pendant cette phase.
