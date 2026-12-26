# web

La boutique, en Next.js. Le serveur demande les produits et les commandes à la gateway et envoie des pages déjà écrites. Elle ne stocke rien et ne connaît aucun autre service.

## Pages

| Adresse | Contenu |
|---|---|
| `/?category=&page=` | bannière, extensions, grille de 24 cartes |
| `/products/:id` | fiche d'une carte, son stock et l'achat |
| `/orders?page=` | les commandes de la personne connectée, la plus récente d'abord |

Trois composants seulement s'exécutent dans le navigateur (`'use client'`) : l'achat (`buy-form.tsx`), l'actualisation pendant qu'une commande est en cours (`auto-refresh.tsx`) et la liste repliable. L'achat envoie une clé créée à l'ouverture de la page : un double clic ou un nouvel essai après une erreur ne commande pas deux fois. Recharger la page crée une autre clé. Cette clé demande HTTPS ou `localhost` : la fiche ne marche pas en HTTP depuis un autre appareil.

Les pages sont écrites avec les cookies du visiteur, que le serveur transmet à la gateway. `proxy.ts` s'exécute avant chaque page et renouvelle la session quand le jeton de 5 minutes a expiré ([connexion](../../services/gateway/README.md#connexion)).

L'apparence suit la [spec 09](../../docs/specs/09-interface.md). Le nom, l'accroche, les couleurs, les badges et les caractéristiques viennent de [themes/](../../themes). Les mots « carte » et « extension » sont encore dans le code : ils iront dans le thème avec le second catalogue (M6).

## Fichiers

| Dossier | Rôle |
|---|---|
| `app/` | les pages, l'en-tête, les pages d'erreur et le CSS |
| `components/` | les morceaux de page : vignette, badge, stock, achat, icônes |
| `lib/api.ts` | appels à la gateway |
| `lib/order.ts` | ce qu'on affiche pour chaque statut de commande |
| `lib/theme.ts` | lecture du thème |
| `lib/format.ts` | prix, nombres, dates et adresses |

## Variables

| Variable | Rôle |
|---|---|
| `GATEWAY_URL` | adresse de la gateway pour le serveur, par exemple `http://localhost:4001` |
| `THEME` | nom du dossier dans `themes/` |

Le navigateur appelle `/api/*` sur la même adresse que la boutique. En local, `proxy.ts` renvoie aussi ces appels vers `GATEWAY_URL`. Sur le cluster, l'Ingress s'en charge.

## Lancer

`catalog` et la [gateway](../../services/gateway/README.md) doivent tourner, et des cartes être importées (voir le [README](../../README.md) de la racine). Pour acheter, il faut aussi `order`, `inventory`, `payment` et leurs relais : le plus simple est de tout lancer avec Docker.

```sh
pnpm --filter @kshop/web dev     # http://localhost:4000, se recharge à chaque modification
pnpm --filter @kshop/web start   # la version construite, comme sur le cluster
pnpm --filter @kshop/web test
```
