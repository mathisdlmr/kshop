# 0009 : les images passent par la gateway

Statut : accepté (2026-12-23)

## Problème

Le cadrage prévoit d'exposer le bucket par le point d'accès web de Garage, sur le réseau privé, et d'y faire pointer `image_url`. Sur le homelab, cela ne marche pas en l'état :

- le navigateur d'une personne qui arrive par Cloudflare n'a pas accès au réseau privé ;
- les règles réseau du homelab ouvrent l'API S3 de Garage aux nœuds, mais pas son point d'accès web ;
- les pods n'ont pas accès au réseau privé par défaut.

## Choix

La gateway lit l'image dans Garage par l'API S3 (port 3900, déjà utilisé par khoster) et la renvoie sur `GET /api/images/:key`, avec un en-tête de cache long. `image_url` est un chemin relatif, identique en local et sur le cluster. La clé S3 est en lecture seule et `:key` n'accepte que `[A-Za-z0-9.-]+\.webp`.

Le coût est d'une vingtaine de lignes et du trafic d'images dans la gateway, négligeable ici.

Autre option : ouvrir le port du point d'accès web dans les règles réseau du homelab, puis faire relayer ce chemin par Traefik. La gateway aurait une route de moins, au prix de trois réglages d'infra à maintenir.

## Ce qu'on a appris

- Sur le cluster, l'exception réseau vers Garage et une clé en lecture seule ont suffi. Aucun réglage de Traefik n'a été nécessaire.
- L'en-tête de cache ne doit être posé qu'en cas de succès. Sinon, le navigateur garde une erreur pendant 30 jours.
- La gateway ne démarre pas s'il manque une variable. Une clé vide dans Infisical s'est donc vue au premier déploiement, avec le nom de la variable dans les logs.
