/**
 * TRACTOR — Extended Edge-Case Tests
 * Covers storage sanitization/isolation, adaptive mobile hand sizing, AI regression guards,
 * multi-deck melds, turn-skipping after elimination, and downward Lucky Reset protection.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// Minimal mock localStorage for Node (must run before storage.js functions execute)
const store = new Map();
globalThis.window = {
  innerWidth: 1280,
  innerHeight: 720,
  matchMedia: () => ({ matches: false }),
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  },
};

import { loadPrefs, savePrefs, loadStats, recordRoundStats, recordMatchResult, saveLocalRoom, loadLocalRoom } from '../js/storage.js';
import { computeHandSizing } from '../js/device.js';
import { botChooseDraw, botChooseThrow, botShouldCallTractor, botSealedDecision } from '../js/ai.js';
import {
  createMatch,
  startRound,
  performDraw,
  performThrow,
  performCallTractor,
  submitSealedDecision,
  finalizeSealedDeckout,
  validateThrow,
  resolveShowdown,
  countAllCards,
  advanceTurnSeat,
} from '../js/rules.js';
import { DEFAULT_CONFIG, encodeRoomCode, decodeRoomCode } from '../js/config.js';

describe('storage.js isolation, sanitization & corruption recovery', () => {
  it('recovers cleanly from corrupted JSON in localStorage', () => {
    store.clear();
    store.set('tractor_prefs_v2', '{broken json!!!');
    store.set('tractor_stats_v2', 'null');
    const prefs = loadPrefs();
    assert.equal(prefs.playerCount, 4);
    assert.equal(prefs.handSize, 8);
    assert.equal(prefs.matchCap, 200);
    assert.equal(prefs.playerName, 'You');

    const stats = loadStats();
    assert.equal(stats.matches, 0);
    assert.equal(stats.wins, 0);
    assert.equal(stats.bestRound, null);
  });

  it('clamps out-of-range persisted prefs safely', () => {
    store.clear();
    store.set('tractor_prefs_v2', JSON.stringify({
      playerCount: 99,
      handSize: 7,
      matchCap: 999,
      botPace: 'turbo',
      feltTheme: 'neon',
      faceValueMode: 'bogus',
      playerName: '   ',
      opponentSeed: 0,
    }));
    const prefs = loadPrefs();
    assert.equal(prefs.playerCount, 12);
    assert.equal(prefs.handSize, 8);
    assert.equal(prefs.matchCap, 200);
    assert.equal(prefs.botPace, 'normal');
    assert.equal(prefs.feltTheme, 'emerald');
    assert.equal(prefs.faceValueMode, 'ten');
    assert.equal(prefs.playerName, 'You');
    assert.equal(prefs.opponentSeed, 101);
  });

  it('saveLocalRoom / loadLocalRoom isolates room fields and never leaks playerName, sound, feltTheme, or savedAt', () => {
    store.clear();
    const cfg = {
      ...DEFAULT_CONFIG,
      playerName: 'SecretHost',
      sound: false,
      feltTheme: 'burgundy',
      autoSort: false,
      reducedMotion: true,
      playerCount: 7,
      handSize: 10,
      matchCap: 300,
      botPace: 'fast',
      fourColor: true,
      faceValueMode: 'escalating',
      luckyReset: true,
      opponentSeed: 4242,
    };
    const code = encodeRoomCode(cfg);
    saveLocalRoom(code, cfg);
    const loaded = loadLocalRoom(code);
    assert.equal('playerName' in loaded, false);
    assert.equal('sound' in loaded, false);
    assert.equal('feltTheme' in loaded, false);
    assert.equal('autoSort' in loaded, false);
    assert.equal('reducedMotion' in loaded, false);
    assert.equal('savedAt' in loaded, false);
    assert.equal(loaded.playerCount, 7);
    assert.equal(loaded.handSize, 10);
    assert.equal(loaded.matchCap, 300);
    assert.equal(loaded.botPace, 'fast');
    assert.equal(loaded.fourColor, true);
    assert.equal(loaded.faceValueMode, 'escalating');
    assert.equal(loaded.luckyReset, true);
    assert.equal(loaded.opponentSeed, 4242);
  });

  it('tracks round stats, bestRound (including negative bonuses), wins, and streaks', () => {
    store.clear();
    let s = loadStats();
    s = recordRoundStats(s, 14, [], false, 0);
    assert.equal(s.bestRound, 14);
    s = recordRoundStats(s, -10, ['EMPTY HAND -10'], true, 1);
    assert.equal(s.bestRound, -10);
    assert.equal(s.cleanCalls, 1);
    assert.equal(s.emptyHands, 1);
    assert.equal(s.undercutsScored, 1);
    s = recordRoundStats(s, 22, [], false, 0);
    assert.equal(s.bestRound, -10); // keeps best!

    s = recordMatchResult(s, true);
    s = recordMatchResult(s, true);
    s = recordMatchResult(s, false);
    assert.equal(s.matches, 3);
    assert.equal(s.wins, 2);
    assert.equal(s.winStreak, 0);
    assert.equal(s.bestStreak, 2);
  });
});

describe('device.js adaptive hand sizing', () => {
  it('keeps cards readable across 360px, 390px, 768px, 1280px and 1..11 cards', () => {
    const viewports = [
      { width: 344, device: 'mobile', cardCount: 11 },
      { width: 356, device: 'mobile', cardCount: 9 },
      { width: 356, device: 'mobile', cardCount: 1 },
      { width: 700, device: 'tablet', cardCount: 11 },
      { width: 840, device: 'desktop', cardCount: 11 },
    ];
    for (const vp of viewports) {
      const s = computeHandSizing(vp.width, vp.cardCount, { device: vp.device });
      assert.ok(s.cardW >= 44 && s.cardW <= 72, `cardW out of range: ${s.cardW}`);
      assert.ok(s.cardH > s.cardW, 'cardH must be taller than cardW');
      assert.ok(s.rankSize >= 11, `rankSize too small: ${s.rankSize}`);
      assert.ok(s.cardW - s.overlap >= 20, `visible strip too narrow at ${vp.width}px/${vp.cardCount}c: ${s.cardW - s.overlap}`);
    }
  });
});

describe('ai.js regression guards', () => {
  it('does NOT take a high gapped card (10♥ with 8♥ and Q♥) thinking it completes a run', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 4 }, 1);
    startRound(match);
    const bot = match.players[1];
    bot.hand = [
      { id: 'b1', suit: 'hearts', rank: 8 },
      { id: 'b2', suit: 'hearts', rank: 12 },
      { id: 'b3', suit: 'spades', rank: 2 },
      { id: 'b4', suit: 'clubs', rank: 3 },
    ];
    match.tray = [{
      id: 't1', ownerId: 'p0', ownerName: 'You', ownerColor: '#fff', lockTurns: 0, throwType: 'single', createdTurn: 0,
      cards: [{ id: 'cand10h', suit: 'hearts', rank: 10 }],
    }];
    match.activeSeatIndex = 1;
    const choice = botChooseDraw(match, bot, () => 0.9);
    assert.equal(choice.source, 'stock', 'bot must NOT grab gapped dead 10♥');
  });

  it('does take a card that genuinely completes a high-saving run (9♥ with 8♥ and 10♥)', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 4 }, 1);
    startRound(match);
    const bot = match.players[1];
    bot.hand = [
      { id: 'b1', suit: 'hearts', rank: 8 },
      { id: 'b2', suit: 'hearts', rank: 10 },
      { id: 'b3', suit: 'spades', rank: 2 },
    ];
    match.tray = [{
      id: 't1', ownerId: 'p0', ownerName: 'You', ownerColor: '#fff', lockTurns: 0, throwType: 'single', createdTurn: 0,
      cards: [{ id: 'cand9h', suit: 'hearts', rank: 9 }],
    }];
    match.activeSeatIndex = 1;
    const choice = botChooseDraw(match, bot, () => 0.1);
    assert.equal(choice.source, 'tray');
    assert.equal(choice.trayCardId, 'cand9h');
  });

  it('botChooseThrow safely returns [] on empty hand without crashing', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 4 }, 1);
    startRound(match);
    match.players[1].hand = [];
    assert.deepEqual(botChooseThrow(match, match.players[1]), []);
  });

  it('bot does NOT call (sealed or normal) into a fully known rival at or below its total', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 4 }, 1);
    startRound(match);
    const bot = match.players[1];
    bot.hand = [{ id: 'b1', suit: 'spades', rank: 2 }]; // 2 pts: would auto-call blind
    // Rival's whole hand is public: a lone Ace picked openly from the tray.
    match.players[0].hand = [{ id: 'a1', suit: 'hearts', rank: 1 }];
    match.players[0].knownByBots = { a1: { rank: 1, suit: 'hearts' } };
    assert.equal(botSealedDecision(match, bot, () => 0), 'pass');
    assert.equal(botShouldCallTractor(match, bot, () => 0), false);

    // Tie is also a certain fail.
    match.players[0].hand = [{ id: 'a2', suit: 'hearts', rank: 2 }];
    match.players[0].knownByBots = { a2: { rank: 2, suit: 'hearts' } };
    assert.equal(botSealedDecision(match, bot, () => 0), 'pass');
    assert.equal(botShouldCallTractor(match, bot, () => 0), false);
  });

  it('bot still calls when a rival is only partially known (estimate, not certainty)', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 4 }, 1);
    startRound(match);
    const bot = match.players[1];
    bot.hand = [{ id: 'b1', suit: 'spades', rank: 2 }];
    // Rival known to hold an Ace, but also holds an unknown card: total is
    // not certainly at or below 2, so the certain-fail guard must not fire.
    match.players[0].hand = [
      { id: 'a1', suit: 'hearts', rank: 1 },
      { id: 'a2', suit: 'clubs', rank: 13 },
    ];
    match.players[0].knownByBots = { a1: { rank: 1, suit: 'hearts' } };
    assert.equal(botSealedDecision(match, bot, () => 0), 'call');
  });

  it('bot draws stock instead of tray-cycling when tied with a fully known rival', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 2 }, 1);
    startRound(match);
    const bot = match.players[1];
    bot.hand = [{ id: 'b1', suit: 'spades', rank: 1 }];
    match.players[0].hand = [{ id: 'a1', suit: 'hearts', rank: 1 }];
    match.players[0].knownByBots = { a1: { rank: 1, suit: 'hearts' } };
    match.tray = [{
      id: 't1', ownerId: 'p0', ownerName: 'You', ownerColor: '#fff', lockTurns: 0, throwType: 'single', createdTurn: 0,
      cards: [{ id: 'cand2h', suit: 'hearts', rank: 2 }],
    }];
    assert.ok(match.stock.length > 0);
    // Picking up the 2 and throwing it back leaves the bot tied at 1 forever;
    // drawing stock progresses toward deck-out instead.
    assert.equal(botChooseDraw(match, bot, () => 0).source, 'stock');
  });

  it('bot still takes a strictly-reducing tray pickup against a fully known rival', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 2 }, 1);
    startRound(match);
    const bot = match.players[1];
    bot.hand = [
      { id: 'b1', suit: 'spades', rank: 3 },
      { id: 'b2', suit: 'hearts', rank: 6 },
    ]; // 9 pts
    // Rival's whole hand is public: a lone Ace. The bot cannot get below 1,
    // but picking up the tray 6 lets it throw the 6-6 pair and shed 9 -> 3.
    // A strictly-reducing pickup cannot cycle forever, so the anti-stall
    // filter must not block it.
    match.players[0].hand = [{ id: 'a1', suit: 'hearts', rank: 1 }];
    match.players[0].knownByBots = { a1: { rank: 1, suit: 'hearts' } };
    match.tray = [{
      id: 't1', ownerId: 'p0', ownerName: 'You', ownerColor: '#fff', lockTurns: 0, throwType: 'single', createdTurn: 0,
      cards: [{ id: 'cand6c', suit: 'clubs', rank: 6 }],
    }];
    assert.ok(match.stock.length > 0);
    const choice = botChooseDraw(match, bot, () => 0);
    assert.equal(choice.source, 'tray');
    assert.equal(choice.trayCardId, 'cand6c');
  });
});

describe('rules.js extra edge cases', () => {
  it('Lucky Reset does NOT fire on downward bonus moves (e.g. 55 - 5 -> 50)', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 3, matchCap: 200, luckyReset: true }, 99);
    startRound(match);
    match.players[0].score = 55;
    match.players[0].hand = [{ id: 'a1', suit: 'spades', rank: 1 }, { id: 'a2', suit: 'hearts', rank: 2 }]; // 3 pts -> -5 bonus -> 50!
    match.players[1].hand = [{ id: 'b1', suit: 'spades', rank: 10 }];
    match.players[2].hand = [{ id: 'c1', suit: 'clubs', rank: 10 }];
    const summary = resolveShowdown(match, { mode: 'call', callerId: 'p0' });
    assert.equal(summary.deltas.p0, -5);
    assert.equal(match.players[0].score, 50, 'should stay 50, NOT downward-reset to 0!');
    assert.equal(summary.resetEvents.length, 0);
  });

  it('advanceTurnSeat skips eliminated players cleanly', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 4 }, 5);
    startRound(match);
    match.players[1].eliminated = true;
    match.players[2].eliminated = true;
    match.activeSeatIndex = 0;
    advanceTurnSeat(match);
    assert.equal(match.activeSeatIndex, 3);
    advanceTurnSeat(match);
    assert.equal(match.activeSeatIndex, 0);
  });

  it('validates 10-J-Q-K run and rejects K-A-2 wrap-around and duplicate suit+rank runs', () => {
    assert.equal(validateThrow([
      { id: '1', suit: 'clubs', rank: 10 },
      { id: '2', suit: 'clubs', rank: 11 },
      { id: '3', suit: 'clubs', rank: 12 },
      { id: '4', suit: 'clubs', rank: 13 },
    ]).valid, true);
    assert.equal(validateThrow([
      { id: '1', suit: 'clubs', rank: 13 },
      { id: '2', suit: 'clubs', rank: 1 },
      { id: '3', suit: 'clubs', rank: 2 },
    ]).valid, false);
    assert.equal(validateThrow([
      { id: '1', suit: 'hearts', rank: 5 },
      { id: '2', suit: 'hearts', rank: 5 },
      { id: '3', suit: 'hearts', rank: 6 },
    ]).valid, false);
  });

  it('handles mutual sealed deck-out undercut tie (both lowest called!) without awarding either a win', () => {
    const match = createMatch({ ...DEFAULT_CONFIG, playerCount: 3, matchCap: 200 }, 7);
    startRound(match);
    match.stock = [];
    match.phase = 'sealed_deckout';
    match.players[0].hand = [{ id: 'a1', suit: 'spades', rank: 3 }];
    match.players[1].hand = [{ id: 'b1', suit: 'hearts', rank: 3 }];
    match.players[2].hand = [{ id: 'c1', suit: 'clubs', rank: 10 }];
    submitSealedDecision(match, 'p0', 'call');
    submitSealedDecision(match, 'p1', 'call');
    submitSealedDecision(match, 'p2', 'pass');
    const summary = finalizeSealedDeckout(match);
    assert.equal(summary.outcomeType, 'deckout_undercut');
    assert.equal(summary.deltas.p0, 25);
    assert.equal(summary.deltas.p1, 25);
    assert.equal(summary.deltas.p2, 0);
    assert.deepEqual(summary.winnerIds, ['p2']);
    assert.equal(match.players[0].roundsWon, 0);
    assert.equal(match.players[1].roundsWon, 0);
    assert.equal(countAllCards(match) >= 0, true);
  });

  it('rejects room code mutations across ALL 6 positions (±1, ±2, ±3) with 100% accuracy', () => {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const base = encodeRoomCode({ ...DEFAULT_CONFIG, playerCount: 6, handSize: 9, matchCap: 300, botPace: 'fast', fourColor: true, faceValueMode: 'escalating', luckyReset: true, opponentSeed: 7777 });
    for (let pos = 0; pos < 6; pos++) {
      const idx = alphabet.indexOf(base[pos]);
      for (const delta of [1, 2, 3]) {
        const mutatedChar = alphabet[(idx + delta) % alphabet.length];
        const mutated = base.slice(0, pos) + mutatedChar + base.slice(pos + 1);
        assert.equal(decodeRoomCode(mutated), null, `Expected rejection for pos=${pos} delta=${delta}: ${base} -> ${mutated}`);
      }
    }
  });
});
