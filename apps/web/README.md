# web

La boutique, en Next.js. Le serveur demande les produits à la gateway et envoie des pages déjà écrites. Elle ne stocke rien et ne connaît aucun autre service.

## Pages

| Adresse | Contenu |
|---|---|
| `/?category=&page=` | bannière, extensions, grille de 24 cartes |
| `/products/:id` | fiche d'une carte |

L'apparence suit la [spec 09](../../docs/specs/09-interface.md). Le nom, l'accroche, les couleurs, les badges et les caractéristiques viennent de [themes/](../../themes). Les mots « carte » et « extension » sont encore dans le code : ils iront dans le thème avec le second catalogue (M6).

## Fichiers

| Dossier | Rôle |
|---|---|
| `app/` | les pages, l'en-tête, les pages d'erreur et le CSS |
| `components/` | la vignette d'une carte, son badge et la liste repliable |
| `lib/api.ts` | appels à la gateway |
| `lib/theme.ts` | lecture du thème |
| `lib/format.ts` | prix, nombres et adresses |

## Variables

| Variable | Rôle |
|---|---|
| `GATEWAY_URL` | adresse de la gateway pour le serveur, par exemple `http://localhost:4001` |
| `THEME` | nom du dossier dans `themes/` |

Le navigateur appelle `/api/*` sur la même adresse que la boutique. En local, `next.config.ts` renvoie ces appels vers `localhost:4001`. Sur le cluster, l'Ingress s'en charge.

## Lancer

`catalog` et la [gateway](../../services/gateway/README.md) doivent tourner, et des cartes être importées (voir le [README](../../README.md) de la racine).

```sh
pnpm --filter @kshop/web dev     # http://localhost:4000, se recharge à chaque modification
pnpm --filter @kshop/web start   # la version construite, comme sur le cluster
pnpm --filter @kshop/web test
```
