/*
 * poker.js — cards, 7-card hand evaluation, and Monte Carlo equity.
 * Classic browser script + CommonJS for Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Poker = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const SUITS = ['♠', '♥', '♦', '♣'];
  const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];

  const HAND_NAMES = [
    'High card',
    'One pair',
    'Two pair',
    'Three of a kind',
    'Straight',
    'Flush',
    'Full house',
    'Four of a kind',
    'Straight flush'
  ];

  function makeDeck() {
    const deck = [];
    for (let r = 2; r <= 14; r++) {
      for (let s = 0; s < 4; s++) deck.push({ r: r, s: s });
    }
    return deck;
  }

  function shuffle(deck) {
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  function cardLabel(card) {
    return RANKS[card.r - 2] + SUITS[card.s];
  }

  function cardName(card) {
    return RANKS[card.r - 2] + ' of ' + SUIT_NAMES[card.s];
  }

  function isRed(card) {
    return card.s === 1 || card.s === 2;
  }

  function cardKey(card) {
    return card.r + ':' + card.s;
  }

  function handName(cat) {
    return HAND_NAMES[cat] || 'High card';
  }

  const RANK_WORD = {
    14: 'Ace', 13: 'King', 12: 'Queen', 11: 'Jack', 10: 'Ten',
    9: 'Nine', 8: 'Eight', 7: 'Seven', 6: 'Six', 5: 'Five',
    4: 'Four', 3: 'Three', 2: 'Two'
  };
  const RANK_PLURAL = {
    14: 'Aces', 13: 'Kings', 12: 'Queens', 11: 'Jacks', 10: 'Tens',
    9: 'Nines', 8: 'Eights', 7: 'Sevens', 6: 'Sixes', 5: 'Fives',
    4: 'Fours', 3: 'Threes', 2: 'Twos'
  };

  function handLabel(hand) {
    if (!hand || !hand.tie) return 'High card';
    const t = hand.tie;
    switch (hand.cat) {
      case 8:
        return t[0] === 14 ? 'Royal flush' : 'Straight flush, ' + RANK_WORD[t[0]] + ' high';
      case 7:
        return 'Four ' + RANK_PLURAL[t[0]];
      case 6:
        return RANK_PLURAL[t[0]] + ' full of ' + RANK_PLURAL[t[1]];
      case 5:
        return 'Flush, ' + RANK_WORD[t[0]] + ' high';
      case 4:
        return 'Straight, ' + RANK_WORD[t[0]] + ' high';
      case 3:
        return 'Three ' + RANK_PLURAL[t[0]];
      case 2:
        return 'Two pair, ' + RANK_PLURAL[t[0]] + ' and ' + RANK_PLURAL[t[1]];
      case 1:
        return 'Pair of ' + RANK_PLURAL[t[0]];
      default:
        return RANK_WORD[t[0]] + ' high';
    }
  }

  /**
   * Evaluate exactly five cards.
   * Score is category * 15^5 + tiebreakers, so higher is better.
   */
  function evaluate5(cards) {
    const ranks = cards.map(function (c) { return c.r; }).sort(function (a, b) { return b - a; });
    const flush = cards.every(function (c) { return c.s === cards[0].s; });

    const counts = new Map();
    for (let i = 0; i < ranks.length; i++) {
      const r = ranks[i];
      counts.set(r, (counts.get(r) || 0) + 1);
    }
    const groups = Array.from(counts.entries()).sort(function (a, b) {
      return b[1] - a[1] || b[0] - a[0];
    });

    const unique = Array.from(new Set(ranks));
    let straightHigh = 0;
    if (unique.length === 5) {
      if (unique[0] - unique[4] === 4) straightHigh = unique[0];
      else if (unique[0] === 14 && unique[1] === 5 && unique[2] === 4 && unique[3] === 3 && unique[4] === 2) {
        straightHigh = 5; // wheel: A-2-3-4-5
      }
    }

    let cat;
    let tie;
    if (flush && straightHigh) {
      cat = 8;
      tie = [straightHigh];
    } else if (groups[0][1] === 4) {
      cat = 7;
      tie = [groups[0][0], groups[1][0]];
    } else if (groups[0][1] === 3 && groups[1][1] === 2) {
      cat = 6;
      tie = [groups[0][0], groups[1][0]];
    } else if (flush) {
      cat = 5;
      tie = ranks;
    } else if (straightHigh) {
      cat = 4;
      tie = [straightHigh];
    } else if (groups[0][1] === 3) {
      cat = 3;
      tie = [groups[0][0]].concat(
        groups.slice(1).map(function (g) { return g[0]; }).sort(function (a, b) { return b - a; })
      );
    } else if (groups[0][1] === 2 && groups[1][1] === 2) {
      const pairs = [groups[0][0], groups[1][0]].sort(function (a, b) { return b - a; });
      const kicker = groups[2][0];
      cat = 2;
      tie = pairs.concat([kicker]);
    } else if (groups[0][1] === 2) {
      cat = 1;
      tie = [groups[0][0]].concat(
        groups.slice(1).map(function (g) { return g[0]; }).sort(function (a, b) { return b - a; })
      );
    } else {
      cat = 0;
      tie = ranks;
    }

    const tie5 = tie.concat(new Array(5 - tie.length).fill(0));
    let score = cat;
    for (let i = 0; i < 5; i++) score = score * 15 + tie5[i];

    const result = { score: score, cat: cat, name: handName(cat), tie: tie5, cards: cards.slice() };
    result.label = handLabel(result);
    return result;
  }

  function combinations5(cards) {
    const out = [];
    const n = cards.length;
    for (let a = 0; a < n - 4; a++) {
      for (let b = a + 1; b < n - 3; b++) {
        for (let c = b + 1; c < n - 2; c++) {
          for (let d = c + 1; d < n - 1; d++) {
            for (let e = d + 1; e < n; e++) {
              out.push([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            }
          }
        }
      }
    }
    return out;
  }

  /**
   * Best five-card hand from 5, 6, or 7 cards.
   * Fewer than five cards returns a harmless partial result.
   */
  function bestHand(cards) {
    if (!cards || cards.length < 5) {
      return { score: 0, cat: 0, name: 'High card', label: 'High card', tie: [0, 0, 0, 0, 0], cards: (cards || []).slice(), partial: true };
    }
    if (cards.length === 5) return evaluate5(cards);

    let best = null;
    const combos = combinations5(cards);
    for (let i = 0; i < combos.length; i++) {
      const result = evaluate5(combos[i]);
      if (!best || result.score > best.score) best = result;
    }
    return best;
  }

  /**
   * Monte Carlo equity against `opponents` random hands.
   * Returns share of the pot (ties split), 0..1.
   */
  function estimateEquity(hole, board, opponents, iterations) {
    if (!hole || hole.length !== 2) return 0.5;
    board = board || [];
    opponents = Math.max(0, opponents | 0);
    iterations = iterations || 220;

    if (opponents === 0) return 1;

    const used = new Set();
    hole.concat(board).forEach(function (c) { used.add(cardKey(c)); });
    const remaining = makeDeck().filter(function (c) { return !used.has(cardKey(c)); });

    const boardNeed = 5 - board.length;
    const need = opponents * 2 + boardNeed;
    if (need > remaining.length) return 0.5;

    let equity = 0;
    for (let it = 0; it < iterations; it++) {
      const deck = remaining.slice();
      // Partial Fisher-Yates: only shuffle as many cards as we need.
      for (let i = 0; i < need; i++) {
        const j = i + Math.floor(Math.random() * (deck.length - i));
        const tmp = deck[i];
        deck[i] = deck[j];
        deck[j] = tmp;
      }

      let idx = 0;
      const boardFull = board.concat(deck.slice(idx, idx + boardNeed));
      idx += boardNeed;

      const hero = bestHand(hole.concat(boardFull));
      let bestOpp = -1;
      let tiedOpp = 0;

      for (let o = 0; o < opponents; o++) {
        const oppHole = [deck[idx++], deck[idx++]];
        const opp = bestHand(oppHole.concat(boardFull));
        if (opp.score > bestOpp) {
          bestOpp = opp.score;
          tiedOpp = 1;
        } else if (opp.score === bestOpp) {
          tiedOpp++;
        }
      }

      if (hero.score > bestOpp) equity += 1;
      else if (hero.score === bestOpp) equity += 1 / (tiedOpp + 1);
    }

    return equity / iterations;
  }

  function describeHole(hole) {
    if (!hole || hole.length !== 2) return '';
    return hole.map(cardLabel).join(' ');
  }

  return {
    RANKS: RANKS,
    SUITS: SUITS,
    makeDeck: makeDeck,
    shuffle: shuffle,
    cardLabel: cardLabel,
    cardName: cardName,
    isRed: isRed,
    cardKey: cardKey,
    evaluate5: evaluate5,
    bestHand: bestHand,
    handName: handName,
    handLabel: handLabel,
    estimateEquity: estimateEquity,
    describeHole: describeHole
  };
});
