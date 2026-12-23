---
paths:
  - "deploy/**"
  - ".github/**"
  - "**/Dockerfile"
  - "docker-compose.yaml"
---

# Déploiement

Référence : `docs/specs/07-deploiement.md`. Conventions du homelab : `CLAUDE.local.md`.

- Pods au profil `restricted`, `requests` CPU et mémoire, limite mémoire, pas de limite CPU, `automountServiceAccountToken: false`.
- Un nouveau service = un bloc dans les values, pas un nouveau modèle.
- Toute exception de sécurité est expliquée en commentaire. Tout nouveau flux réseau est ajouté à la NetworkPolicy.
- Secrets par `ExternalSecret`, jamais dans les values.
- Tout Ingress du homelab est public : la règle Cloudflare Access existe avant l'Ingress.
- Même version de RabbitMQ, PostgreSQL et Kafka dans compose et dans le chart. Aucune image en `latest`.
- Actions GitHub épinglées par SHA.
