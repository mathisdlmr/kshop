# Roadmap

Six jalons. Chacun introduit une grande notion et laisse une boutique qui fonctionne. M2 est le plus formateur : le projet a rempli l'essentiel de son but si l'on s'arrête là.

| Jalon | Notion | Terminé quand |
|---|---|---|
| M1 Catalogue | gRPC | Les cartes importées s'affichent dans la boutique déployée sur le cluster |
| M2 Commande | Saga, outbox, idempotence, DLQ | Un paiement refusé rend la carte au stock, et une commande survit à l'arrêt de `inventory` |
| M3 Boutique complète | Authentification et jetons | Un utilisateur s'inscrit, achète une carte et reçoit son email dans Mailpit |
| M4 Lecteurs Kafka | Groupes de lecteurs, relecture, cohérence à terme | L'index de recherche, une fois supprimé, se reconstruit en relisant Kafka |
| M5 Enchères | Concurrence et échéances | Deux offres identiques envoyées en même temps : une seule est acceptée |
| M6 Plateforme | Exploitation et généricité | Un second catalogue fonctionne sans modifier un service |
| M7 Dernières modifications | Donnée recalculable ou non | Les quatre issues ouvertes sont traitées |

## Règles

- Une tâche = une PR, avec un résultat visible et testable en local.
- Le contrat (`.proto` ou exemple JSON) est écrit et relu avant le code qui l'utilise.
- Un jalon est détaillé au moment de le commencer, dans ce fichier.
- Chaque nouvelle notion donne un ADR court. Sa partie « Ce qu'on a appris » se remplit en fin de jalon.
- Une tâche qui contredit les [règles de simplicité](05-regles-de-code.md) ou ajoute un outil [hors périmètre](00-produit.md) est refusée.

## M1 : catalogue

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 1.1 Dépôt : Git, workspace pnpm, lint, `docker-compose.yaml` (PostgreSQL, Garage), `.env.example`, `scripts/check-simplicity.sh`, CI. Outils : buf en dépendance pnpm, `grpcurl` à installer | `docker compose up -d` démarre, la CI est verte | |
| [x] | 1.2 Contrat `catalog.proto`, génération TypeScript avec buf et ts-proto | `buf lint` passe, les types sont dans `contracts/gen` | 1.1 |
| [x] | 1.3 Service `catalog` : schéma, quatre opérations, tests d'intégration | `grpcurl` crée un produit puis le relit. Un second envoi du même `sku` le met à jour | 1.2 |
| [x] | 1.4 `gateway` : routes produits, conversion des erreurs gRPC, `packages/nest-kit` (logs) | `curl localhost:4001/api/products` renvoie du JSON, un identifiant inconnu renvoie 404 | 1.3 |
| [x] | 1.5 Importeur : TCGdex vers `UpsertProduct`, images vers Garage | 576 produits en base. Une seconde exécution n'en ajoute aucun | 1.3 |
| [x] | 1.6 Images servies par la gateway | Une carte s'affiche à `localhost:4001/api/images/me01-001.webp` | 1.4, 1.5 |
| [x] | 1.7 `web` : liste paginée, filtre par extension, page produit, badge de rareté, thème `pokemon`, d'après [09-interface](09-interface.md) | On parcourt les cartes sur `localhost:4000` | 1.4, 1.6 |
| [x] | 1.8 Dockerfiles et CI des images : construction, Trivy, GHCR | Quatre images publiées depuis `main` (trois services et l'importeur) | 1.7 |
| [x] | 1.9 Chart Helm : services, base CloudNativePG et ses sauvegardes, CronJob d'import, NetworkPolicies, Ingress | `helm template` passe kubeconform | 1.8 |
| [x] | 1.10 PR dans `k3s-project`, fusionnée à la main, après avoir vérifié que Cloudflare Access protège l'adresse | Critère de fin du jalon | 1.9 |
| [ ] | 1.11 Bilan M1 et ADR sur gRPC | `docs/bilan.md` existe | 1.10 |

En parallèle : 1.4 et 1.5 après 1.3.

## M2 : commande

### Lot A : une commande réussit

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 2.1 Contrats : `order.proto`, `inventory.proto`, `payment.proto`, un exemple JSON pour chacun des 8 messages de M2, génération Go | `buf lint` passe, un test vérifie l'enveloppe de chaque exemple | M1 |
| [x] | 2.2 RabbitMQ dans compose, `packages/go-kit` : connexion, déclaration des files, trois issues de traitement | Test : un message toujours en échec arrive en DLQ après 6 livraisons, un message illisible y va tout de suite | 2.1 |
| [x] | 2.3 `inventory`, partie gRPC, et stock initial dans l'importeur | `grpcurl` lit et modifie un stock. Un second import ne change pas un stock modifié | 2.2 |
| [x] | 2.4 `inventory`, partie messages : réserver, confirmer, libérer | Tests : tout ou rien, message en double, deux réservations simultanées de la dernière carte | 2.3 |
| [x] | 2.5 `outbox-relay` | Test : un message vers une file absente n'est pas marqué envoyé, puis part quand la file apparaît | 2.2 |
| [x] | 2.6 `payment` : trois comportements, `GetPayment` | Un `payment.charge` publié à la main produit une réponse dans l'outbox | 2.2 |
| [x] | 2.7 `order`, partie gRPC : prix, idempotence, outbox | `grpcurl` crée une commande `PENDING`. La même clé renvoie la même commande. `prisma migrate dev` ne supprime pas l'index partiel de l'outbox | 2.1 |
| [x] | 2.8 RabbitMQ dans `packages/nest-kit`, saga dans `order` | Avec tous les services lancés, la commande passe à `CONFIRMED` | 2.4, 2.5, 2.6, 2.7 |
| [x] | 2.9 `gateway` et `web` : `POST /api/checkout`, page des commandes avec statut, quantité et choix du paiement de test sur la fiche, stock affiché et modifiable | Achat complet dans le navigateur | 2.8 |
| [x] | 2.9 bis Débrief : expliquer à l'utilisateur à quoi sert go gen, comment fonctionne et à quoi sert l'outbox relay et outbox pattern dans le projet, à quoi sert go-kit et nest-kit, à quoi servent les autres fichiers en go, quel est le contenu 'classique' d'un micro-service en terme de fichiers et de feature (pseudo-procédure pour créer un nouveau service) | L'utilisateur sait expliquer ces points | 2.9 |

En parallèle : 2.4, 2.5, 2.6 et 2.7, chacun dans son dossier.

### Lot B : une commande échoue proprement

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 2.10 Scénario complet dans `tests/e2e` : succès, paiement refusé, message en double | `pnpm test:e2e` passe. Le stock revient à sa valeur de départ après un refus | 2.9 |
| [x] | 2.11 Exercice de panne et `docs/runbooks/dlq.md` : arrêt de `inventory`, arrêt de sa base plus de 150 s, renvoi depuis la DLQ | Chaque cas se termine par une commande `CONFIRMED` | 2.10 |

### Lot C : on voit ce qui se passe, sur le cluster

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 2.12 Traces dans les deux bibliothèques et à travers l'outbox, `grafana/otel-lgtm` dans compose | Une recherche sur `order.id` dans Grafana affiche les quatre services dans une seule trace | 2.10 |
| [x] | 2.13 Mesures, tableau de bord et alertes | Un message en DLQ rend l'alerte active | 2.12 |
| [x] | 2.14 Déploiement : images, `RabbitmqCluster`, relais, NetworkPolicies, PR dans `k3s-project` | Critère de fin du jalon, vérifié sur le cluster | 2.13 |
| [ ] | 2.15 Bilan M2, « Ce qu'on a appris » des ADR 0003 à 0007 | `docs/bilan.md` à jour | 2.14 |

## M3 : boutique complète

### Lot A : on se connecte

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 3.1 Keycloak dans compose : realm importé au démarrage, rôle `admin`, deux comptes d'essai | Les deux comptes se connectent sur `localhost:8081` | [ADR 0014](../adr/0014-connexion-par-la-gateway.md) accepté |
| [x] | 3.2 `gateway` : connexion, déconnexion, vérification du jeton, rôle `admin`, fin de l'utilisateur de démonstration. Tests d'achat et CI adaptés | Sans connexion, un achat répond 401. Un compte sans le rôle `admin` reçoit 403 sur `/api/admin/stock` | 3.1 |
| [x] | 3.3 `web` : boutons de connexion et de déconnexion, pages réservées, session qui dure tant qu'on navigue | Deux comptes ne voient pas les commandes l'un de l'autre | 3.2 |

### Lot B : panier et email

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 3.4 Contrats : `cart.proto`, exemple JSON de `notification.send` | `buf lint` passe, le test des exemples aussi | 3.3 |
| [x] | 3.5 `cart` sur Redis : `GetCart`, `SetItem`, `ClearCart` | `grpcurl` remplit un panier et le relit. Une clé expire après 7 jours sans modification | 3.4 |
| [x] | 3.6 `gateway` et `web` : page panier, « Ajouter » puis « − X + » sur la grille, l'achat vide le panier | Achat de deux cartes différentes dans le navigateur | 3.5 |
| [x] | 3.7 `notification` : reçoit `notification.send`, envoie en SMTP. `order` l'envoie quand la commande est confirmée. Mailpit par défaut, Resend possible par variables | L'email d'une commande s'affiche sur `localhost:8026` | 3.4 |

En parallèle : 3.5 et 3.7 après 3.4, chacun dans son dossier.

### Lot C : tout ensemble, sur le cluster

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 3.8 Scénario complet dans `tests/e2e` : inscription, panier, achat, email | `pnpm test:e2e` passe | 3.6, 3.7 |
| [x] | 3.9 Déploiement : Keycloak, Redis, Mailpit, `cart`, `notification`, Cloudflare Access pour l'adresse de Keycloak, PR dans `k3s-project`. Remplacer `DEMO_USER_*` dans le chart par les variables de Keycloak, avec le nouveau tag | Critère de fin du jalon, vérifié sur le cluster | 3.8 |
| [ ] | 3.10 Bilan M3, « Ce qu'on a appris » de l'ADR 0014 | `docs/bilan.md` à jour | 3.9 |

## M4 : lecteurs Kafka

### Lot A : les faits partent dans Kafka

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 4.1 Kafka dans compose, topics `catalog.events` et `orders.events` | Un message écrit à la main se relit deux fois avec deux groupes différents | [ADR 0015](../adr/0015-lecteurs-kafka.md) accepté |
| [x] | 4.2 Contrats : exemples JSON de `product.upserted` et `order.*`, `search.proto`, `collection.proto`, `analytics.proto`. Tables de `collection` et `analytics` dans la spec 04 | `buf lint` et le test des exemples passent | 4.1 |
| [x] | 4.3 `outbox-relay` publie aussi dans Kafka : colonnes `topic` et `key`. `order` écrit `order.created`, `order.confirmed` et `order.cancelled` | Un achat affiche ses événements dans l'ordre. Kafka arrêté, l'achat aboutit et les événements partent ensuite | 4.2 |
| [x] | 4.4 Outbox dans `catalog`, `product.upserted`, puis nouvel import : les produits créés avant M4 n'ont jamais été publiés | Le topic contient tous les produits du catalogue | 4.3 |

### Lot B : trois lecteurs

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 4.5 Lecture de Kafka dans `go-kit`, service `search` et Meilisearch | `grpcurl` trouve une carte malgré une faute de frappe. Un produit masqué disparaît. Un nom de topic faux donne une erreur dans les logs | 4.4 |
| [x] | 4.6 `gateway` et `web` : recherche, tri, filtres du thème | Recherche et filtres combinés dans le navigateur | 4.5 |
| [x] | 4.7 Service `collection` | Après un achat, `grpcurl` renvoie la carte. Relire le topic ne la compte pas deux fois | 4.5 |
| [x] | 4.8 `gateway` et `web` : page collection, progression par extension | Deux comptes voient chacun leurs cartes | 4.7 |
| [x] | 4.9 Service `analytics` en Python : ventes, produits populaires, cartes achetées ensemble | `grpcurl` renvoie les ventes et les recommandations | 4.4 |
| [x] | 4.10 `gateway` et `web` : cartes proches sur la fiche, chiffres dans l'administration | Les deux s'affichent. `analytics` arrêté, la fiche reste utilisable | 4.9 |

En parallèle : 4.9 avec 4.5 à 4.8, dans son dossier. Les commandes antérieures à M4 n'apparaissent ni dans la collection ni dans les ventes, ce qui est accepté.

### Lot C : tout relire, sur le cluster

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 4.11 Scénario complet dans `tests/e2e`, et `docs/runbooks/relecture-kafka.md` : supprimer l'index, remettre le groupe au début, comparer | `pnpm test:e2e` passe. L'index reconstruit contient les mêmes produits | 4.6, 4.8, 4.10 |
| [x] | 4.12 Mesure et alerte sur le retard des lecteurs | Un lecteur arrêté rend l'alerte active | 4.11 |
| [ ] | 4.13 Déploiement : Strimzi, `KafkaTopic`, Meilisearch, trois services, relais de `catalog`, PR dans `k3s-project`, nouvel import | Critère de fin du jalon, vérifié sur le cluster | 4.12 |
| [ ] | 4.14 Bilan M4, « Ce qu'on a appris » des ADR 0002, 0008, 0011 et 0015 | `docs/bilan.md` à jour | 4.13 |

## M5 : enchères

### Lot A : une enchère de bout en bout, sans page

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 5.1 Contrats : `auction.proto`, exemple JSON de `order.create`. Tables de `auction` dans la spec 04 | `buf lint` et le test des exemples passent | [ADR 0016](../adr/0016-encheres.md) accepté |
| [x] | 5.2 `SetSaleMode` dans `catalog`, contrat et code : passer une carte aux enchères, la masquer ou la remettre en vente | Après l'appel, la carte n'est plus achetable directement, et la recherche connaît son nouvel état | 5.1 |
| [x] | 5.3 Service `auction` : créer, lire, lister, offrir | Deux offres identiques envoyées en même temps : une seule est acceptée. Une offre trop basse ou trop tardive est refusée | 5.2 |
| [x] | 5.4 Clôture : boucle d'une seconde, `order.create`, et sa réception dans `order` | `auction` arrêté pendant la fin d'une enchère : au redémarrage, la personne gagnante a sa commande, une seule fois | 5.3 |

### Lot B : dans la boutique

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 5.5 Maquette des pages d'enchères, dans la spec 09 | Maquette validée | |
| [x] | 5.6 `gateway` et `web` : liste, page d'une enchère mise à jour toutes les deux secondes, offre, lien depuis la fiche | Deux navigateurs voient la même meilleure offre en moins de deux secondes | 5.4, 5.5 |
| [x] | 5.7 `gateway` et `web` : encart `admin` sur la fiche, pour créer une enchère et remettre une carte en vente | Une enchère créée dans le navigateur va jusqu'à la commande confirmée | 5.6 |

### Lot C : tout ensemble, sur le cluster

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 5.8 Scénario d'enchère dans `tests/e2e` | `pnpm test:e2e` passe | 5.7 |
| [ ] | 5.9 Déploiement : `auction`, son relais, nouveau tag dans `k3s-project` | Critère de fin du jalon, vérifié sur le cluster | 5.8 |

En parallèle : 5.5 avec tout le lot A.

## M6 : plateforme

La boutique est complète. Ce jalon la charge, la laisse s'agrandir seule, puis lui donne un autre catalogue.

### Lot A : mesurer et comparer

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 6.1 ADR 0017 : ce qu'aurait changé Debezium à la place d'`outbox-relay`. Comparaison seulement, rien n'est installé | ADR relu, l'ADR 0004 n'annonce plus de remplacement | |
| [x] | 6.2 Tests de charge k6 dans `tests/load`, sur une boutique jetable : visites, commandes, paiements lents (`test_slow`) | Le README donne les chiffres mesurés et nomme ce qui sature en premier | |

### Lot B : KEDA

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 6.3 Plusieurs `search` à la fois : ADR 0018, trois partitions pour `catalog.events`, `Reader` qui abandonne un message quand il perd sa partition | Un lecteur ajouté puis retiré pendant l'import : prix, mode de vente et attributs sont identiques dans l'index et `catalog`. Durées comparées avec un et trois lecteurs | |
| [x] | 6.4 KEDA dans le chart : `payment` selon la taille de sa file, `search` selon son retard. Les deux mesures viennent de Prometheus | Dans un cluster d'essai en Kubernetes 1.37, la charge ajoute des pods, puis ils repartent. Aucune commande perdue | 6.2, 6.3 |

Fusionner 6.3 ou 6.4 ne doit rien changer sur le cluster : Argo CD suit le chart de `main`. Le nombre de partitions et KEDA sont donc des valeurs du chart, activées seulement par 6.7.

### Lot C : un autre jeu de cartes

Les mots « carte » et « extension » restent dans `web` : le second catalogue est aussi un jeu de cartes.

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [x] | 6.5 Sortir de l'importeur ce qui ne dépend pas du jeu, dans `packages/importer-kit` : images, premier stock, boucle d'import | L'import de `me01` donne les mêmes produits qu'avant | |
| [x] | 6.6 Importeur `magic` (Scryfall : cartes en français, prix de la version anglaise) et `themes/magic`. L'image `importer` contient les deux importeurs | Sur des bases vides, la boutique vend des cartes Magic. Aucun fichier modifié dans `services/`, `contracts/` et `apps/` | 6.5 |

### Lot D : fin du projet

| | Tâche | Résultat visible | Dépend de |
|---|---|---|---|
| [ ] | 6.7 Déploiement : opérateur KEDA, topic à trois partitions, nouveau tag dans `k3s-project`. Le catalogue reste Pokémon | Sur le cluster, un import complet ajoute des pods `search`, puis les retire | 4.13, 5.9, 6.4, 6.6 |
| [ ] | 6.8 Bilan final : diagrammes, et ce qu'un développeur back-end doit retenir (outbox, relais, KEDA, saga, ...) | `docs/bilan.md` à jour | 6.7 |

En parallèle : 6.1, 6.2, 6.3 et 6.5.

## M7 : dernières modifications

Les quatre issues ouvertes sur GitHub le 2026-12-31. Ce jalon part de M6 et n'ajoute aucun service.

| | Tâche | Résultat visible | Issue |
|---|---|---|---|
| [x] | 7.1 Page d'accueil : la bannière, quatre cartes au hasard et toutes les extensions, avec une image chacune (champ `image_url` ajouté à `ListProducts`). La grille passe sur `/cards` | Un clic sur une extension ouvre ses cartes. La bannière n'est que sur l'accueil. Les quatre cartes changent à chaque visite, mais pas pendant le suivi d'une commande | #44 |
| [x] | 7.2 En-tête : menu « Compte », page ouverte mise en évidence. Filtres dans trois volets. Couleur au-delà du haut et du bas de la page | Les mêmes gestes au clavier, sur téléphone et sur un grand écran | #44 |
| [x] | 7.3 Suggestions sur la fiche : si moins de quatre cartes ont été achetées avec elle, compléter avec la même extension et le même badge, par `search` | Une carte jamais vendue a jusqu'à quatre suggestions, sous un titre qui ne parle pas d'achats | #54 |
| [x] | 7.4 Ajouter ses propres cartes ([ADR 0019](../adr/0019-cartes-ajoutees-a-la-main.md)) : contrat, `collection`, gateway | Une carte ajoutée apparaît dans la collection. Elle y est encore après une relecture de Kafka | #50 |
| [x] | 7.5 Pages : bouton « Je l'ai » sur la fiche, et cartes manquantes d'une extension | Dans une extension, seules les cartes manquantes s'affichent. Un clic en retire une de la liste | #50 |
| [x] | 7.6 Vrais emails avec Resend dans le chart ([ADR 0020](../adr/0020-vrais-emails-avec-resend.md)), inactifs par défaut | Sans la valeur, le chart ne change pas. Avec, Mailpit disparaît et `SMTP_URL` vient d'un Secret | #45 |
| [ ] | 7.7 Déploiement : nouveau tag, clé Resend dans Infisical | Une commande sur le cluster envoie un email dans une vraie boîte | |
| [x] | 7.8 Bannière de l'accueil : seulement les raretés choisies par le thème. Dans `pokemon`, à partir de Double rare | Aucune carte commune ou Rare dans la bannière, même après plusieurs visites | |
| [x] | 7.9 Importeur `arcmage`, un jeu sous licence libre, et `themes/arcmage`. Le pied de page cite le jeu et sa licence | Sur des bases vides, la boutique vend 448 cartes, et chaque fiche nomme l'illustrateur | |
| [x] | 7.10 Accueil : les extensions par leur logo, et seulement celles qui en ont un. TCGdex n'a pas de visuel de booster | Après un nouvel import, l'accueil montre des logos. Avec un catalogue sans logo, rien ne change | |

Dans l'ordre : 7.1 et 7.2 modifient les mêmes fichiers, et 7.5 a besoin de 7.4.

## Bilan

`docs/bilan.md` est complété par la dernière tâche de chaque jalon. Il est écrit par la personne qui apprend, à partir d'une ébauche. Trois parties :

1. Ce qui a été mis en œuvre techniquement (gRPC, RabbitMQ, Kafka, ...) : où le lire dans le code, à quoi cela sert, ce qui a surpris.
2. Ce qui a été mis en œuvre comme mécanisme (saga, outbox, idempotence, DLQ, ...), sous la même forme.
3. Ce qu'il reste à voir en back-end et en system design. Point de départ : mise en cache et invalidation, réplication et partitionnement, limitation de débit, disjoncteurs, pagination par curseur, verrous distribués, consensus, multi-région, event sourcing et CQRS.
