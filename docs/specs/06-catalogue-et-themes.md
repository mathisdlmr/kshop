# Catalogues et thèmes

## Le produit

Les services ne connaissent que des produits : `id`, `sku`, `name`, `description`, `price_cents`, `image_url`, `category`, `sale_mode` et `attributes`, un objet JSON libre.

| `sale_mode` | Effet |
|---|---|
| `direct` | visible et achetable |
| `auction` | visible, vendu uniquement par une enchère |
| `hidden` | absent des listes et de la recherche, non achetable. Remplace la suppression ([ADR 0011](../adr/0011-produit-masque.md)) |

## Importeur `importers/pokemon-tcg`

Un script TypeScript lancé à la demande. Il lit TCGdex, copie les images, puis appelle `UpsertProduct` (M1) et `SetStock` (M2). La boutique n'appelle jamais TCGdex pendant une requête. Relancer l'import met à jour les produits sans créer de doublon, grâce au `sku`.

Ce qui ne dépend pas du jeu est dans `packages/importer-kit` : la boucle sur les extensions, les images et le premier stock. Un importeur donne seulement ses extensions, ses cartes, et la traduction d'une carte en produit et, s'il en a, les logos de ses extensions (interface `Source`, dans `src/import.ts`).

Extensions importées au départ, soit 576 cartes :

| Extension | Nom | Cartes |
|---|---|---|
| `me01` | Méga-Évolution | 188 |
| `me02` | Flammes Fantasmagoriques | 130 |
| `sv01` | Écarlate et Violet | 258 |

Sans argument, l'importeur prend ces trois extensions. Il accepte aussi une liste d'extensions, ou `--all` pour les 127 extensions papier d'au moins 50 cartes, soit 18 932 cartes en français. Les 61 plus petites ne s'importent que par leur identifiant. La procédure est dans son [README](../../importers/pokemon-tcg/README.md).

Ne pas prendre d'extension de la série `tcgp` (`B1`, `B2`, ...) : ce sont des cartes du jeu mobile Pocket, sans existence physique.

### Correspondance

Source : `https://api.tcgdex.net/v2/fr/sets/<extension>` puis `https://api.tcgdex.net/v2/fr/cards/<id>`, 8 requêtes simultanées au plus.

| Champ | Valeur |
|---|---|
| `sku` | `id` TCGdex, par exemple `me01-001` |
| `name` | `name` |
| `description` | `description` si elle existe, sinon vide |
| `category` | nom de l'extension (`set.name`) |
| `price_cents` | voir plus bas |
| `image_url` | `/api/images/<sku>.webp` |
| `sale_mode` | jamais envoyé : `direct` à la création, inchangé ensuite. Un produit masqué ou aux enchères le reste |
| `attributes` | `rarity`, `card_type` (Pokémon, Dresseur, Énergie), `types`, `hp`, `illustrator`, `number`, `generation`. Un champ absent de la source est omis |

### Stock (M2)

L'importeur appelle `SetStock` avec 5 exemplaires, uniquement pour les produits que `GetStock` ne renvoie pas. `SetStock` est absolu : l'appeler à chaque import effacerait les ventes. L'import est relancé en M4, donc ce cas arrivera.

### Prix

`pricing.cardmarket.trend`, converti en centimes, avec un minimum de 50 centimes. Sur ces trois extensions, 360 cartes sur 576 valent moins de 10 centimes : sans minimum, la boutique vendrait surtout des cartes à 4 centimes. Le plus haut prix relevé est de 430,83 €.

Si `trend` manque, appliquer un prix par rareté, avec une petite table dans l'importeur. Aucune des 576 cartes n'est dans ce cas, mais environ 4 % des cartes papier le sont.

### Images

L'importeur télécharge `<image>/high.webp` (environ 70 Ko) et l'écrit dans le bucket `kshop-images` sous la clé `<sku>.webp`. Une image déjà présente n'est pas téléchargée de nouveau. Une carte sans champ `image` reçoit `/api/images/default.webp`, tout comme les deux cartes Zarbi dont l'identifiant contient `!` ou `?`, que la gateway ne sert pas ([ADR 0009](../adr/0009-images-servies-par-la-gateway.md)). L'importeur copie ce fichier dans le bucket depuis `themes/pokemon/default.webp`.

Après les cartes d'une extension, l'importeur copie son logo (`<logo>.webp`) sous la clé `logo-<extension>.webp`, puis appelle `SetCategoryLogo`. Relevé le 2027-01-02 : 116 des 127 extensions d'au moins 50 cartes annoncent un logo, et celui de `me05` est introuvable. TCGdex n'a pas de visuel de booster pour les extensions papier.

### Génération

Une carte n'a pas de génération. On la déduit de `dexId[0]` avec `https://pokeapi.co/api/v2/generation/<n>`, qui donne toutes les espèces d'une génération : une dizaine d'appels au début de l'import, quel que soit le nombre de cartes. Les cartes Dresseur et Énergie n'ont pas de `dexId` et n'ont donc pas de génération.

### Sources à éviter

L'API pokemontcg.io, dont l'arrêt est annoncé pour le 1er mars 2027.

## Importeur `importers/magic`

Le second catalogue, avec les cartes Magic en français. Il montre que la boutique ne dépend pas du jeu : il n'a demandé aucun changement dans `services/`, `contracts/` ni `apps/`. Son [README](../../importers/magic/README.md) explique comment remplir une boutique vide.

Source : `https://api.scryfall.com`, une recherche par extension et par langue, 175 cartes par page. L'importeur attend une demi-seconde avant chaque recherche, comme Scryfall le demande.

| Champ | Valeur |
|---|---|
| `sku` | code de l'extension et numéro, par exemple `blb-122` |
| `name`, `description` | `printed_name` et `printed_text`. Pour une carte à deux noms, ceux de ses deux parties |
| `category` | nom de l'extension, en anglais dans Scryfall |
| `price_cents` | prix en euros de la même carte en anglais, car Scryfall n'en a pas pour le français. 50 centimes au moins, un prix par rareté s'il manque |
| `attributes` | `rarity`, `card_type`, `colors`, `strength`, `illustrator`, `number` |

L'image vient de `image_uris.display` (webp, environ 60 Ko). Pour une carte à deux faces, seule la première est montrée.

## Importeur `importers/arcmage`

Le troisième catalogue, celui d'un jeu libre. Son [README](../../importers/arcmage/README.md) explique comment remplir une boutique vide.

Source : `https://aminduna.arcmage.org/api/CardSearch`, 50 cartes par page au plus. L'importeur lit toutes les pages, puis garde les cartes terminées (`Release Candidate`) en anglais. Relevé le 2027-01-02 : 448 cartes dans 5 séries, toutes avec une image. En français, il n'y a que 95 cartes, dans une seule série.

| Champ | Valeur |
|---|---|
| `sku` | `arc-` et l'identifiant de la carte, par exemple `arc-33` |
| `name` | `name` |
| `description` | `ruleText`, puis `flavorText` |
| `category` | `serie` |
| `price_cents` | inventé, car ces cartes ne se vendent pas à l'unité : 1 € par point de coût, 2 € si le coût n'est pas un nombre |
| `attributes` | `faction`, `card_type`, `subtype`, `cost`, `strength`, `illustrator`, `source` (d'où vient l'illustration) |

Le jeu n'a pas de rareté : le badge montre la faction. L'image est `webp` (environ 120 Ko).

La réponse contient aussi l'adresse email de l'auteur de chaque carte. L'importeur ne la lit pas et ne l'enregistre pas.

## Droits

La licence MIT de TCGdex ne couvre ni les illustrations ni la marque Pokémon. Les images de Scryfall appartiennent aussi à leur éditeur. La boutique reste donc privée ([ADR 0010](../adr/0010-acces-prive.md)).

Les cartes d'Arcmage sont sous [licence CC BY-SA 4.0](https://arcmage.org/license/). On peut les montrer au public, à condition de nommer les auteurs et la licence. La fiche d'une carte donne donc l'illustrateur et la source, et le pied de page renvoie vers le jeu et la licence. Le logo d'Arcmage a une autre licence, qui interdit de le modifier : le thème ne l'utilise pas, ni le dos des cartes où il figure.

Une boutique publique doit être vide au départ. Dans celle qui contient les cartes Pokémon, changer de thème et d'importeur laisserait leurs fiches et leurs images en ligne.

Le dépôt est public : aucune image de carte ni donnée importée n'y est commitée.

## Thèmes

Trois thèmes existent : `pokemon`, `magic` et `arcmage`. La boutique déployée utilise le premier.

- Le mot « pokemon » est interdit dans `services/`, `packages/`, `contracts/` et `apps/`. `web` et l'importeur le reçoivent de la configuration (`THEME=pokemon`).
- Un thème est un dossier `themes/<nom>/` avec `theme.json` (nom et textes de la boutique, couleurs, badge, caractéristiques de la fiche, filtres) et `default.webp`.
- Un filtre indique une clé d'`attributes` et son libellé, par exemple `{ "key": "rarity", "label": "Rareté" }`. `web` n'a aucune connaissance de ces clés. Les valeurs à proposer et leur nombre de cartes viennent de `search`.
- Le badge indique une clé d'`attributes`, puis la forme et le ton de chaque valeur. `web` fournit les formes (`circle`, `diamond`, `star`) et les tons (`neutral`, `primary`, `accent`), décrits dans [09-interface](09-interface.md#badges). Avec `"banner": true`, les cartes qui ont cette valeur peuvent apparaître dans la bannière de l'accueil. Si aucune valeur ne l'a, toutes les cartes le peuvent. Dans le thème `pokemon`, ce sont les raretés à partir de Double rare et leurs équivalents plus anciens (V, VMAX, LV.X, etc.). Collection Classique n'en fait pas partie : ce sont des rééditions, parfois de cartes simples.
- `details` donne les `attributes` affichés sur la fiche, dans l'ordre, avec leur libellé. Un attribut absent de la carte n'est pas affiché.
- `credits` (facultatif) donne des liens pour le pied de page, quand la licence des cartes le demande.
- `web` choisit le thème avec la variable `THEME`.

```json
{
  "name": "kshop",
  "title": "La carte qui manque à votre série est ici",
  "tagline": "Choisissez une extension, repérez les trous, complétez à l'unité.",
  "colors": { "primary": "#4A1FD1", "accent": "#FFD52E" },
  "details": [{ "key": "hp", "label": "PV" }],
  "filters": [{ "key": "rarity", "label": "Rareté" }],
  "badge": {
    "key": "rarity",
    "values": {
      "Commune": { "shape": "circle", "tone": "neutral" },
      "Rare": { "shape": "diamond", "tone": "primary" }
    }
  }
}
```

L'exemple est abrégé. La liste des couleurs est dans [09-interface](09-interface.md#couleurs-et-police).

La preuve est `importers/magic`, qui fonctionne sans modifier un seul service.
