# Sécurité

- Le code existant contient un identifiant Supabase préfixé `sb_publishable_`, destiné aux clients publics, et non une clé secrète de serveur. Ce type de clé ne rend pas les données sûres à lui seul : l'authentification, les autorisations et les politiques RLS doivent protéger chaque table.
- Aucune clé secrète de fournisseur ne doit être intégrée au JavaScript du navigateur, au dépôt ou à une page GitHub Pages.
- La configuration transmise au noyau côté navigateur est publique ; ne pas y placer de secret.
- Les politiques RLS n'ont pas été consultées ni modifiées. Il est impossible de confirmer ici qu'elles sont correctement configurées.
- Aucun accès au schéma Supabase ni aucune opération distante n'a eu lieu durant la phase 1.
- Le noyau valide les identifiants de modules et leurs dépendances, et remonte les erreurs au lieu de les masquer. Il ne constitue pas un système d'authentification ou d'autorisation.
- Le moteur mémoire refuse les opérations sans rôle permis; cette validation locale ne remplace ni l'authentification ni RLS.
- L'adaptateur Supabase n'accepte qu'une liste explicite de tables et exige des champs-clés configurés; les écritures sont désactivées par défaut et restent soumises à RLS.
- Les sauvegardes exportées peuvent contenir des données personnelles et ne sont pas chiffrées par ce module.
- Le crawler, les paiements, les comptes et les communications ne sont pas implémentés.

Avant le déploiement, vérifier dans un environnement autorisé la configuration RLS, les règles d'accès, les domaines OAuth et les secrets côté serveur.
