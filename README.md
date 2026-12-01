# Akradi Posters

La boutique et `/admin/` sont des pages statiques compatibles avec GitHub Pages. Supabase fournit Postgres, Auth, Storage et une Edge Function pour les opérations privilégiées. Les JPG des 226 posters historiques restent dans le dépôt. Les originaux personnalisés sont envoyés uniquement au moment d’une commande, dans le bucket privé `customer-photos`.

## Lancer en local

Depuis le dossier du dépôt, démarrez Live Server dans VS Code ou exécutez la commande ci-dessous avec Python 3.

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Ouvrez `http://localhost:8000/`. L’éditeur est accessible via la navigation ou `http://localhost:8000/?personnalisation`. Le panneau se trouve à `http://localhost:8000/admin/`. Si le backend est indisponible, la boutique utilise le catalogue de secours.

## Préparer le déploiement Cloudflare Pages

Depuis la racine, lancez `node build-pages.mjs` avec Node.js 22. Le dossier généré `dist/` contient la boutique, le panel admin, le logo et les JPG légers du catalogue. Il est ignoré par Git et recréé à chaque build. Pour contrôler le contenu localement, servez `dist/` avec `python -m http.server 8000 --bind 127.0.0.1 --directory dist`.

Dans **Workers & Pages → Pages → Connect to Git**, sélectionnez `akradiposters/cata`. La validation finale lance le premier déploiement. Utilisez ces valeurs au moment autorisé. [Intégration Git de Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/git-integration/) · [Build HTML statique](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)

| Paramètre | Valeur |
|---|---|
| Nom du projet proposé | `akradi-posters` |
| Branche de production | `ecommerce-v2` |
| Framework preset | None |
| Répertoire racine | Racine du dépôt |
| Commande de build | `node build-pages.mjs` |
| Répertoire de sortie | `dist` |
| Variables de build | `NODE_VERSION=22`, `SKIP_DEPENDENCY_INSTALL=1` |

Cloudflare lit les commits poussés. Pour que la version actuelle soit disponible à Cloudflare, les sources et le script de build devront être commités puis poussés sur `ecommerce-v2` au moment autorisé. Les fichiers générés, originaux HD, migrations, tests et fichiers de développement restent hors de la sortie publiée.

Avant de tester l’envoi de commande sur le domaine temporaire, modifiez **Edge Functions → Secrets → SHOP_ORIGINS** dans Supabase. Utilisez le nom Pages réellement attribué, qui peut différer du nom proposé. Conservez les autres origines requises par votre environnement. Exemple avec la CLI connectée au projet.

```powershell
npx supabase secrets set --project-ref ddbblxcnhtdaigbmtisb "SHOP_ORIGINS=https://akradi.ma,https://akradi-posters.pages.dev,http://localhost:8000,http://127.0.0.1:8000"
```

Ajoutez l’origine exacte de chaque aperçu Cloudflare utilisé pour une recette qui appelle `storefront`. Ajoutez `https://www.akradi.ma` uniquement si la boutique est aussi servie sur cette adresse. Les valeurs sont des origines complètes, sans chemin ni barre finale. La clé publiable reste dans `config.js`. Les secrets d’Edge Functions restent dans Supabase. [Secrets Supabase](https://supabase.com/docs/guides/functions/secrets)

Une fois le site temporaire validé, associez `akradi.ma` via **Custom domains** dans Pages, seulement au moment prévu pour le basculement. Pour un domaine racine, la zone doit être présente sur le compte Cloudflare du projet Pages. [Domaines personnalisés Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/custom-domains/)

## Connecter un projet Supabase Free

1. Dans le tableau de bord Supabase, ouvrez le projet Free **akradi-posters** (référence `ddbblxcnhtdaigbmtisb`). Son URL et sa clé **Publishable** sont déjà renseignées dans `config.js`.
2. Ouvrez **SQL Editor → New query**. Collez et exécutez chaque fichier en entier dans une requête distincte, dans cet ordre. Pour chaque requête, ajoutez `begin;` avant le contenu et `commit;` à la fin. Attendez le succès du premier fichier avant d’exécuter le second. Cette procédure s’applique à une base neuve. Elle utilise le SQL Editor pour les migrations. Un éventuel futur passage à la CLI demandera de synchroniser son historique avant tout `db push`.

   1. [202612010001_store.sql](supabase/migrations/202612010001_store.sql) crée les tables, les politiques RLS et les buckets, puis insère les 226 produits et leurs tarifs initiaux.
   2. [202612010002_checkout.sql](supabase/migrations/202612010002_checkout.sql) ajoute le calcul transactionnel des commandes, les opérations administratives et le nettoyage.
   3. [202612010003_national_delivery.sql](supabase/migrations/202612010003_national_delivery.sql) active le tarif national de 30 DH et la livraison offerte au-delà de 400 DH après remise. Si les deux premières migrations sont déjà installées, exécutez uniquement ce troisième fichier. La signature de la fonction de commande est identique et la fonction Edge `storefront` déjà déployée peut être conservée.
   4. [202612010004_admin_orders.sql](supabase/migrations/202612010004_admin_orders.sql) ajoute les références commerciales, l’archivage, le marquage test et la liste admin. Si les trois premières migrations sont installées, exécutez uniquement ce quatrième fichier dans une nouvelle requête. Redéployez ensuite `storefront` avec la commande de l’étape 5 pour activer les aperçus privés.

   Vérifiez ensuite l’import dans une requête séparée.

   ```sql
   select count(*) as posters, count(distinct category) as categories
   from public.products;
   ```

   Le résultat attendu est **226 posters et 6 catégories**.
3. Dans **Authentication → Sign In / Providers**, désactivez les inscriptions publiques et conservez le fournisseur e-mail. Dans **Authentication → Users**, créez votre compte administrateur avec un mot de passe fort, confirmez l’adresse si l’interface propose cette option, puis copiez l’UUID du compte. Dans **SQL Editor**, exécutez cette instruction avec l’UUID réel.

   ```sql
   insert into public.admins(id) values ('UUID_DU_COMPTE');
   ```

   L’appartenance à cette table autorise le compte. Pour révoquer l’accès, retirez son UUID de `public.admins` dans le SQL Editor.
4. Dans **Edge Functions → Secrets**, ajoutez `RATE_LIMIT_SALT` et `CLEANUP_SECRET` avec deux valeurs aléatoires distinctes. Ajoutez `SHOP_ORIGINS` avec la liste exacte, séparée par des virgules, des origines autorisées, par exemple `https://akradi.ma,http://localhost:8000,http://127.0.0.1:8000`. Ajoutez l’origine GitHub Pages ou le port Live Server uniquement si vous les utilisez. Supabase fournit `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` à la fonction.

   Pour générer une valeur aléatoire depuis PowerShell avec Node installé, exécutez deux fois `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Conservez les valeurs dans le gestionnaire de secrets et n’enregistrez aucune dans Git.
5. Déployez la fonction **sur le projet Supabase**. Cette opération est distincte de la publication de GitHub Pages. La fonction contrôle elle-même les accès client, administrateur et maintenance. [Configuration des Edge Functions](https://supabase.com/docs/guides/functions/function-configuration) · [Secrets des Edge Functions](https://supabase.com/docs/guides/functions/secrets)

   ```powershell
   npx supabase login
   npx supabase functions deploy storefront --project-ref ddbblxcnhtdaigbmtisb --no-verify-jwt
   ```
6. Rechargez la boutique locale puis ouvrez `/admin/` et connectez-vous. `config.js` contient uniquement les paramètres publics du projet.
7. Dans **Paramètres → Livraison et gratuité**, modifiez au besoin le tarif unique au Maroc et le seuil de gratuité. Les valeurs se saisissent en **dirhams** (par exemple `30,50`). Le panel les convertit en centimes entiers pour Supabase. La ville reste requise pour l’adresse. La livraison est facturée une fois par commande et offerte lorsque le sous-total après remise dépasse strictement le seuil. Le total est revérifié en base avant chaque validation.
8. Exécutez les vérifications après connexion ci-dessous avant toute publication du site. L’offre Free a ses propres quotas et peut mettre en pause un projet à faible activité. Le bouton WhatsApp reste disponible lorsque le transfert ou la commande en ligne échoue. Le client joint ses photos dans WhatsApp. [Tarifs Supabase](https://supabase.com/pricing) · [Mise en pause des projets gratuits](https://supabase.com/docs/guides/platform/free-project-pausing)

## Activer le nettoyage automatique

Dans Supabase, activez les extensions `pg_cron` et `pg_net`. Ouvrez **Vault** et ajoutez trois entrées, par exemple `akradi_project_url` (URL du projet), `akradi_publishable` (clé publique) et `akradi_cleanup` (même valeur que `CLEANUP_SECRET`). Exécutez le SQL suivant dans **SQL Editor**. Le job traite chaque heure des objets abandonnés âgés de plus de 24 heures. Il utilise l’API Storage et préserve les originaux liés aux commandes. [Planification des Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

```sql
select cron.schedule('akradi-cleanup', '12 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='akradi_project_url')
           || '/functions/v1/storefront?action=cleanup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name='akradi_publishable'),
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name='akradi_cleanup')
    ),
    body := '{}'::jsonb
  );
$job$);
```

Dans **Cron**, vérifiez l’exécution du job. Dans **Edge Functions → Logs**, vérifiez une réponse HTTP 200. Le seuil initial à 850 Mo préserve une marge pour ces deux buckets. Utilisez un projet dédié à la boutique pour que le compteur corresponde à l’usage de ce projet.

## Gestion quotidienne et conservation

- Dans **Commandes**, ouvrez une référence courte pour afficher le détail et les actions. Les anciennes références restent recherchables. Les commandes livrées ou annulées peuvent être archivées ou restaurées. Le marquage test est manuel et sert au filtrage. Pour créer le PDF du bon de commande, choisissez **Imprimer / Enregistrer en PDF**, puis **Enregistrer au format PDF** dans la fenêtre du navigateur.

- Dans **Produits**, les nouveaux fichiers du catalogue sont optimisés en WebP. Le prix global d’un format s’applique sauf si un prix propre au produit est renseigné. Les nouveautés remontent dans la collection et les produits mis en avant apparaissent à l’accueil.
- Dans **Promotions**, un code vide crée une offre automatique. Pour un pack, renseignez les références éligibles et la quantité minimale cumulée. La meilleure remise applicable est retenue. Les offres ne se cumulent pas. Les changements apparaissent au prochain chargement de la boutique.
- La page de personnalisation garde les photos en mémoire dans l’onglet. La galerie et le panier partagent cet onglet. Après actualisation, les lignes classiques sont restaurées et le client doit resélectionner ses photos. Le paiement reste à la livraison.
- Les coordonnées et photos ne servent qu’au traitement de la commande et au suivi client. Depuis le panneau, téléchargez les originaux nécessaires à l’impression, puis supprimez-les du stockage dès qu’ils ne sont plus utiles. Les liens privés expirent après 60 secondes. Après clôture et lorsque les coordonnées ne sont plus nécessaires, supprimez les éventuels originaux puis utilisez **Anonymiser**. Les montants, lignes et statuts restent disponibles. Appliquez la même politique aux fichiers exportés et aux éventuelles copies d’impression. Le nettoyage des dossiers abandonnés est automatique une fois Cron activé. La suppression des pièces jointes liées à une commande et l’anonymisation sont administrées manuellement.

## Tests

```powershell
node --test tests/catalog.test.mjs
deno check supabase/functions/storefront/index.ts
```

Pour exécuter aussi les tests PostgreSQL isolés sans installer de service de base de données, installez PGlite dans un dossier temporaire et indiquez son module au test.

```powershell
$testDeps = Join-Path $env:TEMP 'akradi-test-deps'
npm install --prefix $testDeps @electric-sql/pglite@0.3.10
$env:AKRADI_PGLITE = Join-Path $testDeps 'node_modules/@electric-sql/pglite/dist/index.js'
node --test tests/*.test.mjs
```

Après avoir connecté Supabase, vérifiez sur le projet de test que le catalogue affiche les références importées, qu’une session sans rôle administrateur se voit refuser le panneau et que le compte autorisé peut modifier un tarif. Enregistrez une commande de test avec des coordonnées et des images réservées au test. Vérifiez la référence en base, le statut, la lecture privée, l’export, le téléchargement et la suppression du fichier depuis le panneau. Passez ensuite hors ligne et vérifiez qu’un échec d’enregistrement affiche le recours à WhatsApp sans référence de commande. Les limites de l’infrastructure Supabase hébergée et l’exécution de Cron nécessitent ce projet connecté.
