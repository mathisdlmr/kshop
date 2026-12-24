# Chart de kshop

Tout ce qu'il faut à la boutique sur le cluster : les services, leur base, leurs secrets et leurs règles réseau. Argo CD l'installe depuis `k3s-project`, qui fournit les quatre valeurs laissées vides ici.

## Valeurs à fournir

| Valeur | Rôle |
|---|---|
| `tag` | commit publié par la CI, le même pour toutes les images |
| `hostname` | adresse de la boutique, déjà protégée par Cloudflare Access |
| `secretsPath` | dossier des secrets dans Infisical |
| `s3Endpoint` | adresse de Garage |

## Fichiers

| Fichier de `templates/` | Contenu |
|---|---|
| `services.yaml` | un Deployment et un Service par entrée de `services` |
| `database.yaml` | PostgreSQL, une base et un utilisateur par service, les sauvegardes |
| `importer.yaml` | l'importeur, qui ne démarre jamais seul |
| `secrets.yaml` | les secrets lus dans Infisical |
| `ingress.yaml` | l'adresse publique |
| `network-policy.yaml` | qui a le droit d'appeler qui |
| `_helpers.tpl` | ce que tous les pods ont en commun |

`rules/` contient les alertes de Prometheus et `dashboards/` le tableau de bord de Grafana. Seule la boutique locale les lit pour l'instant, le chart les installera à la tâche 2.14.

Ajouter un service revient à ajouter un bloc dans `values.yaml`, où chaque champ est expliqué.

Retirer un service laisse sa base dans PostgreSQL : rien n'est perdu, et on la supprime à la main si elle ne sert plus.

## Secrets attendus dans Infisical

Sous `secretsPath` :

| Chemin | Droits de la clé dans Garage |
|---|---|
| `garage/gateway/` | lecture sur `kshop-images` |
| `garage/importer/` | lecture et écriture sur `kshop-images` |
| `garage/backups/` | lecture et écriture sur `kshop-pg-backups` |

Chaque dossier contient `ACCESS_KEY_ID` et `SECRET_ACCESS_KEY`. Les images Docker sont publiques, comme le dépôt : aucun jeton GitHub n'est nécessaire.

Pour créer les buckets et les clés, avec la commande `garage` reliée au serveur :

```sh
garage bucket create kshop-images
garage bucket create kshop-pg-backups
for name in gateway importer backups; do garage key create "kshop-$name"; done   # affiche les clés
garage bucket allow kshop-images --read --key kshop-gateway
garage bucket allow kshop-images --read --write --key kshop-importer
garage bucket allow kshop-pg-backups --read --write --key kshop-backups
```

## Importer des cartes

```sh
kubectl -n kshop create job import-1 --from=cronjob/importer
kubectl -n kshop logs -f job/import-1
```

Sans réglage, trois extensions sont importées. Pour tout importer, mettre `importer.args: [--all]` dans les values.

## Vérifier

```sh
helm lint deploy/chart -f deploy/chart/ci-values.yaml
helm template kshop deploy/chart -f deploy/chart/ci-values.yaml
```

La CI compare ensuite le résultat aux schémas de Kubernetes et des opérateurs avec kubeconform.
