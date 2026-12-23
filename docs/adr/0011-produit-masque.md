# 0011 : `sale_mode = hidden` remplace `product.deleted`

Statut : accepté (2026-12-23)

## Problème

Le cadrage prévoit un événement `product.deleted`, mais `catalog` n'a aucune opération de suppression. En ajouter une dépasserait la limite de quatre opérations. Supprimer une ligne poserait aussi la question des commandes et collections qui la citent.

## Choix

Un produit retiré de la vente passe à `sale_mode = hidden` par `UpsertProduct`. Le champ est facultatif, pour qu'un nouvel import ne remette pas le produit en vente. Kafka ne transporte que `product.upserted`, et `search` retire de l'index un produit masqué. La compaction de `catalog.events` fonctionne sans message de suppression particulier.

## Ce qu'on a appris

À compléter en fin de M4.
