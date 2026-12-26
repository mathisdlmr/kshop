# 0001 : un seul dépôt Git, un seul module Go

Statut : accepté (2026-12-23)

## Problème

Changer un contrat gRPC touche plusieurs services écrits dans trois langages. Avec un dépôt par service, une seule personne devrait coordonner plusieurs PR et versions.

## Choix

- Tout vit dans `kshop`. Un changement de contrat et ses utilisations tiennent dans une PR.
- Les services Go partagent un `go.mod` à la racine. Cela évite `go.work`, les directives `replace` et des versions différentes d'une même bibliothèque.
- Le code généré depuis les `.proto` est commité dans `contracts/gen`. On peut lire et lancer un service sans installer buf, et la CI vérifie qu'il est à jour.

Conséquence acceptée : une mise à jour de bibliothèque Go concerne tous les services Go à la fois.

## Ce qu'on a appris

- Un changement de contrat et ses utilisations ont bien tenu dans une seule PR. Pour déployer, toutes les images ont le même tag, celui du commit : la question « quelles versions vont ensemble ? » ne se pose pas.
- Le déploiement reste réparti sur deux dépôts. Le chart est ici et le tag dans `k3s-project`, donc l'ordre des fusions compte ([spec 07](../specs/07-deploiement.md)).
