import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_CONFIG,
  createRng,
} from '../js/config.js';

import {
  createMatch,
  startRound,
  countAllCards,
  getActivePlayers,
  getCurrentPlayer,
  performDraw,
  performThrow,
  performCallTractor,
  submitSealedDecision,
  finalizeSealedDeckout,
} from '../js/rules.js';

import {
  botShouldCallTractor,
  botChooseDraw,
  botChooseThrow,
  botSealedDecision,
} from '../js/ai.js';

function checkCardIntegrity(match, context) {
  const total = countAllCards(match);
  assert.equal(
    total,
    match.totalDeckCards,
    `Card conservation leak (${context}): counted ${total}, expected ${match.totalDeckCards}`
  );
  const seen = new Set();
  const push = (card) => {
    assert.ok(card && typeof card.id === 'string', `Invalid card object (${context})`);
    assert.equal(seen.has(card.id), false, `Duplicate card id ${card.id} (${context})`);
    seen.add(card.id);
  };
  for (const card of match.stock) push(card);
  for (const card of match.trayHistory) push(card);
  for (const p of match.players) {
    for (const card of p.hand) push(card);
  }
  for (const batch of match.tray) {
    for (const card of batch.cards) push(card);
  }
  assert.equal(seen.size, match.totalDeckCards);
}

function checkScoresValid(match, context) {
  for (const p of match.players) {
    assert.equal(typeof p.score, 'number', `Score not number for ${p.id} (${context})`);
    assert.ok(Number.isFinite(p.score), `Score not finite (${p.score}) for ${p.id} (${context})`);
    assert.ok(p.score >= 0, `Negative score (${p.score}) for ${p.id} (${context})`);
    assert.ok(Number.isInteger(p.score), `Non-integer score (${p.score}) for ${p.id} (${context})`);
    assert.ok(Number.isFinite(p.roundDelta), `roundDelta not finite for ${p.id} (${context})`);
  }
}

describe('Headless AI stress simulation (504 full multi-round matches)', () => {
  it('completes 504 matches across 2..12 players, 8/9/10 hand sizes, caps, face modes, and luckyReset with zero leaks or soft-locks', () => {
    const playerCounts = [2, 3, 4, 6, 7, 9, 12];
    const handSizes = [8, 9, 10];
    const matchCaps = [100, 200, 300];
    const faceModes = ['ten', 'escalating'];
    const luckyModes = [false, true];
    const seedsPerCombo = 2; // 7 * 3 * 3 * 2 * 2 * 2 = 504 matches

    const stats = {
      matches: 0,
      rounds: 0,
      turns: 0,
      deckouts: 0,
      deckoutPure: 0,
      deckoutClean: 0,
      deckoutUndercut: 0,
      emptyHands: 0,
      cleanCalls: 0,
      undercuts: 0,
      comebackTriggers: 0,
      luckyResets50: 0,
      luckyResets100: 0,
      suddenDeathTriggered: 0,
      suddenDeathRounds: 0,
      suddenDeathReplays: 0,
      callUndercutPenaltyErased: 0,
      deckoutUndercutCallerInWinners: 0,
      suddenDeathUndercutReplayed: 0,
      maxTurnsInRound: 0,
      maxRoundsInMatch: 0,
    };

    let seedCounter = 9001;

    for (const playerCount of playerCounts) {
      for (const handSize of handSizes) {
        for (const matchCap of matchCaps) {
          for (const faceValueMode of faceModes) {
            for (const luckyReset of luckyModes) {
              for (let rep = 0; rep < seedsPerCombo; rep++) {
                const seed = seedCounter++;
                const rng = createRng(seed * 31 + 17);
                const match = createMatch({
                  ...DEFAULT_CONFIG,
                  playerCount,
                  handSize,
                  matchCap,
                  faceValueMode,
                  luckyReset,
                  botPace: rep === 0 ? 'fast' : 'relaxed',
                  opponentSeed: seed,
                }, seed);

                let sdNext = false;
                let sdContenders = null;
                let matchRounds = 0;
                const maxRoundsSafeguard = 250;

                while (match.phase !== 'match_over') {
                  matchRounds++;
                  assert.ok(
                    matchRounds <= maxRoundsSafeguard,
                    `Match ${seed} (${playerCount}p/${handSize}c/cap${matchCap}/${faceValueMode}/lr=${luckyReset}) exceeded ${maxRoundsSafeguard} rounds`
                  );

                  startRound(match, sdNext ? { suddenDeath: true, contenders: sdContenders } : {});
                  if (sdNext) stats.suddenDeathRounds++;
                  sdNext = false;
                  sdContenders = null;

                  const roundCtx = `m=${seed} r=${match.roundNumber} (${playerCount}p/${handSize}c)`;
                  checkCardIntegrity(match, `${roundCtx} start`);
                  checkScoresValid(match, `${roundCtx} start`);

                  const maxTurnsSafeguard = match.totalDeckCards * 4 + 100;
                  let summary = null;

                  while (match.phase === 'turn_draw' || match.phase === 'turn_throw') {
                    assert.ok(
                      match.turnNumber <= maxTurnsSafeguard,
                      `Turn safeguard hit at ${roundCtx} t=${match.turnNumber}`
                    );
                    const active = getCurrentPlayer(match);
                    assert.ok(active && !active.eliminated, `Invalid active player at ${roundCtx}`);
                    const turnCtx = `${roundCtx} t=${match.turnNumber} p=${active.id}`;

                    if (match.phase === 'turn_draw') {
                      if (botShouldCallTractor(match, active, rng)) {
                        const callRes = performCallTractor(match);
                        assert.equal(callRes.ok, true, `Call failed at ${turnCtx}: ${callRes.error}`);
                        summary = callRes.summary;
                        checkCardIntegrity(match, `${turnCtx} post-call`);
                        checkScoresValid(match, `${turnCtx} post-call`);
                        break;
                      }
                      const drawPlan = botChooseDraw(match, active, rng);
                      const drawRes = performDraw(match, drawPlan.source, drawPlan.trayCardId);
                      assert.equal(drawRes.ok, true, `Draw failed at ${turnCtx} (${JSON.stringify(drawPlan)}): ${drawRes.error}`);
                      checkCardIntegrity(match, `${turnCtx} post-draw`);
                      checkScoresValid(match, `${turnCtx} post-draw`);
                    }

                    const throwIds = botChooseThrow(match, active, rng);
                    const throwRes = performThrow(match, throwIds);
                    assert.equal(throwRes.ok, true, `Throw failed at ${turnCtx}: ${throwRes.error}`);
                    assert.ok(match.tray.length <= 5, `Tray exceeded 5 batches (${match.tray.length}) at ${turnCtx}`);
                    assert.equal(throwRes.batch.lockTurns, 1, `New batch not locked at ${turnCtx}`);
                    for (const b of match.tray) {
                      if (b.id !== throwRes.batch.id) {
                        assert.equal(b.lockTurns, 0, `Older batch ${b.id} still locked (${b.lockTurns}) at ${turnCtx}`);
                      }
                    }

                    stats.turns++;
                    checkCardIntegrity(match, `${turnCtx} post-throw`);
                    checkScoresValid(match, `${turnCtx} post-throw`);

                    if (throwRes.trigger === 'empty_hand') {
                      summary = throwRes.summary;
                      break;
                    }
                    if (throwRes.trigger === 'sealed_deckout') {
                      assert.equal(match.phase, 'sealed_deckout');
                      const participants = getActivePlayers(match);
                      for (const p of participants) {
                        const dec = botSealedDecision(match, p, rng);
                        assert.equal(submitSealedDecision(match, p.id, dec), true);
                      }
                      summary = finalizeSealedDeckout(match);
                      assert.ok(summary, `finalizeSealedDeckout returned null at ${turnCtx}`);
                      checkCardIntegrity(match, `${turnCtx} post-deckout`);
                      checkScoresValid(match, `${turnCtx} post-deckout`);
                      break;
                    }
                  }

                  assert.ok(summary, `Round ended without summary at ${roundCtx}`);
                  stats.rounds++;
                  if (match.turnNumber > stats.maxTurnsInRound) stats.maxTurnsInRound = match.turnNumber;

                  // Validate summary numbers
                  for (const row of summary.rows) {
                    assert.ok(Number.isFinite(row.handSum) && row.handSum >= 0);
                    assert.ok(Number.isFinite(row.delta));
                    assert.ok(Number.isFinite(row.newScore) && row.newScore >= 0);
                    if (row.badges.some((b) => b.startsWith('COMEBACK '))) stats.comebackTriggers++;
                  }

                  for (const ev of summary.resetEvents) {
                    if (ev.from === 50 && ev.to === 0) stats.luckyResets50++;
                    if (ev.from === 100 && ev.to === 50) stats.luckyResets100++;
                  }

                  switch (summary.outcomeType) {
                    case 'deckout_pure': stats.deckouts++; stats.deckoutPure++; break;
                    case 'deckout_clean': stats.deckouts++; stats.deckoutClean++; break;
                    case 'deckout_undercut': stats.deckouts++; stats.deckoutUndercut++; break;
                    case 'empty_hand': stats.emptyHands++; break;
                    case 'clean_call': stats.cleanCalls++; break;
                    case 'undercut': stats.undercuts++; break;
                  }

                  // Track observed rule anomalies without hiding them
                  if (summary.outcomeType === 'undercut') {
                    if (summary.callers.some((cid) => summary.winnerIds.includes(cid) || summary.deltas[cid] === 0)) {
                      stats.callUndercutPenaltyErased++;
                    }
                  }
                  if (summary.outcomeType === 'deckout_undercut') {
                    if (summary.callers.some((cid) => summary.winnerIds.includes(cid))) {
                      stats.deckoutUndercutCallerInWinners++;
                    }
                  }
                  if (summary.isSuddenDeath && summary.outcomeType === 'undercut' && summary.nextAction === 'sudden_death') {
                    stats.suddenDeathUndercutReplayed++;
                  }

                  if (summary.nextAction === 'sudden_death') {
                    if (!match.isSuddenDeath) stats.suddenDeathTriggered++;
                    else stats.suddenDeathReplays++;
                    sdNext = true;
                    sdContenders = summary.nextSuddenDeathContenders;
                    assert.ok(Array.isArray(sdContenders) && sdContenders.length >= 2);
                  } else if (summary.nextAction === 'match_over') {
                    assert.equal(match.phase, 'match_over');
                  } else {
                    assert.equal(summary.nextAction, 'next_round');
                  }
                }

                if (matchRounds > stats.maxRoundsInMatch) stats.maxRoundsInMatch = matchRounds;
                assert.equal(match.phase, 'match_over');
                assert.ok(match.matchWinnerIds.length >= 1, `No winner for match ${seed}`);
                for (const wid of match.matchWinnerIds) {
                  assert.ok(match.players.some((p) => p.id === wid), `Unknown winner ${wid}`);
                }
                checkScoresValid(match, `m=${seed} end`);
                checkCardIntegrity(match, `m=${seed} end`);
                stats.matches++;
              }
            }
          }
        }
      }
    }

    assert.equal(stats.matches, 504);
    console.log('SIMULATION STATS:', JSON.stringify(stats, null, 2));
  });
});
