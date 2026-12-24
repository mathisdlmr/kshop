# 0012 : gRPC entre les services, avec un contrat écrit d'abord

Statut : accepté (2026-12-24)

## Problème

L'[ADR 0002](0002-un-role-par-outil.md) réserve gRPC aux appels qui attendent une réponse. Il reste à dire comment on s'en sert, pour que les services suivants, en TypeScript, en Go puis en Python, fassent pareil.

## Choix

- Le fichier `.proto` est écrit et relu avant le code. `buf` le vérifie et génère les types, qui sont commités dans `contracts/gen`. La CI échoue s'ils ne correspondent plus.
- Chaque appel échoue après 2 secondes, sans nouvelle tentative. Une panne se voit tout de suite, et un service lent ne bloque pas les autres.
- Le client se reconnecte au moins toutes les 5 secondes.
- Un service signale ses erreurs avec les codes gRPC. Seule la gateway les traduit en HTTP.
- Ces réglages sont dans `packages/nest-kit/src/grpc.ts`, partagés par le serveur et ses clients.

Autre option : du REST en JSON partout. On pourrait tout essayer avec `curl` et il n'y aurait rien à générer. En revanche, rien n'empêcherait deux services de comprendre un champ différemment, surtout avec trois langages.

Le navigateur garde du REST : il ne parle pas gRPC sans un intermédiaire de plus.

## Ce qu'on a appris

- Le contrat est le vrai gain. Écrire `sale_mode` dans le `.proto` a obligé à décider ce que veut dire « non précisé » avant de coder l'importeur.
- La taille compte peu ici. Une page de 24 produits pèse 6,0 Ko en gRPC et 9,9 Ko si on écrit le même message en JSON. En local, elle met 13 ms (médiane) en gRPC et 19 ms à travers la gateway.
- Les réglages par défaut ne conviennent pas à un service. Sans délai, un appel peut attendre sans fin. Après une longue panne, le client pouvait attendre jusqu'à 2 minutes avant de se reconnecter. À l'arrêt, NestJS coupait les appels en cours.
- En `proto3`, un champ absent et un champ à zéro se ressemblent. D'où la valeur `SALE_MODE_UNSPECIFIED`, qui n'est jamais renvoyée.
- Un entier `int64` dépasse ce qu'un nombre JavaScript représente exactement. `catalog` refuse donc les prix au-delà de 2^53.
- Une connexion gRPC reste ouverte et sert à tous les appels. Avec plusieurs copies de `catalog`, le Service Kubernetes enverrait donc tout à la même. À traiter le jour où un service aura deux copies.
