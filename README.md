# Hold'em Trainer

Live at **https://please-hold.fly.dev/**  
Source at **https://github.com/robtandy/holdem**

A server-authoritative, mobile-first Texas Hold'em tournament trainer with local equity bots and optional OpenRouter decision-model opponents.

The browser renders state and sends actions over a WebSocket. It does **not** manage the game context or call OpenRouter directly.

## Features

- **6-player tournament**: you plus 5 bots
- **Normal mode**: fast local equity-based bots
- **AI mode**: five OpenRouter Decisions models plus **Random** (a random model per bot)
- **Randomized archetypes**: Calling Station, Rock/Nit, Super Nit, TAGfish, TAG, SLAG, LAG, Balanced
- **Coach-free UI**: the table log owns the full lower panel
- **Custom raise presets**: two pot fractions, cumulative taps
- **Fast/Normal/Slow speed** for bot pacing
- **8 HUD stats** per player: VPIP, PFR, AF, 3Bet, Fold to 3Bet, 4Bet Ratio, ATS, Fold to Steal
- **Stats Guide** in Settings explains all eight stats and the 6-max ideals
- **Styled choice sheets** for opponent AI and play speed
- **VT323 labels** for board phase, blinds/dealer badges, HUD labels, and log headings
- **Long-press player tiles** during play to see current HUD stats and persona
- **Persona reveal** in Settings; optional archetype labels directly on player tiles
- **Tournament summary grid** for all 6 players with name, archetype, and the 8 HUD stats
- **Persistent game histories** used by AI opponents to profile past play
- Tiny synthesized tap/deal/bet sounds

It is a practice tool, not a gambling app.

## Architecture

```
Browser (public/) ── WebSocket /ws ── Node server
                                      ├── authoritative HoldemGame
                                      ├── local BotBrain (normal mode)
                                      ├── OpenRouter Decisions API (AI mode)
                                      └── /data/history.json (Fly volume)
```

- The **Node server** owns cards, betting, stacks, bot profiles, AI prompts, action selection, and summaries.
- The **browser** receives complete public/private state for your seat and sends only human actions/settings.
- OpenRouter is called **server-side only**, using the Fly secret `OPENROUTER_API_KEY`.
- AI context is never sent to the browser.

## Play

### Live

```
https://please-hold.fly.dev/
```

Use **Share → Add to Home Screen** on iPhone, or **Install app** on Android, for full-screen play.

### Local

```bash
cd ~/github/holdem
npm install
STATE_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
OPENROUTER_API_KEY="$(python3 -c "import json;print(json.load(open('$HOME/.pi/agent/auth.json'))['openrouter']['key'])")" \
npm start
```

Open `http://localhost:3000/`.

> `OPENROUTER_API_KEY` is only needed for AI models. Normal mode works without it.
>
> Set `STATE_ENCRYPTION_KEY` to a stable base64 32-byte value if you want saved games to resume after a server restart. Without it, the server uses an ephemeral key and old snapshots cannot be decrypted.

## OpenRouter AI opponents

Settings → **Opponent AI** offers:

- **Normal (local bots)**
- **Random (mix models per player)**
- `typesafe/jev-1.14`
- `liquid/d1.2`
- `perplexity/pplx-decider-flash-v1.3:free`
- `microsoft/microsoft-decision-1.1`
- `baseten/bison-1`

These are five distinct fast Decisions models from OpenRouter's decisions list, skipping aliases.

Each bot uses the selected model for all of its decisions. If the model call fails, the server retries up to 3 times, then sends the error to the browser. There is **no silent fallback** to local bots.

### What the AI sees

For each decision, the server builds a seat-specific prompt containing:

- Hole cards, board, street, pot, current bet, stacks, blinds, button/SB/BB
- Every player's position, status, street bet, and total hand contribution
- Structured action history for every street of the current hand
- Previous hands of the current tournament
- Past completed games (summaries, personas, stats, and recent hands)
- The bot's own archetype and behavioral tendencies
- The exact legal action menu and chip amounts

Past games are clearly separated from current-game data in the prompt.

### Legal AI actions

The model chooses one of:

- Fold
- Check or call
- Raise to minimum
- Raise to ½ pot
- Raise to pot
- Raise to 2× pot
- All-in

All amounts are clamped to the legal minimum/maximum for that turn.

## Reconnect and resume

- The client automatically reconnects to the WebSocket with backoff.
- Every state is accompanied by a full server snapshot, stored in browser localStorage.
- Snapshots are compressed and encrypted server-side with **AES-256-GCM**. The browser only stores ciphertext; the key never leaves the server.
- The encryption key is supplied as the `STATE_ENCRYPTION_KEY` Fly secret. Keep it stable: if it is lost or rotated, existing saved tournaments cannot be resumed.
- If the server restarts, the client sends the encrypted snapshot back and the server decrypts and rehydrates the tournament.
- Snapshots carry a **build stamp**. A snapshot from an older build is rejected with a clear message rather than silently resuming incompatible state.
- On tab hide, window blur, or `pagehide`, the client requests one fresh snapshot and persists it immediately. The last snapshot is already saved after every turn, so closing the browser does not depend on the final request completing.
- AI prompts and decision calls remain server-side; the client only stores encrypted game data needed to resume.
- Each WebSocket connection gets its own isolated `GameSession`, so many clients can play concurrently. The practical limit for AI games is OpenRouter rate limits and the single Node process, not shared tournament state.

## Game history persistence

Completed tournaments are stored in `/data/history.json` on a 1 GB Fly volume. The server includes those histories in later AI prompts so bots can profile opponents. Normal mode does not use the history.

The Fly deployment remains a **single 256 MB machine**, `min_machines_running = 0`, and **scale-to-zero** when idle. The volume persists while the machine is stopped.

## Deploy

```bash
cd ~/github/holdem
flyctl deploy --remote-only --ha=false
```

Required Fly setup:

```bash
flyctl volumes create holdem_data --region sjc --size 1 -a please-hold --yes
python3 -c "import json;print('OPENROUTER_API_KEY='+json.load(open('$HOME/.pi/agent/auth.json'))['openrouter']['key'])" | flyctl secrets import -a please-hold
```

## Controls

- **FOLD** — give up the hand
- **CHECK / CALL** — match the current bet
- **RAISE / BET** — Min, configurable pot presets, and All-in; tap a preset again to stack it
- **NEXT HAND** — continue after a hand
- **Menu** — rankings, rules, full screen, sound, speed, presets, opponent AI, personas, refresh, new tournament

## Tests

```bash
npm test
```

Covers hand evaluation, kickers, equity, side pots, uncalled bets, 6-player tournament simulation, and showdown logging.

## Project layout

```
holdem/
  server.js           Express + WebSocket authoritative server
  ai.js               prompt builder + OpenRouter Decisions client
  history.js          persistent completed-game store
  game.js             tournament engine
  poker.js            deck, evaluator, equity
  bots.js             local equity bots and archetypes
  public/             browser UI, styles, sounds, PWA assets
  test/               engine tests
  Dockerfile          Node static+API container
  fly.toml            one machine, shared CPU, /data volume
```

## Fonts

- **VT323** — every label, number, heading, card rank, dialog, and long-form text

Both are licensed under the SIL Open Font License. License files are in `public/fonts/`.
