# 0016 : PostgreSQL arbitre les offres et la clôture des enchères

Statut : accepté (2026-12-29)

## Problème

Deux personnes peuvent offrir le même prix au même instant : une seule doit l'emporter. Une enchère doit aussi se terminer à l'heure, même si `auction` était arrêté à ce moment-là, et une offre ne doit jamais passer après la clôture.

## Choix

La ligne de l'enchère contient la meilleure offre. Une nouvelle offre la remplace avec une seule requête, qui vérifie tout :

```sql
UPDATE auctions SET best_cents = $2, best_user_id = $3, best_user_email = $4
WHERE id = $1 AND status = 'OPEN' AND ends_at > clock_timestamp()
  AND $2 >= start_cents AND (best_cents IS NULL OR $2 > best_cents);
```

- PostgreSQL verrouille la ligne pendant la modification. La seconde offre attend, relit la ligne, et ne remplit plus la condition : aucune ligne modifiée veut dire « offre refusée ». C'est déjà la méthode du stock et des statuts de commande.
- La même transaction ajoute l'offre à la table `bids`, dont les lignes ne changent jamais.
- Pour la clôture, chaque seconde, une requête passe à `CLOSED` les enchères `OPEN` dont l'heure est passée et renvoie leur meilleure offre (`UPDATE ... RETURNING`). La même transaction écrit `order.create` pour la personne gagnante. Au redémarrage, cette même requête trouve celles qui se sont terminées pendant l'arrêt : il n'y a pas de code spécial.
- `catalog` gagne une opération, `SetSaleMode`, pour retirer la carte de la vente directe. `UpsertProduct` obligerait `auction` à renvoyer tout le produit.
- La fin se juge à l'heure de PostgreSQL, jamais à celle du service ou du navigateur. `clock_timestamp()` donne l'heure réelle, même si l'offre a attendu le verrou. `now()` donnerait celle du début de la transaction.
- `order.create` contient le nom, l'image et l'extension de la carte. `order` crée donc la commande sans appeler personne, et un message reçu deux fois donne une seule commande.

Options écartées :

- Lire la meilleure offre, comparer dans le code, puis écrire. Entre la lecture et l'écriture, une autre offre peut passer.
- Un verrou dans Redis. Il faudrait gérer son expiration, et la base donne déjà cette garantie.
- Un minuteur en mémoire pour chaque enchère. Il disparaît au redémarrage.
- Un message RabbitMQ différé jusqu'à la clôture. Il survit au redémarrage, mais l'heure de fin se trouverait à deux endroits.

Conséquences acceptées :

- La clôture a jusqu'à une seconde de retard. Aucune offre ne passe pendant ce temps, puisque la requête compare aussi l'heure.
- Si la réponse à une offre se perd, un nouvel essai au même prix est refusé. La page indique alors qu'on a déjà la meilleure offre.

## Ce qu'on a appris

- `now()` ne suffit pas pour refuser une offre tardive. C'est l'heure du début de la transaction : une offre qui attend derrière une autre, jusqu'après la fin, garderait une heure trop ancienne et serait acceptée. D'où `clock_timestamp()`.
- Vingt offres identiques envoyées en même temps : une acceptée, dix-neuf refusées, sans aucun verrou écrit dans le code.
- `auction` arrêté pendant la fin d'une enchère : au redémarrage, la même requête l'a clôturée, et la personne gagnante a eu une seule commande. Le même message envoyé une seconde fois n'en a pas créé d'autre.
- Le refus est facile à garantir et difficile à expliquer. La requête dit « aucune ligne modifiée », pas pourquoi : la page affiche donc les deux raisons possibles, trop basse ou trop tardive.
- Interroger la gateway suffit à suivre une enchère. Avec 1,5 seconde entre deux demandes, la plus lente des 12 offres mesurées a mis 1,24 seconde à apparaître ailleurs. Un WebSocket serait plus rapide, mais il n'était pas nécessaire.
