import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_CONFIG,
  CALL_THRESHOLD,
  UNDERCUT_PENALTY,
  DECKOUT_UNDERCUT_PENALTY,
  PURE_EMPTY_BONUS,
  LOW_CALL_BONUS,
  COMEBACK_BONUS,
  computeDeckCount,
  computeDeckBreakdown,
  cardPointValue,
  encodeRoomCode,
  decodeRoomCode,
} from '../js/config.js';

import {
  buildDeck,
  handTotal,
  validateThrow,
  findAllMelds,
  createMatch,
  startRound,
  countAllCards,
  getUnlockedTrayCards,
  performDraw,
  performThrow,
  performCallTractor,
  submitSealedDecision,
  finalizeSealedDeckout,
  resolveShowdown,
  tickTrayLocks,
  trimTrayVisible,
  getPlayerById,
  getCurrentPlayer,
  canPlayerCallTractor,
} from '../js/rules.js';

const c = (id, suit, rank, deck = 0) => ({ id, deck, suit, rank });

function makeMatch(overrides = {}, seed = 42) {
  const cfg = {
    ...DEFAULT_CONFIG,
    playerCount: 4,
    handSize: 8,
    matchCap: 200,
    faceValueMode: 'ten',
    luckyReset: false,
    botPace: 'normal',
    opponentSeed: 101,
    ...overrides,
  };
  return createMatch(cfg, seed);
}

function collectAllCardIds(match) {
  const ids = [];
  for (const card of match.stock) ids.push(card.id);
  for (const card of match.trayHistory) ids.push(card.id);
  for (const p of match.players) {
    for (const card of p.hand) ids.push(card.id);
  }
  for (const batch of match.tray) {
    for (const card of batch.cards) ids.push(card.id);
  }
  return ids;
}

describe('computeDeckBreakdown & deck scaling', () => {
  it('matches exact 4p × 8c breakdown (2 decks, 104 cards, 71 stock)', () => {
    const b = computeDeckBreakdown(4, 8);
    assert.deepEqual(b, {
      decks: 2,
      totalCards: 104,
      dealt: 32,
      trayStart: 1,
      stock: 71,
    });
  });

  it('provides healthy stock runway for all 2..12 players × 8/9/10 hand sizes', () => {
    for (let p = 2; p <= 12; p++) {
      for (const h of [8, 9, 10]) {
        const b = computeDeckBreakdown(p, h);
        assert.equal(b.decks, computeDeckCount(p, h));
        assert.equal(b.totalCards, b.decks * 52);
        assert.equal(b.dealt, p * h);
        assert.equal(b.trayStart, 1);
        assert.equal(b.stock, b.totalCards - b.dealt - 1);
        // Formula reserves at least max(18, p * 6) stock cards
        const minExpected = Math.max(18, p * 6);
        assert.ok(
          b.stock >= minExpected,
          `Expected stock >= ${minExpected} for ${p}p × ${h}c, got ${b.stock}`
        );
      }
    }
  });

  it('clamps out-of-range inputs consistently between computeDeckCount and computeDeckBreakdown', () => {
    const b = computeDeckBreakdown(1, 2);
    assert.equal(b.decks, computeDeckCount(1, 2));
    assert.equal(b.dealt, b.totalCards - b.trayStart - b.stock, 'dealt/stock/totalCards should agree for clamped inputs');
  });
});

describe('cardPointValue', () => {
  it('scores Ace=1, 2-10 face value, and J/Q/K by mode', () => {
    assert.equal(cardPointValue(1, 'ten'), 1);
    assert.equal(cardPointValue(1, 'escalating'), 1);
    for (let r = 2; r <= 10; r++) {
      assert.equal(cardPointValue(r, 'ten'), r);
      assert.equal(cardPointValue(r, 'escalating'), r);
    }
    assert.equal(cardPointValue(11, 'ten'), 10);
    assert.equal(cardPointValue(12, 'ten'), 10);
    assert.equal(cardPointValue(13, 'ten'), 10);
    assert.equal(cardPointValue(11, 'escalating'), 11);
    assert.equal(cardPointValue(12, 'escalating'), 12);
    assert.equal(cardPointValue(13, 'escalating'), 13);
  });
});

describe('encodeRoomCode / decodeRoomCode', () => {
  it('round-trips many playerCount/handSize/cap/pace/flags/seed combos', () => {
    const playerCounts = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const handSizes = [8, 9, 10];
    const matchCaps = [100, 200, 300];
    const paces = ['relaxed', 'normal', 'fast'];
    const seeds = [1, 2, 101, 4096, 16383, 32767];

    for (const playerCount of playerCounts) {
      for (const handSize of handSizes) {
        const matchCap = matchCaps[(playerCount + handSize) % 3];
        const botPace = paces[(playerCount * 2 + handSize) % 3];
        const fourColor = (playerCount + handSize) % 2 === 0;
        const faceValueMode = (playerCount % 2 === 0) ? 'escalating' : 'ten';
        const luckyReset = (handSize % 2 === 1);
        const opponentSeed = seeds[(playerCount + handSize) % seeds.length];

        const input = {
          playerCount,
          handSize,
          matchCap,
          botPace,
          fourColor,
          faceValueMode,
          luckyReset,
          opponentSeed,
        };
        const code = encodeRoomCode(input);
        assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/);
        const decoded = decodeRoomCode(code);
        assert.deepEqual(decoded, input, `Round-trip failed for ${JSON.stringify(input)} -> ${code}`);
      }
    }

    // All 8 flag combinations
    for (let f = 0; f < 8; f++) {
      const cfg = {
        playerCount: 6,
        handSize: 9,
        matchCap: 300,
        botPace: 'fast',
        fourColor: Boolean(f & 1),
        faceValueMode: (f & 2) ? 'escalating' : 'ten',
        luckyReset: Boolean(f & 4),
        opponentSeed: 12345,
      };
      assert.deepEqual(decodeRoomCode(encodeRoomCode(cfg)), cfg);
    }
  });

  it('rejects empty, short, long valid-alphabet, and checksum-corrupted last char', () => {
    assert.equal(decodeRoomCode(''), null);
    assert.equal(decodeRoomCode(null), null);
    assert.equal(decodeRoomCode('ABCDE'), null);
    assert.equal(decodeRoomCode('ABCDEFG'), null);
    assert.equal(decodeRoomCode('000000'), null);
    assert.equal(decodeRoomCode('111111'), null);
    assert.equal(decodeRoomCode('OOOOOO'), null);
    assert.equal(decodeRoomCode('IIIIII'), null);

    const code = encodeRoomCode({
      playerCount: 4,
      handSize: 8,
      matchCap: 200,
      botPace: 'normal',
      fourColor: false,
      faceValueMode: 'ten',
      luckyReset: false,
      opponentSeed: 101,
    });
    const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    // Flip last char by +1 mod 32 -> changes low 2 check bits
    const badLast = code.slice(0, 5) + ALPHABET[(ALPHABET.indexOf(code[5]) + 1) % 32];
    assert.equal(decodeRoomCode(badLast), null);
  });

  it('rejects illegal characters embedded in a 6-char code instead of stripping them silently', () => {
    const code = encodeRoomCode({
      playerCount: 4,
      handSize: 8,
      matchCap: 200,
      botPace: 'normal',
      fourColor: false,
      faceValueMode: 'ten',
      luckyReset: false,
      opponentSeed: 101,
    });
    assert.equal(decodeRoomCode(code + 'O'), null, 'Embedded invalid char O should be rejected');
    assert.equal(decodeRoomCode('!' + code), null, 'Embedded invalid char ! should be rejected');
  });

  it('checksum detects single-character corruption in leading positions (0..4)', () => {
    const cfg = {
      playerCount: 4,
      handSize: 8,
      matchCap: 200,
      botPace: 'normal',
      fourColor: false,
      faceValueMode: 'ten',
      luckyReset: false,
      opponentSeed: 101,
    };
    const code = encodeRoomCode(cfg);
    const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const undetected = [];

    for (let pos = 0; pos < 5; pos++) {
      const idx = ALPHABET.indexOf(code[pos]);
      const mutated = code.slice(0, pos) + ALPHABET[(idx + 1) % 32] + code.slice(pos + 1);
      if (decodeRoomCode(mutated) !== null) {
        undetected.push({ pos, original: code, mutated, decoded: decodeRoomCode(mutated) });
      }
    }
    assert.equal(
      undetected.length,
      0,
      `Checksum failed to reject single-char corruption in positions 0..4: ${JSON.stringify(undetected)}`
    );
  });
});

describe('validateThrow', () => {
  it('accepts singles, pairs, duplicate-deck pairs, trips, 4-of-a-kind, and A-low runs', () => {
    const s = validateThrow([c('a', 'spades', 13)], 'ten');
    assert.equal(s.valid, true);
    assert.equal(s.type, 'single');
    assert.equal(s.points, 10);

    const sEsc = validateThrow([c('a', 'spades', 13)], 'escalating');
    assert.equal(sEsc.points, 13);

    const pair = validateThrow([c('a', 'spades', 7), c('b', 'hearts', 7)], 'ten');
    assert.equal(pair.valid, true);
    assert.equal(pair.type, 'set');
    assert.equal(pair.points, 14);

    // Duplicate-deck identical suit+rank pair
    const dupPair = validateThrow([c('a', 'spades', 5, 0), c('b', 'spades', 5, 1)], 'ten');
    assert.equal(dupPair.valid, true);
    assert.equal(dupPair.type, 'set');
    assert.equal(dupPair.points, 10);

    const trips = validateThrow([c('a', 'spades', 12), c('b', 'hearts', 12), c('c', 'clubs', 12)], 'escalating');
    assert.equal(trips.valid, true);
    assert.equal(trips.type, 'set');
    assert.equal(trips.points, 36);

    const quad = validateThrow([
      c('a', 'spades', 9),
      c('b', 'hearts', 9),
      c('c', 'diamonds', 9),
      c('d', 'clubs', 9),
    ], 'ten');
    assert.equal(quad.valid, true);
    assert.equal(quad.type, 'set');
    assert.equal(quad.points, 36);

    // A-2-3 valid run
    const lowRun = validateThrow([c('a', 'hearts', 3), c('b', 'hearts', 1), c('c', 'hearts', 2)], 'ten');
    assert.equal(lowRun.valid, true);
    assert.equal(lowRun.type, 'run');
    assert.equal(lowRun.points, 6);

    // J-Q-K valid run
    const highRun = validateThrow([c('a', 'clubs', 11), c('b', 'clubs', 12), c('c', 'clubs', 13)], 'ten');
    assert.equal(highRun.valid, true);
    assert.equal(highRun.type, 'run');
    assert.equal(highRun.points, 30);
  });

  it('rejects Q-K-A wrap-around, duplicate rank in run, mismatched suits, empty, and duplicate IDs', () => {
    assert.equal(validateThrow([]).valid, false);
    assert.equal(validateThrow(null).valid, false);

    // Duplicate card ID
    assert.equal(validateThrow([c('dup', 'spades', 5), c('dup', 'spades', 5)]).valid, false);

    // Q-K-A invalid wrap-around
    assert.equal(validateThrow([c('a', 'spades', 12), c('b', 'spades', 13), c('c', 'spades', 1)]).valid, false);

    // K-A-2 invalid wrap-around
    assert.equal(validateThrow([c('a', 'spades', 13), c('b', 'spades', 1), c('c', 'spades', 2)]).valid, false);

    // Duplicate rank inside run (from duplicate decks)
    assert.equal(validateThrow([c('a', 'spades', 4, 0), c('b', 'spades', 4, 1), c('c', 'spades', 5, 0)]).valid, false);

    // Mismatched suits in run
    assert.equal(validateThrow([c('a', 'spades', 4), c('b', 'hearts', 5), c('c', 'spades', 6)]).valid, false);

    // Non-consecutive same suit
    assert.equal(validateThrow([c('a', 'spades', 4), c('b', 'spades', 5), c('c', 'spades', 7)]).valid, false);

    // Mismatched pair
    assert.equal(validateThrow([c('a', 'spades', 4), c('b', 'spades', 5)]).valid, false);
  });
});

describe('findAllMelds', () => {
  it('finds sets and runs accurately including duplicate decks without mutating hand', () => {
    const hand = [
      c('s1', 'spades', 1, 0),
      c('s2', 'spades', 2, 0),
      c('s2b', 'spades', 2, 1),
      c('s3', 'spades', 3, 0),
      c('s4', 'spades', 4, 0),
      c('h10', 'hearts', 10, 0),
      c('c10', 'clubs', 10, 0),
      c('d10', 'diamonds', 10, 0),
      c('h12', 'hearts', 12, 0),
      c('h13', 'hearts', 13, 0),
      c('h1', 'hearts', 1, 0), // Q-K-A must NOT form a run
    ];
    const snapshot = hand.map((x) => x.id);
    const melds = findAllMelds(hand, 'ten');
    assert.deepEqual(hand.map((x) => x.id), snapshot);

    const sets = melds.filter((m) => m.type === 'set');
    const runs = melds.filter((m) => m.type === 'run');
    assert.equal(sets.length, 3); // pair of Aces (s1+h1), pair of 2s (s2+s2b), trips of 10s
    assert.equal(runs.length, 1); // A-2-3-4 of spades (no Q-K-A!)

    const trip10 = sets.find((m) => m.cards.length === 3);
    assert.equal(trip10.points, 30);
    const pair2 = sets.find((m) => m.cards.length === 2 && m.cards[0].rank === 2);
    assert.equal(pair2.points, 4);
    const pairA = sets.find((m) => m.cards.length === 2 && m.cards[0].rank === 1);
    assert.equal(pairA.points, 2);
    assert.equal(runs[0].cards.length, 4);
    assert.equal(runs[0].points, 10);
    // Sorted descending by points
    assert.equal(melds[0].points, 30);
  });
});

describe('startRound card conservation & opening flip', () => {
  it('conserves exact card counts and IDs across 2..12 players × 8/9/10 hand sizes', () => {
    for (let p = 2; p <= 12; p++) {
      for (const h of [8, 9, 10]) {
        const match = makeMatch({ playerCount: p, handSize: h }, 1000 + p * 10 + h);
        const info = startRound(match);
        const b = computeDeckBreakdown(p, h);
        assert.equal(match.deckCount, b.decks);
        assert.equal(match.totalDeckCards, b.totalCards);
        assert.equal(info.stockCount, b.stock);
        assert.equal(countAllCards(match), match.totalDeckCards);
        const ids = collectAllCardIds(match);
        assert.equal(new Set(ids).size, match.totalDeckCards);
        assert.equal(match.tray.length, 1);
        assert.equal(match.tray[0].lockTurns, 0);
        assert.equal(match.tray[0].throwType, 'opening');
        assert.equal(getUnlockedTrayCards(match).length, 1);
      }
    }
  });
});

describe('Tray lock lifecycle & trimTrayVisible conservation', () => {
  it('starts opening flip unlocked, locks each throw for 1 immediate next seat, unlocks next turn (2p & 12p)', () => {
    for (const playerCount of [2, 4, 12]) {
      const match = makeMatch({ playerCount, handSize: 8 }, 555 + playerCount);
      startRound(match);
      assert.equal(match.tray[0].lockTurns, 0, `${playerCount}p opening flip must start unlocked`);

      // Turn 0: p0 grabs opening flip, throws 1 card -> locked for p1
      const openingId = match.tray[0].cards[0].id;
      const d0 = performDraw(match, 'tray', openingId);
      assert.equal(d0.ok, true);
      const p0 = getCurrentPlayer(match);
      const t0 = performThrow(match, [p0.hand[0].id]);
      assert.equal(t0.ok, true);
      assert.equal(t0.batch.lockTurns, 1);
      assert.equal(getUnlockedTrayCards(match).length, 0, `${playerCount}p: p1 should see no unlocked cards`);
      assert.equal(countAllCards(match), match.totalDeckCards);

      // Turn 1: p1 tries to grab p0's locked batch -> rejected!
      const p1DrawLocked = performDraw(match, 'tray', t0.batch.cards[0].id);
      assert.equal(p1DrawLocked.ok, false);
      assert.equal(performDraw(match, 'stock').ok, true);
      const p1 = getCurrentPlayer(match);
      const t1 = performThrow(match, [p1.hand[0].id]);
      assert.equal(t1.ok, true);
      // Now t0.batch should be unlocked (0), t1.batch locked (1)
      assert.equal(t0.batch.lockTurns, 0, `${playerCount}p: batch 0 should unlock after next seat finishes`);
      assert.equal(t1.batch.lockTurns, 1, `${playerCount}p: batch 1 should stay locked for immediate next seat`);
      assert.equal(countAllCards(match), match.totalDeckCards);

      // Turn 2 (in 2p this is p0 again; in 12p this is p2): cannot take t1.batch, CAN take t0.batch
      assert.equal(performDraw(match, 'tray', t1.batch.cards[0].id).ok, false);
      const d2 = performDraw(match, 'tray', t0.batch.cards[0].id);
      assert.equal(d2.ok, true, `${playerCount}p: unlocked batch from 2 turns ago must be grabbable`);
      const p2 = getCurrentPlayer(match);
      const t2 = performThrow(match, [p2.hand[0].id]);
      assert.equal(t2.ok, true);
      assert.equal(t1.batch.lockTurns, 0);
      assert.equal(t2.batch.lockTurns, 1);
      assert.equal(countAllCards(match), match.totalDeckCards);
    }
  });

  it('trimTrayVisible preserves exact card conservation and prefers evicting unlocked batches', () => {
    const match = makeMatch({ playerCount: 4, handSize: 8 }, 777);
    startRound(match);
    const total = match.totalDeckCards;

    // Play 12 stock-draw + throw turns
    for (let i = 0; i < 12; i++) {
      assert.equal(performDraw(match, 'stock').ok, true);
      const p = getCurrentPlayer(match);
      assert.equal(performThrow(match, [p.hand[0].id]).ok, true);
      assert.ok(match.tray.length <= 5);
      assert.equal(countAllCards(match), total);
      assert.equal(new Set(collectAllCardIds(match)).size, total);
    }
    assert.ok(match.trayHistory.length >= 7);

    // Direct test: trimTrayVisible keeps locked batch over older unlocked batches
    match.tray = [
      { id: 'u1', ownerId: 'p0', cards: [c('x1', 'spades', 2)], lockTurns: 0 },
      { id: 'l1', ownerId: 'p1', cards: [c('x2', 'hearts', 3)], lockTurns: 1 },
      { id: 'u2', ownerId: 'p2', cards: [c('x3', 'clubs', 4)], lockTurns: 0 },
    ];
    match.trayHistory = [];
    trimTrayVisible(match, 2);
    assert.deepEqual(match.tray.map((b) => b.id), ['l1', 'u2']);
    assert.deepEqual(match.trayHistory.map((x) => x.id), ['x1']);

    // Direct test: tickTrayLocks skips justCreatedBatchId
    const unlocked = tickTrayLocks(match, 'l1');
    assert.equal(unlocked.length, 0);
    assert.equal(match.tray[0].lockTurns, 1);
  });
});

describe('performCallTractor, empty_hand, comebackActive, and luckyReset', () => {
  it('scores clean call (4..9 -> 0 pts), clean low call (<=3 -> -5 pts), and undercut (+30 + handSum, lowest 0)', () => {
    // Clean call with 6 pts -> 0
    const m1 = makeMatch({}, 1);
    startRound(m1);
    m1.players[0].hand = [c('a', 'spades', 6)];
    m1.players[1].hand = [c('b', 'hearts', 10)];
    m1.players[2].hand = [c('c', 'clubs', 9)];
    m1.players[3].hand = [c('d', 'diamonds', 8)];
    m1.activeSeatIndex = 0;
    const r1 = performCallTractor(m1);
    assert.equal(r1.ok, true);
    assert.equal(r1.summary.outcomeType, 'clean_call');
    assert.deepEqual(r1.summary.winnerIds, ['p0']);
    assert.equal(r1.summary.deltas.p0, 0);
    assert.equal(r1.summary.deltas.p1, 10);

    // Clean low call with 3 pts -> -5
    const m2 = makeMatch({}, 2);
    startRound(m2);
    m2.players[0].hand = [c('a', 'spades', 3)];
    m2.players[1].hand = [c('b', 'hearts', 4)];
    m2.players[2].hand = [c('c', 'clubs', 9)];
    m2.players[3].hand = [c('d', 'diamonds', 8)];
    const r2 = performCallTractor(m2);
    assert.equal(r2.ok, true);
    assert.equal(r2.summary.outcomeType, 'clean_call');
    assert.equal(r2.summary.deltas.p0, LOW_CALL_BONUS);
    assert.equal(m2.players[0].score, 0); // clamped at >= 0

    // Undercut on tie (both hold 5 pts)
    const m3 = makeMatch({}, 3);
    startRound(m3);
    m3.players[0].hand = [c('a', 'spades', 5)];
    m3.players[1].hand = [c('b', 'hearts', 5)];
    m3.players[2].hand = [c('c', 'clubs', 10)];
    m3.players[3].hand = [c('d', 'diamonds', 12)]; // 10 pts
    const r3 = performCallTractor(m3);
    assert.equal(r3.ok, true);
    assert.equal(r3.summary.outcomeType, 'undercut');
    assert.equal(r3.summary.deltas.p0, 5 + UNDERCUT_PENALTY, 'Caller undercut on tie must take +30 + handSum penalty');
    assert.equal(r3.summary.deltas.p1, 0);
    assert.deepEqual(r3.summary.winnerIds, ['p1']);
    assert.equal(m3.players[0].undercutsTaken, 1);
    assert.equal(m3.players[0].undercutsScored, 0, 'Undercut caller must not score an undercut on themselves');
    assert.equal(m3.players[1].undercutsScored, 1);

    // Reject calling above CALL_THRESHOLD (9)
    const m4 = makeMatch({}, 4);
    startRound(m4);
    m4.players[0].hand = [c('a', 'spades', CALL_THRESHOLD + 1)];
    assert.equal(canPlayerCallTractor(m4, m4.players[0]), false);
    assert.equal(performCallTractor(m4).ok, false);
  });

  it('awards PURE_EMPTY_BONUS (-10) when a throw empties the hand', () => {
    const m = makeMatch({}, 5);
    startRound(m);
    const total = m.totalDeckCards;
    // Move extra cards from p0 into trayHistory to keep card conservation valid
    const extra = m.players[0].hand.splice(1);
    m.trayHistory.push(...extra);
    assert.equal(performDraw(m, 'stock').ok, true);
    const res = performThrow(m, m.players[0].hand.map((x) => x.id));
    // Wait: two cards may not form a legal throw, so ensure a pair
    assert.equal(m.players[0].hand.length >= 0, true);
    if (!res.ok) {
      // Force matching pair directly for deterministic empty_hand test
      const drawn = m.players[0].hand[1];
      m.players[0].hand[0] = { ...m.players[0].hand[0], rank: drawn.rank, suit: 'clubs' };
      const res2 = performThrow(m, m.players[0].hand.map((x) => x.id));
      assert.equal(res2.ok, true);
      assert.equal(res2.trigger, 'empty_hand');
      assert.equal(res2.summary.outcomeType, 'empty_hand');
      assert.equal(res2.summary.deltas.p0, PURE_EMPTY_BONUS);
      assert.deepEqual(res2.summary.winnerIds, ['p0']);
    } else {
      assert.equal(res.trigger, 'empty_hand');
      assert.equal(res.summary.deltas.p0, PURE_EMPTY_BONUS);
    }
    assert.equal(countAllCards(m), total);
  });

  it('activates comebackActive when trailing >= 25 and score >= 65% of cap, grants -15, and cools down', () => {
    const m = makeMatch({ matchCap: 200 }, 6);
    // Simulate post-round-1 scores (so startRound advances to round 2)
    m.roundNumber = 1;
    m.players[0].score = 130; // exactly 65% of 200, gap 30
    m.players[1].score = 100;
    m.players[2].score = 129; // just below 65%
    m.players[3].score = 130;

    startRound(m); // Round 2
    assert.equal(m.players[0].comebackActive, true);
    assert.equal(m.players[1].comebackActive, false);
    assert.equal(m.players[2].comebackActive, false);
    assert.equal(m.players[3].comebackActive, true);

    // p0 wins cleanly with 2 pts -> -5 (low call) + -15 (comeback) = -20
    m.players[0].hand = [c('a', 'spades', 2)];
    m.players[1].hand = [c('b', 'hearts', 10)];
    m.players[2].hand = [c('c', 'clubs', 10)];
    m.players[3].hand = [c('d', 'diamonds', 10)];
    m.activeSeatIndex = 0;
    const r = performCallTractor(m);
    assert.equal(r.summary.deltas.p0, LOW_CALL_BONUS + COMEBACK_BONUS);
    assert.equal(m.players[0].score, 110);
    assert.equal(m.players[0].comebackCooldown, 2);

    // Round 3: cooldown decrements 2 -> 1 -> NOT active
    m.players[0].score = 140;
    m.players[1].score = 100;
    startRound(m);
    assert.equal(m.players[0].comebackActive, false);
    assert.equal(m.players[0].comebackCooldown, 1);

    // Round 4: cooldown decrements 1 -> 0 -> active again (1 full round skipped, not 2)
    startRound(m);
    assert.equal(m.players[0].comebackCooldown, 0);
    assert.equal(m.players[0].comebackActive, true);
  });

  it('applies luckyReset exact 50 -> 0 and 100 -> 50 (including saving from cap=100 bust)', () => {
    const m = makeMatch({ matchCap: 100, luckyReset: true }, 7);
    startRound(m);
    m.players[0].score = 40;
    m.players[1].score = 90;
    m.players[2].score = 90;
    m.players[3].score = 0;

    m.players[0].hand = [c('a', 'spades', 10)]; // 40 + 10 = 50 -> 0!
    m.players[1].hand = [c('b', 'hearts', 10)]; // 90 + 10 = 100 -> 50 (NOT eliminated!)
    m.players[2].hand = [c('c', 'clubs', 11)]; // 90 + 10 = 100 -> 50 (NOT eliminated!)
    m.players[3].hand = [c('d', 'diamonds', 4)]; // clean call

    m.activeSeatIndex = 3;
    const r = performCallTractor(m);
    assert.equal(m.players[0].score, 0);
    assert.equal(m.players[1].score, 50);
    assert.equal(m.players[1].eliminated, false);
    assert.equal(m.players[2].score, 50);
    assert.equal(m.players[2].eliminated, false);
    assert.equal(r.summary.resetEvents.length, 3);
    assert.deepEqual(
      r.summary.resetEvents.map((e) => [e.playerId, e.from, e.to]),
      [['p0', 50, 0], ['p1', 100, 50], ['p2', 100, 50]]
    );
  });
});

describe('sealed_deckout scenarios', () => {
  function setupDeckout(hands, seed = 10) {
    const m = makeMatch({}, seed);
    startRound(m);
    for (let i = 0; i < 4; i++) m.players[i].hand = hands[i];
    // Move stock to trayHistory to trigger sealed_deckout cleanly via normal phase transition
    m.trayHistory.push(...m.stock.splice(0));
    m.phase = 'sealed_deckout';
    m.sealedCalls = {};
    return m;
  }

  it('handles nobody calling (deckout_pure): everyone scores their hand total, lowest included', () => {
    const m = setupDeckout([
      [c('a', 'spades', 4)],
      [c('b', 'hearts', 4)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_pure');
    assert.deepEqual(s.winnerIds, ['p0', 'p1']);
    assert.equal(s.deltas.p0, 4);
    assert.equal(s.deltas.p1, 4);
    assert.equal(s.deltas.p2, 9);
    assert.equal(s.deltas.p3, 10);
    assert.equal(s.badges.p0.includes('LOWEST 0'), false);
  });

  it('handles single clean sealed call at <=3: flat 0, no low bonus', () => {
    const m = setupDeckout([
      [c('a', 'spades', 2)],
      [c('b', 'hearts', 5)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_clean');
    assert.deepEqual(s.winnerIds, ['p0']);
    assert.equal(s.deltas.p0, 0);
    assert.equal(s.deltas.p1, 5);
    assert.equal(s.deltas.p2, 9);
    assert.equal(s.deltas.p3, 10);
    assert.equal(s.primaryCallerId, 'p0');
    assert.equal(m.players[0].cleanCalls, 1);
  });

  it('handles single clean sealed call at 4-9: caller 0, others hand totals', () => {
    const m = setupDeckout([
      [c('a', 'spades', 6)],
      [c('b', 'hearts', 8)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_clean');
    assert.deepEqual(s.winnerIds, ['p0']);
    assert.equal(s.deltas.p0, 0);
    assert.equal(s.deltas.p1, 8);
    assert.equal(s.deltas.p2, 9);
    assert.equal(s.deltas.p3, 10);
  });

  it('handles single failed sealed call vs lower rival: caller flat 25, everyone else 0', () => {
    const m = setupDeckout([
      [c('a', 'spades', 7)],
      [c('b', 'hearts', 4)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_undercut');
    assert.deepEqual(s.winnerIds, ['p1']);
    assert.equal(s.deltas.p0, DECKOUT_UNDERCUT_PENALTY);
    assert.equal(s.deltas.p1, 0);
    assert.equal(s.deltas.p2, 0);
    assert.equal(s.deltas.p3, 0);
    assert.equal(m.players[0].undercutsTaken, 1);
    assert.equal(m.players[1].undercutsScored, 1);
  });

  it('fails a sealed call on a tie for lowest: caller flat 25, everyone else 0', () => {
    const m = setupDeckout([
      [c('a', 'spades', 6)],
      [c('b', 'hearts', 6)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_undercut');
    assert.deepEqual(s.winnerIds, ['p1']);
    assert.equal(s.deltas.p0, DECKOUT_UNDERCUT_PENALTY);
    assert.equal(s.deltas.p1, 0);
    assert.equal(s.deltas.p2, 0);
    assert.equal(s.deltas.p3, 0);
  });

  it('handles multiple simultaneous callers (one strictly lowest, one higher)', () => {
    const m = setupDeckout([
      [c('a', 'spades', 2)],
      [c('b', 'hearts', 6)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    submitSealedDecision(m, 'p1', 'call');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_clean');
    assert.deepEqual(s.winnerIds, ['p0']);
    assert.equal(s.deltas.p0, 0);
    assert.equal(s.deltas.p1, DECKOUT_UNDERCUT_PENALTY);
    assert.equal(s.deltas.p2, 9);
    assert.equal(s.deltas.p3, 10);
    assert.equal(m.players[0].cleanCalls, 1);
    assert.equal(m.players[1].undercutsTaken, 1);
  });

  it('does NOT count undercut tied callers as round winners or increment their roundsWon/streak', () => {
    const m = setupDeckout([
      [c('a', 'spades', 3)],
      [c('b', 'hearts', 3)],
      [c('c', 'clubs', 10)],
      [c('d', 'diamonds', 10)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    submitSealedDecision(m, 'p1', 'call');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_undercut');
    assert.equal(s.deltas.p0, DECKOUT_UNDERCUT_PENALTY);
    assert.equal(s.deltas.p1, DECKOUT_UNDERCUT_PENALTY);
    assert.equal(s.deltas.p2, 0);
    assert.equal(s.deltas.p3, 0);
    assert.deepEqual(s.winnerIds, ['p2', 'p3']);
    assert.equal(s.winnerIds.includes('p0'), false, 'Failed caller p0 (25) must not be in winnerIds');
    assert.equal(s.winnerIds.includes('p1'), false, 'Failed caller p1 (25) must not be in winnerIds');
    assert.equal(m.players[0].roundsWon, 0, 'Undercut caller must not gain roundsWon');
    assert.equal(m.players[0].streak, 0, 'Undercut caller must not gain streak');
  });

  it('ignores ineligible sealed call attempts (> 9 pts)', () => {
    const m = setupDeckout([
      [c('a', 'spades', 10)],
      [c('b', 'hearts', 5)],
      [c('c', 'clubs', 9)],
      [c('d', 'diamonds', 12)],
    ]);
    submitSealedDecision(m, 'p0', 'call');
    assert.equal(m.sealedCalls.p0, 'pass');
    const s = finalizeSealedDeckout(m);
    assert.equal(s.outcomeType, 'deckout_pure');
    assert.deepEqual(s.winnerIds, ['p1']);
    assert.equal(s.deltas.p0, 10);
    assert.equal(s.deltas.p1, 5);
    assert.equal(s.deltas.p2, 9);
    assert.equal(s.deltas.p3, 10);
  });
});

describe('suddenDeath tiebreakers', () => {
  it('triggers suddenDeath on simultaneous all-bust tie, replays on tie, and resolves on 1 winner', () => {
    const m = makeMatch({ playerCount: 3, matchCap: 100 }, 20);
    startRound(m);
    // Simulate simultaneous all-bust tie: p0/p1 tied-lowest sealed callers both
    // fail (84 + flat 25 = 109); p2 does not call, scores 0, busts higher at 110.
    m.players[0].score = 84;
    m.players[1].score = 84;
    m.players[2].score = 110;
    m.players[0].hand = [c('a', 'spades', 3)];
    m.players[1].hand = [c('b', 'hearts', 3)];
    m.players[2].hand = [c('c', 'clubs', 10), c('d', 'diamonds', 10)];
    m.phase = 'sealed_deckout';
    m.sealedCalls = { p0: 'call', p1: 'call', p2: 'pass' };
    const trig = finalizeSealedDeckout(m);
    assert.equal(trig.nextAction, 'sudden_death');
    assert.deepEqual(trig.nextSuddenDeathContenders, ['p0', 'p1']);
    assert.equal(m.players[0].eliminated, false);
    assert.equal(m.players[1].eliminated, false);
    assert.equal(m.players[2].eliminated, true);

    // Start SD round 1 -> tie -> replay
    startRound(m, { suddenDeath: true, contenders: trig.nextSuddenDeathContenders });
    assert.equal(m.isSuddenDeath, true);
    assert.equal(m.players[0].hand.length, 5);
    assert.equal(m.players[1].hand.length, 5);
    assert.equal(m.players[2].hand.length, 0);
    m.players[0].hand = [c('a1', 'spades', 4)];
    m.players[1].hand = [c('b1', 'hearts', 4)];
    m.phase = 'sealed_deckout';
    m.sealedCalls = {};
    const tie = finalizeSealedDeckout(m);
    assert.equal(tie.nextAction, 'sudden_death');
    assert.deepEqual(tie.nextSuddenDeathContenders, ['p0', 'p1']);

    // Start SD round 2 -> p1 strictly lower -> match_over
    startRound(m, { suddenDeath: true, contenders: tie.nextSuddenDeathContenders });
    m.players[0].hand = [c('a2', 'spades', 8)];
    m.players[1].hand = [c('b2', 'hearts', 2)];
    m.activeSeatIndex = 1;
    const win = performCallTractor(m);
    assert.equal(win.summary.nextAction, 'match_over');
    assert.equal(m.phase, 'match_over');
    assert.deepEqual(m.matchWinnerIds, ['p1']);
  });

  it('crowns the catcher instead of replaying when a caller is undercut on a tied sum in suddenDeath', () => {
    const m = makeMatch({ playerCount: 2, matchCap: 100 }, 21);
    startRound(m, { suddenDeath: true, contenders: ['p0', 'p1'] });
    m.players[0].hand = [c('a', 'spades', 3)];
    m.players[1].hand = [c('b', 'hearts', 3)];
    m.activeSeatIndex = 0;

    const res = performCallTractor(m);
    assert.equal(res.ok, true);
    assert.equal(res.summary.outcomeType, 'undercut');
    assert.equal(res.summary.deltas.p0, 3 + UNDERCUT_PENALTY);
    assert.equal(res.summary.deltas.p1, 0);
    assert.equal(
      res.summary.nextAction,
      'match_over',
      'p1 caught p0 undercut in Sudden Death; match should end instead of replaying'
    );
    assert.deepEqual(m.matchWinnerIds, ['p1']);
  });

  it('verifies deck-out trigger happens automatically via performThrow when last stock card is drawn', () => {
    const m = makeMatch({ playerCount: 2, handSize: 8 }, 33);
    startRound(m);
    const total = m.totalDeckCards;
    // Leave exactly 1 card in stock
    m.trayHistory.push(...m.stock.splice(0, m.stock.length - 1));
    assert.equal(m.stock.length, 1);
    assert.equal(performDraw(m, 'stock').ok, true);
    assert.equal(m.stock.length, 0);
    const p = getCurrentPlayer(m);
    const thrown = performThrow(m, [p.hand[0].id]);
    assert.equal(thrown.ok, true);
    assert.equal(thrown.trigger, 'sealed_deckout');
    assert.equal(m.phase, 'sealed_deckout');
    assert.equal(countAllCards(m), total);
  });

  it('marks eliminated player correctly if knocked out in a multi-way SD replay', () => {
    const m2 = makeMatch({ playerCount: 3, matchCap: 100 }, 45);
    startRound(m2);
    m2.players[0].score = 75;
    m2.players[1].score = 75;
    m2.players[2].score = 75;
    m2.players[0].hand = [c('a', 'spades', 3)];
    m2.players[1].hand = [c('b', 'hearts', 3)];
    m2.players[2].hand = [c('c', 'clubs', 3)];
    m2.phase = 'sealed_deckout';
    m2.sealedCalls = { p0: 'call', p1: 'call', p2: 'call' };
    const trig = finalizeSealedDeckout(m2);
    assert.equal(trig.nextAction, 'sudden_death');
    assert.equal(trig.nextSuddenDeathContenders.length, 3);

    // SD round 1: p0 and p1 tie at 2, p2 loses at 9
    startRound(m2, { suddenDeath: true, contenders: trig.nextSuddenDeathContenders });
    m2.players[0].hand = [c('a1', 'spades', 2)];
    m2.players[1].hand = [c('b1', 'hearts', 2)];
    m2.players[2].hand = [c('c1', 'clubs', 9)];
    m2.phase = 'sealed_deckout';
    m2.sealedCalls = {};
    const sd1 = finalizeSealedDeckout(m2);
    assert.equal(sd1.nextAction, 'sudden_death');
    assert.deepEqual(sd1.nextSuddenDeathContenders, ['p0', 'p1']);
    assert.equal(m2.players[2].eliminated, true, 'Player knocked out of Sudden Death replay should be marked eliminated');
  });
});
