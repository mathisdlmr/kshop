# Interface de la boutique

`web` suit la maquette [rayons.html](../design/rayons.html). Elle s'ouvre dans un navigateur, sans serveur, et ses cartes sont fictives. La maquette fixe l'apparence, les autres specs fixent le comportement. Son script imite la gateway et n'est pas à recopier dans `apps/web`.

## Pages

| Page | Contenu |
|---|---|
| Accueil | bannière avec quatre cartes au hasard, parmi les raretés que le thème choisit, puis les extensions qui ont un logo |
| Cartes (`/cards`) | filtres à gauche, grille de cartes |
| Fiche | carte en grand, caractéristiques, encart d'achat, jusqu'à quatre suggestions |
| Panier | lignes modifiables, récapitulatif, choix du paiement de test |
| Commandes | une commande par bloc, avec ses trois étapes |
| Collection | cartes possédées, progression par extension |
| Enchères | enchères en cours, puis terminées |
| Une enchère | carte en grand, meilleures offres, encart pour offrir |
| Ventes | chiffres et cartes les plus vendues, pour le rôle `admin` |

L'en-tête reste visible sur toutes les pages : recherche, collection, commandes, panier. Sur téléphone, les filtres se replient et la grille passe à deux colonnes.

## Ce qui arrive à chaque jalon

Un élément dont le service n'existe pas encore est absent de la page. On n'affiche ni bouton grisé ni donnée factice.

| Jalon | Éléments |
|---|---|
| M1 | grille paginée, filtre par extension, fiche, badge de rareté |
| M2 | stock, quantité et choix du paiement sur la fiche, page des commandes |
| M3 | connexion, panier et son compteur, « Ajouter » sur la grille, « Remettre dans le panier » |
| M4 | recherche, tri, filtres du thème, cartes possédées et progression par extension, cartes achetées ensemble, page des ventes |
| M5 | liste des enchères, page d'une enchère, encart `admin` sur la fiche |

Le filtre « En stock » de la maquette est abandonné : aucun événement Kafka ne transporte le stock, donc l'index de recherche ne le connaît pas.

La pagination manque à la maquette, qui n'a que dix cartes. Elle se place sous la grille.

## Accueil

La maquette réunit la bannière et la grille sur une seule page. Elles sont séparées depuis M7 : la bannière disparaissait dès qu'on triait les cartes.

- Chaque extension est un lien vers ses cartes, avec son logo. Celles qui n'en ont pas restent dans les filtres de la page des cartes. Le minimum de 50 cartes vient de l'importeur, avec `--all` : une petite extension importée par son identifiant apparaît donc si elle a un logo. Si aucune n'a de logo, comme avec les thèmes `magic` et `arcmage`, l'accueil les montre toutes, avec l'image de leur première carte.
- Les quatre cartes de la bannière changent à chaque visite. Un thème qui ne choisit aucune rareté les accepte toutes. `search` les trouve : s'il ne répond pas, la bannière n'a pas de carte. Pendant le suivi d'une commande, la page se met à jour toutes les 1,5 seconde : `web` garde alors les quatre premières choisies.
- Depuis l'en-tête, une recherche ouvre la page des cartes.

## Recherche et filtres

- La recherche, les filtres, le tri et l'extension sont dans l'adresse de la page, et se combinent. On peut donc partager une recherche ou revenir en arrière.
- Une nouvelle recherche dans l'en-tête repart sans filtre.
- Chaque filtre est un lien, qui l'ajoute ou le retire. La maquette a des cases à cocher et une liste pour le tri : elles demanderaient du code dans le navigateur.
- Deux valeurs d'un même filtre s'additionnent (Rare ou Commune). Deux filtres différents se restreignent (Rare et Feu).
- Chaque filtre du thème a son volet, et les extensions ont le leur en dessous. Un volet est fermé au départ, sauf si la page s'ouvre avec une de ses valeurs. Ensuite, seul un clic l'ouvre ou le ferme.
- Sans recherche, filtre ni tri, les cartes viennent de `catalog`. Si `search` ne répond pas, la boutique reste donc ouverte, sans les filtres.

## Collection

La maquette n'a pas de page pour la collection : elle la montre dans la boutique. La page reprend la mise en page de la boutique, avec la progression à gauche et les cartes à droite.

- La progression compare les cartes différentes possédées à celles en vente. Seules les extensions où la personne possède une carte apparaissent.
- Une carte possédée peut avoir été retirée de la vente. Elle compte quand même : la progression ne dépasse jamais 100 %, mais une extension peut alors s'afficher complète alors qu'il manque une carte.
- Une commande confirmée arrive dans la collection un instant plus tard, par Kafka.
- Sur la fiche, « Je l'ai » ajoute une carte achetée ailleurs, puis « − » et « + » changent le nombre. Ces boutons ne touchent pas aux cartes achetées ici ([ADR 0019](../adr/0019-cartes-ajoutees-a-la-main.md)).
- « Cartes manquantes » montre les cartes en vente d'une extension que la personne n'a pas, avec le même bouton : la carte quitte alors la page. On y vient de la collection, ou de la page des cartes une fois l'extension choisie. Toutes tiennent sur une page, soit 300 au plus.
- Trois éléments de la maquette sont absents : la progression sur les extensions de l'accueil, remplacée par cette page, le filtre « Celles qui me manquent », remplacé par la page des cartes manquantes, et la coche « Dans votre collection » dans la grille. Celle-ci demanderait à `collection` et `search` de croiser leurs données à chaque page.

## Suggestions sur la fiche

- La fiche montre jusqu'à quatre cartes. D'abord les plus souvent achetées dans la même commande que celle-ci, d'après `analytics`. S'il en manque, `search` complète avec des cartes de la même extension et avec le même badge.
- Le titre est « Souvent achetées avec cette carte » si c'est vrai de toutes, sinon « Pour continuer la série », comme sur la maquette.
- Si `analytics` ou `search` ne répond pas, l'autre suffit. Sans aucune carte à montrer, la section est absente.
- À l'ouverture de la fiche, la section arrive après le reste, qui ne l'attend pas. Un changement de quantité, lui, l'attend : si `analytics`, `search` ou `collection` ne répond pas, le clic prend 2 secondes.

## Enchères

Maquette : [encheres.html](../design/encheres.html). Elle montre les deux pages et tous les états de l'encart. Elle utilise la feuille de style de `web`, et n'y ajoute que quelques règles.

- « Enchères » est dans l'en-tête pour tout le monde, même sans connexion.
- La liste montre les enchères ouvertes, celle qui finit en premier d'abord, puis les terminées.
- La liste et la page d'une enchère ouverte se mettent à jour comme le suivi d'une commande, 1,5 seconde après la dernière réponse : une offre est ainsi vue ailleurs en moins de deux secondes (1,24 au plus sur 12 mesures). Le temps restant vient de cette mise à jour : il n'y a pas de minuteur dans le navigateur. Il passe en ambre dans la dernière minute.
- L'encart donne le montant minimum : la mise à prix, puis un centime de plus que la meilleure offre. Le montant déjà tapé reste pendant les mises à jour, sauf si la gateway, `auction` ou Keycloak cesse de répondre à ce moment-là : il faut alors le retaper.
- Une personne sait si elle est en tête, ou si l'une de ses offres a été dépassée. « Dépassée » demande que son offre soit encore parmi les 10 meilleures. On ne sait jamais qui sont les autres.
- Une offre refusée affiche pourquoi. Le montant reste, pour le corriger.
- À la fin, la personne gagnante a un lien vers ses commandes. La commande est déjà créée et payée par `test_success`.
- Sur la fiche, une carte aux enchères montre la meilleure offre et un lien vers l'enchère, à la place de l'achat. Sans enchère ouverte, ou si `auction` ne répond pas, elle dit que la carte n'est pas en vente directe. Dans la grille, « Aux enchères » remplace le prix et le bouton.
- Le rôle `admin` a un encart de plus sur la fiche : ouvrir une enchère (mise à prix et durée) ou remettre la carte en vente directe. Il n'y a donc pas de page à part ni de recherche de carte à refaire. On choisit une durée et non une date, ce qui évite les fuseaux horaires.

## Ventes

La maquette n'a pas de page d'administration. Celle-ci affiche les chiffres d'`analytics` et les 10 cartes les plus vendues. Le lien « Ventes » n'apparaît dans l'en-tête que pour le rôle `admin`. Pour toute autre personne connectée, la page n'existe pas.

## Connexion

- Sans connexion, l'en-tête affiche « Se connecter » à la place de « Collection », « Commandes » et « Panier », et la fiche « Se connecter pour acheter » à la place de l'achat. Depuis la fiche, on revient sur la fiche. Depuis l'en-tête, on revient à l'accueil.
- Sans connexion, la grille n'a pas de bouton « Ajouter » : il faut passer par la fiche.
- Une fois connecté, l'en-tête affiche « Collection », « Commandes », « Panier » et « Compte ». « Compte » ouvre un petit menu avec l'adresse email et « Se déconnecter ».
- Dans l'en-tête, le lien de la page affichée est sur fond blanc.
- Les pages du panier, des commandes, de la collection et des ventes demandent une connexion si on les ouvre sans être connecté.
- La session dure tant qu'on navigue, et s'arrête après 30 minutes sans activité.

## Badges

Un badge associe toujours une forme, une couleur et un mot : la couleur seule ne suffit pas à une personne daltonienne.

`web` ne connaît pas la rareté. Le thème indique quel attribut devient un badge et comment afficher chaque valeur (voir [06-catalogue-et-themes](06-catalogue-et-themes.md#thèmes)). Dans la maquette :

| Valeur | Forme | Ton |
|---|---|---|
| Commune | rond | neutre |
| Rare | losange | principal |
| Légendaire | étoile | accent |

Les raretés de TCGdex sont plus nombreuses. `themes/pokemon/theme.json` répartit toutes celles des cartes papier entre ces trois badges. Une valeur absente du thème s'affiche avec le badge neutre.

## Quantité

- À zéro, le bouton affiche « Ajouter ». Dès le premier exemplaire, il devient « − X + ». Revenir à zéro retire la carte du panier.
- « + » se désactive quand la quantité atteint le stock disponible, ou 99, le maximum accepté par `CreateOrder`.
- Une carte épuisée affiche « Épuisée » à la place du bouton.
- Le contrôle est le même sur la grille, la fiche et le panier. Seul le panier a une corbeille.

- La quantité affichée est celle que le serveur a enregistrée. Pendant l'enregistrement, un autre clic est ignoré : le nombre, le total et le compteur de l'en-tête changent ensemble.
- Si `cart` ne répond pas, la boutique reste ouverte sans bouton « Ajouter ».

## Panier

- Une ligne qu'on ne peut pas commander dit pourquoi : « Épuisée », « Plus que 2 en stock », « N'est plus en vente » ou « Stock inconnu pour le moment ». « Commander » reste bloqué tant qu'elle n'est pas corrigée ou retirée.
- Si la réponse à un achat se perd, les lignes et le paiement sont figés et le bouton devient « Réessayer ». Il renvoie la même demande, donc la même commande.
- « Remettre dans le panier », sur une commande annulée, reprend les quantités de cette commande. Une carte déjà dans le panier prend cette quantité, sans addition.

Le stock affiché peut avoir changé au moment de commander. `inventory` a le dernier mot, et une commande refusée pour cette raison s'affiche comme annulée.

## Suivi d'une commande

Tant qu'une des 24 dernières commandes est `PENDING` ou `RESERVED`, la page ouverte se met à jour 1,5 seconde après la dernière réponse. C'est vrai sur toutes les pages, pour que le compteur de l'en-tête reste juste. Le serveur de `web` rappelle alors la gateway et renvoie la page.

| Statut | Badge | Commande reçue | Cartes réservées | Paiement |
|---|---|---|---|---|
| `PENDING` | En cours | fait | en cours | à venir |
| `RESERVED` | En cours | fait | fait | en cours |
| `CONFIRMED` | Confirmée | fait | fait | fait |
| `CANCELLED` (`payment_declined`) | Annulée | fait | fait | refusé |
| `CANCELLED` (`out_of_stock`) | Annulée | fait | stock insuffisant | à venir |

Le dernier cas n'est pas dans la maquette. Le compteur de l'en-tête donne le nombre de commandes en cours parmi les 24 plus récentes.

La maquette numérote les commandes. La boutique affiche à la place les 8 derniers caractères de leur identifiant : les premiers viennent de l'heure et se ressemblent d'une commande à l'autre.

## Couleurs et police

Les couleurs viennent de `theme.json`, qui les expose en variables CSS. Aucun composant n'écrit une couleur du thème en dur.

| Rôle | Valeur | Usage |
|---|---|---|
| `primary` | `#4A1FD1` | en-tête, bouton « Ajouter », badge principal |
| `accent` | `#FFD52E` | panier, « Commander », badge accent |
| `ink` | `#170A3D` | texte, pied de page |
| `muted` | `#51457A` | texte secondaire |
| `soft` | `#EFEAFF` | fond des cartes et des encarts |
| `line` | `#D9D0F7` | séparateurs |

Le vert, l'ambre et le rouge des statuts ne changent pas d'un thème à l'autre et restent dans `web`.

La police est Rethink Sans. `web` la sert lui-même avec `next/font`, pour que le navigateur n'appelle pas Google.

## Icônes

Les icônes sont des SVG écrits dans `web`, au trait, sur une grille de 24. Il y en a une douzaine, donc pas de bibliothèque. Une icône sans texte visible porte un `aria-label`.

## Accessibilité

- Tout se fait au clavier, avec un contour de focus visible.
- Après un clic sur « − » ou « + », le focus reste sur le contrôle.
- Un changement de panier ou de statut est annoncé dans une zone `role="status"`.
- Les animations s'arrêtent avec `prefers-reduced-motion`.
