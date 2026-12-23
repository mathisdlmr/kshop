# 0010 : boutique derrière Cloudflare Access

Statut : accepté (2026-12-23)

## Problème

La boutique doit rester privée, même si le dépôt est public : les illustrations et la marque Pokémon ne sont pas couvertes par la licence de TCGdex. Or, sur ce homelab, tout Ingress `*.mdlmr.fr` est accessible depuis Internet. De plus, la boutique n'a aucune connexion avant M3, y compris pour sa page d'administration.

## Choix

`kshop.mdlmr.fr`, puis `kshop-auth.mdlmr.fr` en M3, sont protégés par Cloudflare Access, comme les interfaces d'administration du homelab. La règle Access existe avant l'Ingress. La configuration côté Cloudflare est déjà faite ; on vérifie avant le premier déploiement que l'adresse demande bien une connexion.

Autre option : aucun Ingress, et un accès par `kubectl port-forward`. C'est plus fermé, mais on perd le vrai parcours web et la connexion Keycloak devient pénible à tester.

## Ce qu'on a appris

À compléter en fin de M1.
