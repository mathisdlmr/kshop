# 0019 : les cartes ajoutées à la main ont leur propre table

Statut : proposé (2026-12-31)

## Problème

`collection` ne connaît que les cartes achetées dans la boutique, par les événements `order.confirmed` de Kafka. Une personne qui collectionne achète aussi ailleurs. Sans ces cartes, « il vous manque 40 cartes » est faux ([issue #50](https://github.com/mathisdlmr/kshop/issues/50)).

## Choix

- Une table `added_products` garde les cartes ajoutées à la main. `owned_products` garde les achats. La collection affiche la somme des deux.
- Un appel gRPC `SetAddedQuantity` remplace le nombre d'exemplaires ajoutés. Zéro retire la carte. Le même appel envoyé deux fois donne donc le même résultat.
- La gateway demande le nom, l'image et l'extension à `catalog`, puis les transmet. Le navigateur n'envoie que l'identifiant et la quantité.
- Seules les cartes que `catalog` connaît peuvent être ajoutées.

Une seule table aurait suffi pour l'affichage. Mais pour réparer `collection`, on vide `owned_products` et on relit Kafka ([relecture-kafka](../runbooks/relecture-kafka.md)). Les achats reviennent, car Kafka les garde tous. Les ajouts à la main n'y sont pas : ils seraient perdus. Une donnée qu'on peut recalculer et une donnée qu'on ne peut pas recalculer ne vont pas dans la même table.

Publier les ajouts dans Kafka aurait aussi évité la perte. Il faudrait une outbox et un relais de plus, pour un événement que personne d'autre ne lit.

## Conséquences

- `collection` n'est plus une simple copie : sa base doit être sauvegardée. Elle l'est déjà, avec toutes les autres.
- Les cartes manquantes d'une extension se calculent dans `web`, en comparant les cartes en vente et les cartes possédées. C'est une page à part, pour une extension à la fois, et non un filtre de la boutique : 3 ou 4 appels au plus pour 300 cartes.
- Une carte que la boutique n'a jamais vendue ne peut pas être ajoutée.

## Ce qu'on a appris

À compléter en fin de M7.
