# orbit-uno

Interface **Orbit** pour le bot Limnoria **Uno** sur EntreNous.

Le bot envoie l’état de la table en **TAGMSG IRCv3** (`+un=v1`, `+ev=…`). La main du joueur arrive en TAGMSG **privé**. Le plugin affiche une table : adversaires autour, pioche, zone de pose, main centrée, choix de couleur. Un +2 ou un +4 s’affiche en gros plan au-dessus de la table, puis disparaît. Les cartes piochées n’arrivent dans la main qu’après cette animation. Quand un autre joueur pose une carte, un message indique ce qu’il a joué.

Le chrome reprend le Petit Bac : menu haut, bascule jeu / tchat, plein écran ou split, aide, règles, paramètres. Au premier affichage, un didacticiel présente l’utilisation et les règles. On peut le revoir depuis l’aide. Le bouton 🐞 ouvre **Signaler un bug** : le message part à l’équipe, sans passer par le tchat.

## Prérequis

- Orbit avec `on('raw')` et **message-tags**
- Plugin Limnoria **Uno** ≥ 1.2 chargé (`#Uno.chat`)

## Installation

1. Déployer via `deploy.sh` (copie vers `webchat-new/plugins/third/orbit-uno/`).
2. Vérifier `config/config.json` :

```json
"uno": {
  "channels": ["#Uno.chat"],
  "showWhenIdle": true
},
"plugins": [
  "/app/plugins/third/orbit-uno/orbit-uno.js?v=50"
]
```

## Événements TAGMSG

| `+ev` | Rôle |
|---|---|
| `game_start` / `join_open` / `join` | session et inscriptions |
| `game_begin` / `table` / `state_sync` | carte du dessus, tour, comptes, pioche |
| `hand` (privé) | cartes du joueur (`+chan`, `+cards`) |
| `uno` / `win` / `timeout` / `game_end` | temps forts, points, records, temps, absence de réponse |
| `table` `left` | en manche, secondes restantes pour répondre |
| `block` (privé) | refus de jeu affiché sur la table |
| `feedback_ok` | le signalement de bug a été enregistré |

Après une commande envoyée au bot, un sablier apparaît si la réponse tarde. Il disparaît dès que le bot répond.

Commandes Orbit : `uno`, `rejoindre`, `pret`, `attendre`, `solo`, `go`, `play`, `draw`, `pass`, `color`, `sync`, `bug`.
Après une manche, les joueurs encore là restent inscrits. Un joueur arrivé pendant la manche peut s’inscrire ou se désinscrire pour la suivante. L’écran indique s’il est inscrit.
Celui qui lance la partie est inscrit tout de suite. Si personne d’autre n’a rejoint à la fin du chrono, le bot ajoute un joueur **IA**. Le bouton **Jouer sans attendre contre IA** n’apparaît qu’une fois la session lancée : il démarre tout de suite, sans attendre la fin du chrono. Si au moins deux joueurs sont inscrits, celui qui a lancé la partie voit **Lancer maintenant** et peut démarrer sans attendre les autres.
Quand tu dois piocher, la carte de la pioche pulse pour t’inviter à cliquer. Quand un joueur pioche, des cartes volent de la pioche vers sa main. Un +2 ou un +4 s’affiche en gros plan, puis des cartes glissent vers le jeu du joueur. Le bouton **Passer** pulse seulement si aucune carte ne peut être posée.
La fin de manche affiche **Gagné** et des scintillements jaunes si tu gagnes, ou **pseudo gagne !** puis **Prochaine partie dans** avec le chrono au premier plan si un autre joueur gagne. Le bouton **Se désinscrire** permet de ne pas continuer. Les points, les records et le temps restent visibles. Un refus de jeu s’affiche sur la table. Les relances sans joueur indiquent l’essai en cours, jusqu’à l’arrêt après 3 essais.
Sur smartphone, les cartes de la main se rapprochent pour rester toutes visibles dans le cadre. Les cartes des autres joueurs restent dans leur cadre.
L’accueil affiche un éventail de cartes Uno et le message **On joue ?**. Le bouton **Lancer une partie de UNO** pulse.
Si le bot Uno n’est pas dans le salon, la table affiche **Bot absent** et les commandes de jeu sont bloquées jusqu’à son retour.

## Développement local (WSL)

Le dépôt de travail est `/home/zell/entrenous-orbit`. Le client Orbit local est `/home/zell/orbit`.

```bash
mkdir -p /home/zell/orbit/public/plugins/third/orbit-uno
ln -sfn /home/zell/entrenous-orbit/plugins/orbit-uno/orbit-uno.js \
        /home/zell/orbit/public/plugins/third/orbit-uno/orbit-uno.js
```
