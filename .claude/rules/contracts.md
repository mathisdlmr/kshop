---
paths:
  - "contracts/**"
---

# Contrats

- Modifier le contrat avant le code. Trois ou quatre opérations par service au maximum.
- Ne jamais éditer `contracts/gen/` à la main : modifier le `.proto`, puis régénérer avec buf et commiter le résultat.
- Dans un `.proto`, ne jamais réutiliser ni renuméroter un champ. Un champ retiré devient `reserved`.
- Montants en centimes, `int64`, suffixe `_cents`. Dates en `google.protobuf.Timestamp` côté gRPC, en ISO 8601 UTC côté JSON.
- Mettre à jour le tableau de `docs/specs/01-architecture.md` ou de `docs/specs/02-messages.md` dans la même PR.
