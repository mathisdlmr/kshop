# 0008 : Meilisearch pour la recherche

Statut : accepté (2026-12-23), mis en œuvre en M4

## Problème

La boutique a besoin d'une recherche tolérante aux fautes, avec des filtres.

## Choix

Meilisearch : un seul binaire, sans JVM ni réglage de cluster. OpenSearch et Elasticsearch auraient convenu, au prix d'une exploitation plus lourde. La recherche intégrée de PostgreSQL aurait évité un outil, mais l'index séparé est ce qui permet de pratiquer la reconstruction depuis Kafka.

L'index n'est jamais une source de vérité. On doit pouvoir le supprimer et le reconstruire.

## Ce qu'on a appris

À compléter en fin de M4.
