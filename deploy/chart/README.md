# Chart de kshop

Tout ce qu'il faut à la boutique sur le cluster : les services, leur base, leurs secrets et leurs règles réseau. Argo CD l'installe depuis `k3s-project`, qui fournit les valeurs laissées vides ici.

## Valeurs à fournir

| Valeur | Rôle |
|---|---|
| `tag` | commit publié par la CI, le même pour toutes les images |
| `hostname` | adresse de la boutique, déjà protégée par Cloudflare Access |
| `secretsPath` | dossier des secrets dans Infisical |
| `s3Endpoint` | adresse de Garage |
| `otlpEndpoint` | où envoyer les traces ; facultative |

## Fichiers

| Fichier de `templates/` | Contenu |
|---|---|
| `services.yaml` | un Deployment et un Service par entrée de `services` |
| `relays.yaml` | un `outbox-relay` par service qui envoie des messages |
| `rabbitmq.yaml` | RabbitMQ, géré par son opérateur |
| `monitoring.yaml` | ce que Prometheus doit lire, les alertes et le tableau de bord |
| `database.yaml` | PostgreSQL, une base et un utilisateur par service, les sauvegardes |
| `importer.yaml` | l'importeur, qui ne démarre jamais seul |
| `secrets.yaml` | les secrets lus dans Infisical |
| `ingress.yaml` | l'adresse publique |
| `network-policy.yaml` | qui a le droit d'appeler qui |
| `_helpers.tpl` | ce que tous les pods ont en commun |

`rules/` contient les alertes de Prometheus et `dashboards/` le tableau de bord de Grafana. La boutique locale lit les mêmes fichiers.

Ajouter un service revient à ajouter un bloc dans `values.yaml`, où chaque champ est expliqué.

Retirer un service laisse sa base dans PostgreSQL : rien n'est perdu, et on la supprime à la main si elle ne sert plus.

Le cluster doit déjà avoir CloudNativePG, External Secrets, Cilium, la pile Prometheus et le [RabbitMQ Cluster Operator](https://www.rabbitmq.com/kubernetes/operator/operator-overview). S'il manque un opérateur, Argo CD refuse toute la mise à jour et laisse tourner l'ancienne version.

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
kubectl -n kshop create job import-2 --from=cronjob/importer
kubectl -n kshop logs -f job/import-2
```

Attendre que `catalog` et `inventory` soient prêts (`kubectl -n kshop get pods`), sinon l'import s'arrête aussitôt. Changer le numéro à chaque import : un Job terminé garde son nom.

Sans réglage, trois extensions sont importées. Pour tout importer, mettre `importer.args: [--all]` dans les values.

## Vérifier

```sh
helm lint deploy/chart -f deploy/chart/ci-values.yaml
helm template kshop deploy/chart -f deploy/chart/ci-values.yaml
```

La CI compare ensuite le résultat aux schémas de Kubernetes et des opérateurs avec kubeconform.
