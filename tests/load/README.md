# Tests de charge

Deux scénarios [k6](https://grafana.com/docs/k6/latest/), lancés à la main dans Docker : `visits` ouvre des pages sans compte, `orders` passe des commandes. Ils répondent à une question : qu'est-ce qui sature en premier ?

**Ne jamais les lancer sur le cluster ni sur une boutique à garder.** Kafka conserve toutes les commandes, et les cartes d'essai resteraient dans le catalogue.

## Lancer

1. Arrêter la boutique habituelle, puis en démarrer une vide, à part. Ses données ne se mélangent pas aux autres grâce au nom de projet.

   ```sh
   docker compose --profile shop stop
   export COMPOSE_PROJECT_NAME=kshop-load
   docker compose up -d --wait postgres garage kafka
   ./deploy/local/garage-init.sh && ./deploy/local/kafka-topics.sh
   docker compose --profile shop up -d --wait --build
   ```

2. Lancer un scénario. Il crée lui-même 200 cartes, avec du stock.

   ```sh
   ./tests/load/run.sh visits -e RATE=6                          # 6 visites de 3 pages par seconde
   ./tests/load/run.sh orders -e RATE=20                         # 20 commandes par seconde
   ./tests/load/run.sh orders -e RATE=1 -e PAYMENT=test_slow     # chaque paiement dure 10 secondes
   ```

3. Suivre les files pendant ce temps dans le tableau de bord `kshop`, sur http://localhost:4003.

4. Effacer la boutique d'essai et reprendre l'autre. Garder `-p kshop-load` : sans lui, `down -v` effacerait la boutique habituelle.

   ```sh
   docker compose -p kshop-load --profile shop down -v
   unset COMPOSE_PROJECT_NAME
   docker compose --profile shop up -d --wait
   ```

k6 affiche ✗ et rend une erreur si 1 % des réponses sont mauvaises, si 5 % des pages prennent plus d'une seconde, ou s'il a renoncé à des visites parce que 200 étaient déjà en cours (`dropped_iterations`). Il demande seulement le HTML, sans les images.

## Mesures

Le 2026-12-31, sur un portable de 12 cœurs qui fait aussi tourner k6. Les chiffres du cluster seront différents, et peut-être aussi ce qui sature en premier : son disque n'est pas le même.

| Essai | Résultat |
|---|---|
| 6 visites par seconde (18 pages) | 95 % des pages en moins de 101 ms. `web` occupe déjà 87 % d'un cœur, la gateway 31 % |
| 20 visites par seconde demandées (60 pages) | saturé : 26 pages par seconde servies en moyenne, 245 visites abandonnées. Les pages servies sont justes, mais il faut plusieurs secondes pour chacune |
| 20 commandes par seconde pendant 30 secondes | 601 acceptées, 601 confirmées. 95 % des réponses en moins de 203 ms. Une commande est confirmée en 8 secondes (médiane), contre 3,5 avec 50 commandes seulement |
| 1 paiement lent par seconde pendant 30 secondes | 30 acceptées, 30 confirmées, mais une par une : la file de `payment` monte à 27, et la dernière attend 4 min 32 s |

Ces visites datent d'avant la page d'accueil par extensions (M7), qui demande d'autres appels à `catalog`.

## Ce qu'on en retient

- **Pages.** `web` sature en premier. Il écrit chaque page avec un seul processus Node.js, donc un seul cœur. Un second pod devrait augmenter ce débit, car `web` ne garde rien en mémoire. La gateway serait la limite suivante. Pas mesuré.
- **Commandes.** La personne qui achète n'attend pas : le retard se forme derrière, dans l'outbox d'`order` (146 messages) et dans sa file (131). Les deux suspects sont donc `order-relay`, qui envoie au moins quatre messages par commande avec une pause tous les 100, et `order`, qui en traite deux par commande, un par un. Rien n'est perdu, et tout est rattrapé 7 secondes après la fin.
- **Paiements lents.** `payment` attend une réponse, sans calculer. Son processeur ne dit rien, seule la taille de sa file montre le retard. C'est le cas où KEDA sert vraiment.
