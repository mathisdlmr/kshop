# Un message est en DLQ

Une DLQ est la file où RabbitMQ range un message après six essais ratés, ou tout de suite s'il est illisible. Rien ne repart tant que personne n'intervient :

| Message bloqué | Ce qu'on voit |
|---|---|
| `inventory.confirm`, `inventory.release` | la commande est déjà `CONFIRMED` ou `CANCELLED`, mais ses cartes restent réservées. Il faut réparer quand même |
| `notification.send` | la commande est `CONFIRMED`, mais son email n'est pas parti |
| `order.create` | l'enchère est `CLOSED`, mais la personne gagnante n'a pas de commande |
| les autres | la commande reste `PENDING` ou `RESERVED` |

L'alerte `KshopMessageInDeadLetterQueue` se déclenche alors. En local, elle est sur http://localhost:4003, dans « Alerting », « Alert rules ». Elle s'éteint quand la DLQ est vide.

Le mécanisme est décrit dans la [spec 02](../specs/02-messages.md#dlq).

Les commandes sont pour la boutique locale, lancée avec `docker compose --profile shop up -d --wait`. Elles se lancent depuis la racine du dépôt et demandent `jq`. L'exemple est `inventory`. Dans la partie « Réparer », changer le nom pour `order`, `payment` ou `notification`.

## Réparer

1. **Trouver la DLQ.** Celle qui n'est pas à 0 donne le nom du service en panne.

   ```sh
   docker compose exec rabbitmq rabbitmqctl -s list_queues name messages
   ```

   Si toutes les DLQ sont à 0 alors qu'une commande attend (alerte `KshopOrderStuck`), un service ou un relais est arrêté. Le trouver avec `docker compose --profile shop ps -a` et le relancer : la commande repart seule.

2. **Trouver la cause** dans les logs du service. La ligne contient l'erreur, le type et le numéro du message, et souvent celui de la commande.

   ```sh
   docker compose logs inventory --since 1h --no-log-prefix | grep "sent to the DLQ"
   ```

   | Texte du log | Que faire |
   |---|---|
   | `too many attempts` | réparer la panne (base, réseau), puis continuer |
   | `unreadable` | ne pas renvoyer le message, il reviendrait aussitôt. Corriger d'abord le code du service |

3. **Vérifier que la panne est finie.** La réponse doit être `ok`.

   ```sh
   docker compose exec inventory wget -qO- http://localhost:9053/healthz
   ```

   Pour `payment`, le port est 9054. Les images d'`order` et de `notification` n'ont pas `wget` : regarder si `docker compose ps order notification` affiche `healthy`. Pour `notification`, vérifier aussi que le serveur de mail répond.

4. **Renvoyer les messages.** Sur http://localhost:15672 (`kshop` / `kshop`) : onglet « Queues and Streams », file `inventory.dlq`, section « Move messages » en bas de la page, destination `inventory`, puis le bouton « Move messages ». Tous les messages de la DLQ partent.

   La même chose en ligne de commande :

   ```sh
   docker compose exec rabbitmq rabbitmqctl set_parameter shovel move-inventory \
     '{"src-uri":"amqp://","src-queue":"inventory.dlq","src-delete-after":"queue-length","dest-uri":"amqp://","dest-queue":"inventory"}'
   ```

5. **Contrôler.** Refaire l'étape 1 : tout est à 0 (les compteurs ont jusqu'à 5 secondes de retard). Si la commande était bloquée, elle avance sur http://localhost:4000/orders.

Renvoyer un message est sans danger : s'il avait déjà été traité, le service l'ignore. Le renvoyer trop tôt aussi : il refait six essais en 150 secondes, puis revient en DLQ.

## Sur le cluster

Les étapes sont les mêmes, avec ces commandes :

```sh
kubectl -n kshop exec rabbitmq-server-0 -c rabbitmq -- rabbitmqctl -s list_queues name messages
kubectl -n kshop logs deploy/inventory --since=1h | grep "sent to the DLQ"
kubectl -n kshop get pods                                  # un service en panne n'est pas « 1/1 »
kubectl -n kshop port-forward svc/rabbitmq 15672:15672     # puis http://localhost:15672
```

L'utilisateur et le mot de passe de l'interface sont dans le Secret `rabbitmq-default-user`.

## S'entraîner

Choisir une carte en stock, et préparer deux fonctions pour acheter et suivre la commande :

```sh
PRODUCT=$(curl -s 'http://localhost:4000/api/products?pageSize=100' |
  jq -r '[.products[] | select(.available > 0)][0].id')

buy() {
  ORDER=$(curl -s http://localhost:4000/api/checkout -H 'Content-Type: application/json' \
    -H "Idempotency-Key: $(date +%s)" \
    -d "{\"lines\":[{\"productId\":\"$PRODUCT\",\"quantity\":1}],\"paymentMethod\":\"test_success\"}" | jq -r .id)
}
order_status() { curl -s "http://localhost:4000/api/orders/$ORDER" | jq -r .status; }
```

On achète avec `curl` parce que la fiche de la carte cache le bouton quand `inventory` ne répond pas.

### Le service est arrêté

```sh
docker compose stop inventory
buy; order_status                 # PENDING
docker compose start inventory
order_status                      # CONFIRMED après quelques secondes
```

Le message a attendu dans la file. Aucun essai n'a été compté, donc la panne peut durer aussi longtemps qu'on veut.

### Sa base est coupée

En local, toutes les bases sont dans le même PostgreSQL. On ferme donc seulement celle d'`inventory` :

```sh
docker compose exec postgres psql -U postgres \
  -c "ALTER DATABASE inventory ALLOW_CONNECTIONS false" \
  -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'inventory'"
buy; order_status                 # PENDING
docker compose logs -f --since 1m inventory --no-log-prefix | grep --line-buffered attempt
```

Les essais arrivent après 0, 10, 30, 60, 100 et 150 secondes. Le sixième écrit `message sent to the DLQ`. Arrêter les logs avec Ctrl-C, puis rouvrir la base :

```sh
docker compose exec postgres psql -U postgres -c "ALTER DATABASE inventory ALLOW_CONNECTIONS true"
order_status                      # toujours PENDING : rien ne repart seul depuis une DLQ
```

Suivre ensuite la partie « Réparer ». La commande passe à `CONFIRMED`.

Si la base est rouverte avant les 150 secondes, l'essai suivant réussit et il n'y a rien à faire.

## Mesures du 2026-12-24

| Panne | Résultat |
|---|---|
| `inventory` arrêté 12 s | `CONFIRMED` une seconde après son retour |
| Base coupée 166 s | DLQ au bout de 150 s, puis `CONFIRMED` après le renvoi |
| Message renvoyé avant la fin de la panne | nouvel essai immédiat, puis 10 s plus tard ; `CONFIRMED` quand la base est revenue |
