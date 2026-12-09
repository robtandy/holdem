/*
 * bots.js — equity-based opponents with distinct personalities.
 * These are not LLMs: they simulate random opponent hands and use pot odds,
 * aggression, and a little randomness. That is much stronger at poker than
 * a small language model, and it runs instantly on a phone.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./poker.js'));
  else root.BotBrain = factory(root.Poker);
})(typeof self !== 'undefined' ? self : this, function (Poker) {
  'use strict';

  const STYLES = {
    station: {
      foldEdge: -0.06,
      callEdge: 0.01,
      raiseEdge: 0.28,
      aggression: 0.10,
      bluff: 0.01,
      betFrac: 0.45,
      label: 'Calling station'
    },
    rock: {
      foldEdge: 0.08,
      callEdge: 0.14,
      raiseEdge: 0.26,
      aggression: 0.20,
      bluff: 0.01,
      betFrac: 0.55,
      label: 'Rock / Nit'
    },
    supernit: {
      foldEdge: 0.14,
      callEdge: 0.19,
      raiseEdge: 0.34,
      aggression: 0.08,
      bluff: 0.005,
      betFrac: 0.60,
      label: 'Super Nit'
    },
    tagfish: {
      foldEdge: 0.05,
      callEdge: 0.12,
      raiseEdge: 0.22,
      aggression: 0.35,
      bluff: 0.04,
      betFrac: 0.50,
      label: 'TAGfish'
    },
    tag: {
      foldEdge: 0.055,
      callEdge: 0.10,
      raiseEdge: 0.18,
      aggression: 0.72,
      bluff: 0.05,
      betFrac: 0.65,
      label: 'TAG'
    },
    slag: {
      foldEdge: 0.02,
      callEdge: 0.065,
      raiseEdge: 0.15,
      aggression: 0.80,
      bluff: 0.10,
      betFrac: 0.70,
      label: 'SLAG'
    },
    lag: {
      foldEdge: -0.01,
      callEdge: 0.045,
      raiseEdge: 0.12,
      aggression: 0.90,
      bluff: 0.20,
      betFrac: 0.80,
      label: 'LAG'
    },
    balanced: {
      foldEdge: 0.03,
      callEdge: 0.08,
      raiseEdge: 0.17,
      aggression: 0.50,
      bluff: 0.07,
      betFrac: 0.60,
      label: 'Balanced'
    }
  };

  // Keep old style names working for any saved/test profiles.
  STYLES.tight = STYLES.rock;
  STYLES.loose = STYLES.station;
  STYLES.aggressive = STYLES.lag;

  const ARCHETYPE_KEYS = ['station', 'rock', 'supernit', 'tagfish', 'tag', 'slag', 'lag', 'balanced'];

  function jitter(base, amount, min, max) {
    return Math.max(min, Math.min(max, base + (Math.random() * 2 - 1) * amount));
  }

  function randomStyle() {
    return ARCHETYPE_KEYS[Math.floor(Math.random() * ARCHETYPE_KEYS.length)];
  }

  function randomArchetypes(count) {
    const pool = ARCHETYPE_KEYS.slice();
    const out = [];
    while (out.length < count && pool.length) {
      const index = Math.floor(Math.random() * pool.length);
      const key = pool[index];
      out.push(key);
      if (out.filter(function (k) { return k === key; }).length >= 2) {
        pool.splice(index, 1);
      }
    }
    while (out.length < count) out.push(randomStyle());
    return out;
  }

  function randomProfile(baseStyle) {
    const key = baseStyle && STYLES[baseStyle] ? baseStyle : randomStyle();
    const base = STYLES[key];
    const callEdge = jitter(base.callEdge, 0.035, -0.01, 0.20);
    const raiseEdge = Math.max(callEdge + 0.025, jitter(base.raiseEdge, 0.06, 0.05, 0.36));
    return {
      base: key,
      label: base.label,
      foldEdge: jitter(base.foldEdge, 0.03, -0.06, 0.14),
      callEdge: callEdge,
      raiseEdge: raiseEdge,
      aggression: jitter(base.aggression, 0.18, 0.08, 0.95),
      bluff: jitter(base.bluff, 0.06, 0.005, 0.32),
      betFrac: jitter(base.betFrac, 0.12, 0.35, 1.0)
    };
  }

  function clampRaise(game, legal, target) {
    let t = Math.round(target);
    const step = 5;
    t = Math.round(t / step) * step;
    if (t < legal.minRaiseTo) t = legal.minRaiseTo;
    if (t > legal.maxRaiseTo) t = legal.maxRaiseTo;
    return t;
  }

  function raiseTarget(game, style, legal) {
    const bb = game.getBigBlind();
    const pot = Math.max(1, game.pot);
    let target;

    if (game.community.length === 0) {
      const current = game.currentBet;
      if (current <= 0) target = bb * 3;
      else if (current <= bb) target = current * 3;
      else target = current + Math.max(bb, Math.round(current * 0.75));
      target = Math.round(target / bb) * bb;
    } else {
      const current = game.currentBet;
      target = current + Math.max(legal.minRaiseTo - current, pot * style.betFrac);
      if (current === 0) target = pot * style.betFrac;
    }

    return clampRaise(game, legal, target);
  }

  function decide(game, p, opts) {
    opts = opts || {};
    const legal = game.getLegalActions(p.id);
    if (!legal) return { action: 'check' };

    const activeOpponents = game.players.filter(function (q) {
      return q.id !== p.id && !q.folded && !q.eliminated;
    }).length;

    const iterations = opts.iterations ||
      (game.community.length === 0 ? 150 : 210);

    const equity = Poker.estimateEquity(p.hole, game.community, activeOpponents, iterations);
    const baseline = 1 / (activeOpponents + 1);
    const edge = equity - baseline;
    const style = p.profile || STYLES[p.style] || STYLES.balanced;
    const isButton = p.id === game.buttonIndex;
    const positionBonus = isButton ? 0.02 : 0;

    const toCall = legal.toCall;
    const potOdds = toCall > 0 ? toCall / (game.pot + toCall) : 0;
    const random = Math.random();

    // Fold when the price is clearly too high and the hand is not strong.
    if (toCall > 0) {
      const priceTooHigh = equity + 0.02 < potOdds;
      const handTooWeak = edge < style.foldEdge + positionBonus &&
        equity < potOdds + 0.16;
      if (priceTooHigh && handTooWeak) return { action: 'fold' };
      if (equity < baseline - 0.08 && potOdds > 0.18) return { action: 'fold' };
    }

    const wantsRaise =
      edge > style.raiseEdge + positionBonus ||
      equity > 0.7 ||
      (toCall === 0 && equity > 0.52 && random < style.aggression * 0.25);

    const bluffing = legal.canRaise &&
      (toCall === 0 ? random < style.bluff : random < style.bluff * 0.3);

    if (legal.canRaise && (wantsRaise || bluffing)) {
      const raiseChance = wantsRaise
        ? Math.min(0.95, style.aggression + (edge > 0.3 ? 0.18 : 0))
        : 1;
      if (Math.random() < raiseChance) {
        let target = raiseTarget(game, style, legal);

        // Short-stack poker: shove instead of making a small raise.
        const bb = game.getBigBlind();
        const shortStacked = p.chips <= bb * 10;
        if ((shortStacked && (equity > 0.5 || edge > 0.08)) ||
            target >= legal.maxRaiseTo * 0.82) {
          target = legal.maxRaiseTo;
        }

        return { action: 'raise', amount: target };
      }
    }

    if (toCall > 0) {
      if (legal.isAllInCall) {
        if (equity < potOdds - 0.05 && edge < style.callEdge) return { action: 'fold' };
      }
      return { action: 'call' };
    }

    return { action: 'check' };
  }

  return {
    STYLES: STYLES,
    randomStyle: randomStyle,
    randomArchetypes: randomArchetypes,
    randomProfile: randomProfile,
    decide: decide,
    clampRaise: clampRaise
  };
});
