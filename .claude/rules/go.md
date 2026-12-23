---
paths:
  - "**/*.go"
  - "**/migrations/*.sql"
---

# Go

- Un paquet `main` par service : `main.go`, `grpc.go`, `consumer.go`, `service.go`, `store.go`. Pas de `internal/`, pas de `pkg/`.
- Tout le SQL est dans `store.go`, écrit à la main avec pgx et des paramètres `$1`. Pas d'ORM ni de générateur.
- Bibliothèque standard d'abord : `log/slog`, `net/http`, `testing`. Une dépendance de plus se justifie dans la PR.
- `context.Context` en premier argument de tout appel réseau ou SQL. Erreurs renvoyées avec leur contexte (`%w`).
- Tests en tableau, et Testcontainers pour le SQL et RabbitMQ. Pas d'interface créée pour un mock.
- Une migration déjà fusionnée ne se modifie plus : en ajouter une nouvelle.
