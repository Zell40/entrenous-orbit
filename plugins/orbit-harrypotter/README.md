# orbit-harrypotter

Interface **Orbit** pour le bot Limnoria **HarryPotter** sur EntreNous.

Le bot envoie l’état de la partie en **TAGMSG IRCv3** (`+hp=v1`, `+ev=…`) sans polluer le fil de chat. Ce plugin affiche un panneau : maisons, Choixpeau, questions, sorts, duels. L’accueil reprend le même principe que Uno et 1000 Bornes : titre du jeu, logo **EntreNous.chat**, illustrations et boutons animés.

## Prérequis

- Orbit avec support `on('raw')` et négociation **message-tags**
- Plugin Limnoria **HarryPotter** chargé (TAGMSG depuis `#HarryPotter.chat`)

## Installation

1. Déployer via `deploy.sh` (copie vers `webchat-new/plugins/third/orbit-harrypotter/`).
2. Vérifier l’entrée dans `config/config.json` :

```json
"harrypotter": {
  "channels": ["#HarryPotter.chat"],
  "showWhenIdle": true
},
"plugins": [
  "/app/plugins/third/orbit-harrypotter/orbit-harrypotter.js?v=1"
]
```

## Configuration

| Clé | Description |
|---|---|
| `channels` | Salons où le panneau est actif (`["*"]` = tous les salons) |
| `showWhenIdle` | Afficher l’accueil : **Jouer** hors partie, **Rejoindre** seulement si une partie est déjà lancée |
| `botNicks` | Pseudos du bot (optionnel) |

## Événements TAGMSG (`+hp=v1`)

| `+ev` | Rôle |
|---|---|
| `game_start` / `game_end` | début / Coupe des maisons |
| `sorting` | animation Choixpeau (`+step` 1–4) |
| `house_join` | attribution de maison |
| `nick_transform` | SANICK IRCOP |
| `year_start` | l’année commence |
| `question` / `answer_ok` / `answer_ko` / `question_expire` | quiz |
| `spell` / `spell_ok` / `spell_ko` / `spell_expire` | sortilège |
| `duel_start` / `duel_choice` / `duel_tie` / `duel_win` / `duel_expire` | duel |
| `score` / `state_sync` | scores + phase (`!etat`) |
| `ambiance` / `mimsy` | PNJ (tags seulement si `quietChannel`) |

Pendant une question, le texte s’écrit au centre du parchemin, de gauche à droite. Le champ de réponse et le bouton **Valider** sont sous la question. Une mauvaise réponse s’affiche sur le plateau (pseudo, texte envoyé, points). Un sort ou un duel garde la **montre à gousset** (chiffres romains, secondes au centre). En mode tchat seul, la petite montre reste dans la barre du haut.

Les temps forts (Choixpeau → maison, SANICK, sort réussi, duel, coupe) déclenchent un **calque plein écran**. Le Choixpeau hésite puis annonce la maison, puis la baguette métamorphose le nick. `prefers-reduced-motion` raccourcit l’animation.

## Développement local (WSL)

```bash
mkdir -p /home/zell/orbit/public/plugins/third/orbit-harrypotter/assets
ln -sfn /home/zell/entrenous-orbit/plugins/orbit-harrypotter/orbit-harrypotter.js \
  /home/zell/orbit/public/plugins/third/orbit-harrypotter/orbit-harrypotter.js
ln -sfn /home/zell/entrenous-orbit/plugins/orbit-harrypotter/assets \
  /home/zell/orbit/public/plugins/third/orbit-harrypotter/assets
```

Ajouter le plugin dans la config locale Orbit, puis `npm run dev` dans `/home/zell/orbit`.
