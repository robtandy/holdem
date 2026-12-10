# Hold'em Trainer

Live at **https://please-hold.fly.dev/**  
Source at **https://github.com/robtandy/holdem**

A mobile-first, full-screen Texas Hold'em tournament trainer with:

- **5 equity-based bot opponents** with randomized archetypes
- **Tournament rules**: rising blinds, rebuys, one winner
- **Coach mode**: your estimated equity, pot odds, and a plain-English recommendation
- **Sound effects**: tiny synthesized tap, deal, and chip-bet sounds with a menu toggle
- **Custom raise presets**: Settings lets you set two pot fractions; tap a preset repeatedly to stack it
- **Play speed**: Fast, Normal, or Slow bot action speed in Settings
- **Persona reveal**: Settings → Reveal Player Personas shows the current randomized bot styles in a dismissible modal
- **Tournament summary**: final standings, chips, net, hands, pots, showdowns, rebuys, and each player's persona
- **Pixel UI** with large, readable cards and text
- **No dependencies** and **no network calls** at runtime

It is a practice tool, not a gambling app.

## Play on your phone

Open the live site:

```
https://please-hold.fly.dev/
```

Or run it locally:

```bash
cd ~/github/holdem
python3 -m http.server 8123 --bind 0.0.0.0
```

Find your Mac's local IP:

```bash
ipconfig getifaddr en0
```

On your phone, open:

```
http://YOUR-MAC-IP:8123
```

For example:

```
http://192.168.4.21:8123
```

Then use **Share → Add to Home Screen** in Safari (or **Install app** in Chrome on Android) for a real full-screen game.

> The phone and Mac must be on the same Wi-Fi network.

### Full screen / no address bar

The app ships the same full-screen setup as `racing-game`:

- A **start screen** with a **PLAY FULL SCREEN** button. The browser only allows fullscreen from a real tap, so this guarantees the request comes from one.
- A web app **manifest** with `"display": "fullscreen"`.
- A **service worker** so the installed app launches without browser chrome and works offline (when served from localhost or HTTPS).
- On **Android Chrome/Firefox**, the fullscreen request hides the address bar. On **iPhone Safari**, the reliable way to remove the address bar is **Share → Add to Home Screen**; Safari does not allow arbitrary page elements to go fullscreen.

If you use the standalone `dist/holdem-trainer.html` file, the fullscreen button/start screen still works, but the Home Screen install/offline cache requires the served version.

## Offline / AirDrop version

Build a single self-contained HTML file:

```bash
node build.js
```

That creates:

```
dist/holdem-trainer.html
```

The pixel fonts, styles, and scripts are all embedded, so this one file runs with no network connection.

From the running app you can use **Menu → Download Offline Copy** to save it directly to your phone. Open that saved file from Files whenever you want to play offline.

You can also AirDrop the file to your phone. The Home Screen install works best when served from the local server or an HTTPS address.

> Service workers only run on **localhost or HTTPS**. On a plain LAN address like `http://192.168.x.x:8123`, the browser will not install the offline cache. The **Download Offline Copy** path is the reliable offline option there.

## How the trainer works

- You start with **1,500 chips** against **5 bots**. Each bot gets a randomly drawn archetype and jittered tendencies at the start of the tournament.
- Three bots sit across the top; the other two flank your cards left and right.
- Blinds start at **10/20** and rise every **8 hands**.
- You get **2 rebuys**; each bot gets **1**.
- Play continues until one player has all the chips, or you bust and decline a rebuy.
- The **coach** estimates your equity by simulating random opponent hands, then compares it to the pot odds.

## Controls

- **FOLD** — give up the hand.
- **CHECK / CALL** — match the current bet, or check if nothing is owed.
- **RAISE / BET** — opens a slider with Min, two configurable pot-fraction presets, and All-in. Tap a preset again to add another (e.g. Pot twice = two pots; Min twice = two minimum raises).
- **NEXT HAND** — continue after a hand ends.
- **Menu** — hand rankings, rules, full screen, coach toggle, sound toggle, persona reveal, and restart.

## Bots: what kind of AI is this?

The opponents are **not small language models**. They are lightweight, equity-based agents:

1. They estimate their chance of winning with a Monte Carlo simulation against random opponent hands.
2. They compare that equity to the pot odds.
3. Each personality has different fold/call/raise thresholds, aggression, and bluff frequency.

This is much better suited to hidden-information poker than a small LLM, and it runs instantly on a phone.

If you later want stronger, research-grade opponents, the established open-source options are:

- **RLCard** — small CFR/RL agents, including a no-limit Hold'em environment. The ready-made model zoo is stronger for Leduc/Limit than no-limit.
- **OpenSpiel** — DeepMind's game-playing library with poker games and CFR/RL algorithms.
- **Slumbot** — a strong no-limit Hold'em bot available online/API, not a small local model.
- **DeepStack / Pluribus** — strong research systems, but heavy and not practical for a phone practice app.

For a beginner trainer, the equity bots are the right trade-off: fast, understandable, and good enough to punish loose play.

## Deploy

The Fly app is `please-hold` and the public URL is:

```
https://please-hold.fly.dev/
```

It is a single 256 MB nginx container with `min_machines_running = 0` and `auto_stop_machines = "stop"`, so it scales to zero when idle. The static files are baked into the image — no volume, database, or object storage required.

```bash
flyctl deploy --remote-only --ha=false
flyctl scale count 1 -a please-hold
```

> Fly app URLs use the `*.fly.dev` domain. `please-hold.fly.io` is not available as a customer subdomain; `please-hold.fly.dev` is the equivalent.

## Tests

```bash
npm test
```

The test suite checks hand evaluation, wheel straights, kickers, equity sanity, side pots, uncalled bets, and full tournament simulations.

## Minimum bet

The minimum bet is one big blind. The minimum raise is the size of the last full bet or raise. At 10/20, the first raise must be to at least 40. If the opening bet is 60, the next minimum raise is to 120. If a player raises from 20 to 60, that raise is 40, so the next minimum raise is to 100. An all-in for less than a full raise is allowed. Home games sometimes vary, so confirm with the host.

**RAISE TO** means the total bet level for the round, not the extra chips. If you already have chips in, you add only the difference. Example: A bets 60; B raises to 120. B puts in 120 total (60 to call + 60 raise), and A must add 60 more to call.

## Project layout

```
holdem/
  index.html          mobile UI
  styles.css          pixel styling + responsive layout
  poker.js            52-card deck, 7-card evaluator, Monte Carlo equity
  game.js             tournament engine, betting, side pots, rebuys
  bots.js             equity-based opponent personalities
  audio.js            tiny Web Audio tap/deal/bet sounds
  app.js              UI rendering and interaction
  build.js            single-file offline build
  sw.js               offline cache / install support
  icon-*.png          Home Screen icons
  manifest.webmanifest
  dist/               generated standalone HTML
  fonts/              bundled OFL pixel fonts
  test/               engine tests
  Dockerfile          nginx static image
  nginx.conf          static-site nginx config
  fly.toml            Fly app config
```

## Fonts

- **Pixelify Sans** — headings and pixel UI text
- **VT323** — numbers, status text, and long-form readable text

Both are licensed under the SIL Open Font License. License files are in `fonts/`.
