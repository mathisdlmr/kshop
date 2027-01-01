# Relire Kafka depuis le début

`search`, `collection` et `analytics` remplissent leur index ou leurs tables en lisant Kafka. Kafka garde toutes les commandes, et au moins le dernier état de chaque produit : on peut donc effacer ce qu'un service a écrit, puis lui faire tout relire. Une seule exception : la table `added_products` de `collection`, que Kafka ne connaît pas.

## Quand le faire

| Situation | Service |
|---|---|
| l'index de Meilisearch est perdu ou abîmé | `search` |
| un log `message skipped: unreadable`, une fois le code corrigé | celui qui a écrit ce log |
| une correction du code change ce que le service enregistre | ce service |

Un service en retard n'en a pas besoin : il rattrape seul. Le retard est dans la colonne `LAG` de cette commande, une ligne par partition :

```sh
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --all-groups --describe
```

## Pendant la relecture

La boutique reste ouverte, et les achats aussi. Seul ce que donne le service manque ou reste incomplet jusqu'à la fin.

| Service | Ce qui manque | Durée |
|---|---|---|
| `search` | recherche, filtres et tri | 30 secondes pour 576 cartes, environ 20 minutes pour toutes les éditions |
| `collection` | cartes achetées | quelques secondes pour 200 événements |
| `analytics` | ventes et cartes achetées ensemble | quelques secondes pour 200 événements |

## Reconstruire l'index de `search`

Les commandes sont pour la boutique locale, lancée avec `docker compose --profile shop up -d --wait`. Elles se lancent depuis la racine du dépôt et demandent `jq`.

1. **Arrêter le service.** Kafka refuse de déplacer un groupe tant que son lecteur tourne.

   ```sh
   docker compose --profile shop stop search
   ```

2. **Supprimer l'index.**

   ```sh
   curl -X DELETE -H 'Authorization: Bearer kshop-local-key' http://localhost:7700/indexes/products
   ```

3. **Remettre le groupe au début.** La colonne `NEW-OFFSET` doit afficher le premier message du topic, donc 0 en général.

   ```sh
   docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
     --group search --topic catalog.events --reset-offsets --to-earliest --execute
   ```

   Si Kafka répond que le groupe n'est pas inactif, attendre quelques secondes et recommencer.

4. **Redémarrer**, puis attendre que tous les `LAG` soient à 0.

   ```sh
   docker compose --profile shop start search      # si le code a changé : up -d --build search
   docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
     --group search --describe
   ```

5. **Comparer** l'index avec les produits visibles de `catalog`. `diff` ne doit rien afficher.

   ```sh
   diff <(docker compose exec -T postgres psql -U catalog -qAt \
            -c "SELECT id FROM products WHERE sale_mode <> 'hidden'" | sort) \
        <(curl -s -H 'Authorization: Bearer kshop-local-key' \
            'http://localhost:7700/indexes/products/documents?fields=product_id&limit=100000' |
            jq -r '.results[].product_id' | sort) && echo identiques
   ```

## Reconstruire `collection` ou `analytics`

Mêmes étapes, avec trois différences :

- remplacer `search` par `collection` ou `analytics` dans les commandes, et `catalog.events` par `orders.events` ;
- à l'étape 2, vider les tables données ci-dessous, et seulement elles au lieu de supprimer l'index ;
- à l'étape 5, comparer les chiffres d'avant et d'après.

`processed_messages` doit être vidée aussi : sinon le service croit avoir déjà traité chaque événement et les ignore tous. Si le groupe n'est pas remis au début, les tables restent vides.

Pour `collection`, noter les chiffres, puis vider une fois le service arrêté. Ne pas toucher à `added_products` : ces cartes ont été ajoutées à la main, et Kafka ne peut pas les rendre.

```sh
docker compose exec postgres psql -U collection -c 'SELECT count(*), sum(quantity) FROM owned_products'
docker compose exec postgres psql -U collection -c 'TRUNCATE owned_products, processed_messages'
```

Pour `analytics` :

```sh
docker compose exec postgres psql -U analytics -c 'SELECT status, count(*), sum(total_cents) FROM orders GROUP BY status'
docker compose exec postgres psql -U analytics -c 'TRUNCATE orders, sales, processed_messages'
```

Les chiffres peuvent être plus élevés qu'avant si `pnpm test:e2e` a tourné. Il efface ses cartes des tables, pas de Kafka : la relecture les fait revenir.

## Changer le nombre de partitions en local

`catalog.events` a trois partitions depuis l'[ADR 0018](../adr/0018-mise-a-l-echelle.md). Un topic créé avant garde la sienne : tout marche, mais un second `search` n'a rien à lire. Pour le recréer :

```sh
docker compose --profile shop stop search catalog-relay
docker compose exec kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --delete --topic catalog.events
./deploy/local/kafka-topics.sh
docker compose --profile shop start search catalog-relay
docker compose run --rm importer      # avec toutes les extensions déjà importées, sinon il en manquera dans Kafka
```

Il faut aussi arrêter `catalog-relay` : il ne reconnaît pas un topic recréé pendant qu'il tourne.

## Sur le cluster

Les étapes sont les mêmes, avec une de plus : Argo CD relance tout service qu'on arrête à la main. Il faut donc le mettre en pause d'abord, et le réactiver à la fin. Pour `search`, c'est KEDA qui choisit le nombre de pods : `scale` n'aurait pas d'effet durable, il faut une annotation. Avant l'activation de KEDA (M6), `search` s'arrête comme les autres, avec `scale`. L'exemple est `search`. Lancer les commandes une par une, et ne redémarrer le service que si Kafka a affiché `NEW-OFFSET` : sinon, le groupe n'a pas bougé et l'index resterait presque vide.

```sh
kubectl -n argocd annotate application kshop argocd.argoproj.io/skip-reconcile=true   # pause
kubectl -n kshop annotate scaledobject search autoscaling.keda.sh/paused-replicas=0   # search : KEDA l'arrête
#   collection ou analytics : kubectl -n kshop scale deploy/collection --replicas=0
kubectl -n kshop wait --for=delete pod -l app.kubernetes.io/name=search --timeout=90s

# search : supprimer l'index
kubectl -n kshop exec deploy/meilisearch -- sh -c \
  'curl -X DELETE -H "Authorization: Bearer $MEILI_MASTER_KEY" http://localhost:7700/indexes/products'
# collection ou analytics : vider les tables à la place, avec les requêtes ci-dessus
#   kubectl -n kshop exec postgres-1 -c postgres -- psql collection -c '...'

kubectl -n kshop exec kafka-main-0 -- bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group search --topic catalog.events --reset-offsets --to-earliest --execute

kubectl -n kshop annotate scaledobject search autoscaling.keda.sh/paused-replicas-    # KEDA relance un pod
#   collection ou analytics : kubectl -n kshop scale deploy/collection --replicas=1
kubectl -n kshop exec kafka-main-0 -- bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group search --describe                                                           # tous les LAG doivent finir à 0
kubectl -n argocd annotate application kshop argocd.argoproj.io/skip-reconcile-       # fin de la pause
```
