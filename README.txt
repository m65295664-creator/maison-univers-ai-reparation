LA MAISON UNIVERS AI — PACK DES 10 UNIVERS
Version de base autonome — décembre 2026

CONTENU
- index.html : structure de l’application
- style.css : design responsive téléphone/ordinateur
- config.js : configuration publique Supabase
- app.js : navigation, affichage des dix univers, assistant, authentification et publications texte

LES 10 UNIVERS
1. Univers Mémoire
2. Ma Vie Numérique
3. Langue Universelle
4. Invention Mondiale
5. École Sans Frontières
6. Humanité Connectée
7. Planète Sentinelle
8. Idée en Réalité
9. Talents Invisibles
10. Science Vivante

IMPORTANT — AVANT INSTALLATION
Ce ZIP est une base autonome de démonstration/intégration. Il ne remplace pas automatiquement ton application existante.
Le JavaScript complet de toutes les anciennes fonctionnalités (appels WebRTC, messages privés, studio complet, pièces jointes, etc.) et le schéma exact des tables n’étaient pas tous présents dans les éléments accessibles pour cette génération. Pour éviter de perdre tes fonctionnalités, ne remplace pas encore les anciens fichiers par ceux-ci.

CONFIGURATION
1. Ouvre config.js.
2. Remplace REMPLACE_PAR_TA_CLE_SB_PUBLISHABLE par ta clé publique Supabase de type sb_publishable_...
3. Ne colle jamais une clé service_role, une clé Gemini privée ou un mot de passe dans un fichier GitHub.
4. Vérifie que la fonction Edge smooth-action accepte les champs question/message/systemPrompt/history et que sa réponse contient un champ answer, response, reply, result, output ou text.

SUPABASE
Le projet est configuré pour utiliser l’URL existante et les tables existantes :
- Auth Supabase
- posts (lecture et insertion avec user_id, content)

Les opérations peuvent échouer si les politiques RLS, les colonnes ou la confirmation d’e-mail ne correspondent pas. Aucune migration SQL n’est incluse et aucune table n’est supprimée.

DÉPLOIEMENT
Pour tester sans risque, crée une branche ou un dépôt GitHub de test, puis téléverse les quatre fichiers. Active GitHub Pages sur ce dépôt de test.
Ne remplace pas le site officiel avant d’avoir testé chaque fonction.

LIMITES DE CETTE VERSION
- La communauté publie du texte uniquement.
- Les messages privés et appels audio/vidéo ne sont pas implémentés dans cette base.
- Le Studio est représenté par l’univers Idée en Réalité, sans génération de fichiers.
- Les dix univers sont des espaces de découverte et d’orientation; leurs outils avancés restent à développer.
- L’assistant appelle smooth-action, mais Gemini doit être configuré côté serveur dans l’Edge Function.
