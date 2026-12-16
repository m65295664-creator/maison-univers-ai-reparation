# État des logiciels

Valeurs : **NON COMMENCÉ**, **EN COURS**, **TESTÉ**, **OPÉRATIONNEL**. « Testé » décrit uniquement les vérifications listées ; cela ne signifie pas que le logiciel est déployé ou intégré au produit.

| Logiciel | État | Périmètre réellement vérifié |
| --- | --- | --- |
| 01 — Système central | TESTÉ | 7 tests automatisés du noyau réussissent ; noyau pas encore branché à l'interface existante |
| 02 — Base de données indépendante | TESTÉ | Tests locaux couvrant mémoire et SQLite : 21 tests du module passent dans la suite de 28; persistance après réouverture, rollback transactionnel des migrations, sauvegarde/restauration sans écrasement, permissions POSIX de sauvegarde, utilisation des index et fermeture explicite vérifiés; aucun test Supabase distant |
| 03 — Moteur intelligent indépendant | NON COMMENCÉ | — |
| 04 — Moteur de connaissances | NON COMMENCÉ | — |
| 05 — Robot explorateur Web | NON COMMENCÉ | — |
| 06 — Moteur de recherche Web | NON COMMENCÉ | — |
| 07 — Orchestrateur IA | NON COMMENCÉ | — |
| 08 — Assistant conversationnel | NON COMMENCÉ | — |
| 09 — Studio multimédia | NON COMMENCÉ | — |
| 10 — Système vocal | NON COMMENCÉ | — |
| 11 — Communauté | NON COMMENCÉ | — |
| 12 — Communication et appels | NON COMMENCÉ | — |
| 13 — Services et économie | NON COMMENCÉ | — |
| 14 — Sécurité et identité | NON COMMENCÉ | — |
| 15 — Administration et supervision | NON COMMENCÉ | — |