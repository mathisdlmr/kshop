# 0014 : la gateway gère la connexion et garde le jeton dans un cookie

Statut : accepté (2026-12-26)

## Problème

Keycloak donne au navigateur un jeton qui prouve qui est l'utilisateur. Ce jeton suffit pour agir à sa place : il faut choisir où le ranger et qui le vérifie.

## Choix

- La gateway mène la connexion. `/api/auth/login` envoie vers Keycloak, `/api/auth/callback` reçoit un code et l'échange contre les jetons, `/api/auth/logout` termine la session.
- Les jetons sont rangés dans des cookies `HttpOnly`, `Secure` et `SameSite=Lax`. Le JavaScript de la page ne peut pas les lire, donc une faille dans une page ne permet pas de les voler.
- La gateway vérifie à chaque requête la signature, l'émetteur, l'audience et l'expiration du jeton, avec les clés publiques de Keycloak. Elle n'appelle pas Keycloak à chaque fois.
- Quand le jeton expire, la gateway en demande un nouveau avec le jeton de renouvellement.
- Les services ne changent pas : ils reçoivent toujours `x-user-id` et `x-user-email` en gRPC. `x-user-id` devient le champ `sub` du jeton.

Options écartées :

- Le jeton dans le JavaScript de la page (`keycloak-js`). C'est le plus court à écrire, mais une faille dans une page donne accès au jeton.
- La connexion gérée par `web`. Sur le cluster, le navigateur appelle `/api` directement sur la gateway, sans passer par `web`. Il faudrait faire transiter tous les appels par `web`.
- Une session dans Redis, avec un simple numéro dans le cookie. On pourrait couper une session à distance, mais chaque requête dépendrait de Redis.

Conséquence acceptée : un jeton déjà donné reste valable jusqu'à son expiration, même après une déconnexion. Sa durée sera donc courte, 5 minutes.

## Ce qu'on a appris

- Keycloak a deux adresses : l'une pour le navigateur, l'autre pour la gateway, à l'intérieur du cluster. Le jeton contient toujours la première, et c'est elle que la gateway compare. Les confondre fait refuser tous les jetons.
- Un cookie renouvelé par la gateway n'arrive pas seul au navigateur quand c'est `web` qui a fait la demande. `apps/web/proxy.ts` doit le lui transmettre, sinon la session s'arrête au bout de 5 minutes.
- Deux demandes simultanées peuvent utiliser le même jeton de renouvellement. L'option « Revoke Refresh Token » de Keycloak, qui n'accepte chaque jeton qu'une fois, reste donc désactivée.
- L'interface d'administration de Keycloak passe toujours par l'adresse publique, où elle est bloquée. Le rôle `admin` se donne donc en ligne de commande.
