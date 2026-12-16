# LA MAISON UNIVERS AI

Projet de Mathias Diarra. Le dépôt contient actuellement une application JavaScript existante et le noyau modulaire de la phase 1. Les changements sont additifs : le script existant dans `index.html` n'a pas été déplacé ni remplacé.

## Vérification

Prérequis : Node.js 18 ou plus récent. Aucun paquet npm externe n'est nécessaire.

```sh
npm test
```

Sur Android, ces commandes fonctionnent depuis Termux avec Git et Node.js installés, ou depuis un environnement GitHub Codespaces accessible dans le navigateur.

## Noyau

`core/kernel.js` expose `MaisonUniversAI.createKernel()` et `MaisonUniversAI.createEventBus()` dans les navigateurs et fournit le même module via CommonJS pour les tests. Un module déclare un `id`, une fonction `start(context)`, éventuellement `stop(context)` et une liste `requires`. Le noyau ordonne les dépendances, transmet la configuration et le bus d'événements, annule les démarrages partiels et expose son état.

Le noyau n'est pas encore branché au JavaScript historique : `index.html` contient un bloc script sans document HTML ni point de montage identifiable. Cette intégration attend la validation de la phase 1 afin de ne pas altérer l'application actuelle.

## État et limites

Voir [STATUS.md](STATUS.md), [ARCHITECTURE.md](ARCHITECTURE.md), [ROADMAP.md](ROADMAP.md), [DATABASE.md](DATABASE.md) et [SECURITY.md](SECURITY.md). Le schéma Supabase n'a pas été consulté et aucune migration ni modification distante n'a été effectuée.