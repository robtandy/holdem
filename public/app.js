/* Browser client: renders server state and sends actions over WebSocket. */
(function () {
  'use strict';

  const $ = function (sel) { return document.querySelector(sel); };
  const $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const SUITS = ['♠', '♥', '♦', '♣'];
  const SUIT_PATHS = [
    'M12 2C12 2 4 8 4 13.5 4 16.5 6.5 19 9.5 19c1.2 0 2.3-.4 3.1-1.1-.2 2-1 3.5-2.6 4.1h6c-1.6-.6-2.4-2.1-2.6-4.1.8.7 1.9 1.1 3.1 1.1 3 0 5.5-2.5 5.5-5.5C20 8 12 2 12 2z',
    'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
    'M12 2L22 12L12 22L2 12Z',
    'M12 2a4 4 0 0 0-2.8 6.8A4 4 0 1 0 8 16c1 0 1.9-.4 2.6-1-.1 2.1-1 3.9-2.1 4.9h7c-1.1-1-2-2.8-2.1-4.9.7.6 1.6 1 2.6 1a4 4 0 1 0-1.2-7.2A4 4 0 0 0 12 2z'
  ];

  const state = {
    ws: null,
    connected: false,
    server: null,
    started: false,
    inLobby: true,
    resumeSnapshot: null,
    resumeSent: false,
    serverBuild: null,
    reconnectTimer: null,
    reconnectDelay: 1000,
    pendingAction: false,
    soundEnabled: true,
    showArchetypes: false,
    playSpeed: 'normal',
    aiModel: 'normal',
    models: [{ id: 'normal', name: 'Normal (local bots)' }],
    raisePresets: [0.5, 1],
    startingStack: 1500,
    rebuys: 2,
    presetAccum: 0,
    raiseLegal: null,
    raiseValue: 0,
    gameOverShown: false,
    lastHand: null,
    lastCommunity: 0,
    lastPot: 0,
    toastTimer: null
  };

  let fsPending = false;
  let fullscreenHinted = false;

  function fmt(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function cardHTML(card) {
    if (!card) return '<div class="card empty"></div>';
    const red = card.s === 1 || card.s === 2 ? ' red' : '';
    return '<div class="card' + red + '"><span class="rank">' + RANKS[card.r - 2] +
      '</span><svg class="suit-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' +
      SUIT_PATHS[card.s] + '"></path></svg></div>';
  }

  function backHTML() {
    return '<div class="card back"></div>';
  }

  function emptyCardsHTML() {
    return '<div class="card empty"></div><div class="card empty"></div>';
  }

  function holeCardsHTML(p) {
    if (p.eliminated) return emptyCardsHTML();
    if (!p.hole || p.hole.length !== 2) {
      if (p.folded) return emptyCardsHTML();
      return backHTML() + backHTML();
    }
    return p.hole.map(cardHTML).join('');
  }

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
    if (document.fullscreenElement || isStandalone()) { fsPending = false; return true; }
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
    if (!req) { fsPending = false; fullscreenUnavailable(); return false; }
    try {
      const result = req.call(el);
      if (result && result.then) {
        result.then(function () {
          fsPending = false;
          try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('portrait').catch(function () {}); } catch (err) { void err; }
        }).catch(function () { fsPending = true; });
      } else fsPending = false;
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
      const exit = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
      if (exit) { try { exit.call(document); } catch (err) { void err; } }
      return;
    }
    goFullscreen();
  }

  function updateFullscreenLabel() {
    const btn = $('#fullscreenBtn');
    if (btn) btn.textContent = document.fullscreenElement ? 'EXIT FULL SCREEN' : 'FULL SCREEN';
  }

  function showOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    hideToast();
    el.classList.remove('hidden');
  }

  function hideOverlay(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function hideAllOverlays() {
    $$('.overlay').forEach(function (el) { el.classList.add('hidden'); });
  }

  function hideToast() {
    const el = $('#toast');
    if (!el) return;
    el.classList.remove('show');
    clearTimeout(state.toastTimer);
  }

  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  function showError(message) {
    $('#errorText').textContent = message || 'The game server reported an error.';
    showOverlay('errorOverlay');
  }

  function phaseName(phase) {
    return {
      preflop: 'PREFLOP', flop: 'FLOP', turn: 'TURN', river: 'RIVER',
      showdown: 'SHOWDOWN', 'awaiting-rebuy': 'REBUY', gameover: 'OVER'
    }[phase] || 'WAITING';
  }

  function actionText(p, s) {
    if (!s.started) return p.isHuman ? 'READY' : '';
    if (p.eliminated) return 'OUT';
    if (s.handOver && p.winAmount > 0) return '+' + fmt(p.winAmount) + ' WON';
    if (s.handOver && s.showdownReveal && !p.folded && !p.eliminated) return 'SHOWDOWN';
    if (s.actingIndex === p.id && !s.handOver) return p.isHuman ? 'YOUR TURN' : 'THINKING';
    if (p.folded) return 'FOLD';
    if (p.allIn) return 'ALL IN';
    if (p.lastAction) return p.lastAction;
    return '';
  }

  function playerInnerHTML(p, s) {
    let badges = '';
    if (s.buttonIndex === p.id && s.phase !== 'gameover') badges += '<span class="badge dealer">D</span>';
    if (s.phase === 'preflop' && s.sbIndex === p.id) badges += '<span class="badge">SB</span>';
    else if (s.phase === 'preflop' && s.bbIndex === p.id) badges += '<span class="badge">BB</span>';

    const bet = p.betThisRound > 0 ? '<span class="bot-bet">' + fmt(p.betThisRound) + '</span>' : '<span class="bot-bet"></span>';
    const archetype = state.showArchetypes && p.persona
      ? '<span class="bot-archetype">' + escapeHtml(p.persona.label) + '</span>'
      : '';
    return '<div class="bot-head"><span class="bot-name">' + escapeHtml(p.name) + '</span>' + archetype + '</div>' +
      '<div class="bot-sub"><span class="bot-badges">' + badges + '</span>' +
      '<span class="bot-stack">' + fmt(p.chips) + '</span></div>' +
      '<div class="bot-cards">' + holeCardsHTML(p) + '</div>' +
      '<div class="bot-foot"><span class="bot-action">' + escapeHtml(actionText(p, s)) + '</span>' + bet + '</div>';
  }

  function playerClass(p, s, base) {
    let cls = base;
    if (p.eliminated) cls += ' is-eliminated';
    else if (p.folded) cls += ' is-folded';
    if (s.actingIndex === p.id && !s.handOver) cls += ' is-turn';
    if (s.winners.indexOf(p.id) !== -1 && s.handOver) cls += ' is-winner';
    return cls;
  }

  function renderTopbar() {
    const s = state.server;
    $('#levelInfo').textContent = String(s.level);
    $('#blindInfo').textContent = fmt(s.blinds.sb) + '/' + fmt(s.blinds.bb);
    $('#potValue').textContent = fmt(s.pot);
    $('#handInfo').textContent = 'HAND #' + s.handNumber + ' · ' + s.playersLeft + ' PLAYERS LEFT';
  }

  function renderBoard() {
    const s = state.server;
    $('#phaseLabel').textContent = phaseName(s.phase);
    $('#potLine').textContent = 'POT ' + fmt(s.pot);
    let html = '';
    for (let i = 0; i < 5; i++) html += cardHTML(s.community[i]);
    $('#board').innerHTML = html;
  }

  function renderPlayers() {
    const s = state.server;
    const byId = {};
    s.players.forEach(function (p) { byId[p.id] = p; });

    const topIds = [2, 3, 4];
    const leftId = 1;
    const rightId = 5;
    $('#opponents').innerHTML = topIds.map(function (id) {
      const p = byId[id];
      if (!p) return '';
      return '<div class="' + playerClass(p, s, 'bot') + '" data-player-id="' + p.id + '">' + playerInnerHTML(p, s) + '</div>';
    }).join('');

    const left = byId[leftId];
    const right = byId[rightId];
    $('#leftBot').innerHTML = left ? '<div class="' + playerClass(left, s, 'bot') + '" data-player-id="' + left.id + '">' + playerInnerHTML(left, s) + '</div>' : '';
    $('#rightBot').innerHTML = right ? '<div class="' + playerClass(right, s, 'bot') + '" data-player-id="' + right.id + '">' + playerInnerHTML(right, s) + '</div>' : '';

    const human = byId[0];
    const panel = $('#humanPanel');
    if (human) {
      panel.className = playerClass(human, s, 'human-panel pixel-panel');
      panel.dataset.playerId = String(human.id);
      panel.innerHTML = playerInnerHTML(human, s);
    }
  }

  function renderControls() {
    const s = state.server;
    const isTurn = state.connected && !!s.isHumanTurn && !state.pendingAction;
    const legal = isTurn ? s.legalActions : null;
    const showNext = s.handOver && !s.tournamentOver && !s.awaitingRebuy;

    $('#actionRow').classList.toggle('hidden', s.handOver || s.awaitingRebuy || s.tournamentOver);
    $('#nextBtn').classList.toggle('hidden', !showNext);
    $('#nextBtn').disabled = !state.connected;

    const foldBtn = $('#foldBtn');
    const callBtn = $('#callBtn');
    const raiseBtn = $('#raiseBtn');
    foldBtn.disabled = !isTurn;
    callBtn.disabled = !isTurn;
    raiseBtn.disabled = !isTurn || !legal || !legal.canRaise;

    if (legal) {
      callBtn.textContent = legal.toCall === 0 ? 'CHECK' : 'CALL ' + fmt(legal.toCall);
      raiseBtn.textContent = s.currentBet === 0 ? 'BET' : 'RAISE';
    } else {
      callBtn.textContent = 'CHECK';
      raiseBtn.textContent = s.currentBet === 0 ? 'BET' : 'RAISE';
    }
  }

  function renderLog() {
    const s = state.server;
    const logPanel = $('.log-panel');
    const wasNearBottom = !logPanel || (logPanel.scrollHeight - logPanel.scrollTop - logPanel.clientHeight < 28);
    $('#logLine').innerHTML = s.log.length
      ? s.log.map(function (entry) {
          return '<div class="log-entry"><span>#' + entry.hand + '</span> ' + escapeHtml(entry.text) + '</div>';
        }).join('')
      : 'Ready.';
    if (logPanel && wasNearBottom) logPanel.scrollTop = logPanel.scrollHeight;
  }

  function hudGridHTML(hud, compact) {
    const pct = function (v) { return Math.round(Number(v) || 0) + '%'; };
    const af = hud.af == null ? '∞' : Number(hud.af).toFixed(1);
    const items = [
      ['VPIP', pct(hud.vpip)],
      ['PFR', pct(hud.pfr)],
      ['AF', af],
      ['3BET', pct(hud.threeBet)],
      [compact ? 'FOLD 3B' : 'FOLD 3BET', pct(hud.foldToThreeBet)],
      [compact ? '4BET' : '4BET RATIO', Number(hud.fourBetRatio || 0).toFixed(1)],
      ['ATS', pct(hud.ats)],
      [compact ? 'FOLD STL' : 'FOLD STEAL', pct(hud.foldToSteal)]
    ];
    return items.map(function (item) {
      return '<div class="hud-stat"><span>' + item[0] + '</span><b>' + item[1] + '</b></div>';
    }).join('');
  }

  function showPlayerStats(playerId) {
    const s = state.server;
    if (!s) return;
    const p = s.players.find(function (q) { return q.id === playerId; });
    if (!p) return;
    $('#playerStatsName').textContent = p.name;
    $('#playerStatsPersona').textContent = p.persona.label + ' — ' + p.persona.description;
    $('#playerStatsGrid').innerHTML = hudGridHTML(p.hud, false);
    showOverlay('playerStatsOverlay');
  }

  function renderSummary() {
    const s = state.server;
    const summary = s.summary;
    if (!summary) return;
    let title = 'Tournament over';
    let text = '';
    if (summary.humanWon) {
      title = 'You win!';
      text = 'You took every chip. Nicely played.';
    } else if (summary.humanEliminated) {
      const p = summary.humanPlace;
      const suffix = p === 1 ? 'st' : p === 2 ? 'nd' : p === 3 ? 'rd' : 'th';
      title = 'You’re out';
      text = 'You finished ' + p + suffix + '.';
    } else if (summary.winnerName) {
      title = summary.winnerName + ' wins';
      text = 'The tournament is over.';
    }
    $('#gameOverTitle').textContent = title;
    $('#gameOverText').textContent = text;
    $('#summaryList').innerHTML = summary.rows.map(function (p) {
      return '<div class="summary-card' + (p.place === 1 ? ' is-winner' : '') + '">' +
        '<div class="summary-top"><span class="summary-place">#' + p.place + '</span>' +
        '<span class="summary-name">' + escapeHtml(p.name) + '</span>' +
        '<span class="summary-persona">— ' + escapeHtml(p.persona) + '</span></div>' +
        '<div class="hud-grid">' + hudGridHTML(p.hud, true) + '</div></div>';
    }).join('');
  }

  function maybeShowGameOver() {
    const s = state.server;
    if (!s.tournamentOver) {
      hideOverlay('gameOverOverlay');
      return;
    }
    if (state.gameOverShown) return;
    state.gameOverShown = true;
    hideOverlay('rebuyOverlay');
    renderSummary();
    showOverlay('gameOverOverlay');
  }

  function maybeShowRebuy() {
    const s = state.server;
    if (!s.awaitingRebuy) {
      hideOverlay('rebuyOverlay');
      return;
    }
    const human = s.players[0];
    const left = human ? human.rebuys : 0;
    const stack = (s.settings && s.settings.startingStack) || state.startingStack;
    $('#rebuyText').textContent = 'Rebuy for ' + fmt(stack) + ' chips? ' + left + ' rebuy' + (left === 1 ? '' : 's') + ' left.';
    showOverlay('rebuyOverlay');
  }

  function maybePlaySounds() {
    const s = state.server;
    if (!s.started) return;
    const handChanged = state.lastHand !== s.handNumber;
    const boardGrew = s.community.length > state.lastCommunity;
    const potGrew = s.handNumber === state.lastHand && s.pot > state.lastPot;
    state.lastHand = s.handNumber;
    state.lastCommunity = s.community.length;
    state.lastPot = s.pot;
    if (!state.soundEnabled) return;
    if (handChanged || boardGrew) Sound.deal();
    else if (potGrew) Sound.bet();
  }

  function render() {
    const s = state.server;
    if (!s) return;
    renderTopbar();
    renderBoard();
    renderPlayers();
    renderControls();
    renderLog();
    maybeShowRebuy();
    maybeShowGameOver();
    maybePlaySounds();
    if (s.started) hideOverlay('startOverlay');
  }

  function send(obj) {
    if (!state.ws || state.ws.readyState !== 1 || !state.connected) {
      toast('Reconnecting to the game server…');
      return false;
    }
    state.ws.send(JSON.stringify(obj));
    return true;
  }

  function clearResume() {
    state.resumeSnapshot = null;
    state.resumeSent = false;
    try { localStorage.removeItem('holdemResume'); } catch (err) { void err; }
  }

  function storeResume(snapshot) {
    if (!snapshot) return;
    state.resumeSnapshot = snapshot;
    try { localStorage.setItem('holdemResume', JSON.stringify(snapshot)); } catch (err) { void err; }
  }

  function maybeResume() {
    if (!state.connected || state.inLobby || !state.resumeSnapshot || state.resumeSent) return;
    if (state.serverBuild && state.resumeSnapshot.build !== state.serverBuild) {
      const saved = state.resumeSnapshot.build || 'unknown';
      clearResume();
      showError('Saved game is from build ' + saved + '; current build is ' + state.serverBuild + '. Start a new tournament.');
      return;
    }
    state.resumeSent = true;
    $('#startStatus').textContent = 'RESUMING ' + (state.resumeSnapshot.build || 'SAVED GAME') + '…';
    $('#startStatus').className = 'start-status connected';
    send({ type: 'resume', snapshot: state.resumeSnapshot });
  }

  function requestFreshSnapshot() {
    if (state.connected && state.started && !state.inLobby) send({ type: 'getState' });
  }

  function collectSettings() {
    return {
      aiModel: state.aiModel,
      speed: state.playSpeed,
      presets: state.raisePresets,
      startingStack: state.startingStack,
      rebuys: state.rebuys
    };
  }

  function renderStartChoices() {
    $$('#chipChoices .choice-btn').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.getAttribute('data-chips')) === state.startingStack);
    });
    $$('#rebuyChoices .choice-btn').forEach(function (btn) {
      btn.classList.toggle('active', Number(btn.getAttribute('data-rebuys')) === state.rebuys);
    });
    const summary = $('#startSummary');
    if (summary) summary.textContent = '5 bots · ' + fmt(state.startingStack) + ' chips · ' + state.rebuys + ' rebuy' + (state.rebuys === 1 ? '' : 's');
  }

  function sendSettings() {
    if (state.started) send({ type: 'settings', settings: collectSettings() });
  }

  function showLobby() {
    clearResume();
    state.inLobby = true;
    state.started = false;
    state.server = null;
    state.pendingAction = false;
    state.gameOverShown = false;
    state.lastHand = null;
    state.lastCommunity = 0;
    state.lastPot = 0;
    hideAllOverlays();
    showOverlay('startOverlay');
    renderStartChoices();
    $('#startStatus').textContent = state.connected ? 'CONNECTED — CHOOSE OPPONENTS' : 'CONNECTING…';
    $('#startStatus').className = 'start-status ' + (state.connected ? 'connected' : '');
    if (state.connected) send({ type: 'lobby' });
  }

  function startGame() {
    if (!state.connected) {
      showError('Not connected to the game server yet.');
      return;
    }
    clearResume();
    state.inLobby = false;
    state.gameOverShown = false;
    state.lastHand = null;
    state.lastCommunity = 0;
    state.lastPot = 0;
    state.pendingAction = false;
    hideAllOverlays();
    showOverlay('startOverlay');
    $('#startStatus').textContent = 'STARTING…';
    $('#startStatus').className = 'start-status connected';
    send({ type: 'start', settings: collectSettings() });
  }

  function sendHumanAction(action, amount) {
    if (state.pendingAction) return;
    if (!state.connected) {
      toast('Reconnecting to the game server…');
      return;
    }
    if (!state.server || !state.server.isHumanTurn) return;
    if (action === 'raise' || action === 'bet') hideOverlay('raiseOverlay');
    state.pendingAction = true;
    const ok = send({ type: 'action', action: action, amount: amount });
    if (!ok) {
      state.pendingAction = false;
    }
    renderControls();
  }

  function openRaiseSheet() {
    const s = state.server;
    if (!s || !s.isHumanTurn || !s.legalActions || !s.legalActions.canRaise) return;
    const legal = s.legalActions;
    state.raiseLegal = legal;
    state.presetAccum = 0;
    updatePresetLabels();
    const min = legal.minRaiseTo;
    const max = legal.maxRaiseTo;
    let target = s.currentBet === 0
      ? Math.max(min, Math.round(s.pot * 0.6))
      : Math.max(min, s.currentBet + Math.round(s.pot * 0.5));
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
    const s = state.server;
    $('#raiseAmount').textContent = fmt(state.raiseValue);
    $('#confirmRaise').textContent = (s.currentBet === 0 ? 'BET ' : 'RAISE TO ') + fmt(state.raiseValue);
  }

  function setRaiseValue(value) {
    const legal = state.raiseLegal;
    if (!legal) return;
    let v = Math.round(Number(value) || 0);
    v = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, v));
    state.raiseValue = v;
    $('#raiseSlider').value = String(v);
    updateRaiseDisplay();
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
    if ($('#preset1Btn')) $('#preset1Btn').textContent = fractionLabel(state.raisePresets[0]);
    if ($('#preset2Btn')) $('#preset2Btn').textContent = fractionLabel(state.raisePresets[1]);
  }

  function setPreset(index, raw) {
    const value = clampPreset(raw);
    state.raisePresets[index] = value;
    const input = $(index === 0 ? '#preset1Input' : '#preset2Input');
    if (input) input.value = String(value);
    try { localStorage.setItem('holdemPreset' + (index + 1), String(value)); } catch (err) { void err; }
    updatePresetLabels();
    sendSettings();
  }

  function renderAiLabels() {
    const model = state.models.find(function (m) { return m.id === state.aiModel; }) ||
      state.models[0] || { name: 'Normal (local bots)' };
    if ($('#startAiBtn')) $('#startAiBtn').textContent = model.name;
    if ($('#aiModelBtn')) $('#aiModelBtn').textContent = model.name;
  }

  function populateModels(models) {
    state.models = models && models.length ? models : state.models;
    const valid = state.models.some(function (m) { return m.id === state.aiModel; });
    if (!valid && state.models.length > 1) state.aiModel = 'normal';
    renderAiLabels();
  }

  function openChoice(title, options, current, onSelect) {
    $('#choiceTitle').textContent = title;
    $('#choiceList').innerHTML = options.map(function (option) {
      return '<button class="menu-item choice-option' + (option.value === current ? ' active' : '') +
        '" type="button" data-choice="' + escapeHtml(option.value) + '">' + escapeHtml(option.label) + '</button>';
    }).join('');
    $$('#choiceList .choice-option').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const value = btn.getAttribute('data-choice');
        hideOverlay('choiceOverlay');
        onSelect(value);
      });
    });
    showOverlay('choiceOverlay');
  }

  function openAiChoice() {
    openChoice('OPPONENT AI', state.models.map(function (m) {
      return { value: m.id, label: m.name };
    }), state.aiModel, applyAiModel);
  }

  function openSpeedChoice() {
    openChoice('PLAY SPEED', [
      { value: 'fast', label: 'FAST' },
      { value: 'normal', label: 'NORMAL' },
      { value: 'slow', label: 'SLOW' }
    ], state.playSpeed, applyPlaySpeed);
  }

  function applyAiModel(value) {
    const valid = state.models.some(function (m) { return m.id === value; }) ? value : 'normal';
    if (valid === state.aiModel) return;
    state.aiModel = valid;
    try { localStorage.setItem('holdemAiModel', valid); } catch (err) { void err; }
    renderAiLabels();
    sendSettings();
  }

  function applyPlaySpeed(value) {
    const next = ['fast', 'normal', 'slow'].indexOf(value) !== -1 ? value : 'normal';
    if (next === state.playSpeed) return;
    state.playSpeed = next;
    if ($('#speedBtn')) $('#speedBtn').textContent = next.toUpperCase();
    try { localStorage.setItem('holdemSpeed', next); } catch (err) { void err; }
    sendSettings();
    toast('Play speed: ' + next.toUpperCase());
  }

  function showPersonas() {
    const s = state.server;
    if (!s) return;
    $('#personasList').innerHTML = s.players.map(function (p) {
      return '<div class="persona-row"><div class="persona-top">' +
        '<span class="persona-name">' + escapeHtml(p.name) + '</span>' +
        '<span class="persona-tag">' + escapeHtml(p.persona.label) + '</span></div>' +
        '<div class="persona-desc">' + escapeHtml(p.persona.description) + '</div></div>';
    }).join('');
  }

  function connect() {
    if (state.ws && (state.ws.readyState === 0 || state.ws.readyState === 1)) return;
    clearTimeout(state.reconnectTimer);

    const fileMode = location.protocol === 'file:';
    const proto = (fileMode || location.protocol === 'https:') ? 'wss:' : 'ws:';
    const host = fileMode ? 'please-hold.fly.dev' : location.host;
    const ws = new WebSocket(proto + '//' + host + '/ws');
    state.ws = ws;

    ws.onopen = function () {
      state.connected = true;
      state.reconnectDelay = 1000;
      $('#connectionBanner').classList.add('hidden');
      $('#startStatus').textContent = state.inLobby ? 'CONNECTED — CHOOSE OPPONENTS' : 'CONNECTED';
      $('#startStatus').className = 'start-status connected';
      // The hello message carries the server build; resume after that.
    };

    ws.onmessage = function (ev) {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (err) { return; }

      if (msg.type === 'hello') {
        state.serverBuild = msg.build || null;
        if (msg.build && $('#buildTag')) $('#buildTag').textContent = 'BUILD ' + msg.build;
        if (msg.models) populateModels(msg.models);
        maybeResume();
        if (!state.resumeSnapshot) {
          $('#startStatus').textContent = state.inLobby ? 'CONNECTED — CHOOSE OPPONENTS' : 'CONNECTED';
          $('#startStatus').className = 'start-status connected';
        }
        return;
      }

      if (msg.type === 'state') {
        if (state.inLobby) return;
        state.server = msg.state;
        state.started = msg.state.started;
        state.pendingAction = false;
        if (msg.state.error) showError(msg.state.error.message);
        render();
        return;
      }

      if (msg.type === 'snapshot') {
        if (state.inLobby) return;
        storeResume(msg.snapshot);
        return;
      }

      if (msg.type === 'settings') return;

      if (msg.type === 'error') {
        const text = msg.error && msg.error.message ? msg.error.message : 'The game server reported an error.';
        if (/Saved tournament is from build|Could not resume saved tournament/i.test(text)) {
          clearResume();
        }
        showError(text);
      }
    };

    ws.onclose = function () {
      if (state.ws !== ws) return;
      state.ws = null;
      state.connected = false;
      state.resumeSent = false;
      $('#connectionBanner').classList.remove('hidden');
      $('#connectionBanner').textContent = 'CONNECTION LOST — RECONNECTING…';
      $('#startStatus').textContent = 'CONNECTING…';
      $('#startStatus').className = 'start-status error';
      if (state.server) renderControls();
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = setTimeout(connect, state.reconnectDelay);
      state.reconnectDelay = Math.min(state.reconnectDelay * 1.7, 10000);
    };

    ws.onerror = function () {
      // onclose handles the retry.
    };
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

  function bind() {
    $('#startBtn').addEventListener('click', function () { Sound.init(); goFullscreen(); startGame(); });
    $('#startBrowserBtn').addEventListener('click', function () { Sound.init(); startGame(); });
    $('#menuBtn').addEventListener('click', function () { showOverlay('menuOverlay'); });

    document.addEventListener('pointerdown', function (e) {
      const target = e.target.closest && e.target.closest('button, .menu-item');
      if (!target) return;
      Sound.init();
      Sound.tap();
    }, { capture: true, passive: true });

    document.addEventListener('fullscreenchange', updateFullscreenLabel);
    document.addEventListener('webkitfullscreenchange', updateFullscreenLabel);

    $$('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { hideOverlay(btn.getAttribute('data-close')); });
    });

    $('#foldBtn').addEventListener('click', function () { sendHumanAction('fold'); });
    $('#callBtn').addEventListener('click', function () {
      const s = state.server;
      if (!s || !s.legalActions) return;
      sendHumanAction(s.legalActions.toCall > 0 ? 'call' : 'check');
    });
    $('#raiseBtn').addEventListener('click', openRaiseSheet);
    $('#nextBtn').addEventListener('click', function () { send({ type: 'nextHand' }); });
    $('#raiseSlider').addEventListener('input', function (e) {
      const value = Number(e.target.value);
      if (state.server) state.presetAccum = (value - state.server.currentBet) / Math.max(1, state.server.pot);
      setRaiseValue(value);
    });
    $('#confirmRaise').addEventListener('click', function () {
      sendHumanAction('raise', state.raiseValue);
    });

    $$('[data-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const s = state.server;
        const legal = state.raiseLegal;
        if (!s || !legal) return;
        const preset = btn.getAttribute('data-preset');
        const base = s.currentBet;
        const pot = Math.max(1, s.pot);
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
      hideOverlay('menuOverlay');
      showLobby();
    });
    $('#statsGuideBtn').addEventListener('click', function () { hideOverlay('menuOverlay'); showOverlay('statsGuideOverlay'); });
    $$('#chipChoices .choice-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.startingStack = Number(btn.getAttribute('data-chips'));
        try { localStorage.setItem('holdemStartingStack', String(state.startingStack)); } catch (err) { void err; }
        renderStartChoices();
        sendSettings();
      });
    });
    $$('#rebuyChoices .choice-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.rebuys = Number(btn.getAttribute('data-rebuys'));
        try { localStorage.setItem('holdemRebuys', String(state.rebuys)); } catch (err) { void err; }
        renderStartChoices();
        sendSettings();
      });
    });
    $('#rankingsBtn').addEventListener('click', function () { hideOverlay('menuOverlay'); showOverlay('rankingsOverlay'); });
    $('#helpBtn').addEventListener('click', function () { hideOverlay('menuOverlay'); showOverlay('helpOverlay'); });
    $('#personasBtn').addEventListener('click', function () {
      state.showArchetypes = true;
      try { localStorage.setItem('holdemShowArchetypes', '1'); } catch (err) { void err; }
      $('#showArchetypesToggle').checked = true;
      render();
      hideOverlay('menuOverlay');
      showPersonas();
      showOverlay('personasOverlay');
    });
    $('#showArchetypesToggle').addEventListener('change', function (e) {
      state.showArchetypes = e.target.checked;
      try { localStorage.setItem('holdemShowArchetypes', state.showArchetypes ? '1' : '0'); } catch (err) { void err; }
      render();
    });
    $('#fullscreenBtn').addEventListener('click', function () { hideOverlay('menuOverlay'); toggleFullscreen(); });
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
      } catch (err) { done(); }
    });

    $('#soundToggle').addEventListener('change', function (e) {
      state.soundEnabled = e.target.checked;
      Sound.setEnabled(state.soundEnabled);
      try { localStorage.setItem('holdemSound', state.soundEnabled ? '1' : '0'); } catch (err) { void err; }
      if (state.soundEnabled) Sound.tap();
    });
    $('#speedBtn').addEventListener('click', function () { hideOverlay('menuOverlay'); openSpeedChoice(); });
    $('#preset1Input').addEventListener('change', function (e) { setPreset(0, e.target.value); });
    $('#preset2Input').addEventListener('change', function (e) { setPreset(1, e.target.value); });
    $('#startAiBtn').addEventListener('click', openAiChoice);
    $('#aiModelBtn').addEventListener('click', function () { hideOverlay('menuOverlay'); openAiChoice(); });

    $('#rebuyBtn').addEventListener('click', function () { hideOverlay('rebuyOverlay'); send({ type: 'rebuy', accept: true }); });
    $('#declineRebuyBtn').addEventListener('click', function () { hideOverlay('rebuyOverlay'); send({ type: 'rebuy', accept: false }); });
    $('#retryAiBtn').addEventListener('click', function () { hideOverlay('errorOverlay'); send({ type: 'retry' }); });
    $('#errorNewGameBtn').addEventListener('click', function () { hideOverlay('errorOverlay'); showLobby(); });
    $('#restartBtn').addEventListener('click', function () { hideOverlay('gameOverOverlay'); showLobby(); });

    let pressTimer = null;
    let pressId = null;
    let pressX = 0;
    let pressY = 0;
    function clearPress() {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    document.addEventListener('pointerdown', function (e) {
      const tile = e.target.closest && e.target.closest('[data-player-id]');
      if (!tile) return;
      pressId = Number(tile.getAttribute('data-player-id'));
      pressX = e.clientX;
      pressY = e.clientY;
      clearPress();
      pressTimer = setTimeout(function () {
        pressTimer = null;
        showPlayerStats(pressId);
      }, 550);
    }, { passive: true });
    document.addEventListener('pointerup', clearPress);
    document.addEventListener('pointercancel', clearPress);
    document.addEventListener('pointermove', function (e) {
      if (pressTimer && (Math.abs(e.clientX - pressX) > 10 || Math.abs(e.clientY - pressY) > 10)) clearPress();
    }, { passive: true });
    document.addEventListener('contextmenu', function (e) {
      if (e.target.closest && e.target.closest('[data-player-id]')) e.preventDefault();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      $$('.overlay:not(.hidden)').forEach(function (el) {
        if (el.id !== 'rebuyOverlay' && el.id !== 'gameOverOverlay' && el.id !== 'errorOverlay') hideOverlay(el.id);
      });
    });

    ['touchend', 'pointerup', 'click'].forEach(function (ev) {
      document.addEventListener(ev, function () { if (fsPending) tryFullscreen(); }, { capture: true, passive: true });
    });
  }

  function init() {
    buildRankings();
    bind();
    try {
      const sound = localStorage.getItem('holdemSound');
      if (sound === '0') { state.soundEnabled = false; $('#soundToggle').checked = false; }
      const speed = localStorage.getItem('holdemSpeed');
      if (speed === 'fast' || speed === 'slow' || speed === 'normal') state.playSpeed = speed;
      if ($('#speedBtn')) $('#speedBtn').textContent = state.playSpeed.toUpperCase();
      const p1 = localStorage.getItem('holdemPreset1');
      const p2 = localStorage.getItem('holdemPreset2');
      if (p1 !== null) state.raisePresets[0] = clampPreset(p1);
      if (p2 !== null) state.raisePresets[1] = clampPreset(p2);
      const ai = localStorage.getItem('holdemAiModel');
      if (ai) state.aiModel = ai;
      const storedStack = localStorage.getItem('holdemStartingStack');
      if (storedStack !== null) {
        const stack = Number(storedStack);
        if ([500, 1000, 1500, 2000].indexOf(stack) !== -1) state.startingStack = stack;
      }
      const storedRebuys = localStorage.getItem('holdemRebuys');
      if (storedRebuys !== null) {
        const rebuys = Number(storedRebuys);
        if ([0, 1, 2].indexOf(rebuys) !== -1) state.rebuys = rebuys;
      }
      const showArch = localStorage.getItem('holdemShowArchetypes');
      if (showArch === '1') state.showArchetypes = true;
      $('#showArchetypesToggle').checked = state.showArchetypes;
      const rawResume = localStorage.getItem('holdemResume');
      if (rawResume) {
        const saved = JSON.parse(rawResume);
        if (saved && saved.alg === 'aes-256-gcm+gzip' && saved.version === 1) {
          state.resumeSnapshot = saved;
          state.inLobby = false;
          $('#startStatus').textContent = 'RESUMING ' + (saved.build || 'SAVED GAME') + '…';
          $('#startStatus').className = 'start-status connected';
        } else {
          localStorage.removeItem('holdemResume');
        }
      }
    } catch (err) { void err; }
    $('#preset1Input').value = String(state.raisePresets[0]);
    $('#preset2Input').value = String(state.raisePresets[1]);
    updatePresetLabels();
    renderStartChoices();
    populateModels(state.models);
    Sound.setEnabled(state.soundEnabled);
    updateFullscreenLabel();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') requestFreshSnapshot();
    });
    window.addEventListener('blur', requestFreshSnapshot);
    window.addEventListener('pagehide', requestFreshSnapshot);
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js?v=20', { updateViaCache: 'none' })
          .then(function (reg) { reg.update().catch(function () {}); })
          .catch(function () {});
      });
    }
    connect();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
