# Importeur pokemon-tcg

Un script lancé à la main. Il lit les cartes sur TCGdex, copie leurs images et le logo de chaque extension dans le bucket S3, puis les envoie à `catalog` en gRPC. Une carte sans stock enregistré en reçoit 5 dans `inventory`. On peut le relancer sans risque : le `sku` évite les doublons, une image déjà copiée n'est pas téléchargée de nouveau, une carte masquée le reste et un stock déjà fixé ne change pas.

La correspondance entre une carte et un produit est dans la [spec 06](../../docs/specs/06-catalogue-et-themes.md#correspondance).

## Lancer

PostgreSQL, Garage, [catalog](../../services/catalog/README.md) et [inventory](../../services/inventory/README.md) doivent tourner. Depuis la racine :

```sh
P=@kshop/importer-pokemon-tcg
pnpm --filter $P start               # me01, me02 et sv01 : 576 cartes, moins d'une minute
pnpm --filter $P start base1 neo1    # seulement ces extensions
pnpm --filter $P start --all         # les extensions papier d'au moins 50 cartes
pnpm --filter $P test                # sans réseau
```

## Importer presque toutes les cartes

Chiffres relevés le 2026-12-23 : 188 extensions papier en français, soit 20 233 cartes. `--all` importe les 127 qui ont au moins 50 cartes sur TCGdex, soit 18 932 cartes. Les plus petites (promos, kits du dresseur) sont ignorées, mais on peut toujours les importer par leur identifiant. Les 15 extensions du jeu mobile Pocket sont exclues.

1. Prévoir 2 Go de disque. Les images occupent environ 1,4 Go.
2. Démarrer l'infrastructure, puis `catalog` dans un premier terminal et [inventory](../../services/inventory/README.md#lancer) dans un deuxième. Sur un poste neuf, suivre d'abord « Démarrer » dans le [README](../../README.md#démarrer) de la racine, pour le `.env` et les dépendances.

   ```sh
   docker compose up -d --wait
   ./deploy/local/garage-init.sh
   pnpm --filter @kshop/catalog migrate
   pnpm --filter @kshop/catalog start
   ```

3. Lancer l'import dans un troisième terminal. Compter environ 25 minutes, d'après la vitesse des 576 premières cartes. Une ligne s'affiche par extension.

   ```sh
   pnpm --filter @kshop/importer-pokemon-tcg start --all 2>&1 | tee /tmp/import.log
   ```

4. Lire la fin du journal. Si des cartes ont échoué, une ligne à la fin donne les extensions à relancer : `import these sets again: sm3 xy2`. Il suffit de les passer en arguments :

   ```sh
   pnpm --filter @kshop/importer-pokemon-tcg start sm3 xy2
   ```

5. Vérifier le nombre de cartes par extension :

   ```sh
   docker compose exec postgres psql -U catalog -d catalog \
     -c 'SELECT category, count(*) FROM products GROUP BY 1 ORDER BY 2 DESC'
   ```

Dès qu'une extension a un logo, l'accueil ne montre que celles qui en ont un. Après la mise à jour qui ajoute les logos, réimporter donc toutes les extensions de la boutique.

En cas d'interruption, relancer la même commande : elle repart du début, mais va plus vite car les images sont déjà là.

### Ce qui manquera

- Le logo de 12 des 127 extensions, dont le Set de Base (relevé le 2027-01-02). Elles n'apparaissent pas sur l'accueil, mais restent dans les filtres.
- Les images d'environ 1 870 cartes, que TCGdex n'a pas en français (relevé le 2026-12-29). Elles reçoivent l'image par défaut. Cela touche 15 extensions entières.
- Un prix Cardmarket pour environ 4 % des cartes. Elles reçoivent un prix fixe selon leur rareté.

### Choisir ses extensions

Cette commande affiche l'identifiant, le nombre de cartes et le nom de chaque extension. Celles du jeu mobile y figurent aussi : leur identifiant commence par `A`, `B` ou `P-A`. Le nombre affiché est celui annoncé par l'éditeur : TCGdex a parfois moins de cartes.

```sh
curl -s https://api.tcgdex.net/v2/fr/sets | jq -r '.[] | "\(.id)\t\(.cardCount.total)\t\(.name)"'
```

### Revenir en arrière

`catalog` ne supprime pas de produit. En local, le plus simple est de repartir de zéro. **Ces commandes effacent toute la base et toutes les images locales :**

```sh
docker compose down -v
docker compose up -d --wait
./deploy/local/garage-init.sh
pnpm --filter @kshop/catalog migrate
set -a; source .env; set +a
go run ./services/inventory migrate
```

## Variables

| Variable | Rôle |
|---|---|
| `CATALOG_GRPC_URL`, `INVENTORY_GRPC_URL` | adresses gRPC de `catalog` et `inventory` |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | bucket des images |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | clé avec droit d'écriture |
