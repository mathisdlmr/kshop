# notification

L'envoi des emails. N'importe quel service peut en demander un avec un message RabbitMQ. Celui-ci contient tout ce qu'il faut afficher, donc `notification` n'appelle aucun autre service. Il n'a pas d'opération gRPC.

## Message RabbitMQ

`notification.send` contient l'adresse (`to`), le nom d'un modèle (`template`) et ses valeurs (`params`). L'[exemple](../../contracts/events/notification.send.json) est partagé avec `order`.

| Modèle | Envoyé quand |
|---|---|
| `order_confirmed` | une commande est payée |

Pour chaque message :

1. S'il est dans `processed_messages`, l'email est déjà parti : rien à faire.
2. Sinon, envoyer l'email en SMTP.
3. Enregistrer l'`id` du message dans `processed_messages`.

Les autres services enregistrent l'`id` et leur changement dans la même transaction. Ici, ce n'est pas possible : un email parti ne s'annule pas. Si le service s'arrête entre les étapes 2 et 3, l'email part une seconde fois.

Si le serveur de mail ne répond pas ou refuse l'email, le message est retenté, puis envoyé dans la file `notification.dlq` ([spec 02](../../docs/specs/02-messages.md#traiter-un-message)). Un modèle inconnu ou un prix absent y va tout de suite. La commande, elle, reste confirmée. L'adresse email n'est jamais écrite dans les logs.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/notification.module.ts` | connexion à la base |
| `src/notification.consumer.ts` | reçoit et vérifie les messages |
| `src/notification.service.ts` | envoie l'email, une seule fois si possible |
| `src/templates.ts` | le texte des emails |
| `prisma/` | table `processed_messages` et sa migration |

## Variables

| Variable | Rôle |
|---|---|
| `NOTIFICATION_DATABASE_URL` | connexion PostgreSQL |
| `SMTP_URL` | serveur de mail |
| `EMAIL_FROM` | expéditeur, par exemple `kshop <shop@example.com>` |
| `RABBITMQ_URL` | connexion à RabbitMQ |
| `RETRY_MIN_MS`, `RETRY_MAX_MS` | attente avant de retenter un message : la première, et le maximum |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

Par défaut, les emails vont dans Mailpit, un faux serveur de mail qui les garde et les affiche. Pour envoyer de vrais emails avec Resend, il suffit de changer deux variables, sans toucher au code. Le domaine de l'expéditeur doit être vérifié chez Resend.

```sh
SMTP_URL=smtps://resend:<clé API>@smtp.resend.com:465
EMAIL_FROM=kshop <boutique@votre-domaine>
```

## Lancer

PostgreSQL, RabbitMQ et Mailpit doivent tourner (voir le [README](../../README.md) de la racine). Si le `.env` date d'avant ce service, y recopier les nouvelles lignes de `.env.example`. Si la base locale date d'avant, la créer :

```sh
docker compose exec -T postgres bash -s notification < deploy/local/postgres-init.sh
```

```sh
pnpm --filter @kshop/notification migrate   # applique les migrations
pnpm --filter @kshop/notification start     # /healthz sur 9060
pnpm --filter @kshop/notification test      # demande Docker
```

Acheter une carte dans la boutique, puis lire l'email sur http://localhost:8026.
