# orbit-bornes

Interface **Orbit** pour le bot Limnoria **MilleBornes** sur EntreNous.

Le bot envoie l’état de la table en **TAGMSG IRCv3** (`+kb=v1`, `+ev=…`). La main du joueur arrive en TAGMSG **privé**. Le plugin affiche les compteurs, les statuts, les bottes, la pioche et la main.

Le chrome reprend le Uno : menu haut, bascule jeu / tchat, plein écran ou split, aide, règles, paramètres.

## Prérequis

- Orbit avec `on('raw')` et **message-tags**
- Plugin Limnoria **MilleBornes** ≥ 1.4.1 chargé (`#1000Bornes.chat`)

## Installation

1. Déployer via `deploy.sh` (copie vers `webchat-new/plugins/third/orbit-bornes/`).
2. Vérifier `config/config.json` :

```json
"bornes": {
  "channels": ["#1000Bornes.chat"],
  "showWhenIdle": true,
  "botNicks": ["Borne01"]
},
"plugins": [
  "/app/plugins/third/orbit-bornes/orbit-bornes.js?v=32"
]
```

`botNicks` est le pseudo IRC du bot qui charge MilleBornes : `Borne01`.

## Événements TAGMSG

| `+ev` | Rôle |
|---|---|
| `game_start` / `join_open` / `join` | inscriptions |
| `game_begin` / `table` / `state_sync` / `board` | compteurs, statuts, bottes, tour, pioche |
| `game_end` `why=reload` | le bot a redémarré, la partie est interrompue |
| `hand` (privé) | cartes du joueur (`+chan`, `+cards`) |
| `play` / `throw` / `turn` / `timeout` / `out` / `game_end` | temps forts. `game_end` affiche le gagnant, la durée et les compteurs. `why=overshoot` indique un dépassement de 1000 km |
| `block` (privé) | refus de jeu affiché sur la table |
| `feedback_ok` | bug ou suggestion enregistré (`kind`) |

Commandes Orbit : `go`, `start`, `solo`, `rules`, `play`, `throw`, `draw`, `drawdisc`, `sync`, `abandon`, `bug`, `suggestion`.
💡 propose une amélioration, 🐞 signale un bug. Le texte part dans `+arg`, les images dans `+images`.
Les cartes jouées vont sur le tapis du joueur ou de la cible. La défausse ne reçoit que les cartes jetées.
La pioche du talon est automatique, au début du tour. La carte tirée s’affiche en grand et entre dans la main avant de pouvoir jouer. La carte jouée par l’adversaire s’affiche avant cette pioche. Il faut cliquer seulement si la défausse peut être prise. Les points se posent aussi en glissant la carte sur son propre jeu. Les paramètres peuvent enlever le feu vert après une parade, laisser gagner en dépassant 1000 km, ou autoriser la pioche dans la défausse. `go` / `solo` / `rules` envoient `nogr`, `over` et/ou `fromdisc`.
Si tu es seul, le chrono d’inscription part dès le lancement : personne d’autre = partie contre l’IA, ou bouton **Jouer sans attendre contre IA**.
Une attaque s’envoie avec la cible : `+name=play` `+arg=RedLight Bob`.

## Développement local (WSL)

```bash
mkdir -p /home/zell/orbit/public/plugins/third/orbit-bornes/assets
ln -sfn /home/zell/entrenous-orbit/plugins/orbit-bornes/orbit-bornes.js \
        /home/zell/orbit/public/plugins/third/orbit-bornes/orbit-bornes.js
ln -sfn /home/zell/entrenous-orbit/plugins/orbit-bornes/assets/logo-mark.png \
        /home/zell/orbit/public/plugins/third/orbit-bornes/assets/logo-mark.png
```
