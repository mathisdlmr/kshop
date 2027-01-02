# importer-arcmage

Remplit la boutique avec les cartes d'[Arcmage](https://arcmage.org), un jeu de cartes libre, en anglais. C'est le seul des trois catalogues dont la licence permet de montrer les cartes au public. L'importeur lit l'API du site, copie les images dans Garage, enregistre les produits dans `catalog`, puis donne 5 exemplaires à chaque nouvelle carte dans `inventory`. La correspondance des champs est dans [06-catalogue-et-themes](../../docs/specs/06-catalogue-et-themes.md).

## Ouvrir une boutique Arcmage

`catalog` ne supprime pas de produit, et le bucket garde ses images : il faut une boutique vide, à côté de la première. Ces commandes se lancent depuis la racine du dépôt.

1. Arrêter la boutique habituelle, qui utilise les mêmes ports. Ses données restent.

   ```sh
   docker compose --profile shop stop
   ```

2. Créer la boutique Arcmage. Les trois variables ne valent que dans ce terminal.

   ```sh
   export COMPOSE_PROJECT_NAME=kshop-arcmage THEME=arcmage IMPORTER=arcmage
   docker compose up -d --wait
   ./deploy/local/garage-init.sh
   ./deploy/local/kafka-topics.sh
   docker compose --profile shop up -d --build --wait
   docker compose run --rm --build importer            # les 5 séries : 448 cartes
   docker compose run --rm importer "Shadow Waves"     # une seule série
   ```

3. Ouvrir http://localhost:4000.

4. Revenir à la boutique habituelle. La première commande efface la boutique Arcmage. Garder `-p kshop-arcmage` : sans lui, `down -v` effacerait l'autre.

   ```sh
   docker compose -p kshop-arcmage --profile shop down -v
   unset COMPOSE_PROJECT_NAME THEME IMPORTER
   docker compose --profile shop start
   ```

## Variables

Les mêmes que l'[importeur pokemon-tcg](../pokemon-tcg/README.md#variables).
