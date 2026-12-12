/* Authoritative game server: static frontend + WebSocket game sessions + AI decisions. */
'use strict';

const path = require('path');
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const express = require('express');
const { WebSocketServer } = require('ws');
const HoldemGame = require('./game.js');
const BotBrain = require('./bots.js');
const history = require('./history.js');
const AI = require('./ai.js');

const PORT = Number(process.env.PORT || 3000);
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const BOT_NAMES = ['Tina', 'Larry', 'Alex', 'Mia', 'Sam'];
const VALID_MODELS = new Set(AI.MODELS.map(function (m) { return m.id; }));
const BUILD = 'v20';

function loadStateKey(raw) {
  if (!raw) return crypto.randomBytes(32);
  const buf = Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : crypto.createHash('sha256').update(raw).digest();
}
const STATE_KEY = loadStateKey(process.env.STATE_ENCRYPTION_KEY || '');
const STATE_KEY_PERSISTENT = !!process.env.STATE_ENCRYPTION_KEY;

const app = express();
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));
app.get('/health', function (req, res) { res.json({ ok: true }); });
app.get('/manifest.webmanifest', function (req, res) {
  res.type('application/manifest+json').sendFile(path.join(publicDir, 'manifest.webmanifest'));
});
app.get('/sw.js', function (req, res) {
  res.type('application/javascript').set('Cache-Control', 'no-store, no-cache, must-revalidate').sendFile(path.join(publicDir, 'sw.js'));
});
app.get('*', function (req, res) { res.sendFile(path.join(publicDir, 'index.html')); });

const server = http.createServer(app);
const wss = new WebSocketServer({ server: server, path: '/ws' });

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function normalizeSettings(input) {
  input = input || {};
  const aiModel = VALID_MODELS.has(input.aiModel) ? input.aiModel : 'normal';
  const speed = ['fast', 'normal', 'slow'].indexOf(input.speed) !== -1 ? input.speed : 'normal';
  const presets = Array.isArray(input.presets) && input.presets.length === 2
    ? input.presets.map(function (v) { return Math.max(0.1, Math.min(5, Number(v) || 1)); })
    : [0.5, 1];
  const startingStack = [500, 1000, 1500, 2000].indexOf(Number(input.startingStack)) !== -1
    ? Number(input.startingStack) : 1500;
  const rebuys = [0, 1, 2].indexOf(Number(input.rebuys)) !== -1
    ? Number(input.rebuys) : 2;
  return { aiModel: aiModel, speed: speed, presets: presets, startingStack: startingStack, rebuys: rebuys };
}

class GameSession {
  constructor(ws, id) {
    this.ws = ws;
    this.id = id;
    this.engine = null;
    this.settings = normalizeSettings({});
    this.currentGameHands = [];
    this.runId = 0;
    this.capturedHand = -1;
    this.recorded = false;
    this.busy = false;
    this.paused = false;
    this.stopped = false;
    this.lastError = null;
  }

  send(message) {
    if (this.stopped || this.ws.readyState !== 1) return;
    try { this.ws.send(JSON.stringify(message)); } catch (err) { /* ignore */ }
  }

  sendState() {
    if (!this.engine) return;
    this.captureHand();
    this.send({ type: 'snapshot', snapshot: this.encryptedSnapshot() });
    this.send({ type: 'state', state: this.serialize() });
  }

  snapshot() {
    const g = this.engine;
    if (!g) return null;
    const engine = {};
    Object.keys(g).forEach(function (key) {
      if (key === 'players' || key === 'winner' || key === 'winners' || key === 'config') return;
      engine[key] = g[key];
    });
    engine.players = JSON.parse(JSON.stringify(g.players));
    engine.winnerId = g.winner ? g.winner.id : null;
    engine.winners = g.winners.map(function (p) { return p.id; });
    return {
      version: 1,
      build: BUILD,
      config: g.config,
      engine: engine,
      settings: this.settings,
      currentGameHands: this.currentGameHands.slice(-30),
      capturedHand: this.capturedHand,
      recorded: this.recorded
    };
  }

  encryptedSnapshot() {
    const plain = this.snapshot();
    if (!plain) return null;
    const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(plain), 'utf8'));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', STATE_KEY, iv);
    const data = Buffer.concat([cipher.update(compressed), cipher.final()]);
    return {
      version: plain.version,
      build: plain.build,
      alg: 'aes-256-gcm+gzip',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64')
    };
  }

  decryptSnapshot(envelope) {
    if (!envelope || envelope.alg !== 'aes-256-gcm+gzip' || !envelope.iv || !envelope.tag || !envelope.data) {
      throw new Error('Saved tournament is not an encrypted snapshot');
    }
    if (envelope.build !== BUILD) {
      throw new Error('Saved tournament is from build ' + (envelope.build || 'unknown') + '; current build is ' + BUILD + '. Start a new tournament.');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', STATE_KEY, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const compressed = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
    return JSON.parse(zlib.gunzipSync(compressed).toString('utf8'));
  }

  ensureAiModels() {
    if (!this.engine) return;
    const pool = AI.MODELS.filter(function (m) { return m.id !== 'normal' && m.id !== 'random'; }).map(function (m) { return m.id; });
    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.isHuman || p.aiModel) continue;
      if (this.settings.aiModel === 'random') p.aiModel = pool[Math.floor(Math.random() * pool.length)];
      else p.aiModel = this.settings.aiModel;
    }
  }

  resume(snapshot) {
    try {
      const snap = this.decryptSnapshot(snapshot);
      if (!snap || snap.version !== 1 || !snap.config || !snap.engine || !Array.isArray(snap.engine.players)) {
        throw new Error('Invalid or incompatible saved tournament');
      }
      if (snap.build !== BUILD) {
        throw new Error('Saved tournament is from build ' + (snap.build || 'unknown') + '; current build is ' + BUILD + '. Start a new tournament.');
      }
      this.runId++;
      this.settings = normalizeSettings(snap.settings);
      this.engine = new HoldemGame(snap.config);
      Object.keys(snap.engine).forEach((key) => {
        if (key === 'winnerId' || key === 'winners' || key === 'players') return;
        this.engine[key] = snap.engine[key];
      });
      this.engine.players = snap.engine.players;
      this.engine.winner = snap.engine.winnerId != null ? this.engine.players[snap.engine.winnerId] : null;
      this.engine.winners = (snap.engine.winners || []).map((id) => this.engine.players[id]).filter(Boolean);
      this.currentGameHands = snap.currentGameHands || [];
      this.capturedHand = snap.capturedHand != null ? snap.capturedHand : -1;
      this.recorded = !!snap.recorded;
      this.paused = false;
      this.busy = false;
      this.stopped = false;
      this.lastError = null;
      this.ensureAiModels();
      this.advance();
    } catch (err) {
      this.send({
        type: 'error',
        error: { message: 'Could not resume saved tournament: ' + err.message }
      });
    }
  }

  captureHand() {
    if (!this.engine || !this.engine.handOver) return;
    if (this.engine.handNumber === this.capturedHand) return;
    this.currentGameHands.push({
      handNumber: this.engine.handNumber + 1,
      actions: this.engine.handActions.slice()
    });
    this.capturedHand = this.engine.handNumber;
  }

  assignAiModels() {
    if (!this.engine) return;
    const pool = AI.MODELS.filter(function (m) {
      return m.id !== 'normal' && m.id !== 'random';
    }).map(function (m) { return m.id; });
    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.isHuman) continue;
      if (this.settings.aiModel === 'random') {
        p.aiModel = pool[Math.floor(Math.random() * pool.length)];
      } else {
        p.aiModel = this.settings.aiModel;
      }
    }
  }

  start(settings) {
    this.runId++;
    this.settings = normalizeSettings(settings);
    this.currentGameHands = [];
    this.runId = 0;
    this.capturedHand = -1;
    this.recorded = false;
    this.busy = false;
    this.paused = false;

    const archetypes = BotBrain.randomArchetypes(BOT_NAMES.length);
    const botPlayers = BOT_NAMES.map(function (name, i) {
      const profile = BotBrain.randomProfile(archetypes[i]);
      return { name: name, isHuman: false, style: profile.base, profile: profile };
    });
    const players = [{ name: 'You', isHuman: true, style: 'balanced' }].concat(botPlayers);

    this.engine = new HoldemGame({
      startingStack: this.settings.startingStack,
      blindIncreaseEvery: 8,
      maxRebuysHuman: this.settings.rebuys,
      maxRebuysBot: this.settings.rebuys,
      players: players
    });
    this.assignAiModels();
    this.engine.start();
    this.advance();
  }

  serialize() {
    const game = this.engine;
    const human = game.getHuman();
    const summary = game.tournamentOver ? this.summary() : null;
    return {
      started: true,
      handNumber: game.handNumber + 1,
      level: game.level + 1,
      blinds: { sb: game.getSmallBlind(), bb: game.getBigBlind() },
      playersLeft: game.players.filter(function (p) { return !p.eliminated; }).length,
      pot: game.pot,
      community: game.community,
      phase: game.phase,
      buttonIndex: game.buttonIndex,
      sbIndex: game.sbIndex,
      bbIndex: game.bbIndex,
      currentBet: game.currentBet,
      actingIndex: game.actingIndex,
      handOver: game.handOver,
      tournamentOver: game.tournamentOver,
      awaitingRebuy: game.awaitingRebuy,
      showdownReveal: game.showdownReveal,
      isHumanTurn: game.isHumanTurn(),
      legalActions: game.isHumanTurn() ? game.getLegalActions(human.id) : null,
      winners: game.winners.map(function (p) { return p.id; }),
      log: game.log.slice(-140),
      players: game.players.map(function (p) {
        const reveal = p.isHuman || (game.showdownReveal && !p.folded && !p.eliminated);
        return {
          id: p.id,
          name: p.name,
          isHuman: p.isHuman,
          chips: p.chips,
          folded: p.folded,
          allIn: p.allIn,
          eliminated: p.eliminated,
          betThisRound: p.betThisRound,
          totalBet: p.totalBet,
          lastAction: p.lastAction,
          winAmount: p.winAmount,
          hole: reveal ? p.hole : null,
          holeCount: p.hole ? p.hole.length : 0,
          persona: p.isHuman
            ? { label: 'Human', description: 'You choose your own actions.' }
            : { label: p.profile ? p.profile.label : 'Balanced', description: AI.profileDescription(p.profile) },
          stats: p.stats,
          hud: game.getHudStats(p),
          aiModel: p.aiModel || null,
          buyIns: p.buyIns,
          rebuys: p.rebuys
        };
      }),
      summary: summary,
      settings: this.settings,
      error: this.lastError
    };
  }

  summary() {
    const game = this.engine;
    const standings = game.getStandings();
    const human = game.getHuman();
    const humanPlace = standings.findIndex(function (p) { return p.isHuman; }) + 1;
    return {
      winnerName: game.winner ? game.winner.name : null,
      humanWon: !!(game.winner && game.winner.isHuman),
      humanEliminated: !!(game.humanEliminated || (human && human.eliminated)),
      humanPlace: humanPlace,
      rows: standings.map(function (p, i) {
        const buyIns = p.buyIns || 1;
        return {
          place: i + 1,
          name: p.name,
          isHuman: p.isHuman,
          persona: p.isHuman ? 'Human' : (p.profile ? p.profile.label : 'Balanced'),
          chips: p.chips,
          net: p.chips - buyIns * game.config.startingStack,
          buyIns: buyIns,
          stats: p.stats,
          hud: game.getHudStats(p)
        };
      })
    };
  }

  recordGame() {
    if (!this.engine || !this.engine.tournamentOver || this.recorded) return;
    this.recorded = true;
    this.captureHand();
    const summary = this.summary();
    history.add({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      endedAt: new Date().toISOString(),
      rows: summary.rows,
      hands: this.currentGameHands.slice(-30),
      log: this.engine.log.slice(-300)
    });
  }

  async delay() {
    if (this.settings.aiModel !== 'normal') {
      if (this.settings.speed === 'fast') return 0;
      if (this.settings.speed === 'slow') return 700;
      return 200;
    }
    if (this.settings.speed === 'fast') return 160 + Math.random() * 120;
    if (this.settings.speed === 'slow') return 1200 + Math.random() * 700;
    return 620 + Math.random() * 520;
  }

  async chooseAction(p, runId) {
    const aiModel = p.aiModel || this.settings.aiModel;
    if (aiModel === 'normal' || aiModel === 'random') {
      return BotBrain.decide(this.engine, p, { iterations: this.engine.community.length === 0 ? 150 : 200 });
    }

    const legal = AI.legalChoices(this.engine, p);
    if (!legal.list.length) throw new Error('No legal actions available');
    const prompt = AI.buildPrompt(this.engine, p, history.all(), this);
    try {
      const result = await AI.decideWithAI({
        model: aiModel,
        apiKey: OPENROUTER_API_KEY,
        prompt: prompt,
        choices: legal.choices,
        actions: legal.actions
      });
      if (runId !== this.runId) return null;
      return result.action;
    } catch (err) {
      if (runId !== this.runId) return null;
      this.paused = true;
      this.lastError = {
        message: 'AI decision failed for ' + p.name + ': ' + err.message,
        playerName: p.name,
        playerId: p.id
      };
      this.send({ type: 'error', error: this.lastError });
      return null;
    }
  }

  async advance() {
    if (!this.engine || this.busy || this.paused) return;
    const runId = this.runId;
    this.busy = true;
    try {
      while (!this.stopped && runId === this.runId) {
        this.captureHand();
        if (this.engine.tournamentOver) {
          this.recordGame();
          this.sendState();
          return;
        }
        if (this.engine.awaitingRebuy) {
          this.sendState();
          return;
        }
        if (this.engine.handOver) {
          this.sendState();
          return;
        }
        const p = this.engine.getCurrentPlayer();
        if (!p) {
          this.sendState();
          return;
        }
        if (p.isHuman) {
          this.sendState();
          return;
        }

        this.sendState();
        await sleep(await this.delay());
        if (this.stopped || runId !== this.runId) return;
        if (this.paused) return;

        let action;
        try {
          action = await this.chooseAction(p, runId);
        } catch (err) {
          this.paused = true;
          this.lastError = { message: 'AI decision failed for ' + p.name + ': ' + err.message, playerName: p.name, playerId: p.id };
          this.send({ type: 'error', error: this.lastError });
          return;
        }
        if (!action) return;
        if (runId !== this.runId) return;

        const ok = this.engine.playerAction(p.id, action.action, action.amount);
        if (!ok) {
          this.paused = true;
          this.lastError = { message: 'AI produced an illegal action for ' + p.name, playerName: p.name, playerId: p.id };
          this.send({ type: 'error', error: this.lastError });
          return;
        }
      }
    } finally {
      if (runId === this.runId) this.busy = false;
    }
  }

  onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch (err) { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'resume' && msg.snapshot) {
      this.resume(msg.snapshot);
      return;
    }

    if (msg.type === 'start') {
      this.start(msg.settings);
      return;
    }

    if (msg.type === 'lobby') {
      this.runId++;
      this.engine = null;
      this.paused = false;
      this.busy = false;
      this.currentGameHands = [];
      this.capturedHand = -1;
      this.recorded = false;
      this.send({ type: 'lobby' });
      return;
    }

    if (msg.type === 'settings') {
      const previousModel = this.settings.aiModel;
      this.settings = normalizeSettings(msg.settings || this.settings);
      if (this.engine && previousModel !== this.settings.aiModel) {
        this.assignAiModels();
        this.sendState();
      }
      this.send({ type: 'settings', settings: this.settings });
      return;
    }

    if (msg.type === 'getState') {
      if (this.engine) this.sendState();
      return;
    }

    if (msg.type === 'retry') {
      this.paused = false;
      this.lastError = null;
      this.advance();
      return;
    }

    if (!this.engine) return;

    if (msg.type === 'action') {
      if (!this.engine.isHumanTurn() || this.paused) return;
      const human = this.engine.getHuman();
      const ok = this.engine.playerAction(human.id, msg.action, msg.amount);
      if (!ok) {
        this.send({ type: 'error', error: { message: 'That action is not legal.' } });
        return;
      }
      this.advance();
      return;
    }

    if (msg.type === 'nextHand') {
      if (!this.engine.handOver || this.engine.tournamentOver) return;
      this.engine.nextHand();
      this.advance();
      return;
    }

    if (msg.type === 'rebuy') {
      if (!this.engine.awaitingRebuy) return;
      if (msg.accept) this.engine.confirmRebuy();
      else this.engine.declineRebuy();
      this.advance();
    }
  }
}

let nextSessionId = 1;
wss.on('connection', function (ws) {
  const session = new GameSession(ws, nextSessionId++);
  ws.send(JSON.stringify({
    type: 'hello',
    build: BUILD,
    models: AI.MODELS,
    settings: session.settings,
    hasKey: !!OPENROUTER_API_KEY
  }));
  ws.on('message', function (raw) { session.onMessage(raw.toString()); });
  ws.on('close', function () { session.stopped = true; });
  ws.on('error', function () { session.stopped = true; });
});

server.listen(PORT, function () {
  console.log('Hold\'em server listening on :' + PORT);
  console.log('Completed game history: ' + history.file);
  console.log('Resume snapshot encryption key: ' + (STATE_KEY_PERSISTENT ? 'persistent' : 'EPHEMERAL (set STATE_ENCRYPTION_KEY)'));
});
