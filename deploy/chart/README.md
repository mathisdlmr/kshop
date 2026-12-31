# Chart de kshop

Tout ce qu'il faut à la boutique sur le cluster : les services, leur base, leurs secrets et leurs règles réseau. Argo CD l'installe depuis `k3s-project`, qui fournit les valeurs laissées vides ici.

## Valeurs à fournir

| Valeur | Rôle |
|---|---|
| `tag` | commit publié par la CI, le même pour toutes les images |
| `hostname` | adresse de la boutique, déjà protégée par Cloudflare Access |
| `authHostname` | adresse de Keycloak, protégée de la même façon |
| `secretsPath` | dossier des secrets dans Infisical |
| `s3Endpoint` | adresse de Garage |
| `otlpEndpoint` | où envoyer les traces ; facultative |
| `emailFrom` | expéditeur des emails, par exemple `kshop <boutique@votre-domaine>`. Ils partent alors vraiment, par Resend. Facultative, Mailpit les garde sans elle ([ADR 0020](../../docs/adr/0020-vrais-emails-avec-resend.md)) |
| `prometheusUrl` | où KEDA lit le travail en attente ; facultative, un pod par service sans elle |
| `kafka.catalogPartitions` | nombre de `search` qui peuvent lire Kafka en même temps, 1 par défaut. Ne pas le changer sans supprimer le topic d'abord ([ADR 0018](../../docs/adr/0018-mise-a-l-echelle.md)) |

## Fichiers

| Fichier de `templates/` | Contenu |
|---|---|
| `services.yaml` | un Deployment et un Service par entrée de `services` |
| `scaling.yaml` | les règles de KEDA pour `payment` et `search` |
| `relays.yaml` | un `outbox-relay` par service qui envoie des messages |
| `rabbitmq.yaml` | RabbitMQ, géré par son opérateur |
| `kafka.yaml` | Kafka et ses topics, gérés par Strimzi |
| `meilisearch.yaml` | l'index de la recherche |
| `keycloak.yaml` | les comptes et la connexion |
| `redis.yaml` | les paniers |
| `mailpit.yaml` | les emails, gardés au lieu d'être envoyés. Absent avec `emailFrom` |
| `monitoring.yaml` | ce que Prometheus doit lire, les alertes et le tableau de bord |
| `database.yaml` | PostgreSQL, une base et un utilisateur par service et pour Keycloak, les sauvegardes |
| `importer.yaml` | l'importeur, qui ne démarre jamais seul |
| `secrets.yaml` | les secrets lus dans Infisical |
| `ingress.yaml` | les deux adresses publiques |
| `network-policy.yaml` | qui a le droit d'appeler qui |
| `_helpers.tpl` | ce que tous les pods ont en commun |

`rules/` contient les alertes de Prometheus et `dashboards/` le tableau de bord de Grafana. `keycloak/` contient les réglages de Keycloak. La boutique locale lit les mêmes fichiers.

Ajouter un service revient à ajouter un bloc dans `values.yaml`, où chaque champ est expliqué.

Retirer un service laisse sa base dans PostgreSQL : rien n'est perdu, et on la supprime à la main si elle ne sert plus.

Le cluster doit déjà avoir CloudNativePG, External Secrets, Cilium, la pile Prometheus, le [RabbitMQ Cluster Operator](https://www.rabbitmq.com/kubernetes/operator/operator-overview) et [Strimzi](https://strimzi.io/), qui doit surveiller le namespace `kshop`. [KEDA](https://keda.sh/) n'est nécessaire qu'avec `prometheusUrl`. S'il manque un opérateur, Argo CD refuse toute la mise à jour et laisse tourner l'ancienne version.

## Secrets attendus dans Infisical

Sous `secretsPath` :

| Chemin | Droits de la clé dans Garage |
|---|---|
| `garage/gateway/` | lecture sur `kshop-images` |
| `garage/importer/` | lecture et écriture sur `kshop-images` |
| `garage/backups/` | lecture et écriture sur `kshop-pg-backups` |

Chaque dossier contient `ACCESS_KEY_ID` et `SECRET_ACCESS_KEY`. S'y ajoutent trois mots de passe à inventer, par exemple avec `openssl rand -hex 32` : `keycloak/CLIENT_SECRET`, celui de la gateway auprès de Keycloak, et `keycloak/ADMIN_PASSWORD`, celui de l'administrateur. Keycloak enregistre les siens à son premier démarrage : les changer ensuite dans Infisical ne suffit pas. Le troisième est `meilisearch/MASTER_KEY`, partagé par Meilisearch et `search`. Avec `emailFrom`, il faut aussi `resend/API_KEY`, une clé de [Resend](https://resend.com/) limitée à l'envoi. Les images Docker sont publiques, comme le dépôt : aucun jeton GitHub n'est nécessaire.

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

Sans réglage, toutes les extensions papier d'au moins 50 cartes sont importées. Pour en choisir, mettre leurs noms dans les values, par exemple `importer.args: [sv01, sv02]`.

## Comptes et emails

Chacun crée son compte avec « Enregistrement », sur la page de connexion. Pour donner ensuite le rôle `admin`, remplacer l'adresse et lancer :

```sh
kubectl -n kshop exec -i deploy/keycloak -- bash -s personne@example.com <<'EOF'
kcadm() { /opt/keycloak/bin/kcadm.sh "$@" --config /tmp/kcadm.config; }
kcadm config credentials --server http://localhost:8080 --realm master --user kshop --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
kcadm add-roles -r kshop --uusername "$1" --rolename admin
rm /tmp/kcadm.config
EOF
```

La personne doit se déconnecter puis se reconnecter. `keycloak/realm.json` n'est lu qu'une fois, quand le royaume n'existe pas encore. Un changement fait plus tard dans ce fichier est donc à refaire avec `kcadm`.

Sans `emailFrom`, les emails se lisent sur http://localhost:8025 après cette commande :

```sh
kubectl -n kshop port-forward deploy/mailpit 8025
```

Pour envoyer de vrais emails :

1. Vérifier le domaine de l'expéditeur dans Resend, et créer une clé limitée à l'envoi.
2. L'enregistrer dans Infisical, sous `resend/API_KEY`.
3. Supprimer de Keycloak les comptes dont l'adresse n'existe pas, avec les commandes ci-dessous. Trop d'emails refusés font bloquer le domaine.
4. Donner `emailFrom` dans les values, puis passer une commande avec une adresse à soi.

Si l'email n'arrive pas, `kubectl -n kshop logs deploy/notification` donne le code d'erreur de Resend. S'il dit `email sent`, Resend a accepté l'email : la suite se lit dans son tableau de bord.

Lister les comptes, puis en supprimer un, sans retour possible :

```sh
kubectl -n kshop exec -i deploy/keycloak -- bash -s adresse@a-supprimer.com <<'EOF'
kcadm() { /opt/keycloak/bin/kcadm.sh "$@" --config /tmp/kcadm.config; }
kcadm config credentials --server http://localhost:8080 --realm master --user kshop --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
kcadm get users -r kshop -q max=1000 --fields email --format csv --noquotes
id=$(kcadm get users -r kshop -q "email=$1" -q exact=true --fields id --format csv --noquotes)
[ -n "$id" ] && kcadm delete "users/$id" -r kshop
rm /tmp/kcadm.config
EOF
```

Une première fois avec une adresse inconnue, ces commandes ne font que lister.

## Vérifier

```sh
helm lint deploy/chart -f deploy/chart/ci-values.yaml
helm template kshop deploy/chart -f deploy/chart/ci-values.yaml
helm template kshop deploy/chart -f deploy/chart/ci-values.yaml --set 'emailFrom=kshop <shop@example.com>'
```

La CI compare ensuite le résultat aux schémas de Kubernetes et des opérateurs avec kubeconform.
