# 0020 : de vrais emails avec Resend, Mailpit pour les essais

Statut : accepté (2027-01-01)

## Problème

Sur le cluster, les emails restent dans Mailpit. Personne ne les reçoit, et il faut un `port-forward` pour les lire. L'[issue #45](https://github.com/mathisdlmr/kshop/issues/45) propose Resend, déjà utilisé par un autre projet du même cluster.

## Choix

- Une valeur du chart choisit, `emailFrom`. Vide, le défaut, Mailpit est installé et garde les emails. Avec un expéditeur, Mailpit n'est pas installé et `notification` envoie par Resend.
- `notification` ne change pas. Il parle SMTP dans les deux cas, et `SMTP_URL` choisit le serveur.
- `SMTP_URL` contient la clé de Resend. Elle vient d'Infisical, comme les autres secrets.
- Mailpit reste en local et dans la CI. Les tests lisent les emails par son API, et un test ne doit écrire à personne.

L'API HTTP de Resend n'apporterait que des statistiques. Elle demanderait du code et une bibliothèque de plus, et `notification` ne pourrait plus parler à Mailpit.

## Conséquences

- Un email peut partir deux fois si `notification` s'arrête juste après l'envoi. C'était déjà vrai, mais la personne le voit maintenant.
- Une adresse qui n'existe pas renvoie une erreur à Resend, et trop d'erreurs abîment la réputation du domaine. Les comptes de démonstration (`@example.com`) ne doivent donc pas exister dans le Keycloak du cluster. Keycloak ne vérifie pas l'adresse à l'inscription : une faute de frappe suffit. Cloudflare Access limite ce risque aux personnes invitées.
- L'offre gratuite de Resend limite le nombre d'emails par jour. Au-delà, l'envoi échoue, est retenté, puis finit en DLQ.

## Ce qu'on a appris

À compléter après le déploiement.
