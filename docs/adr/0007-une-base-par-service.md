# 0007 : un cluster PostgreSQL, une base et un utilisateur par service

Statut : accepté (2026-12-23)

## Problème

Chaque service doit posséder ses données. Un serveur PostgreSQL par service coûterait trop de mémoire pour ce cluster.

## Choix

- Un seul `Cluster` CloudNativePG, avec une base et un utilisateur par service, déclarés en ressources Kubernetes.
- Un utilisateur n'a de droits que sur sa base. Un service qui voudrait lire les tables d'un autre n'y arriverait pas.
- En local, un script d'initialisation de compose crée les mêmes bases.

Conséquence acceptée : une panne de ce cluster arrête tous les services. L'isolation porte sur les données, pas sur la disponibilité.

## Ce qu'on a appris

- Couper la seule base d'`inventory` a bloqué les commandes sans arrêter le catalogue. L'isolation des données aide donc aussi à limiter certaines pannes, mais pas celle du serveur entier.
- Ajouter les trois bases de M2 sur le cluster n'a demandé aucun mot de passe à créer : CloudNativePG les génère, et il a suffi d'un bloc par service dans les values.
