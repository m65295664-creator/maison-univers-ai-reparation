# Architecture

## État observé

Le dépôt suivi contient un seul fichier, `index.html` (303 lignes). Il s'agit d'un bloc JavaScript, sans structure `html/head/body` ni chargement de la bibliothèque Supabase dans ce fichier. Le code attend `window.supabase` et utilise l'authentification Supabase, des opérations sur `profiles`, des champs de formulaire et des éléments d'interface par identifiant.

Le code existant couvre l'inscription, la connexion par mot de passe, le démarrage OAuth Google, la réinitialisation de mot de passe, le chargement/affichage du profil, la déconnexion et l'affichage d'erreurs. La syntaxe du script a été vérifiée. Aucune exécution dans un navigateur ni vérification de connexion Supabase n'a été faite ; le fonctionnement effectif de ces parcours n'est donc pas confirmé.

## Logiciel 01 — noyau central

- `core/kernel.js` fournit la fabrique de noyau, le registre de modules, la résolution des dépendances, le cycle de vie, les états, la configuration et un bus d'événements.
- L'API est disponible comme `window.MaisonUniversAI` dans un navigateur et comme module CommonJS pour les tests.
- Les modules échangent par événements nommés. Le noyau démarre les dépendances d'abord, arrête en ordre inverse et remonte les erreurs avec leur cause.
- Les tests du noyau sont dans `tests/core.test.js` et utilisent le test runner intégré de Node.

L'index historique reste intact. Il n'expose pas encore de point d'intégration HTML stable ; le branchement du noyau à l'interface doit se faire après vérification de la structure réellement déployée.

## Limites de l'inspection

Le dépôt ne fournit ni code d'autres logiciels, ni manifestes de dépendances, ni tests, ni documentation antérieurs. Aucun accès au tableau de bord ou au schéma Supabase n'a été utilisé. Les tables, colonnes et politiques de la base ne sont pas vérifiées.

## Logiciel 02 — base de données

- `database/index.js` sépare l'interface de stockage de ses adaptateurs.
- Le module noyau `database` enregistre `DatabaseService` comme service partagé; les consommateurs le déclarent dans `requires`.
- Le moteur mémoire local offre collections, index, transaction synchrone, historique, audit et sauvegardes.
- L'adaptateur Supabase ne suppose pas de champ-clé et désactive les mutations par défaut.
- Le schéma Supabase, les sauvegardes distantes, les transactions atomiques et la persistance mémoire ne sont pas établis par cette implémentation.
