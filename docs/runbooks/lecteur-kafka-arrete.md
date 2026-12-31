# Un lecteur Kafka n'avance plus

L'alerte `KshopReaderStopped` se déclenche quand des messages attendent `search`, `collection` ou `analytics`, et que ce service n'avance plus dans une partition depuis 5 à 10 minutes. La boutique vend toujours, mais la recherche, la collection ou les ventes ne sont plus à jour.

En local, l'alerte est sur http://localhost:4003, dans « Alerting », « Alert rules ». Elle s'éteint quand le service avance à nouveau. Le retard de chaque service est aussi dans le tableau de bord `kshop`.

## Réparer

Les commandes sont pour la boutique locale et se lancent depuis la racine du dépôt. L'exemple est `search`.

1. **Regarder si le service tourne.**

   ```sh
   docker compose --profile shop ps -a search
   ```

   S'il est arrêté, le relancer : `docker compose --profile shop start search`. S'il s'arrête à nouveau, la cause est dans `error`, sur la ligne `the service stopped` de ses logs. Sinon, passer à l'étape 3.

2. **S'il tourne, trouver la cause** dans ses logs.

   ```sh
   docker compose logs search --since 15m --no-log-prefix | grep -E "trying again|position"
   ```

   | Texte du log | Que faire |
   |---|---|
   | `message failed, trying again` | lire `error` : le plus souvent, Meilisearch ou PostgreSQL ne répond pas. Le réparer |
   | `not reading messages, trying again` | le service ne joint pas Kafka |
   | `Kafka did not get our position`, `position not saved` | le service traite les messages, mais Kafka n'enregistre pas où il en est. Il relit donc le même message. Vérifier que Kafka répond |

   Le service réessaie le même message toutes les 5 secondes. Une fois la panne finie, il repart seul. Si rien ne s'affiche, le redémarrer.

3. **Contrôler** que la colonne `LAG` descend jusqu'à 0.

   ```sh
   docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --group search --describe
   ```

Aucun message n'est perdu : ils attendent dans Kafka. Il n'y a rien à relire depuis le début, sauf dans les cas de [relecture-kafka](relecture-kafka.md).

L'alerte surveille tous les groupes, même ceux d'un essai à la main (`--group essai`). Dans ce cas, supprimer le groupe :

```sh
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --delete --group essai
```

## Sur le cluster

Les étapes sont les mêmes, avec ces commandes :

```sh
kubectl -n kshop get pods                                  # un service en panne n'est pas « 1/1 »
kubectl -n kshop logs -l app.kubernetes.io/name=search --prefix --tail=-1 --since=15m | grep -E "trying again|position"
kubectl -n kshop exec kafka-main-0 -- bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group search --describe
```
