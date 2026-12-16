# Stockage d'identité — prototype local

`security/identity-store.js` fournit une base SQLite séparée réservée au stockage des comptes et des éléments d'identité. Elle n'importe pas le stockage SQLite général et ne se connecte ni à Supabase ni au noyau. Aucun compte réel ne doit être créé avec ce prototype.

## Utilisation locale

Prérequis : Node.js avec le module intégré `node:sqlite`. Aucun paquet externe n'est utilisé.

Le chemin peut être fourni à `new IdentityStore({ filePath })` ou par `MAISON_IDENTITY_DB_PATH`. Sans configuration, le stockage est placé sous `~/.local/share/la-maison-univers-ai/identity.sqlite`. Les chemins dans le dépôt sont refusés. Les répertoires sont créés en mode privé et le fichier reçoit le mode POSIX `0600`.

Les tests utilisent uniquement des bases temporaires isolées sous le répertoire temporaire du système :

```sh
node --test tests/identity-store.test.js
```

## Schéma versionné

La migration locale `identity_initial_schema` crée :

- `accounts`, `identity_profiles`;
- `roles`, `permissions`, `role_permissions`;
- `account_roles`, avec historique de révocation et une seule attribution active par compte/rôle;
- `sessions`, `verification_tokens`, `security_events`;
- `identity_migrations`, avec numéro, nom, empreinte et date d'application.

Les clés étrangères sont activées sur chaque connexion. Les suppressions de comptes sont restreintes tant qu'une attribution de rôle, une session ou un jeton les référence; le profil peut être supprimé en cascade et les événements de sécurité conservent leur trace avec un compte nul. Les rôles ne sont pas supprimés lorsqu'ils sont référencés. Une attribution révoquée demeure dans l'historique; une nouvelle attribution crée une nouvelle ligne.

`createAccount` reçoit déjà un champ `passwordHash`; ce module ne hache pas les mots de passe et ne fournit ni inscription, ni connexion, ni sessions fonctionnelles, ni autorisations serveur. Les valeurs de test ne représentent pas des comptes utilisables.

## Limites de sécurité

Cette base de développement **n'est pas chiffrée**. Les permissions de fichier ne remplacent pas le chiffrement. SQLCipher n'est ni installé ni configuré. Les fonctions de chiffrement, la gestion/récupération des clés, les sauvegardes, le serveur sécurisé et la migration d'anciens comptes ne sont pas implémentés.

La base applicative générale demeure un fichier indépendant. Aucune table, donnée, politique, migration ou configuration Supabase n'est consultée ou modifiée.