# Design : thème Pochettes

Référence visuelle : [classeur.html](../design/classeur.html), variante « Pochettes ». Les valeurs ci-dessous en sont extraites. La boutique ressemble à un classeur de collection. Chaque carte est dans une pochette claire avec une étiquette en dessous, et les filtres sont sur une tranche marine. L'illustration est l'élément le plus coloré de la page ; le bleu sert aux actions, au focus et au statut « Réservée ».

## Ce que le thème règle

`theme.json` fixe les couleurs, les polices, les rayons, les ombres, les bordures, le nom de la boutique et les filtres. `web` en tire les variables CSS et ses composants n'utilisent que celles-ci. La mise en page, les tailles, les espacements, les icônes et les libellés de statut sont fixes dans `web`. `categoryLabel` évite d'écrire « Extension » dans `web`, car un autre catalogue aura d'autres catégories. Le mot « carte » dans les titres et boutons pose la même question, à trancher avant le second thème.

En M1, `web` ne filtre que par extension, avec `category` de `ListProducts`. La recherche et les filtres de `theme.json` (type, rareté) arrivent en M4 : ne pas afficher leurs champs avant.

## Variables

| Variable | Valeur | Rôle |
|---|---|---|
| `--color-bg` | `#DCE6EE` | fond de page, « couverture » du classeur |
| `--color-bg-text` | `#17283A` | texte posé sur le fond |
| `--color-bg-muted` | `#435566` | texte secondaire sur le fond |
| `--color-surface` | `#FFFFFF` | étiquette des cartes, blocs, champs |
| `--color-pocket` | `#EFF4F8` | fond de la pochette derrière l'image, bloc d'achat |
| `--color-sunken` | `#E1EAF1` | en-tête de tableau, étiquette de type, bouton désactivé, survol des boutons secondaires |
| `--color-header` | `#16324A` | bandeau et colonne de filtres (la « tranche ») |
| `--color-header-text` | `#FFFFFF` | texte et focus sur ces deux zones |
| `--color-text` | `#17283A` | texte sur `surface` et `pocket` |
| `--color-muted` | `#4A5D70` | texte secondaire, texte d'un champ vide |
| `--color-line` | `#BCCAD6` | filets et bordures décoratives |
| `--color-control` | `#64788B` | contour des champs et boutons, pointillé de la pochette |
| `--color-accent` | `#0B5CAD` | bouton principal |
| `--color-accent-hover` | `#084480` | bouton principal survolé |
| `--color-on-accent` | `#FFFFFF` | texte du bouton principal |
| `--color-focus` | `#0B5CAD` | focus sur un bloc |
| `--color-bg-focus` | `#0B5CAD` | focus sur le fond |
| `--color-warning` | `#804400` | « En cours », « Dernier exemplaire » |
| `--color-info` | `#0B5CAD` | « Réservée », étape en cours |
| `--color-success` | `#1A6638` | « Confirmée », en stock, étape terminée |
| `--color-danger` | `#A82020` | « Annulée », « Épuisée », étape en échec |
| `--font-display` | `'Atkinson Hyperlegible Next', Verdana, sans-serif` | titres, nom de la boutique |
| `--font-body` | `'Atkinson Hyperlegible Next', Verdana, sans-serif` | tout le reste |
| `--font-weight-display` | `700` | graisse des titres |
| `--radius-panel` | `10px` | blocs, colonne de filtres |
| `--radius-pocket` | `8px` | pochettes |
| `--radius-art` | `6px` | image de la carte |
| `--radius-control` | `6px` | champs, boutons, étiquettes |
| `--shadow-panel` | `none` | blocs |
| `--shadow-pocket` | `none` | pochettes |
| `--border-panel` | `1px` | blocs |
| `--border-pocket` | `1px` | pochettes |
| `--border-control` | `1px` | champs et boutons |

La maquette déclare aussi `--tab-1` à `--tab-4` pour le format Intercalaires. Pochettes ne les affiche pas : ne pas les reprendre.

Contrastes calculés (minimum WCAG AA : 4,5 pour le texte, 3 pour les contours et le focus) :

| Paire | Ratio | Paire | Ratio | Paire | Ratio |
|---|---|---|---|---|---|
| `text` / `surface` | 14,98 | `text` / `pocket` | 13,53 | `muted` / `surface` | 6,79 |
| `muted` / `pocket` | 6,13 | `muted` / `sunken` | 5,57 | `bgText` / `bg` | 11,84 |
| `bgMuted` / `bg` | 6,07 | `headerText` / `header` | 13,21 | `onAccent` / `accent` | 6,66 |
| `onAccent` / `accentHover` | 9,77 | `warning` / `surface` | 7,65 | `info` / `surface` | 6,66 |
| `success` / `surface` | 6,99 | `danger` / `surface` | 7,26 | `control` / `surface` | 4,56 |
| `control` / `pocket` | 4,12 | `focus` / `surface` | 6,66 | `bgFocus` / `bg` | 5,27 |

## Texte

Police : Atkinson Hyperlegible Next, licence SIL OFL 1.1, vérifiée dans le dépôt `google/fonts` (`ofl/atkinsonhyperlegiblenext`). Elle contient les accents français, `œ` et `€`. Graisses utilisées : 400, 600 et 700. La maquette la charge depuis Google Fonts ; `web` l'héberge lui-même.

| Taille | Usage |
|---|---|
| 2,125rem, puis 2,75rem dès 700 px | titre de page et nom sur la page produit, 700, interligne 1,12 |
| 2rem | prix sur la page produit, 700 |
| 1,75rem | nom de la boutique |
| 1,25rem | prix dans la liste, titre d'une commande, titre « Filtres » |
| 1,0625rem, puis 1,1875rem dès 700 px | nom de la carte dans la liste ; bouton principal, toujours 1,0625rem, 700 |
| 1rem | texte courant, interligne 1,5 |
| 0,9375rem | texte secondaire de la liste, libellé de champ, stock, statut, en-tête de tableau |
| 0,875rem | étiquette de type, référence dans le tableau de stock |

## Écrans

Contenu limité à 1312 px, marges latérales de 16 px comprises. Un écran a 32 px de marge en haut et 40 px en bas. Deux points de rupture : 700 px et 960 px. Les champs font 44 px de haut au minimum, les boutons 48 px (44 px pour les secondaires).

| Écran | À 375 px | À 1440 px |
|---|---|---|
| Bandeau | nom, puis liens à la ligne | nom à gauche, liens à droite, 60 px de haut |
| Liste | 2 colonnes, écart 12 px, filtres repliés dans un `<details>` avec « Afficher » ou « Masquer » | filtres sur 250 px, écart 28 px, puis 4 colonnes de 237 px, écart 18 px |
| Page produit | image puis informations, marge intérieure 20 px | deux colonnes 2/5 et 3/5, marge intérieure 32 px |
| Commandes | 1 colonne | 2 colonnes, écart 20 px |
| Administration | Carte, Réservé, Disponible ; bouton sous le champ | Extension et État en plus ; bouton à droite du champ |

- Liste : à partir de 700 px, la grille est `repeat(auto-fill, minmax(190px, 1fr))`, soit 3 colonnes à 700 px et 4 à 1440 px. À partir de 960 px, les filtres passent à gauche et restent visibles au défilement. La maquette les cale à `top: 76px` à cause de sa barre de choix ; dans `web`, 16 px suffisent.
- Pochette : image au format 63:88 sur `pocket`, marge intérieure 10 px (14 px dès 700 px), séparée de l'étiquette par un pointillé de 1 px `control`. L'étiquette donne dans l'ordre le nom, le numéro et la rareté, le prix, le stock. Prix et stock s'alignent en bas de la rangée.
- Page produit : pochette de 380 px au plus, marge intérieure 14 px. À côté : nom, prix, stock, description, quantité et bouton « Acheter », puis les attributs. Deux colonnes dès 700 px.
- Commandes : numéro et date, statut, trois étapes (commande reçue, réservation, paiement), une phrase d'explication, les cartes et le total. Marge intérieure 18 px. Deux colonnes dès 960 px.
- Administration : `available` se modifie, `reserved` est en lecture seule. Les colonnes Extension et État apparaissent dès 700 px.

## États

| État | Rendu |
|---|---|
| Survol | carte : nom souligné ; bouton principal : `accent-hover` ; bouton secondaire : `sunken` ; lien du bandeau : souligné |
| Focus clavier | contour de 3 px, décalé de 3 px (2 px autour d'une pochette) : `focus` sur un bloc ou une pochette, `bg-focus` sur le fond, `header-text` sur le bandeau et les filtres |
| Désactivé | texte `muted` sur `sunken`, contour `control`, curseur `not-allowed` |
| Épuisé | statut « Épuisée » dans la liste, où la carte reste cliquable ; bouton « Carte épuisée » désactivé sur la page produit |

Toute la pochette est cliquable, mais seul le nom est un lien, donc une seule étape au clavier. La maquette n'a pas d'animation.

Un statut a toujours une icône et un mot. Les icônes sont des tracés de 16 × 16, épaisseur 2, en `currentColor`.

| Donnée | Libellé | Icône | Couleur |
|---|---|---|---|
| commande `PENDING` | En cours | horloge | `warning` |
| commande `RESERVED` | Réservée | boîte | `info` |
| commande `CONFIRMED` | Confirmée | coche | `success` |
| commande `CANCELLED` | Annulée | croix | `danger` |
| `available` = 0 | Épuisée | croix | `danger` |
| `available` = 1 | Dernier exemplaire | triangle d'alerte | `warning` |
| `available` ≥ 2 | « N en stock » | coche | `success` |

Une commande annulée affiche « Paiement refusé » (`payment_declined`) ou « Stock insuffisant » (`out_of_stock`) à l'étape en échec. Avant M2, ou si `GetStock` ne renvoie rien, ne pas afficher de stock.

## Exemple de `theme.json`

```json
{
  "name": "kshop", "categoryLabel": "Extension", "colorScheme": "light",
  "colors": {
    "bg": "#DCE6EE", "bgText": "#17283A", "bgMuted": "#435566", "surface": "#FFFFFF",
    "pocket": "#EFF4F8", "sunken": "#E1EAF1", "header": "#16324A", "headerText": "#FFFFFF",
    "text": "#17283A", "muted": "#4A5D70", "line": "#BCCAD6", "control": "#64788B",
    "accent": "#0B5CAD", "accentHover": "#084480", "onAccent": "#FFFFFF", "focus": "#0B5CAD",
    "bgFocus": "#0B5CAD", "warning": "#804400", "info": "#0B5CAD", "success": "#1A6638",
    "danger": "#A82020"
  },
  "fonts": { "display": "'Atkinson Hyperlegible Next', Verdana, sans-serif", "body": "'Atkinson Hyperlegible Next', Verdana, sans-serif", "weightDisplay": "700" },
  "radii": { "panel": "10px", "pocket": "8px", "art": "6px", "control": "6px" },
  "shadows": { "panel": "none", "pocket": "none" },
  "borders": { "panel": "1px", "pocket": "1px", "control": "1px" },
  "filters": [{ "key": "types", "label": "Type" }, { "key": "rarity", "label": "Rareté" }]
}
```

## Illustrations

Les 20 fichiers de [design/cartes](../design/cartes/) sont des SVG de 630 × 880 (63:88) : 10 dessins et leurs 10 versions nacrées. Leurs angles sont arrondis dans le fichier.

- **Origine.** Claude, un modèle d'IA d'Anthropic, a écrit directement le code SVG des 10 dessins pour cette maquette, avec des formes simples (rectangles, cercles, tracés). Aucun fichier, tracé, icône ou image externe n'a été importé, et aucun générateur d'images n'a servi. Les icônes de l'interface ont été écrites de la même façon.
- **Versions nacrées.** Mêmes dessins, teinte tournée de 150° par script. Les couleurs obtenues sont écrites en dur.
- **Noms.** Noms, extensions et descriptions ont été inventés avec les dessins. Personne n'a vérifié s'ils existent ailleurs.
- **Droits.** Aucune licence tierce connue ne s'applique. Aucune recherche d'image inversée ni d'antériorité n'a été faite, et la protection d'une œuvre produite par une IA varie selon les pays. Ce texte n'est pas un avis juridique.
- **Ressemblances.** La première Lanterne des marais du Grand Nord avait un visage jaune arrondi qui rappelait une figurine LEGO. Une flamme l'a remplacé. Les autres sujets sont courants (renard, baleine, phare, volcan souriant). La Méduse d'orage est rose comme une forme de Viskuse, un Pokémon méduse, mais le dessin n'en reprend pas les traits.
- **Usage.** Les prendre pour les captures et les démonstrations, à la place des vraies cartes, qui restent privées ([06-catalogue-et-themes](06-catalogue-et-themes.md), « Droits »).
