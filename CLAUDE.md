# kshop

Boutique de cartes Pokémon en microservices, pour apprendre le back-end et le system design avec un profil infra. Ni vrai paiement, ni production publique.

**Règle prioritaire : chaque service doit être facile à lire pour quelqu'un qui fait de l'infra.** Entre deux solutions, prendre la plus simple à lire. Le projet sert à apprendre : expliquer les choix non évidents dans le compte rendu de tâche.

État : M1, M2 et M3 terminés, sauf les bilans 1.11, 2.15 et 3.10 : l'utilisateur rédige lui-même `docs/bilan.md`. Prochaines tâches : 7.3 de la roadmap, et la vérification de 4.13 et 5.9 sur le cluster. Mettre cette ligne à jour en fin de tâche.

## Où trouver quoi

`docs/README.md` est l'index. Lire seulement la spec utile à la tâche :

| Sujet | Spec |
|---|---|
| Services, gRPC, routes REST | `docs/specs/01-architecture.md` |
| RabbitMQ, Kafka, outbox, DLQ | `docs/specs/02-messages.md` |
| Saga, stock, paiement | `docs/specs/03-commande.md` |
| Tables | `docs/specs/04-donnees.md` |
| Règles de code, tests, ports, versions | `docs/specs/05-regles-de-code.md` |
| Importeur, thèmes | `docs/specs/06-catalogue-et-themes.md` |
| Cluster, CI, observabilité | `docs/specs/07-deploiement.md` |
| Tâches | `docs/specs/08-roadmap.md` |
| Pages de `web`, maquette `docs/design/rayons.html` | `docs/specs/09-interface.md` |

Les specs vivent dans `docs/specs/` et les décisions dans `docs/adr/`. Ne pas créer `docs/superpowers/`, `docs/decisions/` ni un second plan : la roadmap est le plan.

## Déroulé d'une tâche

1. Lire la tâche, sa spec et les ADR cités. Si un ADR « proposé » la concerne, demander sa validation d'abord.
2. Écrire ou modifier le contrat (`contracts/`) avant le code qui l'utilise.
3. Coder avec les tests, dans une branche. Une tâche = une PR.
4. Vérifier le « résultat visible » de la roadmap en l'exécutant réellement, et en donner la sortie.
5. Faire relire par l'agent `simplicity-reviewer`, puis cocher la tâche.

Si une spec est fausse ou incomplète, la corriger dans la même PR et le dire. Changer une décision demande un nouvel ADR.

## Invariants

- Un service ne lit jamais la base d'un autre.
- Un service ne publie jamais directement dans un broker : il écrit dans `outbox`, dans la transaction de son changement d'état.
- Tout consommateur est idempotent (`processed_messages`).
- `reject` pour retenter un message, jamais `nack`.
- Le mot « pokemon » est interdit dans `services/`, `packages/`, `contracts/` et `apps/`.
- Aucun outil de la liste « hors périmètre » (`docs/specs/00-produit.md`).

## Sous-agents

- Déléguer à un sous-agent les tâches unitaires et bien bornées (exploration large, relecture, tests isolés, un service dans son dossier) pour garder le contexte principal léger. Pas de chaîne de rôles.
- Lui donner le numéro de tâche, les specs à lire, le dossier où il peut écrire et la commande qui prouve le résultat.
- Deux sous-agents ne travaillent en parallèle que si la roadmap l'indique et que leurs contrats sont déjà fusionnés. `contracts/`, `packages/` et `go.mod` ne sont modifiés que par un seul à la fois.

## Conventions

- Langues : code, commentaires, commits et branches en anglais ; `docs/` et README en français, relus avec le skill `humanizer` ; échanges en français, avec le skill `i-have-adhd`.
- Commits : conventional commits `type(scope): description`. Scopes : le nom du service (`catalog`, `order`, ...), `web`, `importer`, `theme`, `packages`, `chart`, `contracts`, `docs`, `ci`. Pas de scope pour l'outillage de la racine. Un commit par sujet, une PR par tâche de la roadmap.
- **Pas de trailer `Co-Authored-By: Claude`** dans les commits.
- Les PRs ouvertes ne comportent jamais de description.
- **Ne jamais pousser ni fusionner sans accord explicite.** `main` est protégée : PR et CI verte obligatoires.
- Le dépôt est public : aucune information interne du homelab (IP, nom de nœud, tailnet, chemin Infisical réel). Elles vont dans `CLAUDE.local.md` (gitignoré). Aucune image de carte officielle non plus.
- Une décision d'architecture nouvelle ou modifiée donne un nouvel ADR dans `docs/adr/`.
- Toute logique non triviale (transition, validation, autorisation) arrive avec son test dans la même PR.
- Un échec se journalise toujours, pas seulement le succès : `warn` s'il est attendu ou réessayé, `error` s'il est définitif, avec de quoi identifier l'opération (commande, message, appel sortant). Tout appel réseau sortant a un timeout explicite.
- Jamais de secret dans Git ni dans les logs. Le `.env` est gitignoré, `.env.example` liste toutes les variables avec des valeurs factices.
- Sur le cluster, seulement des commandes `kubectl` de lecture. Les changements passent par une PR dans `k3s-project`, que Claude ne fusionne jamais.
- Plusieurs bibliothèques ont une version majeure récente (NestJS 12 ; Prisma reste en 7, voir la spec 05). Lire la documentation de la version installée avant d'utiliser leur API.
