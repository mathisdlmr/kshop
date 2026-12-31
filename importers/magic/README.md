# importer-magic

Remplit la boutique avec les cartes Magic en français : il lit [Scryfall](https://scryfall.com/docs/api), copie les images dans Garage, enregistre les produits dans `catalog`, puis donne 5 exemplaires à chaque nouvelle carte dans `inventory`. La correspondance des champs est dans [06-catalogue-et-themes](../../docs/specs/06-catalogue-et-themes.md).

## Ouvrir une boutique Magic

`catalog` ne supprime pas de produit : dans une boutique déjà remplie, les deux jeux seraient mélangés. Ces commandes en créent donc une autre, vide, à côté de la première. Elles se lancent depuis la racine du dépôt.

1. Arrêter la boutique habituelle, qui utilise les mêmes ports. Ses données restent.

   ```sh
   docker compose --profile shop stop
   ```

2. Créer la boutique Magic. Les trois variables ne valent que dans ce terminal.

   ```sh
   export COMPOSE_PROJECT_NAME=kshop-magic THEME=magic IMPORTER=magic
   docker compose up -d --wait
   ./deploy/local/garage-init.sh
   ./deploy/local/kafka-topics.sh
   docker compose --profile shop up -d --build --wait
   docker compose run --rm --build importer            # blb et woe : 715 cartes, environ une minute
   docker compose run --rm importer dsk                # une autre extension
   ```

3. Ouvrir http://localhost:4000.

4. Revenir à la boutique habituelle. La première commande efface la boutique Magic. Garder `-p kshop-magic` : sans lui, `down -v` effacerait l'autre.

   ```sh
   docker compose -p kshop-magic --profile shop down -v
   unset COMPOSE_PROJECT_NAME THEME IMPORTER
   docker compose --profile shop start
   ```

`--all` prend toutes les extensions principales. Les plus anciennes n'existent pas en français : elles sont signalées en erreur (`HTTP 404`), et l'import continue.

## Variables

Les mêmes que l'[autre importeur](../pokemon-tcg/README.md#variables).
