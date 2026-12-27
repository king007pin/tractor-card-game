/**
 * TRACTOR — Multi-personality Bot AI
 * Evaluates risk-adjusted Tractor calls, unlocked tray pickups, optimal multi-card sheds,
 * and sealed deck-out calls using opponent hand-size & observed-pickup memory.
 */

import { cardPointValue } from './config.js';
import {
  handTotal,
  findAllMelds,
  getUnlockedTrayCards,
  getActivePlayers,
  canPlayerCallTractor,
} from './rules.js';

/**
 * Estimate average expected point total of an opponent's hand based on size & style.
 */
function estimateLowestOpponentScore(match, bot) {
  const fvm = match.config.faceValueMode;
  const rivals = getActivePlayers(match).filter((p) => p.id !== bot.id);
  let minEst = Infinity;

  for (const rival of rivals) {
    const knownCards = Object.values(rival.knownByBots || {});
    const knownSum = knownCards.reduce((acc, c) => acc + cardPointValue(c.rank, fvm), 0);
    const unknownCount = Math.max(0, rival.hand.length - knownCards.length);
    // Expected average card shifts downward slightly as turns pass because players shed high cards
    const avgCard = Math.max(2.6, 5.4 - rival.turnsTakenThisRound * 0.45);
    const est = knownSum + unknownCount * avgCard;
    if (est < minEst) minEst = est;
  }

  return Number.isFinite(minEst) ? minEst : 20;
}

/**
 * Certain-fail check from public information only: a rival whose ENTIRE hand
 * is known to the bots (every card picked openly from the tray and not since
 * thrown — see knownByBots in rules.js) and whose known total is at or below
 * the bot's total. Calling into that rival is a guaranteed tie/loss, so the
 * bot must not call. Partially known hands are only an estimate, not
 * certainty, and are handled by estimateLowestOpponentScore instead.
 */
function certainRivalMinTotal(match, bot) {
  const fvm = match.config.faceValueMode;
  const rivals = getActivePlayers(match).filter((p) => p.id !== bot.id);
  let min = Infinity;
  for (const rival of rivals) {
    const knownCards = Object.values(rival.knownByBots || {});
    if (rival.hand.length === 0 || knownCards.length !== rival.hand.length) continue;
    const knownSum = knownCards.reduce((acc, c) => acc + cardPointValue(c.rank, fvm), 0);
    if (knownSum < min) min = knownSum;
  }
  return min;
}

function hasCertainRivalAtOrBelow(match, bot, mySum) {
  return certainRivalMinTotal(match, bot) <= mySum;
}

/**
 * Decide whether the bot should call TRACTOR! at the start of its turn (before drawing).
 */
export function botShouldCallTractor(match, bot, rng = Math.random) {
  if (!canPlayerCallTractor(match, bot)) return false;

  const fvm = match.config.faceValueMode;
  const mySum = handTotal(bot.hand, fvm);
  if (hasCertainRivalAtOrBelow(match, bot, mySum)) return false;
  const myLen = bot.hand.length;
  const rivals = getActivePlayers(match).filter((p) => p.id !== bot.id);
  const minRivalLen = Math.min(...rivals.map((r) => r.hand.length));
  const estLowest = estimateLowestOpponentScore(match, bot);

  if (mySum <= 2) return true; // Practically unbeatable!

  // Personality risk thresholds
  const riskBias = {
    aggressive: 1.5,
    shark: 0.4,
    counter: -0.3,
    steady: -0.2,
    cautious: -1.4,
  }[bot.style] ?? 0;

  // Higher player counts make low calls much riskier (more rivals who could undercut!)
  const tableRisk = Math.max(0, (rivals.length - 2) * 0.55);

  // If a rival has very few cards, avoid calling with a high 7–9
  if (minRivalLen <= 2 && mySum >= 6) return false;

  // Very early in the round (turn 0-1), rivals almost certainly have high hands
  const earlyBonus = bot.turnsTakenThisRound <= 1 ? 1.8 : 0;

  // Comeback pressure: if trailing near elimination, get slightly bolder
  const desperationBonus = bot.comebackActive ? 1.2 : 0;

  const safetyMargin = (estLowest - mySum) + riskBias + earlyBonus + desperationBonus - tableRisk;

  if (mySum <= 4) return safetyMargin > 0.5 || rng() < 0.78;
  if (mySum <= 6) return safetyMargin > 3.0 || (bot.style === 'aggressive' && rng() < 0.42);
  if (mySum <= 8) return safetyMargin > 5.8 || (bot.style === 'aggressive' && minRivalLen >= 5 && rng() < 0.2);
  // mySum === 9
  return safetyMargin > 7.5 && myLen <= 4 && minRivalLen >= 4;
}

/**
 * Compute how much a candidate card improves the bot's hand (forms pair/set/run or is low value).
 */
function evaluateTrayPickupUtility(hand, candidateCard, fvm) {
  const val = cardPointValue(candidateCard.rank, fvm);
  const sameRank = hand.filter((c) => c.rank === candidateCard.rank);
  const sameSuitRanks = new Set(
    hand.filter((c) => c.suit === candidateCard.suit && c.rank !== candidateCard.rank).map((c) => c.rank)
  );
  const r = candidateCard.rank;
  const completesRun =
    (sameSuitRanks.has(r - 2) && sameSuitRanks.has(r - 1)) ||
    (sameSuitRanks.has(r - 1) && sameSuitRanks.has(r + 1)) ||
    (sameSuitRanks.has(r + 1) && sameSuitRanks.has(r + 2));

  // Check if adding candidate completes a NEW set or run saving big points
  const beforePoints = handTotal(hand, fvm);
  const bestBefore = bestDiscardOption(hand, fvm);
  const withCard = [...hand, candidateCard];
  const bestAfter = bestDiscardOption(withCard, fvm);

  const netScoreAfter = (beforePoints + val) - bestAfter.points;
  const netScoreBefore = beforePoints - bestBefore.points;

  let utility = 0;

  // Direct net-point improvement from throwing right away (e.g., picking up a K to dump K-K-K!)
  const instantDropGain = (netScoreBefore - netScoreAfter) + (val <= 3 ? (4 - val) * 2.5 : 0);
  utility += instantDropGain;

  if (sameRank.length >= 1) {
    // Completes pair/trips!
    utility += sameRank.length === 1 ? (val >= 7 ? 10 : 7) : 13;
  }

  if (completesRun) {
    utility += 7.5;
  }

  // Never grab high dead cards unless they immediately form a set/run
  if (val >= 8 && sameRank.length === 0 && !completesRun) {
    utility -= 14;
  }

  // Low cards (A, 2, 3) are always attractive
  if (val === 1) utility += 9.5;
  else if (val === 2) utility += 7;
  else if (val === 3) utility += 4;

  return utility;
}

/**
 * Step ①: Choose 'stock' or an unlocked tray card.
 */
export function botChooseDraw(match, bot, rng = Math.random) {
  const unlocked = getUnlockedTrayCards(match);
  if (match.stock.length === 0 && unlocked.length > 0) {
    // Must take from unlocked tray
    unlocked.sort((a, b) =>
      evaluateTrayPickupUtility(bot.hand, b.card, match.config.faceValueMode) -
      evaluateTrayPickupUtility(bot.hand, a.card, match.config.faceValueMode)
    );
    return { source: 'tray', trayCardId: unlocked[0].card.id };
  }

  if (unlocked.length === 0) {
    return { source: 'stock', trayCardId: null };
  }

  const fvm = match.config.faceValueMode;

  // Anti-stall: if a fully known rival is at or below the bot's total, calling
  // is a certain fail. A tray pickup that makes no progress only cycles the
  // tray forever (stock never depletes, deck-out never arrives — e.g. both
  // players holding a known lone Ace). Draw from stock instead to progress
  // the round, unless a pickup either genuinely breaks below the known rival
  // total after the best throw, or strictly reduces the bot's own total
  // (a strictly-reducing pickup cannot cycle forever, even if the bot stays
  // above the known rival — e.g. shedding 9 -> 3 against a known Ace).
  let candidates = unlocked;
  const certainMin = certainRivalMinTotal(match, bot);
  const currentTotal = handTotal(bot.hand, fvm);
  if (match.stock.length > 0 && certainMin <= currentTotal) {
    candidates = unlocked.filter((entry) => {
      const withCard = [...bot.hand, entry.card];
      const bestAfter = bestDiscardOption(withCard, fvm);
      const resultingTotal = handTotal(withCard, fvm) - (bestAfter ? bestAfter.points : 0);
      return resultingTotal < certainMin || resultingTotal < currentTotal;
    });
    if (candidates.length === 0) {
      return { source: 'stock', trayCardId: null };
    }
  }

  let best = null;
  let bestUtil = -Infinity;

  for (const entry of candidates) {
    const u = evaluateTrayPickupUtility(bot.hand, entry.card, fvm);
    if (u > bestUtil) {
      bestUtil = u;
      best = entry;
    }
  }

  // Subtle human-like noise scaled by bot style
  const threshold = bot.style === 'counter' || bot.style === 'shark' ? 4.2 : 5.0;
  if (best && bestUtil >= threshold) {
    // Avoid giving away free low-card intel unless payoff is strong
    if (bestUtil >= 7 || rng() < 0.72) {
      return { source: 'tray', trayCardId: best.card.id };
    }
  }

  return { source: 'stock', trayCardId: null };
}

/**
 * Find the highest-value legal throw option in a hand (keeping low cards & preferring big melds).
 */
export function bestDiscardOption(hand, fvm = 'ten') {
  const melds = findAllMelds(hand, fvm);
  const candidates = [];

  for (const m of melds) {
    // Bonus for shedding multiple cards (shrinks hand toward 0 and speeds low Tractor calls!)
    const score = m.points + (m.cards.length - 1) * 1.4;
    candidates.push({ type: m.type, cards: m.cards, points: m.points, score });
  }

  for (const c of hand) {
    const pts = cardPointValue(c.rank, fvm);
    // Slightly protect cards that are part of an almost-run? Simple heuristic keeps low cards.
    const sameRankCount = hand.filter((x) => x.rank === c.rank).length;
    const keepPenalty = sameRankCount >= 2 ? -2.2 : 0;
    candidates.push({ type: 'single', cards: [c], points: pts, score: pts + keepPenalty });
  }

  candidates.sort((a, b) => b.score - a.score || b.points - a.points || b.cards.length - a.cards.length);
  return candidates[0];
}

/**
 * Step ②: Choose which card IDs to throw.
 */
export function botChooseThrow(match, bot, rng = Math.random) {
  if (!bot.hand || bot.hand.length === 0) return [];
  const fvm = match.config.faceValueMode;
  const best = bestDiscardOption(bot.hand, fvm);
  if (!best) return [bot.hand[0].id];

  // Small mistake / personality variance so relaxed games feel lively
  if (match.config.botPace === 'relaxed' && bot.style === 'steady' && rng() < 0.08 && bot.hand.length >= 2) {
    const sorted = [...bot.hand].sort((a, b) => cardPointValue(b.rank, fvm) - cardPointValue(a.rank, fvm));
    return [sorted[0].id];
  }

  return best.cards.map((c) => c.id);
}

/**
 * Sealed 3-second deck-out decision ('call' | 'pass').
 * Confirmed scoring: a strictly-lowest call at <=9 scores 0 (saving the whole
 * hand total versus nobody calling), a tied/beaten call scores flat 25, and
 * if nobody calls everyone scores their hand total. Calling at 4-9 is
 * therefore a genuine gamble with real upside, so personality thresholds
 * below are kept — except a call that public information proves will fail.
 */
export function botSealedDecision(match, bot, rng = Math.random) {
  if (!canPlayerCallTractor(match, bot)) return 'pass';
  const mySum = handTotal(bot.hand, match.config.faceValueMode);
  if (hasCertainRivalAtOrBelow(match, bot, mySum)) return 'pass';
  if (mySum <= 2) return 'call';
  if (mySum <= 4) return rng() < 0.9 ? 'call' : 'pass';
  if (mySum <= 6) return (bot.style === 'aggressive' ? 0.62 : 0.36) > rng() ? 'call' : 'pass';
  if (mySum <= 8 && bot.style === 'aggressive') return rng() < 0.22 ? 'call' : 'pass';
  return 'pass';
}
