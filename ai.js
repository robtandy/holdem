/* Server-side OpenRouter Decisions API integration and poker prompt builder. */
'use strict';

const Poker = require('./poker.js');

const MODELS = [
  { id: 'normal', name: 'Normal (local bots)' },
  { id: 'random', name: 'Random (mix models per player)' },
  { id: 'typesafe/jev-1.14', name: 'TypeSafe Jev 1.14' },
  { id: 'liquid/d1.2', name: 'LiquidAI D1.2' },
  { id: 'perplexity/pplx-decider-flash-v1.3:free', name: 'Perplexity Decider Flash 1.3 (free)' },
  { id: 'microsoft/microsoft-decision-1.1', name: 'Microsoft Decision 1.1' },
  { id: 'baseten/bison-1', name: 'Baseten Bison 1' }
];

function profileDescription(profile) {
  if (!profile) return 'No profile.';
  const bits = [];
  if (profile.foldEdge > 0.04) bits.push('plays fewer hands');
  else if (profile.foldEdge < 0.0) bits.push('plays lots of hands');
  else bits.push('plays a balanced range');

  if (profile.aggression >= 0.65) bits.push('raises often');
  else if (profile.aggression <= 0.35) bits.push('rarely raises');
  else bits.push('raises sometimes');

  if (profile.bluff >= 0.14) bits.push('bluffs often');
  else if (profile.bluff >= 0.05) bits.push('bluffs occasionally');
  else bits.push('rarely bluffs');

  return bits.join('; ');
}

function card(c) {
  return c ? Poker.cardLabel(c) : '—';
}

function seatName(game, id) {
  const p = game.players[id];
  if (!p) return 'Seat ' + (id + 1);
  let tag = '';
  if (id === game.buttonIndex) tag = 'BTN';
  else if (id === game.sbIndex) tag = 'SB';
  else if (id === game.bbIndex) tag = 'BB';
  return p.name + (tag ? ' [' + tag + ']' : '');
}

function actionLabel(entry) {
  if (entry.type === 'blind') return entry.player + ' posts ' + entry.amount;
  if (entry.type === 'street') return 'Cards: ' + (entry.cards || []).map(card).join(' ');
  if (entry.type === 'showdown') {
    return 'Showdown: ' + (entry.winners || []).map(function (w) {
      return w.player + ' +' + w.amount + (w.hand ? ' (' + w.hand + ')' : '');
    }).join(', ');
  }
  if (entry.type === 'foldwin') {
    return (entry.winners || []).map(function (w) { return w.player + ' wins ' + w.amount; }).join(', ');
  }
  if (entry.type === 'fold') return entry.player + ' folds';
  if (entry.type === 'check') return entry.player + ' checks';
  if (entry.type === 'call') return entry.player + ' calls ' + entry.amount;
  if (entry.type === 'raise' || entry.type === 'bet') {
    return entry.player + ' ' + (entry.currentBet === entry.amount ? 'raises to ' : 'bets ') + entry.amount + (entry.allIn ? ' (all-in)' : '');
  }
  return entry.player + ' ' + entry.type + ' ' + (entry.amount || '');
}

function formatHandActions(actions) {
  if (!actions || !actions.length) return '(none yet)';
  let street = '';
  const lines = [];
  for (const entry of actions) {
    if (entry.street !== street && entry.type !== 'showdown' && entry.type !== 'foldwin') {
      street = entry.street;
      lines.push('  [' + street + ']');
    }
    lines.push('  - ' + actionLabel(entry));
  }
  return lines.join('\n');
}

function formatPastGames(history) {
  if (!history || !history.length) return 'No past games yet.';
  const recent = history.slice(0, 5);
  return recent.map(function (game, i) {
    const players = game.rows || game.players || [];
    const rows = players.map(function (p) {
      return p.name + (p.persona ? ' (' + p.persona + ')' : '') +
        ' place ' + p.place + ', chips ' + p.chips + ', net ' + (p.net >= 0 ? '+' : '') + p.net +
        ', hands ' + p.stats.handsPlayed + ', pots ' + p.stats.potsWon + ', showdowns ' + p.stats.showdowns;
    });
    const hands = (game.hands || []).slice(-2).map(function (h) {
      return '  Hand ' + h.handNumber + ':\n' + formatHandActions(h.actions);
    }).join('\n');
    return 'PAST GAME ' + (i + 1) + ' — ' + game.endedAt + '\n  ' + rows.join('\n  ') +
      (hands ? '\n  Recent hands:\n' + hands : '');
  }).join('\n\n');
}

function formatCurrentGame(session) {
  const game = session.engine;
  const hands = (session.currentGameHands || []).slice(-8);
  const current = game.handActions || [];
  let out = '';
  if (hands.length) {
    out += hands.map(function (h) {
      return 'Hand ' + h.handNumber + ':\n' + formatHandActions(h.actions);
    }).join('\n\n');
  }
  if (current.length) {
    out += (out ? '\n\n' : '') + 'Current hand ' + (game.handNumber + 1) + ':\n' + formatHandActions(current);
  }
  return out || '(no actions yet)';
}

function legalChoices(game, player) {
  const legal = game.getLegalActions(player.id);
  if (!legal) return { choices: {}, actions: {}, list: [] };

  const pot = Math.max(1, game.pot);
  const base = game.currentBet;
  const choices = {};
  const actions = {};
  const list = [];

  function add(key, description, action) {
    if (choices[key]) return;
    choices[key] = description;
    actions[key] = action;
    list.push({ key: key, description: description });
  }

  if (legal.toCall > 0) add('fold', 'Fold and give up the hand.', { action: 'fold' });
  else add('check', 'Check, staying in the hand without betting.', { action: 'check' });
  if (legal.toCall > 0) add('call', 'Call ' + legal.toCall + ' chips.', { action: 'call' });

  if (legal.canRaise) {
    const min = legal.minRaiseTo;
    const max = legal.maxRaiseTo;
    const targets = [];
    function target(key, label, amount) {
      const value = Math.max(min, Math.min(max, Math.round(amount)));
      if (targets.some(function (t) { return t.value === value; })) return;
      targets.push({ key: key, value: value, label: label });
    }
    target('raise_min', 'minimum', min);
    target('raise_half', 'half pot', base + pot * 0.5);
    target('raise_pot', 'pot', base + pot);
    target('raise_2x', 'two pots', base + pot * 2);
    target('allin', 'all-in', max);

    for (const t of targets) {
      add(t.key, 'Raise to ' + t.value + ' chips (' + t.label + ').', { action: 'raise', amount: t.value });
    }
  }

  return { choices: choices, actions: actions, list: list, legal: legal };
}

function buildPrompt(game, player, history, session) {
  const opponents = game.players.filter(function (p) { return p.id !== player.id; });
  const playerLines = opponents.map(function (p) {
    return '  - ' + seatName(game, p.id) + ': ' + p.chips + ' chips, ' +
      (p.eliminated ? 'eliminated' : p.folded ? 'folded' : p.allIn ? 'all-in' : 'active') +
      ', street bet ' + p.betThisRound + ', total hand contribution ' + p.totalBet +
      (p.lastAction ? ', last action: ' + p.lastAction : '');
  }).join('\n');

  const legal = legalChoices(game, player);
  const choicesText = legal.list.map(function (c) {
    return '  - ' + c.key + ': ' + c.description;
  }).join('\n');

  const board = game.community.length ? game.community.map(card).join(' ') : '(none)';
  const profile = player.profile || {};
  const persona = profile.label || 'Balanced';

  return [
    'You are ' + player.name + ', a bot in a no-limit Texas Hold\'em tournament.',
    'Your strategic archetype is: ' + persona + '.',
    'Persona tendencies: ' + profileDescription(profile) + '.',
    'You must play consistently with this archetype. Do not change into a different style.',
    '',
    'You only know what this seat can observe. Other players\' hole cards are hidden unless revealed at a previous showdown.',
    '',
    'CURRENT GAME',
    'Hand ' + (game.handNumber + 1) + '. Level ' + (game.level + 1) + '. Blinds ' + game.getSmallBlind() + '/' + game.getBigBlind() + '.',
    'Players left: ' + game.players.filter(function (p) { return !p.eliminated; }).length + '.',
    'Seat order: ' + game.players.map(function (p) { return seatName(game, p.id); }).join(' → ') + '.',
    'Button: ' + seatName(game, game.buttonIndex) + '. Small blind: ' + seatName(game, game.sbIndex) + '. Big blind: ' + seatName(game, game.bbIndex) + '.',
    'Your stack: ' + player.chips + ' chips. Your hole cards: ' + (player.hole || []).map(card).join(' ') + '.',
    'Board: ' + board + '.',
    'Street: ' + game.phase + '. Pot: ' + game.pot + ' chips. Current bet: ' + game.currentBet + '. Your street bet: ' + player.betThisRound + '. To call: ' + (legal.legal ? legal.legal.toCall : 0) + '.',
    'Minimum raise-to: ' + (legal.legal ? legal.legal.minRaiseTo : '—') + '. Maximum raise-to: ' + (legal.legal ? legal.legal.maxRaiseTo : '—') + '.',
    '',
    'PLAYERS (observable):',
    playerLines || '  (none)',
    '',
    'CURRENT GAME HISTORY (previous hands and current hand):',
    formatCurrentGame(session),
    '',
    'PAST GAMES (most recent first; use these to profile opponents):',
    formatPastGames(history),
    '',
    'LEGAL ACTIONS FOR THIS TURN:',
    choicesText,
    '',
    'Choose exactly one action key from the list. Do not explain. Play to win the tournament while staying in character.'
  ].join('\n');
}

async function decideWithAI(options) {
  const apiKey = options.apiKey;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not configured');
  const attempts = options.attempts || 3;
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(function () { controller.abort(); }, 12000);
    try {
      const response = await fetch('https://openrouter.ai/api/alpha/decisions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: options.model,
          state: options.prompt,
          questions: {
            action: {
              type: 'choice',
              instructions: 'Choose the single best legal poker action for this player. Respect the stated archetype, position, pot odds, stack size, and observable history.',
              criteria: options.choices
            }
          }
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!response.ok) {
        const body = await response.text();
        throw new Error('OpenRouter ' + response.status + ': ' + body.slice(0, 500));
      }
      const data = await response.json();
      const answer = data && data.answers && data.answers.action;
      if (!answer || answer.type !== 'choice' || !answer.choice) {
        throw new Error('Decision model returned no choice: ' + JSON.stringify(data).slice(0, 500));
      }
      if (!options.actions[answer.choice]) {
        throw new Error('Decision model returned unknown choice: ' + answer.choice);
      }
      return {
        choice: answer.choice,
        action: options.actions[answer.choice],
        answer: answer,
        usage: data.usage || null,
        provider: data.provider || null
      };
    } catch (err) {
      clearTimeout(timeout);
      lastError = err;
      if (attempt < attempts) await new Promise(function (resolve) { setTimeout(resolve, 800 * attempt); });
    }
  }
  throw lastError || new Error('Decision model failed');
}

module.exports = {
  MODELS: MODELS,
  buildPrompt: buildPrompt,
  legalChoices: legalChoices,
  decideWithAI: decideWithAI,
  profileDescription: profileDescription,
  formatHandActions: formatHandActions
};
