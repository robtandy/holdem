/* app.js — mobile UI for the Hold'em trainer. */
(function () {
  'use strict';

  const $ = function (sel) { return document.querySelector(sel); };
  const $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  const BOT_NAMES = ['Tina', 'Larry', 'Alex', 'Mia', 'Sam'];

  const state = {
    game: null,
    coachEnabled: true,
    soundEnabled: true,
    soundHand: -1,
    soundBoardCount: 0,
    botTimer: null,
    toastTimer: null,
    paused: false,
    started: false,
    gameOverShown: false,
    lastCoachKey: '',
    coachCache: null,
    raiseLegal: null,
    raiseValue: 0,
    presetAccum: 0,
    raisePresets: [0.5, 1],
    playSpeed: 'normal'
  };

  let fsPending = false;
  let fullscreenHinted = false;

  function isStandalone() {
    return !!(
      (window.matchMedia && (
        window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: standalone)').matches
      )) ||
      window.navigator.standalone === true
    );
  }

  function fullscreenUnavailable() {
    if (fullscreenHinted) return;
    fullscreenHinted = true;
    toast('Browser refused full screen. On iPhone use Share → Add to Home Screen.');
  }

  function tryFullscreen() {
    if (document.fullscreenElement || isStandalone()) {
      fsPending = false;
      return true;
    }
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen ||
      el.mozRequestFullScreen || el.msRequestFullscreen;
    if (!req) {
      fsPending = false;
      fullscreenUnavailable();
      return false;
    }
    try {
      const result = req.call(el);
      if (result && result.then) {
        result.then(function () {
          fsPending = false;
          try {
            if (screen.orientation && screen.orientation.lock) {
              screen.orientation.lock('portrait').catch(function () {});
            }
          } catch (err) { void err; }
        }).catch(function () {
          fsPending = true;
        });
      } else {
        fsPending = false;
      }
      return true;
    } catch (err) {
      fsPending = true;
      return false;
    }
  }

  function goFullscreen() {
    if (isStandalone()) return true;
    fsPending = true;
    return tryFullscreen();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen ||
        document.mozCancelFullScreen || document.msExitFullscreen;
      if (exit) {
        try { exit.call(document); } catch (err) { void err; }
      }
      return;
    }
    goFullscreen();
  }

  function updateFullscreenLabel() {
    const btn = $('#fullscreenBtn');
    if (!btn) return;
    btn.textContent = document.fullscreenElement ? 'EXIT FULL SCREEN' : 'FULL SCREEN';
  }

  function beginPlay(requestFullscreen) {
    Sound.init();
    if (requestFullscreen) goFullscreen();
    else fsPending = false;
    state.started = true;
    state.paused = false;
    hideOverlay('startOverlay');
    render();
  }

  function fmt(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function pct(x) {
    return Math.round((Number(x) || 0) * 100) + '%';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  const SUIT_PATHS = [
    'M12 2C12 2 4 8 4 13.5 4 16.5 6.5 19 9.5 19c1.2 0 2.3-.4 3.1-1.1-.2 2-1 3.5-2.6 4.1h6c-1.6-.6-2.4-2.1-2.6-4.1.8.7 1.9 1.1 3.1 1.1 3 0 5.5-2.5 5.5-5.5C20 8 12 2 12 2z',
    'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
    'M12 2L22 12L12 22L2 12Z',
    'M12 2a4 4 0 0 0-2.8 6.8A4 4 0 1 0 8 16c1 0 1.9-.4 2.6-1-.1 2.1-1 3.9-2.1 4.9h7c-1.1-1-2-2.8-2.1-4.9.7.6 1.6 1 2.6 1a4 4 0 1 0-1.2-7.2A4 4 0 0 0 12 2z'
  ];

  function suitSVG(suit) {
    return '<svg class="suit-icon" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="' + SUIT_PATHS[suit] + '"></path></svg>';
  }

  function cardHTML(card) {
    if (!card) return '<div class="card empty"></div>';
    const red = Poker.isRed(card) ? ' red' : '';
    return '<div class="card' + red + '"><span class="rank">' +
      Poker.RANKS[card.r - 2] + '</span>' + suitSVG(card.s) + '</div>';
  }

  function backHTML() {
    return '<div class="card back"></div>';
  }

  function emptyCardsHTML() {
    return '<div class="card empty"></div><div class="card empty"></div>';
  }

  function holeCardsHTML(p, game) {
    if (p.eliminated) return emptyCardsHTML();
    if (!p.hole || p.hole.length === 0) return emptyCardsHTML();
    if (p.folded) {
      if (p.isHuman) return p.hole.map(cardHTML).join('');
      return emptyCardsHTML();
    }
    const reveal = p.isHuman || (game.showdownReveal && !p.folded);
    if (reveal) return p.hole.map(cardHTML).join('');
    return backHTML() + backHTML();
  }

  function renderTopbar() {
    const game = state.game;
    const active = game.players.filter(function (p) { return !p.eliminated; }).length;
    const until = game.getHandsUntilBlindIncrease();
    $('#levelInfo').textContent = String(game.level + 1);
    $('#blindInfo').textContent = fmt(game.getSmallBlind()) + '/' + fmt(game.getBigBlind());
    $('#potValue').textContent = fmt(game.pot);
    $('#handInfo').textContent = 'HAND ' + (game.handNumber + 1) + ' · ' + active + ' LEFT' +
      (until ? ' · UP IN ' + until : ' · MAX BLINDS');
  }

  function phaseName(phase) {
    return {
      preflop: 'PREFLOP',
      flop: 'FLOP',
      turn: 'TURN',
      river: 'RIVER',
      showdown: 'SHOWDOWN',
      'awaiting-rebuy': 'REBUY',
      gameover: 'OVER'
    }[phase] || 'WAITING';
  }

  function renderBoard() {
    const game = state.game;
    $('#phaseLabel').textContent = phaseName(game.phase);
    $('#potLine').textContent = 'POT ' + fmt(game.pot);
    $('#potValue').textContent = fmt(game.pot);
    let html = '';
    for (let i = 0; i < 5; i++) html += cardHTML(game.community[i]);
    $('#board').innerHTML = html;
  }

  function actionText(p, game) {
    if (!state.started) return p.isHuman ? 'READY' : '';
    if (p.eliminated) return 'OUT';
    if (game.handOver && p.winAmount > 0) return '+' + fmt(p.winAmount) + ' WON';
    if (game.handOver && game.showdownReveal && !p.folded && !p.eliminated) return 'SHOWDOWN';
    if (game.actingIndex === p.id && !game.handOver) return p.isHuman ? 'YOUR TURN' : 'THINKING';
    if (p.folded) return 'FOLD';
    if (p.allIn) return 'ALL IN';
    if (p.lastAction) return p.lastAction;
    return '';
  }

  function botHTML(p, game) {
    let cls = 'bot';
    if (p.eliminated) cls += ' is-eliminated';
    else if (p.folded) cls += ' is-folded';
    if (state.started && game.actingIndex === p.id && !game.handOver) cls += ' is-turn';
    if (game.winners.indexOf(p) !== -1 && game.handOver) cls += ' is-winner';

    let badges = '';
    if (game.buttonIndex === p.id && game.phase !== 'gameover' && game.phase !== 'idle') {
      badges += '<span class="badge dealer">D</span>';
    }
    if (game.phase === 'preflop' && game.sbIndex === p.id) badges += '<span class="badge">SB</span>';
    else if (game.phase === 'preflop' && game.bbIndex === p.id) badges += '<span class="badge">BB</span>';

    const bet = p.betThisRound > 0
      ? '<span class="bot-bet">' + fmt(p.betThisRound) + '</span>'
      : '<span class="bot-bet"></span>';

    return '<div class="' + cls + '">' +
      '<div class="bot-head"><span class="bot-name">' + escapeHtml(p.name) + '</span></div>' +
      '<div class="bot-sub"><span class="bot-badges">' + badges + '</span>' +
      '<span class="bot-stack">' + fmt(p.chips) + '</span></div>' +
      '<div class="bot-cards">' + holeCardsHTML(p, game) + '</div>' +
      '<div class="bot-foot"><span class="bot-action">' + escapeHtml(actionText(p, game)) + '</span>' +
      bet + '</div></div>';
  }

  function renderOpponents() {
    const game = state.game;
    const bots = game.players.filter(function (p) { return !p.isHuman; });

    // Clockwise ring:
    // bottom-centre = You, bottom-left = bot[0], top-left = bot[1],
    // top-centre = bot[2], top-right = bot[3], bottom-right = bot[4].
    const topBots = bots.length >= 5
      ? [bots[1], bots[2], bots[3]]
      : bots.slice(0, 3);
    const left = bots[0];
    const right = bots[4];

    $('#opponents').innerHTML = topBots.map(function (p) {
      return p ? botHTML(p, game) : '';
    }).join('');

    $('#leftBot').innerHTML = left ? botHTML(left, game) : '';
    $('#rightBot').innerHTML = right ? botHTML(right, game) : '';
  }

  function renderHuman() {
    const game = state.game;
    const p = game.getHuman();
    const panel = $('#humanPanel');
    if (!p) {
      panel.innerHTML = '';
      return;
    }

    let cls = 'human-panel pixel-panel';
    if (p.eliminated) cls += ' is-eliminated';
    else if (p.folded) cls += ' is-folded';
    if (state.started && game.actingIndex === p.id && !game.handOver) cls += ' is-turn';
    if (game.winners.indexOf(p) !== -1 && game.handOver) cls += ' is-winner';
    panel.className = cls;

    let badges = '';
    if (game.buttonIndex === p.id && game.phase !== 'gameover' && game.phase !== 'idle') {
      badges += '<span class="badge dealer">D</span>';
    }
    if (game.phase === 'preflop' && game.sbIndex === p.id) badges += '<span class="badge">SB</span>';
    else if (game.phase === 'preflop' && game.bbIndex === p.id) badges += '<span class="badge">BB</span>';

    const bet = p.betThisRound > 0
      ? '<span class="bot-bet">' + fmt(p.betThisRound) + '</span>'
      : '<span class="bot-bet"></span>';

    panel.innerHTML =
      '<div class="bot-head"><span class="bot-name">YOU</span></div>' +
      '<div class="bot-sub"><span class="human-badges">' + badges + '</span>' +
      '<span class="bot-stack">' + fmt(p.chips) + '</span></div>' +
      '<div class="bot-cards">' + holeCardsHTML(p, game) + '</div>' +
      '<div class="bot-foot"><span class="bot-action">' + escapeHtml(actionText(p, game)) + '</span>' +
      bet + '</div>';
  }

  function renderCoach() {
    const game = state.game;
    const human = game.getHuman();
    const panel = $('#coachPanel');
    panel.classList.toggle('hidden', !state.coachEnabled);
    if (!state.coachEnabled || !human) return;

    const handEl = $('#coachHand');
    const eqEl = $('#coachEquity');
    const adviceEl = $('#coachAdvice');
    const fillEl = $('#equityFill');
    const mathEl = $('#coachMath');
    const setMath = function (text) {
      if (!mathEl) return;
      mathEl.classList.toggle('hidden', !text);
      mathEl.textContent = text || '';
    };

    if (!state.started) {
      handEl.textContent = 'READY';
      eqEl.textContent = '—';
      adviceEl.textContent = 'Tap Play to start.';
      fillEl.style.width = '0%';
      setMath(null);
      return;
    }

    if (game.awaitingRebuy) {
      handEl.textContent = '—';
      eqEl.textContent = '—';
      adviceEl.textContent = 'Rebuy or end the tournament.';
      fillEl.style.width = '0%';
      setMath(null);
      return;
    }

    if (game.tournamentOver) {
      handEl.textContent = game.winner ? game.winner.name + ' wins' : 'Tournament over';
      eqEl.textContent = '—';
      adviceEl.textContent = 'Tap New tournament to play again.';
      fillEl.style.width = '0%';
      setMath(null);
      return;
    }

    if (game.handOver) {
      const winner = game.winners[0];
      handEl.textContent = winner ? (winner.isHuman ? 'You win' : winner.name + ' wins') : 'Hand complete';
      eqEl.textContent = '—';
      adviceEl.textContent = 'Tap Next hand to continue.';
      fillEl.style.width = '0%';
      setMath(null);
      return;
    }

    if (human.folded) {
      handEl.textContent = 'Folded';
      eqEl.textContent = '—';
      adviceEl.textContent = 'You folded. Watch the rest of the hand.';
      fillEl.style.width = '0%';
      setMath(null);
      return;
    }

    if (!game.isHumanTurn()) {
      const cur = game.getCurrentPlayer();
      handEl.textContent = human.hole.length ? Poker.describeHole(human.hole) : '—';
      eqEl.textContent = '';
      adviceEl.textContent = cur ? 'Waiting for ' + cur.name + '…' : 'Waiting…';
      fillEl.style.width = '0%';
      setMath(null);
      return;
    }

    const legal = game.getLegalActions(human.id);
    if (!legal) return;

    const key = [
      game.handNumber,
      game.phase,
      game.actingIndex,
      game.pot,
      game.currentBet,
      human.chips,
      human.hole.map(function (c) { return c.r + ':' + c.s; }).join(','),
      game.community.map(function (c) { return c.r + ':' + c.s; }).join(',')
    ].join('|');

    if (key !== state.lastCoachKey) {
      const opponents = game.players.filter(function (q) {
        return q.id !== human.id && !q.folded && !q.eliminated;
      }).length;
      const equity = Poker.estimateEquity(human.hole, game.community, opponents, 260);
      const potOdds = legal.toCall > 0 ? legal.toCall / (game.pot + legal.toCall) : 0;
      const made = game.community.length >= 3
        ? Poker.bestHand(human.hole.concat(game.community))
        : null;

      state.coachCache = {
        equity: equity,
        potOdds: potOdds,
        hand: made ? made.name : Poker.describeHole(human.hole),
        advice: buildAdvice(game, human, legal, equity, potOdds)
      };
      state.lastCoachKey = key;
    }

    const cache = state.coachCache;
    if (!cache) return;
    handEl.textContent = cache.hand;
    eqEl.textContent = pct(cache.equity) + ' equity';
    adviceEl.textContent = cache.advice;
    fillEl.style.width = Math.max(0, Math.min(100, cache.equity * 100)) + '%';
    if (legal.toCall > 0) {
      setMath('POT ODDS: ' + fmt(legal.toCall) + ' / (' + fmt(game.pot) + ' + ' + fmt(legal.toCall) + ') = ' + pct(cache.potOdds));
    } else {
      setMath('POT ODDS: NO CALL NEEDED');
    }
  }

  function buildAdvice(game, human, legal, equity, potOdds) {
    const bb = game.getBigBlind();
    const short = human.chips <= bb * 10;
    let advice;

    if (legal.toCall === 0) {
      if (equity > 0.66) advice = 'Strong — bet for value.';
      else if (equity > 0.5) advice = 'Decent — check or bet small.';
      else advice = 'Weak — check and take a free card.';
    } else if (equity >= potOdds + 0.08) {
      advice = equity > 0.66
        ? 'Raise or call — you are ahead.'
        : 'Call — ' + pct(equity) + ' equity vs ' + pct(potOdds) + ' pot odds.';
    } else if (equity >= potOdds) {
      advice = 'Close — ' + pct(equity) + ' equity vs ' + pct(potOdds) + ' pot odds.';
    } else {
      advice = 'Fold — ' + pct(equity) + ' equity, need ' + pct(potOdds) + '.';
    }

    if (short && legal.toCall > 0) advice = 'Short stack: shove or fold. ' + advice;
    return advice;
  }

  function personaLabel(profile) {
    if (!profile) return 'Unknown';
    if (profile.label) return profile.label;
    const tight = profile.foldEdge > 0.04;
    const loose = profile.foldEdge < 0.0;
    const aggressive = profile.aggression >= 0.6;
    if (tight && aggressive) return 'Tight-aggressive';
    if (tight) return 'Tight';
    if (loose && aggressive) return 'Loose-aggressive';
    if (loose) return 'Loose';
    if (aggressive) return 'Aggressive';
    return 'Balanced';
  }

  function personaDescription(profile) {
    if (!profile) return 'No profile available.';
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

    return bits.join(' · ');
  }

  function showPersonas() {
    const game = state.game;
    if (!game) return;
    const list = game.players.map(function (p) {
      if (p.isHuman) {
        return '<div class="persona-row"><div class="persona-top">' +
          '<span class="persona-name">' + escapeHtml(p.name) + '</span>' +
          '<span class="persona-tag">Human</span></div>' +
          '<div class="persona-desc">You choose your own actions.</div></div>';
      }
      const profile = p.profile;
      return '<div class="persona-row"><div class="persona-top">' +
        '<span class="persona-name">' + escapeHtml(p.name) + '</span>' +
        '<span class="persona-tag">' + escapeHtml(personaLabel(profile)) + '</span></div>' +
        '<div class="persona-desc">' + escapeHtml(personaDescription(profile)) + '</div></div>';
    }).join('');
    $('#personasList').innerHTML = list;
  }

  function renderControls() {
    const game = state.game;
    const human = game.getHuman();
    const isTurn = state.started && game.isHumanTurn();
    const legal = isTurn ? game.getLegalActions(human.id) : null;

    const showNext = game.handOver && !game.tournamentOver && !game.awaitingRebuy;
    $('#actionRow').classList.toggle('hidden', game.handOver || game.awaitingRebuy || game.tournamentOver);
    $('#nextBtn').classList.toggle('hidden', !showNext);

    const foldBtn = $('#foldBtn');
    const callBtn = $('#callBtn');
    const raiseBtn = $('#raiseBtn');

    foldBtn.disabled = !isTurn;
    callBtn.disabled = !isTurn;
    raiseBtn.disabled = !isTurn || !legal || !legal.canRaise;

    if (legal) {
      callBtn.textContent = legal.toCall === 0 ? 'CHECK' : 'CALL ' + fmt(legal.toCall);
      raiseBtn.textContent = game.currentBet === 0 ? 'BET' : 'RAISE';
    } else {
      callBtn.textContent = 'CHECK';
      raiseBtn.textContent = game.currentBet === 0 ? 'BET' : 'RAISE';
    }
  }

  function maybePlayDeal(game) {
    if (!state.started) return;
    const handChanged = game.handNumber !== state.soundHand;
    const boardGrew = game.community.length > state.soundBoardCount;
    if (!handChanged && !boardGrew) return;
    if (!state.soundEnabled) {
      state.soundHand = game.handNumber;
      state.soundBoardCount = game.community.length;
      return;
    }
    if (!Sound.ready()) return;
    state.soundHand = game.handNumber;
    state.soundBoardCount = game.community.length;
    Sound.deal();
  }

  function render() {
    if (!state.game) return;
    renderTopbar();
    renderBoard();
    renderOpponents();
    renderHuman();
    renderCoach();
    renderControls();
    maybePlayDeal(state.game);
    const logPanel = $('.log-panel');
    const wasNearBottom = !logPanel ||
      (logPanel.scrollHeight - logPanel.scrollTop - logPanel.clientHeight < 28);
    const entries = state.game.log;
    $('#logLine').innerHTML = entries.length
      ? entries.map(function (entry) {
          return '<div class="log-entry"><span>#' + entry.hand + '</span> ' + escapeHtml(entry.text) + '</div>';
        }).join('')
      : 'Ready.';
    if (logPanel && wasNearBottom) logPanel.scrollTop = logPanel.scrollHeight;
    maybeShowRebuy();
    maybeShowGameOver();
    scheduleBot();
  }

  function maybeShowRebuy() {
    const game = state.game;
    if (!game.awaitingRebuy) {
      hideOverlay('rebuyOverlay');
      return;
    }
    const human = game.getHuman();
    const left = human ? human.rebuys : 0;
    $('#rebuyText').textContent = 'Rebuy for ' + fmt(game.config.startingStack) + ' chips? ' +
      left + ' rebuy' + (left === 1 ? '' : 's') + ' left.';
    showOverlay('rebuyOverlay');
  }

  function renderSummary(game) {
    const standings = game.getStandings();
    const buyIn = game.config.startingStack;

    $('#summaryList').innerHTML = standings.map(function (p, index) {
      const buyIns = p.buyIns || 1;
      const net = p.chips - buyIns * buyIn;
      const persona = p.isHuman ? 'Human' : (p.profile && p.profile.label ? p.profile.label : '—');
      const netClass = net > 0 ? 'positive' : net < 0 ? 'negative' : '';
      const netText = (net > 0 ? '+' : '') + fmt(net);
      const place = index + 1;

      return '<div class="summary-row' + (place === 1 ? ' is-winner' : '') + '">' +
        '<div class="summary-top">' +
          '<span class="summary-place">#' + place + '</span>' +
          '<span class="summary-name">' + escapeHtml(p.name) + '</span>' +
          '<span class="summary-persona">' + escapeHtml(persona) + '</span>' +
        '</div>' +
        '<div class="summary-stats">' +
          '<span>CHIPS <b>' + fmt(p.chips) + '</b></span>' +
          '<span>NET <b class="' + netClass + '">' + netText + '</b></span>' +
          '<span>HANDS <b>' + p.stats.handsPlayed + '</b></span>' +
          '<span>POTS <b>' + p.stats.potsWon + '</b></span>' +
          '<span>SHOWDOWNS <b>' + p.stats.showdowns + '</b></span>' +
          '<span>REBUYS <b>' + Math.max(0, buyIns - 1) + '</b></span>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function maybeShowGameOver() {
    const game = state.game;
    if (!game.tournamentOver) {
      hideOverlay('gameOverOverlay');
      return;
    }
    if (state.gameOverShown) return;
    state.gameOverShown = true;
    hideOverlay('rebuyOverlay');

    const human = game.getHuman();
    const standings = game.getStandings();
    const humanPlace = standings.findIndex(function (p) { return p.isHuman; }) + 1;
    let title = 'Tournament over';
    let text = '';

    if (game.winner && game.winner.isHuman) {
      title = 'You win!';
      text = 'You took every chip. Nicely played.';
    } else if (game.humanEliminated || (human && human.eliminated)) {
      title = 'You’re out';
      const place = humanPlace || game.getHumanPlace();
      const suffix = place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th';
      text = 'You finished ' + place + suffix + '.';
    } else if (game.winner) {
      title = game.winner.name + ' wins';
      text = 'The tournament is over.';
    }

    $('#gameOverTitle').textContent = title;
    $('#gameOverText').textContent = text;
    renderSummary(game);
    showOverlay('gameOverOverlay');
  }

  function botDelay() {
    if (state.playSpeed === 'fast') return 160 + Math.random() * 120;
    if (state.playSpeed === 'slow') return 1200 + Math.random() * 700;
    return 620 + Math.random() * 520;
  }

  function scheduleBot() {
    clearTimeout(state.botTimer);
    state.botTimer = null;

    const game = state.game;
    if (!game || !state.started || state.paused) return;
    if (game.tournamentOver || game.awaitingRebuy || game.handOver) return;
    if (['preflop', 'flop', 'turn', 'river'].indexOf(game.phase) === -1) return;

    const p = game.getCurrentPlayer();
    if (!p || p.isHuman) return;

    state.botTimer = setTimeout(function () {
      state.botTimer = null;
      const g = state.game;
      if (!g || g.tournamentOver || g.awaitingRebuy || g.handOver) return;
      const cp = g.getCurrentPlayer();
      if (!cp || cp.isHuman) return;

      let action;
      try {
        action = BotBrain.decide(g, cp, { iterations: g.community.length === 0 ? 150 : 200 });
      } catch (err) {
        console.error('Bot error', err);
        action = { action: 'check' };
      }

      const ok = g.playerAction(cp.id, action.action, action.amount);
      if (ok && (action.action === 'call' || action.action === 'raise' || action.action === 'bet')) {
        Sound.bet();
      }
      if (!ok) {
        const legal = g.getLegalActions(cp.id);
        if (legal) {
          if (legal.canCheck) g.playerAction(cp.id, 'check');
          else g.playerAction(cp.id, 'fold');
        }
      }
      render();
    }, botDelay());
  }

  function humanAction(action, amount) {
    const game = state.game;
    if (!game || !state.started || !game.isHumanTurn()) return;
    const human = game.getHuman();
    const ok = game.playerAction(human.id, action, amount);
    if (!ok) {
      toast('That action is not legal.');
      return;
    }
    if (action === 'call' || action === 'raise' || action === 'bet') Sound.bet();
    hideOverlay('raiseOverlay');
    render();
  }

  function clampPreset(value) {
    const n = Math.round((Number(value) || 0) * 100) / 100;
    return Math.max(0.1, Math.min(5, n));
  }

  function fractionLabel(value) {
    const n = clampPreset(value);
    if (n === 1) return 'POT';
    const glyphs = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1.5: '1½', 2: '2×' };
    if (glyphs[n]) return glyphs[n] + ' POT';
    return String(n) + '× POT';
  }

  function updatePresetLabels() {
    const a = $('#preset1Btn');
    const b = $('#preset2Btn');
    if (a) a.textContent = fractionLabel(state.raisePresets[0]);
    if (b) b.textContent = fractionLabel(state.raisePresets[1]);
  }

  function setPreset(index, raw) {
    const value = clampPreset(raw);
    state.raisePresets[index] = value;
    const input = $(index === 0 ? '#preset1Input' : '#preset2Input');
    if (input) input.value = String(value);
    try { localStorage.setItem('holdemPreset' + (index + 1), String(value)); } catch (err) { void err; }
    updatePresetLabels();
  }

  function openRaiseSheet() {
    const game = state.game;
    if (!game || !state.started || !game.isHumanTurn()) return;
    const human = game.getHuman();
    const legal = game.getLegalActions(human.id);
    if (!legal || !legal.canRaise) return;

    state.raiseLegal = legal;
    state.presetAccum = 0;
    updatePresetLabels();
    const min = legal.minRaiseTo;
    const max = legal.maxRaiseTo;
    let target;

    if (game.currentBet === 0) target = Math.max(min, Math.round(game.pot * 0.6));
    else target = Math.max(min, game.currentBet + Math.round(game.pot * 0.5));

    target = Math.max(min, Math.min(max, target));
    state.raiseValue = target;

    const slider = $('#raiseSlider');
    slider.min = String(min);
    slider.max = String(max);
    slider.value = String(target);
    slider.step = '1';
    updateRaiseDisplay();
    showOverlay('raiseOverlay');
  }

  function updateRaiseDisplay() {
    const game = state.game;
    const value = state.raiseValue;
    $('#raiseAmount').textContent = fmt(value);
    $('#confirmRaise').textContent = (game.currentBet === 0 ? 'BET ' : 'RAISE TO ') + fmt(value);
  }

  function setRaiseValue(value) {
    const legal = state.raiseLegal;
    if (!legal) return;
    let v = Math.round(Number(value) || 0);
    v = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, v));
    state.raiseValue = v;
    const slider = $('#raiseSlider');
    slider.value = String(v);
    updateRaiseDisplay();
  }

  function showOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    hideToast();
    el.classList.remove('hidden');
    state.paused = true;
    clearTimeout(state.botTimer);
    state.botTimer = null;
  }

  function hideToast() {
    const el = $('#toast');
    if (!el) return;
    el.classList.remove('show');
    clearTimeout(state.toastTimer);
  }

  function hideOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    if (!document.querySelector('.overlay:not(.hidden)')) {
      state.paused = false;
      scheduleBot();
    }
  }

  function hideAllOverlays() {
    $$('.overlay').forEach(function (el) { el.classList.add('hidden'); });
    state.paused = false;
  }

  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 1700);
  }

  function buildRankings() {
    const ranks = [
      ['Royal flush', 'A-K-Q-J-10, all one suit'],
      ['Straight flush', 'Five in order, all one suit'],
      ['Four of a kind', 'All four cards of one rank'],
      ['Full house', 'Three of one rank + a pair'],
      ['Flush', 'Five of one suit, not in order'],
      ['Straight', 'Five in order, mixed suits'],
      ['Three of a kind', 'Three cards of one rank'],
      ['Two pair', 'Two different pairs'],
      ['One pair', 'Two cards of one rank'],
      ['High card', 'Nothing else — highest card wins']
    ];
    $('#rankingsList').innerHTML = ranks.map(function (r) {
      return '<li><b>' + r[0] + '</b> — ' + r[1] + '</li>';
    }).join('');
  }

  function startNewGame(showStart) {
    clearTimeout(state.botTimer);
    state.botTimer = null;
    state.started = !showStart;
    state.paused = true;
    state.gameOverShown = false;
    state.lastCoachKey = '';
    state.coachCache = null;
    state.raiseLegal = null;
    state.soundHand = -1;
    state.soundBoardCount = 0;
    hideAllOverlays();
    state.paused = true;

    const archetypes = BotBrain.randomArchetypes(BOT_NAMES.length);
    const botPlayers = BOT_NAMES.map(function (name, i) {
      const profile = BotBrain.randomProfile(archetypes[i]);
      return {
        name: name,
        isHuman: false,
        style: profile.base,
        profile: profile
      };
    });

    state.game = new HoldemGame({
      startingStack: 1500,
      blindIncreaseEvery: 8,
      maxRebuysHuman: 2,
      maxRebuysBot: 1,
      players: [{ name: 'You', isHuman: true, style: 'balanced' }].concat(botPlayers)
    });
    state.game.start();
    render();
    if (showStart) {
      showOverlay('startOverlay');
    } else {
      state.paused = false;
      scheduleBot();
    }
  }

  function bind() {
    $('#startBtn').addEventListener('click', function () { Sound.init(); beginPlay(true); });
    $('#startBrowserBtn').addEventListener('click', function () { Sound.init(); beginPlay(false); });
    $('#menuBtn').addEventListener('click', function () { showOverlay('menuOverlay'); });

    document.addEventListener('pointerdown', function (e) {
      const target = e.target.closest && e.target.closest('button, .menu-item');
      if (!target) return;
      Sound.init();
      Sound.tap();
    }, { capture: true, passive: true });

    ['touchend', 'pointerup', 'click'].forEach(function (ev) {
      document.addEventListener(ev, function () {
        if (fsPending) tryFullscreen();
      }, { capture: true, passive: true });
    });

    document.addEventListener('fullscreenchange', updateFullscreenLabel);
    document.addEventListener('webkitfullscreenchange', updateFullscreenLabel);

    $$('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        hideOverlay(btn.getAttribute('data-close'));
      });
    });

    $('#foldBtn').addEventListener('click', function () { humanAction('fold'); });
    $('#callBtn').addEventListener('click', function () {
      const game = state.game;
      if (!game || !game.isHumanTurn()) return;
      const legal = game.getLegalActions(game.getHuman().id);
      if (legal && legal.toCall > 0) humanAction('call');
      else humanAction('check');
    });
    $('#raiseBtn').addEventListener('click', openRaiseSheet);
    $('#nextBtn').addEventListener('click', function () {
      const game = state.game;
      if (!game) return;
      game.nextHand();
      state.lastCoachKey = '';
      state.coachCache = null;
      render();
    });

    $('#raiseSlider').addEventListener('input', function (e) {
      const value = Number(e.target.value);
      if (state.game) {
        const pot = Math.max(1, state.game.pot);
        state.presetAccum = (value - state.game.currentBet) / pot;
      }
      setRaiseValue(value);
    });
    $('#confirmRaise').addEventListener('click', function () {
      humanAction('raise', state.raiseValue);
    });

    $$('[data-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const game = state.game;
        const legal = state.raiseLegal;
        if (!game || !legal) return;
        const preset = btn.getAttribute('data-preset');
        const base = game.currentBet;
        const pot = Math.max(1, game.pot);

        if (preset === 'min') {
          const maxAccum = (legal.maxRaiseTo - base) / pot;
          const minAccum = (legal.minRaiseTo - base) / pot;
          state.presetAccum = Math.min(maxAccum, state.presetAccum + minAccum);
          setRaiseValue(base + pot * state.presetAccum);
        } else if (preset === 'allin') {
          state.presetAccum = (legal.maxRaiseTo - base) / pot;
          setRaiseValue(legal.maxRaiseTo);
        } else {
          const index = preset === 'a' ? 0 : 1;
          const maxAccum = (legal.maxRaiseTo - base) / pot;
          state.presetAccum = Math.min(maxAccum, state.presetAccum + state.raisePresets[index]);
          setRaiseValue(base + pot * state.presetAccum);
        }
      });
    });

    $('#newGameBtn').addEventListener('click', function () {
      const game = state.game;
      if (game && !game.tournamentOver && game.handNumber > 0) {
        if (!window.confirm('Start a new tournament? Current progress will be lost.')) return;
      }
      startNewGame(false);
    });

    $('#personasBtn').addEventListener('click', function () {
      hideOverlay('menuOverlay');
      showPersonas();
      showOverlay('personasOverlay');
    });

    $('#refreshBtn').addEventListener('click', function () {
      toast('Refreshing app…');
      const done = function () {
        const url = new URL(location.href);
        url.searchParams.set('refresh', String(Date.now()));
        location.replace(url.toString());
      };
      try {
        const tasks = [];
        if ('serviceWorker' in navigator) {
          tasks.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
            return Promise.all(regs.map(function (reg) { return reg.unregister(); }));
          }));
        }
        if (window.caches) {
          tasks.push(caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (key) { return caches.delete(key); }));
          }));
        }
        Promise.all(tasks).then(done).catch(done);
      } catch (err) {
        done();
      }
    });

    $('#rankingsBtn').addEventListener('click', function () {
      hideOverlay('menuOverlay');
      showOverlay('rankingsOverlay');
    });

    $('#helpBtn').addEventListener('click', function () {
      hideOverlay('menuOverlay');
      showOverlay('helpOverlay');
    });

    $('#fullscreenBtn').addEventListener('click', function () {
      hideOverlay('menuOverlay');
      toggleFullscreen();
    });

    $('#offlineBtn').addEventListener('click', function () {
      hideOverlay('menuOverlay');
      toast('Saving offline copy — open it from Files when offline.');
    });

    $('#soundToggle').addEventListener('change', function (e) {
      state.soundEnabled = e.target.checked;
      Sound.setEnabled(state.soundEnabled);
      try { localStorage.setItem('holdemSound', state.soundEnabled ? '1' : '0'); } catch (err) { void err; }
      if (state.soundEnabled) Sound.tap();
    });

    $('#preset1Input').addEventListener('change', function (e) { setPreset(0, e.target.value); });
    $('#preset2Input').addEventListener('change', function (e) { setPreset(1, e.target.value); });

    function applyPlaySpeed(value) {
      const next = ['fast', 'normal', 'slow'].indexOf(value) !== -1 ? value : 'normal';
      if (next === state.playSpeed) return;
      state.playSpeed = next;
      try { localStorage.setItem('holdemSpeed', next); } catch (err) { void err; }
      toast('Play speed: ' + next.toUpperCase());
    }

    $('#speedSelect').addEventListener('change', function (e) { applyPlaySpeed(e.target.value); });
    $('#speedSelect').addEventListener('input', function (e) { applyPlaySpeed(e.target.value); });

    $('#coachToggle').addEventListener('change', function (e) {
      state.coachEnabled = e.target.checked;
      try { localStorage.setItem('holdemCoach', state.coachEnabled ? '1' : '0'); } catch (err) { void err; }
      if (state.coachEnabled) {
        state.lastCoachKey = '';
        state.coachCache = null;
      }
      render();
    });

    $('#rebuyBtn').addEventListener('click', function () {
      const game = state.game;
      if (!game) return;
      hideOverlay('rebuyOverlay');
      game.confirmRebuy();
      state.lastCoachKey = '';
      state.coachCache = null;
      render();
    });

    $('#declineRebuyBtn').addEventListener('click', function () {
      const game = state.game;
      if (!game) return;
      hideOverlay('rebuyOverlay');
      game.declineRebuy();
      render();
    });

    $('#restartBtn').addEventListener('click', function () { startNewGame(false); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        $$('.overlay:not(.hidden)').forEach(function (el) {
          if (el.id !== 'rebuyOverlay' && el.id !== 'gameOverOverlay') hideOverlay(el.id);
        });
      }
    });
  }

  function init() {
    buildRankings();
    bind();
    try {
      const saved = localStorage.getItem('holdemCoach');
      if (saved === '0') {
        state.coachEnabled = false;
        $('#coachToggle').checked = false;
      }
      const savedSound = localStorage.getItem('holdemSound');
      if (savedSound === '0') {
        state.soundEnabled = false;
        $('#soundToggle').checked = false;
      }
      const preset1 = localStorage.getItem('holdemPreset1');
      const preset2 = localStorage.getItem('holdemPreset2');
      if (preset1 !== null) state.raisePresets[0] = clampPreset(preset1);
      if (preset2 !== null) state.raisePresets[1] = clampPreset(preset2);
      const savedSpeed = localStorage.getItem('holdemSpeed');
      if (savedSpeed === 'fast' || savedSpeed === 'slow' || savedSpeed === 'normal') state.playSpeed = savedSpeed;
    } catch (err) { void err; }
    $('#preset1Input').value = String(state.raisePresets[0]);
    $('#preset2Input').value = String(state.raisePresets[1]);
    $('#speedSelect').value = state.playSpeed;
    updatePresetLabels();
    Sound.setEnabled(state.soundEnabled);
    if (isStandalone()) {
      $('#startBtn').textContent = 'PLAY';
    }
    if (location.protocol === 'file:') {
      $('#offlineBtn').classList.add('hidden');
    }
    updateFullscreenLabel();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js?v=9', { updateViaCache: 'none' })
          .then(function (reg) { reg.update().catch(function () {}); })
          .catch(function () {});
      });
    }
    startNewGame(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
