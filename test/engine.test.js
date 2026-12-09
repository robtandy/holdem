/* Run with: node test/engine.test.js */
'use strict';

const assert = require('assert');
const Poker = require('../poker.js');
const HoldemGame = require('../game.js');
const BotBrain = require('../bots.js');

function c(s) {
  const rank = '23456789TJQKA'.indexOf(s[0]) + 2;
  const suit = 'shdc'.indexOf(s[1]);
  return { r: rank, s: suit };
}
function h(str) { return str.split(' ').map(c); }

function testEvaluator() {
  const cases = [
    ['As Ks Qs Js Ts', 8],
    ['9h 8h 7h 6h 5h', 8],
    ['Ah Ad Ac As Kd', 7],
    ['Kh Kd Kc 2s 2d', 6],
    ['Ah Jh 8h 5h 2h', 5],
    ['9s 8d 7c 6h 5s', 4],
    ['5s 4d 3c 2h As', 4],
    ['Qh Qd Qc 9s 2d', 3],
    ['Jh Jd 4c 4s 9d', 2],
    ['Th Td 9c 5s 2d', 1],
    ['Ah Kd 9c 5s 2d', 0]
  ];
  for (const [cards, cat] of cases) {
    const result = Poker.evaluate5(h(cards));
    assert.strictEqual(result.cat, cat, cards + ' expected category ' + cat);
  }

  // Kicker: A-K beats A-Q on an ace-high board.
  const board = h('As 7d 4c 2h 9s');
  const ak = Poker.bestHand(h('Ah Kd').concat(board));
  const aq = Poker.bestHand(h('Ad Qd').concat(board));
  assert(ak.score > aq.score, 'AK should beat AQ with the same pair');

  // Seven-card best hand.
  const seven = Poker.bestHand(h('As Ks Qs Js Ts 2d 3c'));
  assert.strictEqual(seven.cat, 8);

  // Display ranks use "10" rather than "T" for readability.
  assert.strictEqual(Poker.cardLabel({ r: 10, s: 0 }), '10♠');

  // Descriptive labels for the showdown log.
  assert.strictEqual(Poker.evaluate5(h('As Ah 7d 4c 2h')).label, 'Pair of Aces');
  assert.strictEqual(Poker.evaluate5(h('Ah Ad Ac Kd Kh')).label, 'Aces full of Kings');
  assert.strictEqual(Poker.evaluate5(h('5s 4d 3c 2h As')).label, 'Straight, Five high');

  // Random archetype draw should produce at least 3 distinct styles for 5 bots.
  for (let i = 0; i < 20; i++) {
    const drawn = BotBrain.randomArchetypes(5);
    assert.strictEqual(drawn.length, 5);
    assert(new Set(drawn).size >= 3);
  }

  // Random bot profiles stay inside safe ranges.
  for (let i = 0; i < 40; i++) {
    const profile = BotBrain.randomProfile();
    assert(profile.aggression >= 0.08 && profile.aggression <= 0.95);
    assert(profile.bluff >= 0.005 && profile.bluff <= 0.32);
    assert(profile.raiseEdge > profile.callEdge);
    assert(profile.betFrac >= 0.35 && profile.betFrac <= 1);
  }

  // Equity sanity.
  const aa = Poker.estimateEquity(h('As Ah'), [], 1, 1200);
  const junk = Poker.estimateEquity(h('7d 2c'), [], 1, 1200);
  assert(aa > 0.78, 'AA should be a big heads-up favorite, got ' + aa);
  assert(junk < 0.45, '72o should be an underdog heads-up, got ' + junk);
}

function makeScenario(contribs, folded, hands, board) {
  const g = new HoldemGame({
    players: [
      { name: 'A', isHuman: true },
      { name: 'B' },
      { name: 'C' },
      { name: 'D' }
    ]
  });
  g.players.forEach((p, i) => {
    const amount = contribs[i] || 0;
    p.chips = 1000 - amount;
    p.totalBet = amount;
    p.folded = folded[i] == null ? true : folded[i];
    p.eliminated = false;
    p.hole = hands[i] || h('2c 7d');
  });
  g.community = h(board || '2s 3d 4c 8h 9s');
  g.pot = contribs.reduce((a, b) => a + b, 0);
  return g;
}

function testSidePots() {
  // A bets 100, B and C are all-in for 50. A's extra 50 is uncalled.
  let g = makeScenario([100, 50, 50, 0], [false, false, false, true], [
    h('As Ah'), h('Ks Kh'), h('Qs Qh'), h('2c 7d')
  ]);
  g.returnUncalledBet();
  assert.deepStrictEqual(g.players.map(p => p.totalBet), [50, 50, 50, 0]);
  assert.strictEqual(g.pot, 150);

  // B has trip deuces and wins the main pot; A wins the side pot with aces.
  g = makeScenario([100, 50, 100], [false, false, false], [
    h('As Ah'), h('2h 2d'), h('Ks Kh')
  ], '2s 3d 4c 8h 9s');
  g.showdown();
  assert.strictEqual(g.pot, 0);
  assert.strictEqual(g.players[0].chips, 1000, 'A should win the 100 side pot');
  assert.strictEqual(g.players[1].chips, 1100, 'B should win the 150 main pot');
  assert.strictEqual(g.players[2].chips, 900, 'C should win nothing');
  const showdownLog = g.log.map((entry) => entry.text).join(' ');
  assert(showdownLog.includes('Three Twos'), 'showdown log should include the winning hand');
  assert(showdownLog.includes('Pair of Aces'), 'showdown log should include losing hands');
  assert.strictEqual(g.players[0].stats.potsWon, 1);
  assert.strictEqual(g.players[1].stats.potsWon, 1);
  assert.strictEqual(g.players[0].stats.showdowns, 1);
  assert.strictEqual(g.getStandings().length, g.players.length);
}

function testEngineSimulation() {
  for (let run = 0; run < 3; run++) {
    const g = new HoldemGame({
      startingStack: 1500,
      blindIncreaseEvery: 8,
      maxRebuysHuman: 2,
      maxRebuysBot: 1,
      players: [
        { name: 'You', isHuman: true, style: 'balanced' },
        { name: 'Tina', isHuman: false, style: 'tight', profile: BotBrain.randomProfile() },
        { name: 'Larry', isHuman: false, style: 'loose', profile: BotBrain.randomProfile() },
        { name: 'Alex', isHuman: false, style: 'aggressive', profile: BotBrain.randomProfile() },
        { name: 'Mia', isHuman: false, style: 'balanced', profile: BotBrain.randomProfile() },
        { name: 'Sam', isHuman: false, style: 'tight', profile: BotBrain.randomProfile() }
      ]
    });
    g.start();

    let hands = 0;
    let actions = 0;
    while (!g.tournamentOver && hands < 250 && actions < 50000) {
      if (g.awaitingRebuy) {
        g.confirmRebuy();
        hands++;
        continue;
      }
      if (g.handOver) {
        if (g.handNumber + 1 >= 250) break;
        g.nextHand();
        hands++;
        continue;
      }
      const p = g.getCurrentPlayer();
      assert(p, 'there should be a current player in phase ' + g.phase);
      if (p.isHuman) {
        const legal = g.getLegalActions(p.id);
        if (legal.canCheck) g.playerAction(p.id, 'check');
        else if (legal.toCall < p.chips * 0.12) g.playerAction(p.id, 'call');
        else g.playerAction(p.id, 'fold');
      } else {
        const action = BotBrain.decide(g, p, { iterations: 50 });
        const ok = g.playerAction(p.id, action.action, action.amount);
        assert(ok, 'bot action should be legal: ' + JSON.stringify(action));
      }
      actions++;
      for (const q of g.players) {
        assert(q.chips >= 0 && Number.isFinite(q.chips), 'chips must be non-negative');
      }
    }

    assert(g.tournamentOver || hands >= 250, 'simulation should finish or hit the cap');
    const total = g.getStackTotal();
    assert(total % 1500 === 0, 'chip total should stay a multiple of the starting stack, got ' + total);
    assert(total >= 9000, 'chip total should include the six starting stacks');
  }
}

testEvaluator();
testSidePots();
testEngineSimulation();
console.log('All engine tests passed.');
