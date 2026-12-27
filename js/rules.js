/**
 * TRACTOR — Draw First, Low Points Win
 * Pure, deterministic game rules & state transitions (zero DOM or audio coupling).
 */

import {
  SUITS,
  RANKS,
  RANK_LABELS,
  SUIT_META,
  CALL_THRESHOLD,
  UNDERCUT_PENALTY,
  DECKOUT_UNDERCUT_PENALTY,
  PURE_EMPTY_BONUS,
  LOW_CALL_BONUS,
  COMEBACK_BONUS,
  computeDeckCount,
  cardPointValue,
  pickOpponents,
  createRng,
} from './config.js';

/** Build N standard 52-card decks (no jokers). */
export function buildDeck(deckCount) {
  const cards = [];
  let seq = 1;
  for (let d = 0; d < deckCount; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        cards.push({
          id: `c${d}_${suit[0]}${rank}_${seq++}`,
          deck: d,
          suit,
          rank,
        });
      }
    }
  }
  return cards;
}

export function shuffleCards(cards, rng = Math.random) {
  const arr = [...cards];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function formatCard(card) {
  return `${RANK_LABELS[card.rank]}${SUIT_META[card.suit].symbol}`;
}

export function cardPoints(card, faceValueMode = 'ten') {
  return cardPointValue(card.rank, faceValueMode);
}

export function handTotal(hand, faceValueMode = 'ten') {
  let sum = 0;
  for (const c of hand) sum += cardPointValue(c.rank, faceValueMode);
  return sum;
}

export function sortHand(hand, mode = 'rank') {
  const arr = [...hand];
  if (mode === 'suit') {
    const suitOrder = { spades: 0, hearts: 1, clubs: 2, diamonds: 3 };
    arr.sort((a, b) => suitOrder[a.suit] - suitOrder[b.suit] || a.rank - b.rank || a.id.localeCompare(b.id));
  } else {
    const suitOrder = { spades: 0, hearts: 1, clubs: 2, diamonds: 3 };
    arr.sort((a, b) => a.rank - b.rank || suitOrder[a.suit] - suitOrder[b.suit] || a.id.localeCompare(b.id));
  }
  return arr;
}

/**
 * Validate a proposed throw (discard selection).
 * Legal throws:
 *  - Single card (any 1 card)
 *  - Set (2+ cards of the exact same rank)
 *  - Run (3+ consecutive same-suit cards, A-low only: A-2-3 valid, Q-K-A invalid, no duplicates)
 */
export function validateThrow(cards, faceValueMode = 'ten') {
  if (!Array.isArray(cards) || cards.length === 0) {
    return { valid: false, type: null, points: 0, reason: 'Select at least 1 card to throw.' };
  }
  // Ensure no duplicate card IDs
  const ids = new Set(cards.map((c) => c.id));
  if (ids.size !== cards.length) {
    return { valid: false, type: null, points: 0, reason: 'Duplicate card in selection.' };
  }

  const points = handTotal(cards, faceValueMode);

  if (cards.length === 1) {
    return { valid: true, type: 'single', label: `Single ${formatCard(cards[0])}`, points };
  }

  const firstRank = cards[0].rank;
  if (cards.every((c) => c.rank === firstRank)) {
    const lbl = cards.length === 2 ? 'Pair' : cards.length === 3 ? 'Trips' : `${cards.length}-of-a-Kind`;
    return {
      valid: true,
      type: 'set',
      label: `${lbl} of ${RANK_LABELS[firstRank]}s`,
      points,
    };
  }

  if (cards.length >= 3) {
    const firstSuit = cards[0].suit;
    if (cards.every((c) => c.suit === firstSuit)) {
      const sorted = [...cards].sort((a, b) => a.rank - b.rank);
      let consecutive = true;
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].rank !== sorted[i - 1].rank + 1) {
          consecutive = false;
          break;
        }
      }
      if (consecutive) {
        return {
          valid: true,
          type: 'run',
          label: `${cards.length}-Card Run (${RANK_LABELS[sorted[0].rank]}–${RANK_LABELS[sorted[sorted.length - 1].rank]}${SUIT_META[firstSuit].symbol})`,
          points,
        };
      }
    }
  }

  return {
    valid: false,
    type: null,
    points,
    reason: cards.length === 2
      ? 'Pairs must share the exact same rank.'
      : 'Throw a single, matching-rank set, or 3+ consecutive same-suit run.',
  };
}

/**
 * Find all legal multi-card melds (sets & runs) inside a hand — used by AI and hint highlights.
 */
export function findAllMelds(hand, faceValueMode = 'ten') {
  const melds = [];

  // 1. Sets (2+ same rank)
  const byRank = new Map();
  for (const c of hand) {
    if (!byRank.has(c.rank)) byRank.set(c.rank, []);
    byRank.get(c.rank).push(c);
  }
  for (const group of byRank.values()) {
    if (group.length >= 2) {
      melds.push({
        type: 'set',
        cards: [...group],
        points: handTotal(group, faceValueMode),
      });
    }
  }

  // 2. Runs (3+ consecutive same suit, unique ranks)
  const bySuit = new Map();
  for (const c of hand) {
    if (!bySuit.has(c.suit)) bySuit.set(c.suit, []);
    bySuit.get(c.suit).push(c);
  }
  for (const group of bySuit.values()) {
    const uniqueByRank = [];
    const seen = new Set();
    const sorted = [...group].sort((a, b) => a.rank - b.rank);
    for (const c of sorted) {
      if (!seen.has(c.rank)) {
        seen.add(c.rank);
        uniqueByRank.push(c);
      }
    }
    let start = 0;
    while (start < uniqueByRank.length) {
      let end = start;
      while (end + 1 < uniqueByRank.length && uniqueByRank[end + 1].rank === uniqueByRank[end].rank + 1) {
        end++;
      }
      const len = end - start + 1;
      if (len >= 3) {
        const runCards = uniqueByRank.slice(start, end + 1);
        melds.push({
          type: 'run',
          cards: runCards,
          points: handTotal(runCards, faceValueMode),
        });
      }
      start = end + 1;
    }
  }

  return melds.sort((a, b) => b.points - a.points || b.cards.length - a.cards.length);
}

/**
 * Create a brand-new Match state.
 */
export function createMatch(config, seed = Date.now()) {
  const rng = createRng(seed);
  const opponents = pickOpponents(config.playerCount, config.opponentSeed);

  const players = [
    {
      id: 'p0',
      seatIndex: 0,
      name: (config.playerName || 'You').trim() || 'You',
      emoji: '🤠',
      color: '#f5c451',
      isHuman: true,
      style: 'human',
      tagline: 'Table Host',
      hand: [],
      score: 0,
      roundDelta: 0,
      eliminated: false,
      roundsWon: 0,
      cleanCalls: 0,
      undercutsTaken: 0,
      undercutsScored: 0,
      bestRound: null,
      comebackActive: false,
      comebackCooldown: 0,
      streak: 0,
      knownByBots: {}, // cardId -> { rank, suit } when picked openly from tray
      turnsTakenThisRound: 0,
      lastAction: '',
    },
    ...opponents.map((bot, idx) => ({
      id: `p${idx + 1}`,
      seatIndex: idx + 1,
      name: bot.name,
      emoji: bot.emoji,
      color: bot.color,
      isHuman: false,
      style: bot.style,
      tagline: bot.tagline,
      hand: [],
      score: 0,
      roundDelta: 0,
      eliminated: false,
      roundsWon: 0,
      cleanCalls: 0,
      undercutsTaken: 0,
      undercutsScored: 0,
      bestRound: null,
      comebackActive: false,
      comebackCooldown: 0,
      streak: 0,
      knownByBots: {}, // cardId -> { rank, suit } when picked openly from tray
      turnsTakenThisRound: 0,
      lastAction: '',
    })),
  ];

  const match = {
    id: `m_${seed}`,
    seed,
    config: { ...config },
    roundNumber: 0,
    isSuddenDeath: false,
    suddenDeathHandSize: 5,
    suddenDeathContenders: null,
    starterSeatIndex: 0,
    dealerSeatIndex: 0,
    phase: 'lobby', // lobby | dealing | turn_draw | turn_throw | sealed_deckout | showdown | match_over
    activeSeatIndex: 0,
    turnNumber: 0,
    stock: [],
    tray: [], // Array of { id, ownerId, ownerName, ownerColor, cards: [], lockTurns: number, throwType, createdTurn }
    trayHistory: [], // Archived cards removed from tray to preserve exact card conservation
    totalDeckCards: 0,
    deckCount: 2,
    players,
    lastRoundSummary: null,
    roundHistory: [],
    matchWinnerIds: [],
    sealedCalls: {}, // playerId -> 'call' | 'pass'
    log: [],
    nextTraySeq: 1,
    nextLogSeq: 1,
  };

  return match;
}

export function getActivePlayers(match) {
  if (match.isSuddenDeath && Array.isArray(match.suddenDeathContenders)) {
    return match.players.filter((p) => match.suddenDeathContenders.includes(p.id));
  }
  return match.players.filter((p) => !p.eliminated);
}

export function getPlayerById(match, id) {
  return match.players.find((p) => p.id === id) || null;
}

export function getCurrentPlayer(match) {
  return match.players[match.activeSeatIndex] || null;
}

export function canPlayerCallTractor(match, player) {
  if (!player || player.eliminated) return false;
  if (match.isSuddenDeath && match.suddenDeathContenders && !match.suddenDeathContenders.includes(player.id)) {
    return false;
  }
  return handTotal(player.hand, match.config.faceValueMode) <= CALL_THRESHOLD;
}

export function addLog(match, text, tone = 'neutral') {
  const seq = match.nextLogSeq = (match.nextLogSeq || 0) + 1;
  match.log.unshift({
    id: `${match.roundNumber}_${match.turnNumber}_${seq}`,
    round: match.roundNumber,
    text,
    tone,
  });
  if (match.log.length > 40) match.log.length = 40;
}

/**
 * Total card conservation count (must ALWAYS equal match.totalDeckCards).
 */
export function countAllCards(match) {
  let total = match.stock.length + match.trayHistory.length;
  for (const p of match.players) total += p.hand.length;
  for (const batch of match.tray) total += batch.cards.length;
  return total;
}

/**
 * Deal a fresh round (or sudden-death tiebreaker round).
 */
export function startRound(match, options = {}) {
  const rng = createRng((match.seed + match.roundNumber * 7919 + 1337) >>> 0);
  match.roundNumber += 1;

  const isSD = Boolean(options.suddenDeath);
  match.isSuddenDeath = isSD;
  if (isSD) {
    match.suddenDeathContenders = options.contenders ? [...options.contenders] : match.suddenDeathContenders;
    match.suddenDeathHandSize = options.handSize || 5;
  } else {
    match.suddenDeathContenders = null;
  }

  const participants = getActivePlayers(match);
  const handSize = isSD ? match.suddenDeathHandSize : match.config.handSize;

  // Compute deck scaling using active participants (or full table on round 1 so preview math matches exact 4p/8c -> 2 decks, 71 stock!)
  const deckBaseCount = isSD ? participants.length : Math.max(participants.length, match.roundNumber === 1 ? match.players.length : participants.length);
  const deckCount = computeDeckCount(deckBaseCount, handSize);
  const fullDeck = shuffleCards(buildDeck(deckCount), rng);

  match.deckCount = deckCount;
  match.totalDeckCards = fullDeck.length;
  match.stock = fullDeck;
  match.tray = [];
  match.trayHistory = [];
  match.turnNumber = 0;
  match.sealedCalls = {};
  match.lastRoundSummary = null;

  // Compute Comeback Hand eligibility (only outside sudden death, from round 2+)
  const cap = match.config.matchCap;
  const minScore = Math.min(...participants.map((p) => p.score));
  for (const p of match.players) {
    p.hand = [];
    p.roundDelta = 0;
    p.knownByBots = {};
    p.turnsTakenThisRound = 0;
    p.lastAction = '';
    p.comebackActive = false;
    if (p.comebackCooldown > 0) p.comebackCooldown -= 1;

    if (!isSD && match.roundNumber >= 2 && !p.eliminated && p.comebackCooldown === 0) {
      const gap = p.score - minScore;
      if (p.score >= cap * 0.65 && gap >= 25) {
        p.comebackActive = true;
      }
    }
  }

  // Deal cards round-robin
  for (let r = 0; r < handSize; r++) {
    for (const p of participants) {
      const card = match.stock.pop();
      if (card) p.hand.push(card);
    }
  }

  // Sort human hand nicely if autoSort is enabled
  for (const p of participants) {
    if (p.isHuman && match.config.autoSort) {
      p.hand = sortHand(p.hand, 'rank');
    } else if (!p.isHuman) {
      p.hand = sortHand(p.hand, 'rank');
    }
  }

  // Flip 1 initial unlocked public tray card
  const starterCard = match.stock.pop();
  if (starterCard) {
    match.tray.push({
      id: `tray_${match.nextTraySeq++}`,
      ownerId: null,
      ownerName: 'Opening flip',
      ownerColor: '#f5c451',
      cards: [starterCard],
      lockTurns: 0, // Opening flip starts unlocked!
      throwType: 'opening',
      createdTurn: 0,
    });
  }

  // Pick first active seat
  const participantSeats = participants.map((p) => p.seatIndex);
  if (!participantSeats.includes(match.starterSeatIndex)) {
    match.starterSeatIndex = participantSeats[0];
  }
  match.activeSeatIndex = match.starterSeatIndex;
  match.dealerSeatIndex = participantSeats[(participantSeats.indexOf(match.activeSeatIndex) - 1 + participantSeats.length) % participantSeats.length];
  match.phase = 'turn_draw';

  const label = isSD
    ? `⚡ SUDDEN DEATH (${handSize} cards) — ${participants.map((p) => p.name).join(' vs ')}`
    : `Round ${match.roundNumber} dealt · ${deckCount} ${deckCount === 1 ? 'deck' : 'decks'} · ${match.stock.length} stock`;
  addLog(match, label, isSD ? 'gold' : 'info');

  return {
    roundNumber: match.roundNumber,
    deckCount,
    stockCount: match.stock.length,
    isSuddenDeath: isSD,
    handSize,
    participants: participants.map((p) => p.id),
    openingCard: starterCard,
  };
}

/**
 * List unlocked cards currently grabbable from the public tray.
 */
export function getUnlockedTrayCards(match) {
  const result = [];
  for (const batch of match.tray) {
    if (batch.lockTurns <= 0) {
      for (const card of batch.cards) {
        result.push({ batchId: batch.id, card, ownerId: batch.ownerId, ownerName: batch.ownerName });
      }
    }
  }
  return result;
}

export function getTrayCardCount(match) {
  let n = 0;
  for (const b of match.tray) n += b.cards.length;
  return n;
}

/**
 * Decrement lock timers when a turn finishes.
 * A newly discarded batch starts with lockTurns = 1:
 *  - Player A throws batch X with lockTurns = 1; turn advances without decrementing X.
 *  - On Player B's turn: X has lockTurns === 1 -> Player B sees 🔒 LOCKED (cannot grab X).
 *  - When Player B throws batch Y (lockTurns = 1), all earlier batches decrement (X: 1 -> 0, unlocks!).
 *  - On the next turn, X is open and grabbable while Y stays locked for 1 turn.
 */
export function tickTrayLocks(match, justCreatedBatchId = null) {
  const unlockedNow = [];
  for (const batch of match.tray) {
    if (batch.id === justCreatedBatchId) continue;
    if (batch.lockTurns > 0) {
      batch.lockTurns -= 1;
      if (batch.lockTurns === 0) unlockedNow.push(batch);
    }
  }
  return unlockedNow;
}

/**
 * Prune oldest visible tray batches into trayHistory if tray grows huge (keeping card conservation exact).
 */
export function trimTrayVisible(match, maxBatches = 5) {
  while (match.tray.length > maxBatches) {
    // Prefer trimming oldest unlocked batch first; fallback to oldest batch
    const idx = match.tray.findIndex((b) => b.lockTurns <= 0);
    const removeAt = idx >= 0 ? idx : 0;
    const [removed] = match.tray.splice(removeAt, 1);
    match.trayHistory.push(...removed.cards);
  }
}

/**
 * Step ①: Draw 1 card from stock OR an unlocked tray card.
 */
export function performDraw(match, source, trayCardId = null) {
  if (match.phase !== 'turn_draw') {
    return { ok: false, error: 'Not in draw phase.' };
  }
  const player = getCurrentPlayer(match);
  if (!player) return { ok: false, error: 'No active player.' };

  let drawnCard = null;
  let fromBatchId = null;

  if (source === 'stock') {
    if (match.stock.length === 0) {
      return { ok: false, error: 'Stock is empty.' };
    }
    drawnCard = match.stock.pop();
    player.lastAction = 'Drew from stock';
    addLog(match, `${player.name} drew from stock.`, 'neutral');
  } else if (source === 'tray') {
    let foundBatch = null;
    let foundIdx = -1;
    for (const batch of match.tray) {
      const idx = batch.cards.findIndex((c) => c.id === trayCardId);
      if (idx !== -1) {
        if (batch.lockTurns > 0) {
          return { ok: false, error: 'That tray card is still locked for 1 turn.' };
        }
        foundBatch = batch;
        foundIdx = idx;
        break;
      }
    }
    if (!foundBatch) return { ok: false, error: 'Card not found on tray.' };
    [drawnCard] = foundBatch.cards.splice(foundIdx, 1);
    fromBatchId = foundBatch.id;
    // Remove empty batch
    if (foundBatch.cards.length === 0) {
      match.tray = match.tray.filter((b) => b.id !== foundBatch.id);
    }
    // Public pickup — bots know this card is in player's hand
    player.knownByBots[drawnCard.id] = { rank: drawnCard.rank, suit: drawnCard.suit };
    player.lastAction = `Took ${formatCard(drawnCard)}`;
    addLog(match, `${player.name} picked up ${formatCard(drawnCard)} from tray.`, 'info');
  } else {
    return { ok: false, error: 'Invalid draw source.' };
  }

  player.hand.push(drawnCard);
  match.phase = 'turn_throw';
  return { ok: true, card: drawnCard, source, fromBatchId, stockEmpty: match.stock.length === 0 };
}

/**
 * Step ②: Throw (discard) a valid single, set, or run onto the public tray.
 */
export function performThrow(match, cardIds) {
  if (match.phase !== 'turn_throw') {
    return { ok: false, error: 'Draw first before throwing.' };
  }
  const player = getCurrentPlayer(match);
  if (!player) return { ok: false, error: 'No active player.' };

  const cards = [];
  for (const id of cardIds) {
    const found = player.hand.find((c) => c.id === id);
    if (!found) return { ok: false, error: 'Card is not in your hand.' };
    cards.push(found);
  }

  const check = validateThrow(cards, match.config.faceValueMode);
  if (!check.valid) {
    return { ok: false, error: check.reason };
  }

  // Remove cards from hand and bot memory
  const idSet = new Set(cardIds);
  player.hand = player.hand.filter((c) => !idSet.has(c.id));
  for (const id of cardIds) delete player.knownByBots[id];

  // Add batch to tray — locked for 1 turn!
  const batch = {
    id: `tray_${match.nextTraySeq++}`,
    ownerId: player.id,
    ownerName: player.name,
    ownerColor: player.color,
    cards: cards.sort((a, b) => a.rank - b.rank),
    lockTurns: 1,
    throwType: check.type,
    label: check.label,
    createdTurn: match.turnNumber,
  };
  match.tray.push(batch);
  player.turnsTakenThisRound += 1;
  player.lastAction = `Threw ${cards.map(formatCard).join(' ')}`;

  const tone = check.type === 'single' ? 'neutral' : 'gold';
  addLog(match, `${player.name} threw ${cards.map(formatCard).join(' ')}${check.type !== 'single' ? ` (${check.type.toUpperCase()})` : ''}.`, tone);

  // Unlock previous locked tray batches, keep newly created batch locked
  const unlockedNow = tickTrayLocks(match, batch.id);
  trimTrayVisible(match, 5);

  match.turnNumber += 1;

  // Check instant EMPTY HAND win!
  if (player.hand.length === 0) {
    addLog(match, `🔥 ${player.name} emptied their hand for a PURE ZERO finish!`, 'gold');
    const summary = resolveShowdown(match, { mode: 'empty_hand', callerId: player.id });
    return { ok: true, batch, validation: check, unlockedNow, trigger: 'empty_hand', summary };
  }

  // Check DECK-OUT trigger (stock empty -> 3-second sealed calls!)
  if (match.stock.length === 0) {
    match.phase = 'sealed_deckout';
    match.sealedCalls = {};
    addLog(match, '🔒 Stock exhausted! Sealed 3-second Tractor calls open!', 'warn');
    return { ok: true, batch, validation: check, unlockedNow, trigger: 'sealed_deckout' };
  }

  // Advance to next active seat
  advanceTurnSeat(match);
  match.phase = 'turn_draw';

  // Auto-sort human hand? Leave order stable after throw (human can sort on demand or toggle)
  return { ok: true, batch, validation: check, unlockedNow, trigger: 'next_turn' };
}

export function advanceTurnSeat(match) {
  const participants = getActivePlayers(match);
  if (participants.length === 0) return;
  const seats = participants.map((p) => p.seatIndex).sort((a, b) => a - b);
  const pos = seats.indexOf(match.activeSeatIndex);
  match.activeSeatIndex = seats[(pos + 1) % seats.length];
}

/**
 * Call TRACTOR! at the start of your turn (before drawing) when holding <= 9 points.
 */
export function performCallTractor(match) {
  if (match.phase !== 'turn_draw') {
    return { ok: false, error: 'You can only call Tractor at the start of your turn before drawing.' };
  }
  const player = getCurrentPlayer(match);
  if (!canPlayerCallTractor(match, player)) {
    return { ok: false, error: `Hold ${CALL_THRESHOLD} or less to call TRACTOR!` };
  }
  const total = handTotal(player.hand, match.config.faceValueMode);
  addLog(match, `📣 ${player.name} called TRACTOR with ${total} pts!`, 'gold');
  const summary = resolveShowdown(match, { mode: 'call', callerId: player.id });
  return { ok: true, summary };
}

/**
 * Record a sealed deck-out decision ('call' | 'pass') for a player.
 */
export function submitSealedDecision(match, playerId, decision) {
  if (match.phase !== 'sealed_deckout') return false;
  const player = getPlayerById(match, playerId);
  if (!player) return false;
  const eligible = canPlayerCallTractor(match, player);
  match.sealedCalls[playerId] = eligible && decision === 'call' ? 'call' : 'pass';
  return true;
}

/**
 * Finalize the sealed 3-second deck-out phase once all decisions are locked (or timer expires).
 */
export function finalizeSealedDeckout(match) {
  if (match.phase !== 'sealed_deckout') return null;
  const participants = getActivePlayers(match);
  for (const p of participants) {
    if (!match.sealedCalls[p.id]) {
      match.sealedCalls[p.id] = 'pass';
    }
  }
  const callers = participants.filter((p) => match.sealedCalls[p.id] === 'call').map((p) => p.id);
  if (callers.length > 0) {
    const names = callers.map((id) => getPlayerById(match, id).name).join(', ');
    addLog(match, `Sealed reveal — TRACTOR called by: ${names}!`, 'gold');
  } else {
    addLog(match, 'Sealed reveal — nobody called Tractor! Pure showdown.', 'info');
  }
  return resolveShowdown(match, { mode: 'deckout', callers });
}

/**
 * Resolve round scoring, bonuses, undercuts, comeback hands, eliminations, and sudden death.
 */
export function resolveShowdown(match, ctx) {
  const fvm = match.config.faceValueMode;
  const participants = getActivePlayers(match);
  const handSums = {};
  for (const p of participants) {
    handSums[p.id] = handTotal(p.hand, fvm);
  }
  const minSum = Math.min(...participants.map((p) => handSums[p.id]));
  const lowestIds = participants.filter((p) => handSums[p.id] === minSum).map((p) => p.id);

  const deltas = {};
  const badges = {};
  const resetEvents = [];
  let outcomeType = 'clean_call'; // clean_call | undercut | empty_hand | deckout_clean | deckout_undercut | deckout_pure
  let primaryCallerId = ctx.callerId || null;
  let winnerIds = [];

  for (const p of participants) {
    deltas[p.id] = handSums[p.id];
    badges[p.id] = [];
  }

  if (ctx.mode === 'empty_hand') {
    outcomeType = 'empty_hand';
    winnerIds = [ctx.callerId];
    const caller = getPlayerById(match, ctx.callerId);
    deltas[caller.id] = PURE_EMPTY_BONUS;
    badges[caller.id].push('EMPTY HAND -10');
    caller.cleanCalls += 1;
  } else if (ctx.mode === 'call') {
    const caller = getPlayerById(match, ctx.callerId);
    const callerSum = handSums[caller.id];
    const rivalsAtOrBelow = participants.filter((p) => p.id !== caller.id && handSums[p.id] <= callerSum);

    if (rivalsAtOrBelow.length === 0) {
      // Strictly lowest — CLEAN TRACTOR CALL!
      outcomeType = 'clean_call';
      winnerIds = [caller.id];
      deltas[caller.id] = callerSum <= 3 ? LOW_CALL_BONUS : 0;
      badges[caller.id].push(callerSum <= 3 ? 'LOW CALL -5' : 'TRACTOR! 0');
      caller.cleanCalls += 1;
    } else {
      // UNDERCUT! Exclude the caller from catchers even when tied for lowest hand sum!
      outcomeType = 'undercut';
      const catchers = lowestIds.filter((id) => id !== caller.id);
      const effectiveCatchers = catchers.length > 0 ? catchers : lowestIds;
      winnerIds = [...effectiveCatchers];
      deltas[caller.id] = callerSum + UNDERCUT_PENALTY;
      badges[caller.id].push(`UNDERCUT +${UNDERCUT_PENALTY}`);
      caller.undercutsTaken += 1;
      for (const id of effectiveCatchers) {
        deltas[id] = 0;
        badges[id].push('CAUGHT IT! 0');
        getPlayerById(match, id).undercutsScored += 1;
      }
    }
  } else {
    // Deck-out sealed showdown (confirmed rules):
    // - Nobody calls: everyone scores their hand total (lowest included).
    // - A call succeeds only if the caller is strictly lowest overall and <= CALL_THRESHOLD:
    //   caller scores flat 0 (no low bonus), non-callers score their hand totals.
    // - A call fails if any other player ties or beats the caller: failed caller
    //   scores flat DECKOUT_UNDERCUT_PENALTY (25).
    // - Multiple callers are judged individually. If every caller fails, all
    //   non-callers score 0; if one succeeds, non-callers score hand totals.
    const callers = ctx.callers || [];
    if (callers.length === 0) {
      outcomeType = 'deckout_pure';
      winnerIds = [...lowestIds];
      for (const id of lowestIds) {
        badges[id].push('LOWEST HAND');
      }
    } else {
      const callerSet = new Set(callers);
      const successfulCallerId = callers.find((cid) => {
        const cSum = handSums[cid];
        return cSum <= CALL_THRESHOLD &&
          participants.every((p) => p.id === cid || handSums[p.id] > cSum);
      }) || null;
      const failedCallerIds = callers.filter((cid) => cid !== successfulCallerId);
      primaryCallerId = successfulCallerId || callers[0];

      if (successfulCallerId) {
        outcomeType = 'deckout_clean';
        winnerIds = [successfulCallerId];
        deltas[successfulCallerId] = 0;
        badges[successfulCallerId].push('SEALED WIN 0');
        getPlayerById(match, successfulCallerId).cleanCalls += 1;
        // Non-callers keep their hand-total deltas (initialised above).
      } else {
        outcomeType = 'deckout_undercut';
        // Every caller failed: all non-callers score 0, and the lowest
        // non-caller(s) are the round winners (empty if everyone called).
        const nonCallerIds = participants.map((p) => p.id).filter((id) => !callerSet.has(id));
        for (const id of nonCallerIds) {
          deltas[id] = 0;
          badges[id].push('UNDERCUT 0');
        }
        if (nonCallerIds.length > 0) {
          const lowestNonCallerSum = Math.min(...nonCallerIds.map((id) => handSums[id]));
          winnerIds = nonCallerIds.filter((id) => handSums[id] === lowestNonCallerSum);
          for (const id of winnerIds) {
            getPlayerById(match, id).undercutsScored += 1;
          }
        } else {
          winnerIds = [];
        }
      }

      for (const cid of failedCallerIds) {
        deltas[cid] = DECKOUT_UNDERCUT_PENALTY;
        badges[cid].push(`SEALED MISS ${DECKOUT_UNDERCUT_PENALTY}`);
        getPlayerById(match, cid).undercutsTaken += 1;
      }
    }
  }

  // Apply Comeback Hand bonus (outside Sudden Death)
  if (!match.isSuddenDeath) {
    for (const p of participants) {
      if (p.comebackActive && winnerIds.includes(p.id) && deltas[p.id] <= 0) {
        deltas[p.id] += COMEBACK_BONUS;
        badges[p.id].push(`COMEBACK ${COMEBACK_BONUS}`);
        p.comebackCooldown = 2;
        addLog(match, `🔥 ${p.name} nailed their COMEBACK HAND (${COMEBACK_BONUS} pts)!`, 'gold');
      }
    }
  }

  // Update player totals, stats, streaks, and optional Lucky Reset
  const cap = match.config.matchCap;
  const newlyEliminated = [];

  if (!match.isSuddenDeath) {
    for (const p of participants) {
      p.roundDelta = deltas[p.id];
      const before = p.score;
      p.score = Math.max(0, p.score + deltas[p.id]);

      if (match.config.luckyReset && p.score > before && (p.score === 50 || p.score === 100)) {
        const hitVal = p.score;
        const nextVal = hitVal === 100 ? 50 : 0;
        p.score = nextVal;
        badges[p.id].push(`RESET → ${nextVal}!`);
        resetEvents.push({ playerId: p.id, from: hitVal, to: nextVal });
        addLog(match, `✨ ${p.name} hit exact ${hitVal} and reset to ${nextVal}!`, 'gold');
      }

      if (winnerIds.includes(p.id)) {
        p.roundsWon += 1;
        p.streak += 1;
      } else {
        p.streak = 0;
      }

      if (p.bestRound === null || deltas[p.id] < p.bestRound) {
        p.bestRound = deltas[p.id];
      }

      if (p.score >= cap && !p.eliminated) {
        p.eliminated = true;
        newlyEliminated.push(p.id);
        addLog(match, `💀 ${p.name} crossed ${cap} and is eliminated (${p.score} pts).`, 'danger');
      }
    }
  } else {
    // Sudden Death resolves directly by hand total (lowest wins crown; tie replays!)
    for (const p of participants) {
      p.roundDelta = deltas[p.id];
    }
  }

  // Determine next match phase
  let nextAction = 'next_round'; // next_round | sudden_death | match_over
  let nextSuddenDeathContenders = null;

  if (match.isSuddenDeath) {
    // Decide Sudden Death by resolved winners (respecting undercuts!), not raw handSums!
    const sdPool = winnerIds.length > 0 ? winnerIds : lowestIds;
    if (sdPool.length === 1) {
      nextAction = 'match_over';
      match.matchWinnerIds = [sdPool[0]];
      const champ = getPlayerById(match, sdPool[0]);
      addLog(match, `👑 ${champ.name} wins SUDDEN DEATH and takes the crown!`, 'gold');
    } else {
      nextAction = 'sudden_death';
      nextSuddenDeathContenders = [...sdPool];
      // Re-mark dropped multi-way contenders as eliminated for clean UI consistency
      for (const p of participants) {
        if (!sdPool.includes(p.id)) p.eliminated = true;
      }
      addLog(match, `⚡ Sudden Death TIE at ${minSum}! Replay incoming!`, 'warn');
    }
  } else {
    const survivors = match.players.filter((p) => !p.eliminated);
    if (survivors.length === 1) {
      nextAction = 'match_over';
      match.matchWinnerIds = [survivors[0].id];
      addLog(match, `👑 ${survivors[0].name} wins the match with ${survivors[0].score} pts!`, 'gold');
    } else if (survivors.length === 0) {
      // Everyone busted simultaneously — check lowest score among participants
      const lowestTotal = Math.min(...participants.map((p) => p.score));
      const tied = participants.filter((p) => p.score === lowestTotal).map((p) => p.id);
      if (tied.length === 1) {
        nextAction = 'match_over';
        match.matchWinnerIds = tied;
        const champ = getPlayerById(match, tied[0]);
        addLog(match, `👑 Photo finish! ${champ.name} wins with lowest total (${champ.score})!`, 'gold');
      } else {
        // Trigger SUDDEN DEATH tiebreaker!
        nextAction = 'sudden_death';
        nextSuddenDeathContenders = tied;
        // Keep tied players conceptually un-eliminated for sudden death
        for (const id of tied) {
          getPlayerById(match, id).eliminated = false;
        }
        addLog(match, `⚡ SUDDEN DEATH! Tied at ${lowestTotal} — sudden showdown!`, 'gold');
      }
    } else {
      // Also set starter for next round = lowest winner if still alive
      const nextStarter = winnerIds
        .map((id) => getPlayerById(match, id))
        .find((p) => p && !p.eliminated);
      match.starterSeatIndex = nextStarter ? nextStarter.seatIndex : survivors[0].seatIndex;
    }
  }

  const summary = {
    roundNumber: match.roundNumber,
    isSuddenDeath: match.isSuddenDeath,
    mode: ctx.mode,
    outcomeType,
    primaryCallerId,
    callers: ctx.callers || (ctx.callerId ? [ctx.callerId] : []),
    winnerIds,
    minSum,
    handSums,
    deltas,
    badges,
    newlyEliminated,
    resetEvents,
    nextAction,
    nextSuddenDeathContenders,
    rows: participants
      .map((p) => ({
        playerId: p.id,
        name: p.name,
        emoji: p.emoji,
        color: p.color,
        isHuman: p.isHuman,
        hand: [...p.hand],
        handSum: handSums[p.id],
        delta: deltas[p.id],
        newScore: p.score,
        badges: badges[p.id],
        eliminated: p.eliminated,
        isWinner: winnerIds.includes(p.id),
        called: (ctx.callers || (ctx.callerId ? [ctx.callerId] : [])).includes(p.id),
      }))
      .sort((a, b) => a.handSum - b.handSum || a.delta - b.delta),
  };

  match.lastRoundSummary = summary;
  match.roundHistory.push({
    roundNumber: match.roundNumber,
    isSuddenDeath: match.isSuddenDeath,
    outcomeType,
    winnerIds,
    deltas: { ...deltas },
    scoresAfter: Object.fromEntries(match.players.map((p) => [p.id, p.score])),
  });
  if (match.roundHistory.length > 100) match.roundHistory.shift();

  match.phase = nextAction === 'match_over' ? 'match_over' : 'showdown';
  return summary;
}
