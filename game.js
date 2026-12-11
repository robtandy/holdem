/*
 * game.js — mobile-friendly no-limit Texas Hold'em tournament engine.
 * No DOM dependencies. Classic browser script + CommonJS for Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./poker.js'));
  else root.HoldemGame = factory(root.Poker);
})(typeof self !== 'undefined' ? self : this, function (Poker) {
  'use strict';

  const BLIND_LEVELS = [
    [10, 20],
    [15, 30],
    [20, 40],
    [30, 60],
    [40, 80],
    [50, 100],
    [75, 150],
    [100, 200],
    [150, 300],
    [200, 400],
    [300, 600],
    [500, 1000],
    [750, 1500],
    [1000, 2000]
  ];

  const DEFAULT_PLAYERS = [
    { name: 'You', isHuman: true, style: 'balanced' },
    { name: 'Tina', isHuman: false, style: 'tight' },
    { name: 'Larry', isHuman: false, style: 'loose' },
    { name: 'Alex', isHuman: false, style: 'aggressive' }
  ];

  function verb(p, base) {
    if (p.isHuman) return base;
    if (base === 'raise') return 'raises';
    if (base === 'check') return 'checks';
    if (base === 'fold') return 'folds';
    if (base === 'call') return 'calls';
    if (base === 'bet') return 'bets';
    if (base === 'win') return 'wins';
    return base + 's';
  }

  function HoldemGame(config) {
    config = config || {};
    this.config = {
      startingStack: config.startingStack || 1500,
      blindIncreaseEvery: config.blindIncreaseEvery || 8,
      maxRebuysHuman: config.maxRebuysHuman == null ? 2 : config.maxRebuysHuman,
      maxRebuysBot: config.maxRebuysBot == null ? 1 : config.maxRebuysBot,
      blindLevels: config.blindLevels || BLIND_LEVELS
    };

    const playerDefs = config.players || DEFAULT_PLAYERS;
    this.players = playerDefs.map(function (def, i) {
      const isHuman = !!def.isHuman;
      return {
        id: i,
        name: def.name || (isHuman ? 'You' : 'Bot ' + i),
        isHuman: isHuman,
        style: def.style || 'balanced',
        profile: def.profile || null,
        chips: 0,
        buyIns: 1,
        eliminatedHand: null,
        stats: {
          handsPlayed: 0,
          handsWon: 0,
          potsWon: 0,
          showdowns: 0,
          chipsWon: 0,
          biggestPot: 0,
          vpipHands: 0,
          pfrHands: 0,
          threeBetOpportunities: 0,
          threeBets: 0,
          foldToThreeBetOpportunities: 0,
          foldToThreeBets: 0,
          fourBets: 0,
          stealOpportunities: 0,
          stealAttempts: 0,
          foldToStealOpportunities: 0,
          foldToSteals: 0,
          postflopBetsRaises: 0,
          postflopCalls: 0
        },
        handHud: null,
        rebuys: isHuman ? 2 : 1,
        hole: [],
        folded: false,
        allIn: false,
        betThisRound: 0,
        totalBet: 0,
        hasActed: false,
        eliminated: false,
        lastAction: '',
        winAmount: 0,
        winningHand: null,
        showdownHand: null
      };
    });

    this.handNumber = 0;
    this.level = 0;
    this.buttonIndex = Math.floor(Math.random() * this.players.length);
    this.sbIndex = -1;
    this.bbIndex = -1;
    this.phase = 'idle';
    this.community = [];
    this.deck = [];
    this.pot = 0;
    this.currentBet = 0;
    this.minRaise = 0;
    this.actingIndex = -1;
    this.handOver = false;
    this.tournamentOver = false;
    this.humanEliminated = false;
    this.winner = null;
    this.awaitingRebuy = false;
    this.pendingRebuyId = null;
    this.winners = [];
    this.log = [];
    this.handActions = [];
    this.showdownReveal = false;
    this.buttonRotatedForHand = false;
    this.lastPhase = 'idle';

    this.players.forEach(function (p) { p.chips = 0; });
  }

  HoldemGame.prototype.start = function () {
    const stack = this.config.startingStack;
    this.players.forEach(function (p) {
      p.chips = stack;
      p.buyIns = 1;
      p.eliminated = false;
      p.eliminatedHand = null;
      p.winAmount = 0;
      p.stats = { handsPlayed: 0, handsWon: 0, potsWon: 0, showdowns: 0, chipsWon: 0, biggestPot: 0, vpipHands: 0, pfrHands: 0, threeBetOpportunities: 0, threeBets: 0, foldToThreeBetOpportunities: 0, foldToThreeBets: 0, fourBets: 0, stealOpportunities: 0, stealAttempts: 0, foldToStealOpportunities: 0, foldToSteals: 0, postflopBetsRaises: 0, postflopCalls: 0 };
    });
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.rebuys = p.isHuman ? this.config.maxRebuysHuman : this.config.maxRebuysBot;
    }
    this.handNumber = 0;
    this.level = 0;
    this.buttonIndex = Math.floor(Math.random() * this.players.length);
    this.buttonRotatedForHand = false;
    this.actingIndex = -1;
    this.handOver = false;
    this.tournamentOver = false;
    this.humanEliminated = false;
    this.winner = null;
    this.awaitingRebuy = false;
    this.pendingRebuyId = null;
    this.winners = [];
    this.log = [];
    this.community = [];
    this.pot = 0;
    this.addLog('Tournament started. ' + this.players.length + ' players, ' + stack + ' chips each.');
    this.startHand();
  };

  HoldemGame.prototype.addLog = function (text) {
    this.log.push({ hand: this.handNumber + 1, text: text });
    if (this.log.length > 120) this.log.shift();
  };

  HoldemGame.prototype.getSmallBlind = function () {
    const lvl = this.config.blindLevels[Math.min(this.level, this.config.blindLevels.length - 1)];
    return lvl[0];
  };

  HoldemGame.prototype.getBigBlind = function () {
    const lvl = this.config.blindLevels[Math.min(this.level, this.config.blindLevels.length - 1)];
    return lvl[1];
  };

  HoldemGame.prototype.getLevelLabel = function () {
    return 'Level ' + (this.level + 1);
  };

  HoldemGame.prototype.getHandsUntilBlindIncrease = function () {
    const every = this.config.blindIncreaseEvery;
    const atMax = this.level >= this.config.blindLevels.length - 1;
    if (atMax) return null;
    return every - (this.handNumber % every);
  };

  HoldemGame.prototype.getHuman = function () {
    for (let i = 0; i < this.players.length; i++) if (this.players[i].isHuman) return this.players[i];
    return null;
  };

  HoldemGame.prototype.getActivePlayers = function () {
    return this.players.filter(function (p) { return !p.eliminated; });
  };

  HoldemGame.prototype.getPlayersInHand = function () {
    return this.players.filter(function (p) { return !p.eliminated && !p.folded; });
  };

  HoldemGame.prototype.getActablePlayers = function () {
    return this.players.filter(function (p) {
      return !p.eliminated && !p.folded && !p.allIn && p.chips > 0;
    });
  };

  HoldemGame.prototype.getCurrentPlayer = function () {
    if (this.actingIndex < 0) return null;
    return this.players[this.actingIndex] || null;
  };

  HoldemGame.prototype.nextActiveIndex = function (fromIndex) {
    const n = this.players.length;
    for (let i = 1; i <= n; i++) {
      const j = (fromIndex + i) % n;
      if (!this.players[j].eliminated) return j;
    }
    return fromIndex;
  };

  HoldemGame.prototype.prevActiveIndex = function (fromIndex) {
    const n = this.players.length;
    for (let i = 1; i <= n; i++) {
      const j = (fromIndex - i + n) % n;
      if (!this.players[j].eliminated) return j;
    }
    return fromIndex;
  };

  HoldemGame.prototype.isStealPosition = function (id) {
    return id === this.buttonIndex || id === this.sbIndex || id === this.prevActiveIndex(this.buttonIndex);
  };

  HoldemGame.prototype.commitHud = function () {
    if (this.hudCommitted) return;
    this.hudCommitted = true;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const h = p.handHud;
      const s = p.stats;
      if (!h) continue;
      if (h.vpip) s.vpipHands++;
      if (h.pfr) s.pfrHands++;
      if (h.threeBetOpportunity) s.threeBetOpportunities++;
      if (h.threeBet) s.threeBets++;
      if (h.foldToThreeBetOpportunity) s.foldToThreeBetOpportunities++;
      if (h.foldToThreeBet) s.foldToThreeBets++;
      if (h.fourBet) s.fourBets++;
      if (h.stealOpportunity) s.stealOpportunities++;
      if (h.stealAttempt) s.stealAttempts++;
      if (h.foldToStealOpportunity) s.foldToStealOpportunities++;
      if (h.foldToSteal) s.foldToSteals++;
      s.postflopBetsRaises += h.postflopBets;
      s.postflopCalls += h.postflopCalls;
    }
  };

  HoldemGame.prototype.getHudStats = function (p) {
    const s = p.stats;
    const hands = s.handsPlayed || 0;
    return {
      hands: hands,
      vpip: hands ? s.vpipHands / hands * 100 : 0,
      pfr: hands ? s.pfrHands / hands * 100 : 0,
      af: s.postflopCalls ? s.postflopBetsRaises / s.postflopCalls : (s.postflopBetsRaises ? null : 0),
      threeBet: s.threeBetOpportunities ? s.threeBets / s.threeBetOpportunities * 100 : 0,
      foldToThreeBet: s.foldToThreeBetOpportunities ? s.foldToThreeBets / s.foldToThreeBetOpportunities * 100 : 0,
      fourBetRatio: hands ? s.fourBets / hands * 100 : 0,
      ats: s.stealOpportunities ? s.stealAttempts / s.stealOpportunities * 100 : 0,
      foldToSteal: s.foldToStealOpportunities ? s.foldToSteals / s.foldToStealOpportunities * 100 : 0
    };
  };

  HoldemGame.prototype.needsAction = function (p) {
    return !!p && !p.eliminated && !p.folded && !p.allIn && p.chips > 0 &&
      (!p.hasActed || p.betThisRound < this.currentBet);
  };

  HoldemGame.prototype.nextPlayerNeedingAction = function (fromIndex) {
    const n = this.players.length;
    const start = fromIndex == null ? -1 : fromIndex;
    for (let i = 1; i <= n; i++) {
      const j = (start + i + n) % n;
      if (this.needsAction(this.players[j])) return j;
    }
    return -1;
  };

  HoldemGame.prototype.pay = function (p, amount) {
    const paid = Math.min(Math.max(0, amount), p.chips);
    p.chips -= paid;
    p.betThisRound += paid;
    p.totalBet += paid;
    this.pot += paid;
    if (p.chips === 0) p.allIn = true;
    return paid;
  };

  HoldemGame.prototype.postBlind = function (p, amount) {
    const paid = this.pay(p, amount);
    p.hasActed = false;
    return paid;
  };

  HoldemGame.prototype.startHand = function () {
    if (this.tournamentOver || this.awaitingRebuy) return;

    // Rebuy busted bots automatically; pause for the human.
    const stack = this.config.startingStack;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (p.eliminated || p.chips > 0) continue;
      if (p.isHuman) {
        if (p.rebuys > 0) {
          this.awaitingRebuy = true;
          this.pendingRebuyId = p.id;
          this.phase = 'awaiting-rebuy';
          return;
        }
        p.eliminated = true;
        p.eliminatedHand = this.handNumber;
        this.addLog(p.name + (p.isHuman ? ' are' : ' is') + ' eliminated.');
      } else {
        if (p.rebuys > 0) {
          p.chips = stack;
          p.rebuys--;
          p.eliminated = false;
          this.addLog(p.name + ' ' + verb(p, 'rebuy') + ' for ' + stack + '.');
        } else {
          p.eliminated = true;
          this.addLog(p.name + (p.isHuman ? ' are' : ' is') + ' eliminated.');
        }
      }
    }

    const active = this.getActivePlayers();
    if (active.length <= 1) {
      this.tournamentOver = true;
      this.handOver = true;
      this.phase = 'gameover';
      this.winner = active[0] || null;
      this.addLog(this.winner ? (this.winner.isHuman ? 'You win the tournament!' : this.winner.name + ' wins the tournament!') : 'Tournament over.');
      return;
    }

    const human = this.getHuman();
    if (human && human.eliminated) {
      this.tournamentOver = true;
      this.humanEliminated = true;
      this.phase = 'gameover';
      this.handOver = true;
      return;
    }

    // Blind level rises every N hands.
    const newLevel = Math.min(
      Math.floor(this.handNumber / this.config.blindIncreaseEvery),
      this.config.blindLevels.length - 1
    );
    if (newLevel !== this.level) {
      this.level = newLevel;
      this.addLog('Blinds up: ' + this.getSmallBlind() + '/' + this.getBigBlind() + '.');
    }

    if (!this.buttonRotatedForHand) {
      if (this.handNumber > 0) this.buttonIndex = this.nextActiveIndex(this.buttonIndex);
      this.buttonRotatedForHand = true;
    }
    if (this.players[this.buttonIndex].eliminated) {
      this.buttonIndex = this.nextActiveIndex(this.buttonIndex);
    }

    this.phase = 'preflop';
    this.community = [];
    this.handActions = [];
    this.pot = 0;
    this.currentBet = 0;
    this.minRaise = this.getBigBlind();
    this.handOver = false;
    this.showdownReveal = false;
    this.winners = [];
    this.actingIndex = -1;
    this.hudCommitted = false;
    this.preflopRaiseCount = 0;
    this.preflopVoluntaryCalls = 0;
    this.stealRaised = false;
    this.stealRaiserId = null;

    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.hole = [];
      p.folded = p.eliminated;
      p.allIn = false;
      p.betThisRound = 0;
      p.totalBet = 0;
      p.hasActed = false;
      p.lastAction = '';
      p.winAmount = 0;
      p.winningHand = null;
      p.showdownHand = null;
      p.handHud = {
        vpip: false,
        pfr: false,
        threeBetOpportunity: false,
        threeBet: false,
        foldToThreeBetOpportunity: false,
        foldToThreeBet: false,
        fourBetOpportunity: false,
        fourBet: false,
        stealOpportunity: false,
        stealAttempt: false,
        foldToStealOpportunity: false,
        foldToSteal: false,
        postflopBets: 0,
        postflopCalls: 0
      };
    }

    this.deck = Poker.shuffle(Poker.makeDeck());

    // Two cards each, one at a time, starting left of the button.
    const order = [];
    let idx = this.nextActiveIndex(this.buttonIndex);
    for (let i = 0; i < active.length; i++) {
      order.push(this.players[idx]);
      idx = this.nextActiveIndex(idx);
    }
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < order.length; i++) order[i].hole.push(this.deck.pop());
    }
    for (let i = 0; i < active.length; i++) active[i].stats.handsPlayed++;

    const inHand = active;
    if (inHand.length === 2) {
      this.sbIndex = this.buttonIndex;
      this.bbIndex = this.nextActiveIndex(this.sbIndex);
    } else {
      this.sbIndex = this.nextActiveIndex(this.buttonIndex);
      this.bbIndex = this.nextActiveIndex(this.sbIndex);
    }

    const sbPaid = this.postBlind(this.players[this.sbIndex], this.getSmallBlind());
    const bbPaid = this.postBlind(this.players[this.bbIndex], this.getBigBlind());
    this.currentBet = this.getBigBlind();
    this.minRaise = this.getBigBlind();
    this.handActions.push({ hand: this.handNumber + 1, street: 'preflop', type: 'blind', playerId: this.sbIndex, player: this.players[this.sbIndex].name, amount: sbPaid, pot: this.pot });
    this.handActions.push({ hand: this.handNumber + 1, street: 'preflop', type: 'blind', playerId: this.bbIndex, player: this.players[this.bbIndex].name, amount: bbPaid, pot: this.pot });

    this.addLog('Hand ' + (this.handNumber + 1) + ' — blinds ' + this.getSmallBlind() + '/' + this.getBigBlind() + '.');

    const next = this.nextPlayerNeedingAction(this.bbIndex);
    if (next === -1) this.advancePhase();
    else this.actingIndex = next;
  };

  HoldemGame.prototype.nextHand = function () {
    if (!this.handOver || this.tournamentOver || this.awaitingRebuy) return;
    this.handNumber++;
    this.buttonRotatedForHand = false;
    this.handOver = false;
    this.phase = 'preflop';
    this.startHand();
  };

  HoldemGame.prototype.getLegalActions = function (playerId) {
    const p = playerId == null ? this.getCurrentPlayer() : this.players[playerId];
    if (!p || this.actingIndex !== p.id || this.handOver) return null;
    if (['preflop', 'flop', 'turn', 'river'].indexOf(this.phase) === -1) return null;

    const toCall = Math.min(Math.max(0, this.currentBet - p.betThisRound), p.chips);
    const maxTo = p.betThisRound + p.chips;
    const fullMinTo = this.currentBet === 0
      ? this.getBigBlind()
      : this.currentBet + this.minRaise;
    const minRaiseTo = Math.min(fullMinTo, maxTo);
    const canRaise = maxTo > this.currentBet && p.chips > 0;

    return {
      toCall: toCall,
      canCheck: toCall === 0,
      canRaise: canRaise,
      minRaiseTo: minRaiseTo,
      maxRaiseTo: maxTo,
      isAllInCall: toCall >= p.chips
    };
  };

  HoldemGame.prototype.playerAction = function (playerId, action, amount) {
    if (this.handOver || this.tournamentOver) return false;
    const p = this.getCurrentPlayer();
    if (!p || p.id !== playerId) return false;

    const toCall = Math.min(Math.max(0, this.currentBet - p.betThisRound), p.chips);
    let recordAmount = 0;
    let recordPaid = 0;
    const wasPreflop = this.phase === 'preflop';
    const raisesBefore = this.preflopRaiseCount;
    const facingOpen = wasPreflop && raisesBefore === 1;
    const facingThreeBet = wasPreflop && raisesBefore === 2;
    const facingSteal = wasPreflop && this.stealRaised && p.id !== this.stealRaiserId &&
      (p.id === this.sbIndex || p.id === this.bbIndex);

    if (wasPreflop && p.handHud) {
      if (facingOpen) p.handHud.threeBetOpportunity = true;
      if (facingThreeBet) {
        p.handHud.foldToThreeBetOpportunity = true;
        p.handHud.fourBetOpportunity = true;
      }
      if (facingSteal) p.handHud.foldToStealOpportunity = true;
      if (this.preflopRaiseCount === 0 && this.preflopVoluntaryCalls === 0 && this.isStealPosition(p.id)) {
        p.handHud.stealOpportunity = true;
      }
    }

    if (action === 'fold') {
      p.folded = true;
      p.lastAction = 'Fold';
      p.hasActed = true;
      if (wasPreflop && facingThreeBet && p.handHud) p.handHud.foldToThreeBet = true;
      if (wasPreflop && facingSteal && p.handHud) p.handHud.foldToSteal = true;
    } else if (action === 'check') {
      if (toCall > 0) return false;
      p.lastAction = 'Check';
      p.hasActed = true;
    } else if (action === 'call') {
      if (toCall <= 0) {
        p.lastAction = 'Check';
        p.hasActed = true;
      } else {
        const paid = this.pay(p, toCall);
        recordAmount = paid;
        recordPaid = paid;
        p.lastAction = p.allIn ? 'All-in ' + paid : 'Call ' + paid;
        p.hasActed = true;
        if (wasPreflop && p.handHud) {
          p.handHud.vpip = true;
          this.preflopVoluntaryCalls++;
        } else if (p.handHud) {
          p.handHud.postflopCalls++;
        }
        this.addLog(p.name + ' ' + verb(p, 'call') + ' ' + paid + '.');
      }
    } else if (action === 'raise' || action === 'bet') {
      const raiseTo = Math.round(Number(amount));
      if (!isFinite(raiseTo)) return false;
      const maxTo = p.betThisRound + p.chips;
      if (raiseTo > maxTo) return false;
      if (raiseTo <= this.currentBet) return false;

      const prevBet = this.currentBet;
      const fullMinTo = prevBet === 0 ? this.getBigBlind() : prevBet + this.minRaise;
      const isAllIn = raiseTo === maxTo;
      if (raiseTo < fullMinTo && !isAllIn) return false;

      const paid = this.pay(p, raiseTo - p.betThisRound);
      recordAmount = p.betThisRound;
      recordPaid = paid;
      this.currentBet = p.betThisRound;
      const raiseSize = this.currentBet - prevBet;
      if (raiseSize >= this.minRaise) this.minRaise = raiseSize;
      p.hasActed = true;
      p.lastAction = p.allIn
        ? 'All-in ' + this.currentBet
        : (prevBet === 0 ? 'Bet ' + this.currentBet : 'Raise to ' + this.currentBet);

      if (wasPreflop && p.handHud) {
        p.handHud.vpip = true;
        p.handHud.pfr = true;
        if (raisesBefore === 1) p.handHud.threeBet = true;
        if (raisesBefore === 2) p.handHud.fourBet = true;
        if (this.preflopRaiseCount === 0 && p.handHud.stealOpportunity) {
          p.handHud.stealAttempt = true;
          this.stealRaised = true;
          this.stealRaiserId = p.id;
        }
        this.preflopRaiseCount++;
      } else if (p.handHud) {
        p.handHud.postflopBets++;
      }

      // A full raise re-opens the action for everyone else.
      for (let i = 0; i < this.players.length; i++) {
        const q = this.players[i];
        if (q.id !== p.id && !q.folded && !q.allIn) q.hasActed = false;
      }
      this.addLog(p.name + ' ' + verb(p, prevBet === 0 ? 'bet' : 'raise') + (prevBet === 0 ? ' ' : ' to ') + this.currentBet + (p.allIn ? ' (all-in)' : '') + '.');
      void paid;
    } else {
      return false;
    }

    if (action === 'fold') this.addLog(p.name + ' ' + verb(p, 'fold') + '.');
    if (action === 'check') this.addLog(p.name + ' ' + verb(p, 'check') + '.');

    this.handActions.push({
      hand: this.handNumber + 1,
      street: this.phase,
      type: action,
      playerId: p.id,
      player: p.name,
      amount: recordAmount,
      paid: recordPaid,
      toCall: toCall,
      pot: this.pot,
      currentBet: this.currentBet,
      allIn: p.allIn
    });

    this.afterAction();
    return true;
  };

  HoldemGame.prototype.afterAction = function () {
    const remaining = this.getPlayersInHand();
    if (remaining.length === 1) {
      this.endHandByFold(remaining[0]);
      return;
    }

    const next = this.nextPlayerNeedingAction(this.actingIndex);
    if (next === -1) {
      this.advancePhase();
    } else {
      this.actingIndex = next;
    }
  };

  HoldemGame.prototype.dealCommunity = function (n) {
    for (let i = 0; i < n; i++) this.community.push(this.deck.pop());
  };

  HoldemGame.prototype.advancePhase = function () {
    if (this.handOver) return;

    if (this.phase === 'river') {
      this.showdown();
      return;
    }

    this.actingIndex = -1;
    if (this.phase === 'preflop') {
      this.phase = 'flop';
      this.dealCommunity(3);
      this.addLog('Flop: ' + this.community.map(Poker.cardLabel).join(' '));
      this.handActions.push({ hand: this.handNumber + 1, street: 'flop', type: 'street', cards: this.community.slice() });
    } else if (this.phase === 'flop') {
      this.phase = 'turn';
      this.dealCommunity(1);
      this.addLog('Turn: ' + this.community.map(Poker.cardLabel).join(' '));
      this.handActions.push({ hand: this.handNumber + 1, street: 'turn', type: 'street', cards: this.community.slice() });
    } else if (this.phase === 'turn') {
      this.phase = 'river';
      this.dealCommunity(1);
      this.addLog('River: ' + this.community.map(Poker.cardLabel).join(' '));
      this.handActions.push({ hand: this.handNumber + 1, street: 'river', type: 'street', cards: this.community.slice() });
    } else {
      return;
    }

    this.currentBet = 0;
    this.minRaise = this.getBigBlind();
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.betThisRound = 0;
      p.hasActed = false;
    }

    // If everyone is all-in (or only one player can still act), run it out.
    const actable = this.getActablePlayers();
    if (actable.length <= 1) {
      this.runoutAndShowdown();
      return;
    }

    const next = this.nextPlayerNeedingAction(this.buttonIndex);
    if (next === -1) {
      this.advancePhase();
    } else {
      this.actingIndex = next;
    }
  };

  HoldemGame.prototype.runoutAndShowdown = function () {
    while (this.community.length < 5) this.community.push(this.deck.pop());
    this.addLog('Board runs out: ' + this.community.map(Poker.cardLabel).join(' '));
    this.showdown();
  };

  HoldemGame.prototype.returnUncalledBet = function () {
    const sorted = this.players.slice().sort(function (a, b) { return b.totalBet - a.totalBet; });
    if (sorted.length < 2) return;
    const max = sorted[0].totalBet;
    const second = sorted[1].totalBet;
    if (max > second) {
      const p = sorted[0];
      const excess = max - second;
      p.totalBet -= excess;
      p.chips += excess;
      this.pot -= excess;
      this.addLog('Uncalled ' + excess + ' returned to ' + p.name + '.');
    }
  };

  HoldemGame.prototype.buildSidePots = function () {
    const levels = [];
    const seen = {};
    for (let i = 0; i < this.players.length; i++) {
      const amt = this.players[i].totalBet;
      if (amt > 0 && !seen[amt]) {
        seen[amt] = true;
        levels.push(amt);
      }
    }
    levels.sort(function (a, b) { return a - b; });

    const pots = [];
    let prev = 0;
    for (let i = 0; i < levels.length; i++) {
      const lvl = levels[i];
      let amount = 0;
      for (let j = 0; j < this.players.length; j++) {
        const c = this.players[j].totalBet;
        amount += Math.max(0, Math.min(c, lvl) - prev);
      }
      if (amount > 0) {
        const eligible = this.players.filter(function (p) {
          return !p.folded && !p.eliminated && p.totalBet >= lvl;
        });
        pots.push({ amount: amount, eligible: eligible, level: lvl });
      }
      prev = lvl;
    }
    return pots;
  };

  HoldemGame.prototype.seatOrderFromButton = function (p) {
    const n = this.players.length;
    return (p.id - this.buttonIndex + n) % n;
  };

  HoldemGame.prototype.showdown = function () {
    if (this.handOver) return;
    this.commitHud();
    while (this.community.length < 5) this.community.push(this.deck.pop());

    this.phase = 'showdown';
    this.handOver = true;
    this.showdownReveal = true;
    this.actingIndex = -1;
    this.returnUncalledBet();

    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (!p.folded && !p.eliminated && p.hole.length === 2) p.stats.showdowns++;
    }

    const pots = this.buildSidePots();
    this.winners = [];

    for (let i = 0; i < pots.length; i++) {
      const pot = pots[i];
      let eligible = pot.eligible.filter(function (p) { return !p.folded && !p.eliminated; });
      if (eligible.length === 0) {
        // Extremely rare safety net: award it to anyone still in the tournament
        // rather than losing chips.
        eligible = this.players.filter(function (p) { return !p.eliminated; });
      }
      if (eligible.length === 0) continue;

      let bestScore = -1;
      let winners = [];
      for (let j = 0; j < eligible.length; j++) {
        const p = eligible[j];
        const hand = Poker.bestHand(p.hole.concat(this.community));
        p.showdownHand = hand;
        if (hand.score > bestScore) {
          bestScore = hand.score;
          winners = [p];
        } else if (hand.score === bestScore) {
          winners.push(p);
        }
      }

      const share = Math.floor(pot.amount / winners.length);
      let remainder = pot.amount - share * winners.length;
      winners.sort((a, b) => this.seatOrderFromButton(a) - this.seatOrderFromButton(b));

      for (let j = 0; j < winners.length; j++) {
        const w = winners[j];
        const amount = share + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder--;
        w.chips += amount;
        w.winAmount += amount;
        w.stats.potsWon++;
        w.stats.chipsWon += amount;
        w.stats.biggestPot = Math.max(w.stats.biggestPot, amount);
        if (this.winners.indexOf(w) === -1) this.winners.push(w);
      }
    }

    this.pot = 0;
    for (let i = 0; i < this.winners.length; i++) this.winners[i].stats.handsWon++;
    if (this.winners.length) {
      const revealed = this.players.filter(function (p) {
        return !p.folded && !p.eliminated && p.showdownHand;
      });

      let text;
      if (this.winners.length === 1) {
        const w = this.winners[0];
        text = 'Showdown: ' + (w.isHuman ? 'You win ' : w.name + ' wins ') + w.winAmount +
          (w.showdownHand ? ' with ' + Poker.handLabel(w.showdownHand) : '') + '.';
      } else {
        text = 'Showdown: ' + this.winners.map(function (p) {
          return p.name + ' +' + p.winAmount +
            (p.showdownHand ? ' (' + Poker.handLabel(p.showdownHand) + ')' : '');
        }).join(', ') + '.';
      }

      const losers = revealed.filter(function (p) {
        return this.winners.indexOf(p) === -1;
      }, this);
      if (losers.length) {
        text += ' ' + losers.map(function (p) {
          return p.name + ': ' + Poker.handLabel(p.showdownHand);
        }).join('; ') + '.';
      }

      this.addLog(text);
    } else {
      this.addLog('Showdown complete.');
    }
    this.handActions.push({
      hand: this.handNumber + 1,
      street: 'showdown',
      type: 'showdown',
      winners: this.winners.map(function (p) { return { playerId: p.id, player: p.name, amount: p.winAmount, hand: p.showdownHand ? Poker.handLabel(p.showdownHand) : null }; })
    });
  };

  HoldemGame.prototype.endHandByFold = function (winner) {
    this.commitHud();
    this.phase = 'showdown';
    this.handOver = true;
    this.actingIndex = -1;
    this.showdownReveal = false;
    winner.chips += this.pot;
    winner.winAmount += this.pot;
    winner.stats.handsWon++;
    winner.stats.potsWon++;
    winner.stats.chipsWon += this.pot;
    winner.stats.biggestPot = Math.max(winner.stats.biggestPot, this.pot);
    this.winners = [winner];
    this.addLog(winner.name + ' ' + verb(winner, 'win') + ' ' + this.pot + ' — everyone folded.');
    this.handActions.push({ hand: this.handNumber + 1, street: 'showdown', type: 'foldwin', winners: [{ playerId: winner.id, player: winner.name, amount: this.pot }] });
    this.pot = 0;
  };

  HoldemGame.prototype.confirmRebuy = function () {
    if (!this.awaitingRebuy || this.pendingRebuyId == null) return false;
    const p = this.players[this.pendingRebuyId];
    if (!p || p.rebuys <= 0) return false;
    p.chips = this.config.startingStack;
    p.rebuys--;
    p.buyIns++;
    p.eliminated = false;
    this.addLog(p.name + ' ' + verb(p, 'rebuy') + ' for ' + this.config.startingStack + '. ' + p.rebuys + ' rebuy(s) left.');
    this.awaitingRebuy = false;
    this.pendingRebuyId = null;
    this.startHand();
    return true;
  };

  HoldemGame.prototype.declineRebuy = function () {
    if (!this.awaitingRebuy) return;
    const p = this.players[this.pendingRebuyId];
    if (p) {
      p.eliminated = true;
      p.eliminatedHand = this.handNumber;
      this.addLog(p.name + ' ' + verb(p, 'decline') + ' to rebuy.');
    }
    this.awaitingRebuy = false;
    this.pendingRebuyId = null;
    this.tournamentOver = true;
    this.humanEliminated = true;
    this.phase = 'gameover';
    this.handOver = true;
  };

  HoldemGame.prototype.isHumanTurn = function () {
    const p = this.getCurrentPlayer();
    return !!p && p.isHuman && !this.handOver &&
      ['preflop', 'flop', 'turn', 'river'].indexOf(this.phase) !== -1;
  };

  HoldemGame.prototype.getStandings = function () {
    return this.players.slice().sort(function (a, b) {
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      if (b.chips !== a.chips) return b.chips - a.chips;
      return (b.eliminatedHand || 0) - (a.eliminatedHand || 0);
    });
  };

  HoldemGame.prototype.getHumanPlace = function () {
    const stillIn = this.players.filter(function (p) { return !p.eliminated; }).length;
    return stillIn + 1;
  };

  HoldemGame.prototype.getStackTotal = function () {
    return this.players.reduce(function (sum, p) { return sum + p.chips; }, 0) + this.pot;
  };

  return HoldemGame;
});
