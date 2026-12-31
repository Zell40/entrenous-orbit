# orbit-bornes

Interface **Orbit** pour le bot Limnoria **MilleBornes** sur EntreNous.

Le bot envoie l’état de la table en **TAGMSG IRCv3** (`+kb=v1`, `+ev=…`). La main du joueur arrive en TAGMSG **privé**. Le plugin affiche les compteurs, les statuts, les bottes, la pioche et la main.

Le chrome reprend le Uno : menu haut, bascule jeu / tchat, plein écran ou split, aide, règles, paramètres.

## Prérequis

- Orbit avec `on('raw')` et **message-tags**
- Plugin Limnoria **MilleBornes** ≥ 1.3 chargé (`#1000Bornes.chat`)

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
  "/app/plugins/third/orbit-bornes/orbit-bornes.js?v=7"
]
```

`botNicks` est le pseudo IRC du bot qui charge MilleBornes : `Borne01`.

## Événements TAGMSG

| `+ev` | Rôle |
|---|---|
| `game_start` / `join_open` / `join` | inscriptions |
| `game_begin` / `table` / `state_sync` | compteurs, statuts, bottes, tour, pioche |
| `hand` (privé) | cartes du joueur (`+chan`, `+cards`) |
| `play` / `throw` / `turn` / `timeout` / `game_end` | temps forts |
| `block` (privé) | refus de jeu affiché sur la table |

Commandes Orbit : `go`, `start`, `solo`, `rules`, `play`, `throw`, `sync`, `abandon`.
Les paramètres peuvent enlever le feu vert après une parade, ou laisser gagner en dépassant 1000 km. `go` / `solo` / `rules` envoient `nogr` et/ou `over`.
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
