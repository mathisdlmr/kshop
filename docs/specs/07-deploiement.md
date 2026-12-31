# Déploiement et observabilité

Le cluster est un k3s 1.37.4 de deux nœuds, piloté par Argo CD depuis le dépôt `k3s-project`. Les adresses et chemins internes ne sont pas recopiés ici : voir `CLAUDE.local.md`.

## Ce qui existe déjà

Vérifié sur le cluster le 2026-12-23 : Argo CD, Cilium, Traefik, cert-manager, External Secrets (Infisical), Longhorn, CloudNativePG avec le plugin Barman Cloud, kube-prometheus-stack, Loki, Tempo, Alloy, et Garage sur le NAS. kshop réutilise tout cela et n'installe pas de seconde pile d'observabilité.

Le RabbitMQ Cluster Operator a été ajouté en M2, avec son manifeste officiel, car il n'a pas de chart Helm.

Strimzi arrive en M4. KEDA sera installé en M6.

## Forme du déploiement

- Tout kshop vit dans le namespace `kshop`. Les opérateurs ont le leur.
- `deploy/chart/` est un seul chart Helm ([son README](../../deploy/chart/README.md)). Un même modèle produit le Deployment et le Service de chaque entrée de `services` dans `values.yaml` : ajouter un service revient à ajouter un bloc de values.
- L'Application Argo CD et les values du homelab sont dans `k3s-project`, comme pour khoster. La CI n'écrit pas dans ce dépôt.
- Les migrations s'exécutent dans un initContainer du service concerné.
- L'importeur est un CronJob suspendu, lancé à la main ([commande](../../deploy/chart/README.md)).
- Une base et un utilisateur par service, créés par CloudNativePG, qui génère aussi le mot de passe. Aucun n'est à ranger dans Infisical. C'est pareil pour RabbitMQ : son opérateur écrit l'adresse et le mot de passe dans un Secret.
- RabbitMQ a un seul nœud. Un redémarrage coupe les messages 71 secondes : moins de 10 pour l'arrêt, le reste pour le démarrage. Une commande passée pendant ce temps a abouti (mesuré le 2026-12-24 dans un cluster d'essai).
- Son disque fait 5 Gio, parce que RabbitMQ refuse les messages quand il reste moins de 2 Go.
- Un pod qui s'arrête répond encore 5 secondes, le temps que le trafic parte ailleurs. Mesuré le 2026-12-24 dans un cluster d'essai : 4 872 requêtes pendant un redéploiement, aucune perdue.
- Un service qui consomme RabbitMQ (M2) peut mettre 45 secondes à s'arrêter : 30 pour le message en cours, 13,5 mesurées avec un RabbitMQ figé (29 en tout pour `order`, en NestJS). S'y ajoutent 5 secondes de `preStop` et jusqu'à 15 pour fermer les connexions à une base figée. Si le collecteur de traces ne répond pas, l'envoi des dernières traces prend environ 2 secondes de plus. Son `terminationGracePeriodSeconds` sera donc de 75. Un relais s'arrête en 16 secondes quand RabbitMQ manque de mémoire (mesuré), donc 60 lui suffisent.
- Argo CD suit le chart de `main`, mais le tag des images est figé dans `k3s-project`. Un nouveau service entre donc dans le chart avec la PR qui change ce tag, sinon le cluster demande une image qui n'existe pas. Ordre pour M2 : installer l'opérateur RabbitMQ, attendre que son Application soit `Healthy`, fusionner le chart, puis changer le tag. Entre les deux dernières étapes, les nouveaux pods attendent leur image et l'ancienne version continue de répondre. Il reste ensuite à relancer l'import, qui donne un stock aux cartes déjà présentes.
- Ordre pour M3 : Cloudflare Access sur l'adresse de Keycloak, les deux secrets dans Infisical, le chart, puis une PR dans `k3s-project` avec `authHostname` et le nouveau tag. Tant que `authHostname` manque, Argo CD refuse le nouveau chart et laisse tourner l'ancienne version.
- Ordre pour M4 : installer Strimzi et attendre que son Application soit `Healthy`, ajouter `meilisearch/MASTER_KEY` dans Infisical, fusionner le chart, changer le tag, puis relancer l'import. Entre la fusion du chart et le nouveau tag, `catalog-relay` tourne avec l'ancienne image et cherche une table qui n'existe pas encore : il l'écrit dans ses logs, sans conséquence. Les produits créés avant M4 n'ont jamais été publiés dans Kafka : sans cet import, la recherche reste vide.
- Ordre pour M5, une fois M4 en place : fusionner le chart, puis la PR de `k3s-project` avec le nouveau tag et le droit pour `auction` de joindre Alloy. Entre les deux, `auction` attend son image et la boutique continue avec l'ancienne version. `auction-relay` démarre et écrit dans ses logs que la table `outbox` manque, sans conséquence. Il n'y a ni opérateur ni secret à ajouter.
- Ordre pour M6 :
  1. Fusionner la première PR de `k3s-project` : KEDA, et le nouveau tag. Attendre que l'Application `keda` soit `Healthy` et que `search` tourne avec ce tag : l'ancien lecteur ne supporte pas plusieurs pods.
  2. Supprimer l'ancien topic. Ses messages sont effacés, l'index de la recherche reste. `catalog-relay` doit être arrêté aussi : il ne reconnaît pas un topic recréé pendant qu'il tourne, et n'enverrait plus rien. Redémarrer `search` avant l'étape 3, pour que la recherche marche même si KEDA ne joint pas Prometheus.

     ```sh
     kubectl -n argocd annotate application kshop argocd.argoproj.io/skip-reconcile=true   # pause
     kubectl -n kshop scale deploy/search deploy/catalog-relay --replicas=0
     kubectl -n kshop wait --for=delete pod -l 'app.kubernetes.io/name in (search, catalog-relay)' --timeout=90s
     kubectl -n kshop delete kafkatopic catalog.events
     kubectl -n kshop scale deploy/search --replicas=1
     ```

  3. Fusionner la seconde PR, qui donne `prometheusUrl` et `kafka.catalogPartitions: 3`, puis enlever la pause : `kubectl -n argocd annotate application kshop argocd.argoproj.io/skip-reconcile-`. Strimzi recrée le topic et `catalog-relay` redémarre. Après une minute, `kubectl -n kshop get hpa` doit afficher un nombre dans `TARGETS`. `<unknown>` veut dire que KEDA ne lit pas Prometheus : regarder sa règle réseau.
  4. Relancer l'import, qui publie à nouveau tous les produits, puis vérifier que tous les `LAG` du groupe `search` finissent à 0.
- Sans `prometheusUrl`, le chart ne demande rien à KEDA et chaque service garde un pod. Avec, KEDA doit déjà être installé, sinon Argo CD refuse toute la mise à jour.
- Essai du 2026-12-31, avec KEDA 2.21.2 sur Kubernetes 1.37.4, une version que KEDA n'annonce pas encore : 30 paiements lents et 1 500 produits d'un coup. `payment` et `search` sont passés à 3 pods en une minute environ. Les 31 commandes ont été confirmées en 2 min 06, au lieu de 5 minutes avec un seul pod. Les pods en trop sont partis 5 minutes plus tard. Les règles réseau de Cilium n'ont pas été essayées.
- Kafka a un seul nœud. Redémarré pendant l'arrivée de 10 produits, il les avait tous transmis à la recherche 30 secondes plus tard (mesuré le 2026-12-29 dans un cluster d'essai). Les événements attendent dans l'outbox.
- Strimzi crée les règles réseau entre ses propres pods. Le chart lui donne seulement la liste des services qui peuvent utiliser Kafka.
- Supprimer un `KafkaTopic` du chart supprime ses événements.
- Keycloak est dans le chart de kshop, avec sa base dans le même PostgreSQL : il est sauvegardé avec le reste. Seules ses pages de connexion passent par l'Ingress (`/realms/kshop` et `/resources`). La boutique locale lit le même fichier de réglages (`deploy/chart/keycloak/realm.json`). Les deux comptes d'essai restent en local, car leurs mots de passe sont publics.
- Redis écrit les paniers sur un disque de 1 Gio. Mailpit garde les emails en mémoire et les perd au redémarrage. Avec Resend, il n'est pas installé ([ADR 0020](../adr/0020-vrais-emails-avec-resend.md)).
- Pas de `livenessProbe` : redémarrer un service ne répare pas une base en panne, et Kubernetes relance déjà un processus qui s'arrête.

Chaque pod respecte le profil `restricted`. Keycloak est le seul à ne pas avoir un système de fichiers en lecture seule parmi les composants du chart, car il prépare ses fichiers au démarrage. Les pods de nos services ont en plus les réglages suivants : utilisateur non root, système de fichiers en lecture seule, aucune capability, `automountServiceAccountToken: false`. Il a des `requests` CPU et mémoire et une limite mémoire, sans limite CPU.

## Modifications nécessaires dans `k3s-project`

Un push sur ce dépôt déploie immédiatement. Ces changements sont donc préparés dans une PR, relue et fusionnée à la main. Claude ne la fusionne jamais.

| Changement | Jalon |
|---|---|
| AppProject `kshop`, Application, values, deploy key du dépôt (les images sont publiques, sans secret) | M1 |
| Exception à `deny-private-egress` pour joindre Garage sur le port 3900, comme pour khoster | M1 |
| Buckets `kshop-images` et `kshop-pg-backups`, et trois clés dans Infisical : lecture des images (`gateway`), écriture des images (`importer`), sauvegardes (`backups`) | M1 |
| Cloudflare Access pour `kshop.mdlmr.fr`, à ajouter avant l'Ingress | M1 |
| Autoriser `kshop` à joindre Alloy (OTLP) dans `monitoring` | M2 |
| RabbitMQ Cluster Operator (cert-manager requis, déjà présent) | M2 |
| Laisser Grafana chercher des tableaux de bord dans le namespace `kshop` | M2 |
| Cloudflare Access pour `kshop-auth.mdlmr.fr`, `authHostname` et le nouveau tag dans les values, deux secrets de Keycloak dans Infisical | M3 |
| Autoriser `cart` et `notification` à joindre Alloy | M3 |
| Strimzi, et le droit pour le projet Argo CD `infra` d'écrire dans le namespace `kshop` (le chart de l'opérateur y crée ses permissions) | M4 |
| Autoriser `search`, `collection` et `analytics` à joindre Alloy, `meilisearch/MASTER_KEY` dans Infisical, le nouveau tag | M4 |
| Autoriser `auction` à joindre Alloy, le nouveau tag | M5 |
| KEDA, le droit pour lui de lire Prometheus, `prometheusUrl` et `kafka.catalogPartitions` dans les values, le nouveau tag | M6 |
| Domaine d'envoi vérifié chez Resend, `resend/API_KEY` dans Infisical, `emailFrom` et le nouveau tag dans les values | M7 |

Le nom `auth.kshop.mdlmr.fr` ne marcherait pas : le certificat ne couvre qu'un niveau de sous-domaine.

## Exposition et réseau

Tout Ingress du homelab est public par le tunnel Cloudflare. La boutique passe donc derrière Cloudflare Access avant son premier déploiement ([ADR 0010](../adr/0010-acces-prive.md)).

- `kshop.mdlmr.fr/api` va à `gateway`, le reste à `web`.
- Une `CiliumNetworkPolicy` ferme toutes les entrées du namespace par défaut, puis ouvre chaque flux de [01-architecture](01-architecture.md) un par un. Seuls `web`, `gateway` et `keycloak` reçoivent du trafic de Traefik.
- Les interfaces RabbitMQ et Mailpit ne sont pas exposées : on utilise `kubectl port-forward`. L'administration de Keycloak ne l'est pas non plus. Son interface ne marche pas par port-forward, car elle se connecte toujours par l'adresse publique (essayé). On passe donc par sa [ligne de commande](../../deploy/chart/README.md#comptes-et-emails).

## Mémoire

Le 2026-12-23, il reste environ 17 Gio non réservés, dont un peu plus de 6 sur le premier nœud et 10 sur le second. C'est un peu moins que les 20 Go prévus. Les valeurs suivantes sont des estimations, à corriger avec les mesures de Prometheus. Premier relevé, le 2026-12-24, quelques minutes après le déploiement : 73 Mio pour `catalog`, 60 pour `gateway`, 51 pour `web` et 88 pour PostgreSQL. Dans un cluster d'essai, le même jour : 123 Mio pour RabbitMQ, 34 pour son opérateur, 86 pour `order`, 12 pour `inventory` et `payment`, 12 à 28 par relais. Sur le vrai cluster, le lendemain, les valeurs sont proches (142 pour RabbitMQ). Pour M3, le 2026-12-27, juste après le déploiement : 663 Mio pour Keycloak, 89 pour `cart`, 70 pour `notification`, 7 pour Redis et 6 pour Mailpit. Pour M4, dans un cluster d'essai le 2026-12-29 : 558 Mio pour Kafka, 240 pour Strimzi, 174 pour le topic operator, 199 pour la mesure du retard, 58 pour Meilisearch avec 300 produits, 44 pour `analytics`, 6 à 9 pour `search`, `collection` et chaque relais.

| Composant | `requests` mémoire | Jalon |
|---|---|---|
| PostgreSQL (1 instance) | 1 Gio | M1 |
| web, gateway, catalog | 3 × 256 Mio | M1 |
| RabbitMQ (1 nœud) et son opérateur | 256 + 64 Mio | M2 |
| order, inventory, payment, 3 relais | 256 + 5 × 64 Mio | M2 |
| Keycloak | 1 Gio | M3 |
| Redis, Mailpit, cart, notification | 512 Mio | M3 |
| Kafka (1 nœud), Strimzi, topic operator, mesure du retard | 1 Gio + 3 × 256 Mio | M4 |
| Meilisearch, search, collection, analytics, 1 relais | 256 + 4 × 64 Mio | M4 |
| auction, 1 relais | 320 Mio | M5 |
| KEDA (3 pods), et les pods ajoutés à `payment` et `search` | 300 Mio + 4 × 64 Mio au plus | M6 |
| Total | environ 7,5 Gio | |

RabbitMQ et Kafka n'ont qu'un nœud. Ils sont donc indisponibles pendant un redémarrage, ce que l'outbox et les files absorbent. Avec deux machines, un second nœud n'apporterait pas de majorité.

## Observabilité

L'objectif tient en une phrase : retrouver tout le parcours d'une commande à partir de son identifiant.

- Traces OpenTelemetry en OTLP vers Alloy, puis Tempo. En local, l'image `grafana/otel-lgtm` remplace toute la pile.
- Le contexte de trace traverse l'outbox grâce à la colonne `traceparent`. Sans elle, la trace s'arrêterait à l'écriture en base.
- L'attribut `order.id` est posé sur les spans et `order_id` sur les logs. Chaque log écrit pendant un traitement porte aussi le `trace_id`. Le relais écrit le `traceparent`, qui le contient. Le détail est dans l'[ADR 0013](../adr/0013-traces.md).
- La variable `OTEL_EXPORTER_OTLP_ENDPOINT` active l'envoi. Sur le cluster, elle vient de la valeur `otlpEndpoint` du chart.

| Mesure | Source | Alerte |
|---|---|---|
| Commandes en attente (`PENDING` ou `RESERVED`) | jauges `kshop_orders_pending` (nombre) et `kshop_orders_oldest_pending_seconds` (âge) de `order` | la plus ancienne attend depuis plus de 10 min |
| Commandes annulées, par motif | compteur `kshop_orders_cancelled_total` de `order` | non |
| Taille des files et des DLQ | plugin Prometheus de RabbitMQ | DLQ non vide |
| Retard des lecteurs Kafka | `kafka_consumergroup_lag`, donnée par `kafka_exporter` en local et par les « Extra Metrics » de Strimzi sur le cluster | des messages attendent et le lecteur n'avance plus depuis 5 à 10 min |

Prometheus lit la page `/metrics` de chaque service. Les services n'ont donc pas à savoir où sont les mesures, à l'inverse des traces, qu'ils envoient eux-mêmes. Les deux jauges sont lues dans la base à chaque passage : elles restent justes après un redémarrage.

Pour RabbitMQ, la page à lire est `/metrics/detailed?family=queue_coarse_metrics`, sur le port 15692. La page `/metrics` additionne toutes les files et ne montre pas une DLQ.

Pour Kafka, la mesure est prise à l'extérieur des services : un lecteur arrêté ne peut pas annoncer son propre retard. L'alerte ne regarde pas la taille du retard, car un gros import en crée un pendant 20 minutes sans que rien ne soit cassé.

Les alertes sont dans `deploy/chart/rules/` et le tableau de bord dans `deploy/chart/dashboards/`. La boutique locale et le chart lisent les mêmes fichiers. Sur le cluster, un `PodMonitor` dit à Prometheus quoi lire, et une règle réseau lui ouvre les ports de santé et le port 15692 de RabbitMQ. Pour Kafka, Strimzi ouvre lui-même le port 9404.

Les cas où les alertes de kshop se taisent :

- Prometheus ne peut plus lire `order`, par exemple parce que sa base est en panne. `KshopOrderStuck` s'éteint même si elle était active. Sur le cluster, l'alerte `TargetDown` déjà en place prend le relais après 10 minutes. En local, rien ne le signale.
- Un service s'arrête juste après le paiement. La commande est `CONFIRMED`, mais son stock reste réservé jusqu'au redémarrage, où tout repart seul.
- Kafka, ou le programme qui mesure le retard, est arrêté. `KshopReaderStopped` ne dit plus rien de juste : en local, elle s'éteint même si elle était active ; sur le cluster, la mesure garde sa dernière valeur tant que Kafka ne répond pas.
- Un lecteur n'a encore jamais traité de message, ou il est arrêté depuis plus de 7 jours : Kafka n'a pas, ou n'a plus, sa position. `KshopReaderStopped` ne le voit pas. À son retour, il relit tout, sans rien compter deux fois.

## CI

GitHub Actions, sur chaque PR : lint, vérification des types, tests, `buf lint`, contrôle que le code généré est à jour, `scripts/check-simplicity.sh`, rendu du chart et kubeconform.

Les images sont construites à chaque fois, sur les PR comme sur `main` : une construction cassée se voit avant la fusion. La CI démarre ensuite toute la boutique avec ces images, lance `scripts/smoke-test.sh` et `pnpm test:e2e`, puis Trivy, qui échoue sur une faille grave ayant un correctif. Sur `main` seulement, les images sont publiées sur GHCR avec le SHA du commit comme tag. Elles ont donc toutes le même tag, mis à jour dans les values par une PR dans `k3s-project`.

Le `Dockerfile` de la racine a une étape par image : `catalog`, `order`, `cart`, `notification`, `auction`, `gateway`, `web` et `importer` en TypeScript, `inventory`, `payment`, `search`, `collection` et `outbox-relay` en Go, `analytics` en Python. Les images de `catalog`, d'`order`, de `notification` et d'`auction` contiennent aussi la commande de migration de Prisma, ce qui les rend deux fois plus grosses que les autres.
