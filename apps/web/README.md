# web

La boutique, en Next.js. Le serveur demande les produits et les commandes à la gateway et envoie des pages déjà écrites. Elle ne stocke rien et ne connaît aucun autre service.

## Pages

| Adresse | Contenu |
|---|---|
| `/` | bannière avec quatre cartes au hasard, parmi les raretés que le thème choisit, et toutes les extensions |
| `/cards?q=&category=&filter=rarity:Rare&sort=&page=` | recherche, filtres, extensions, grille de 24 cartes |
| `/products/:id` | fiche d'une carte, son stock, « Ajouter au panier » et jusqu'à quatre suggestions : les cartes achetées avec elle, puis des cartes de la même extension |
| `/cart` | le panier de la personne connectée, le choix du paiement et l'achat |
| `/collection?category=&page=` | les cartes de la personne connectée, et sa progression par extension |
| `/collection/missing?category=` | les cartes d'une extension que la personne connectée n'a pas |
| `/auctions?page=` | les enchères en cours, puis terminées |
| `/auctions/:id` | une enchère, ses meilleures offres et de quoi offrir |
| `/admin` | les chiffres de vente, pour le rôle `admin` seulement |
| `/orders?page=` | les commandes de la personne connectée, la plus récente d'abord |

Onze composants seulement s'exécutent dans le navigateur (`'use client'`) :

| Composant | Rôle |
|---|---|
| `quantity.tsx` | « Ajouter », puis « − X + », pour le panier ou la collection |
| `checkout-form.tsx` | l'achat |
| `again-button.tsx` | « Remettre dans le panier » |
| `auto-refresh.tsx` | actualise la page tant qu'une commande est en cours ou qu'une enchère affichée est ouverte |
| `bid-form.tsx` | faire une offre |
| `sale-form.tsx` | ouvrir une enchère ou remettre en vente, pour le rôle `admin` |
| `section.tsx` | un volet des filtres |
| `closing-details.tsx` | la liste repliable des filtres |
| `search-box.tsx` | le champ de recherche |
| `nav-link.tsx` | un lien de l'en-tête, en couleur sur sa page |
| `fan.tsx` | les quatre cartes de la bannière, gardées pendant les mises à jour de la page |

La quantité n'est jamais gardée dans le navigateur. Un clic l'enregistre dans `cart`, puis redemande la page : la ligne, le total et le compteur de l'en-tête viennent donc de la même réponse.

L'achat envoie une clé créée à l'ouverture de la page : un double clic ou un nouvel essai après une erreur ne commande pas deux fois. Recharger la page crée une autre clé. Cette clé demande HTTPS ou `localhost` : le panier ne marche pas en HTTP depuis un autre appareil.

Les pages sont écrites avec les cookies du visiteur, que le serveur transmet à la gateway. `proxy.ts` s'exécute avant chaque page et renouvelle la session quand le jeton de 5 minutes a expiré ([connexion](../../services/gateway/README.md#connexion)).

L'apparence suit la [spec 09](../../docs/specs/09-interface.md). Le nom, l'accroche, les couleurs, les badges, les filtres et les caractéristiques viennent de [themes/](../../themes). Les mots « carte » et « extension » sont dans le code : `web` sait vendre un autre jeu, tant que ce sont des cartes.

## Fichiers

| Dossier | Rôle |
|---|---|
| `app/` | les pages, l'en-tête, les pages d'erreur et le CSS |
| `components/` | les morceaux de page : vignette, badge, stock, achat, icônes |
| `lib/api.ts` | appels à la gateway |
| `lib/cart.ts` | quantité permise, lignes à corriger, enregistrement d'une quantité |
| `lib/order.ts` | ce qu'on affiche pour chaque statut de commande |
| `lib/auction.ts` | prix, temps restant et situation du visiteur dans une enchère |
| `lib/theme.ts` | lecture du thème |
| `lib/format.ts` | prix, nombres, dates et adresses |

## Variables

| Variable | Rôle |
|---|---|
| `GATEWAY_URL` | adresse de la gateway pour le serveur, par exemple `http://localhost:4001` |
| `THEME` | nom du dossier dans `themes/` |

Le navigateur appelle `/api/*` sur la même adresse que la boutique. En local, `proxy.ts` renvoie aussi ces appels vers `GATEWAY_URL`. Sur le cluster, l'Ingress s'en charge.

## Lancer

`catalog` et la [gateway](../../services/gateway/README.md) doivent tourner, et des cartes être importées (voir le [README](../../README.md) de la racine). Pour acheter, il faut aussi `cart`, `order`, `inventory`, `payment` et leurs relais : le plus simple est de tout lancer avec Docker.

```sh
pnpm --filter @kshop/web dev     # http://localhost:4000, se recharge à chaque modification
pnpm --filter @kshop/web start   # la version construite, comme sur le cluster
pnpm --filter @kshop/web test
```
