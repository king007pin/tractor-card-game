/**
 * TRACTOR — Main Application Controller
 * Coordinates lobby, turn loop, epoch-safe bot scheduler, animations, Web Audio foley,
 * sealed 3-second deck-out countdown, slow-roll showdown reveal, Rabbit Hunt & recap sharing.
 */

import {
  BOT_PACES,
  SEALED_CALL_MS,
  encodeRoomCode,
  decodeRoomCode,
  clamp,
} from './config.js';

import {
  createMatch,
  startRound,
  performDraw,
  performThrow,
  performCallTractor,
  submitSealedDecision,
  finalizeSealedDeckout,
  sortHand,
  findAllMelds,
  getCurrentPlayer,
  getActivePlayers,
  getPlayerById,
  validateThrow,
  addLog,
} from './rules.js';

import {
  botShouldCallTractor,
  botChooseDraw,
  botChooseThrow,
  botSealedDecision,
  bestDiscardOption,
} from './ai.js';

import {
  loadPrefs,
  savePrefs,
  loadStats,
  recordRoundStats,
  recordMatchResult,
  saveLocalRoom,
  loadLocalRoom,
} from './storage.js';

import { audio } from './audio.js';
import { vfx } from './vfx.js';
import { layout } from './device.js';
import {
  applyThemePrefs,
  renderHeroFan,
  mountAmbientMotes,
  renderSeatPeekCard,
  showBotReaction,
  renderLobby,
  renderTable,
  renderSealedOverlay,
  createCardElement,
  cardInnerHtml,
  buildMatchRecapText,
  escapeHtml,
  showToast,
} from './ui.js';

const app = {
  prefs: loadPrefs(),
  stats: loadStats(),
  match: null,
  epoch: 0, // Monotonic cancellation token to prevent stale async timers
  sealedInterval: null,
  unlockTimer: null,
  lastHoverSoundAt: 0,
  lastKnockAt: 0,
  lastEmoteAt: 0,
  lastRerollAt: 0,
  uiState: {
    selectedCardIds: new Set(),
    justDrawnCardId: null,
    justUnlockedIds: new Set(),
  },
};

function sleep(ms, myEpoch) {
  return new Promise((resolve) => {
    setTimeout(() => resolve(myEpoch === app.epoch), ms);
  });
}

function centerOf(el) {
  if (!el) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function setPref(patch, { rerenderLobby = true, toast = null } = {}) {
  app.prefs = { ...app.prefs, ...patch };
  savePrefs(app.prefs);
  audio.setEnabled(app.prefs.sound);
  vfx.setReducedMotion(app.prefs.reducedMotion);
  applyThemePrefs(app.prefs);
  if (rerenderLobby && !app.match) {
    renderLobby(app.prefs, app.stats, lobbyHandlers);
  }
  if (toast) showToast(toast);
}

const lobbyHandlers = {
  onReroll() {
    const now = performance.now();
    if (now - app.lastRerollAt < 250) return;
    app.lastRerollAt = now;
    audio.unlock();
    audio.shuffle();
    const nextSeed = Math.floor(Math.random() * 32000) + 1;
    setPref({ opponentSeed: nextSeed });
  },
  onHandSize(val) {
    audio.unlock();
    audio.click();
    setPref({ handSize: val });
  },
  onMatchCap(val) {
    audio.unlock();
    audio.click();
    setPref({ matchCap: val });
  },
  onBotPace(val) {
    audio.unlock();
    audio.click();
    setPref({ botPace: val });
  },
};

const tableHandlers = {
  onInspectSeat(playerId) {
    audio.unlock();
    audio.click();
    if (!app.match) return;
    const p = getPlayerById(app.match, playerId);
    renderSeatPeekCard(p, app.match);
  },
  onCardHover() {
    const now = performance.now();
    if (now - app.lastHoverSoundAt > 50) {
      app.lastHoverSoundAt = now;
      audio.hover();
    }
  },
  onToggleCard(cardId) {
    audio.unlock();
    if (app.uiState.selectedCardIds.has(cardId)) {
      app.uiState.selectedCardIds.delete(cardId);
      audio.select(false);
    } else {
      app.uiState.selectedCardIds.add(cardId);
      audio.select(true);
    }
    refreshTable();
  },
  async onDrawTray(cardId, cardEl) {
    audio.unlock();
    if (!app.match) return;
    const current = getCurrentPlayer(app.match);
    if (!current || !current.isHuman || app.match.phase !== 'turn_draw') return;

    const fromRect = cardEl ? cardEl.getBoundingClientRect() : null;
    const res = performDraw(app.match, 'tray', cardId);
    if (!res.ok) {
      audio.error();
      showToast(res.error, 'warn');
      return;
    }

    audio.draw(true);
    app.uiState.justDrawnCardId = res.card.id;
    app.uiState.selectedCardIds.clear();

    const myEpoch = app.epoch;
    await vfx.flyCard({
      fromRect,
      toEl: document.getElementById('hand-cards'),
      cardHtml: cardInnerHtml(res.card),
      suit: res.card.suit,
      rank: res.card.rank,
      faceDown: false,
      duration: 290,
    });
    if (myEpoch !== app.epoch) return;

    checkDrawSynergy(app.match.players[0], res.card);
    refreshTable();
  },
};

function checkDrawSynergy(human, drawnCard) {
  if (!drawnCard) return;
  const melds = findAllMelds(human.hand, app.match.config.faceValueMode);
  const formsMeld = melds.some((m) => m.cards.some((c) => c.id === drawnCard.id));
  if (formsMeld) {
    audio.synergy();
    const pos = centerOf(document.getElementById('hand-cards'));
    vfx.burstSparks(pos.x, pos.y - 24, { count: 14, speed: 180 });
    vfx.floatText(pos.x, pos.y - 44, '✨ New Meld!', 'emerald');
  }
}

function refreshTable() {
  if (!app.match) return;
  renderTable(app.match, app.uiState, tableHandlers);
}

function setScoreDropdownOpen(open) {
  const btn = document.getElementById('btn-score-dropdown');
  const panel = document.getElementById('score-dropdown-panel');
  if (!btn || !panel) return;
  panel.classList.toggle('hidden', !open);
  btn.setAttribute('aria-expanded', String(open));
}

function showView(viewName) {
  const isTable = viewName === 'table';
  document.getElementById('lobby-view').classList.toggle('hidden', isTable);
  document.getElementById('table-view').classList.toggle('hidden', !isTable);
  document.getElementById('btn-back-lobby').classList.toggle('hidden', !isTable);
  document.getElementById('btn-toggle-drawer').classList.toggle('hidden', !isTable);
  setScoreDropdownOpen(false);
  if (!isTable) {
    document.getElementById('scoreboard-drawer').classList.remove('is-open');
    document.getElementById('sealed-overlay').classList.add('hidden');
    document.getElementById('showdown-modal').classList.add('hidden');
    vfx.clear();
  }
}

function cancelPendingAsync() {
  app.epoch += 1;
  if (app.sealedInterval) {
    clearInterval(app.sealedInterval);
    app.sealedInterval = null;
  }
  if (app.unlockTimer) {
    clearTimeout(app.unlockTimer);
    app.unlockTimer = null;
  }
  vfx.clear();
}

function scheduleUnlockFlash(unlockedBatches, myEpoch) {
  if (!unlockedBatches || unlockedBatches.length === 0) return;
  if (app.unlockTimer) clearTimeout(app.unlockTimer);
  app.uiState.justUnlockedIds = new Set(unlockedBatches.map((b) => b.id));
  app.unlockTimer = setTimeout(() => {
    app.unlockTimer = null;
    if (myEpoch !== app.epoch) return;
    app.uiState.justUnlockedIds.clear();
  }, 780);
}

function startNewMatch() {
  audio.unlock();
  cancelPendingAsync();
  document.getElementById('scoreboard-drawer').classList.remove('is-open');
  setScoreDropdownOpen(false);
  const code = encodeRoomCode(app.prefs);
  saveLocalRoom(code, app.prefs);

  app.match = createMatch({ ...app.prefs }, Date.now());
  app.uiState.selectedCardIds.clear();
  app.uiState.justDrawnCardId = null;
  app.uiState.justUnlockedIds.clear();

  showView('table');
  beginRound({ suddenDeath: false });
}

async function beginRound(options = {}) {
  cancelPendingAsync();
  const myEpoch = app.epoch;

  app.uiState.selectedCardIds.clear();
  app.uiState.justDrawnCardId = null;
  app.uiState.justUnlockedIds.clear();
  document.getElementById('showdown-modal').classList.add('hidden');
  document.getElementById('sealed-overlay').classList.add('hidden');
  setScoreDropdownOpen(false);

  const info = startRound(app.match, options);
  // Lock human/bot input while dealing cascade animates to prevent duplicate advanceLoop!
  app.match.phase = 'dealing';
  refreshTable();

  if (info.isSuddenDeath) {
    audio.suddenDeath();
    vfx.shakeTable('hard');
    vfx.pulseVignette('gold');
    vfx.floatText(window.innerWidth / 2, window.innerHeight * 0.34, '⚡ SUDDEN DEATH!', 'gold');
  } else {
    audio.shuffle();
  }

  // Dealing cascade animation (capped audio cues & epoch-safe timers so 12p never hisses or leaks!)
  const stockEl = document.getElementById('btn-draw-stock');
  const active = getActivePlayers(app.match);
  const flyJobs = [];
  const dealWaves = app.prefs.reducedMotion ? 0 : Math.min(3, info.handSize);
  let soundCount = 0;
  for (let w = 0; w < dealWaves; w++) {
    active.forEach((p, idx) => {
      const targetEl = p.isHuman
        ? document.getElementById('hand-cards')
        : document.getElementById(`seat-${p.id}`);
      const delay = (w * active.length + idx) * (app.match.config.botPace === 'fast' ? 20 : 34);
      if (soundCount < 7 && (idx % Math.max(1, Math.floor(active.length / 3)) === 0)) {
        soundCount += 1;
        setTimeout(() => {
          if (myEpoch !== app.epoch) return;
          audio.dealCard(0, 0.92 + (soundCount % 4) * 0.06);
        }, delay);
      }
      flyJobs.push(
        vfx.flyCard({
          fromEl: stockEl,
          toEl: targetEl,
          faceDown: true,
          duration: 260,
          delay,
          rotation: (Math.random() - 0.5) * 18,
        })
      );
    });
  }

  // Notify Comeback Hand aura
  if (app.match.players[0].comebackActive) {
    setTimeout(() => {
      if (myEpoch !== app.epoch) return;
      audio.comeback();
      vfx.pulseVignette('emerald');
      showToast('🔥 Comeback Hand active! Win this round for −15 pts!', 'gold');
    }, 320);
  }

  await Promise.all(flyJobs);
  if (myEpoch !== app.epoch) return;

  app.match.phase = 'turn_draw';
  refreshTable();
  advanceLoop(myEpoch);
}

async function handleHumanDrawStock() {
  audio.unlock();
  if (!app.match) return;
  const current = getCurrentPlayer(app.match);
  if (!current || !current.isHuman || app.match.phase !== 'turn_draw') return;

  const stockEl = document.getElementById('btn-draw-stock');
  const res = performDraw(app.match, 'stock');
  if (!res.ok) {
    audio.error();
    showToast(res.error, 'warn');
    return;
  }

  audio.draw(false);
  app.uiState.justDrawnCardId = res.card.id;
  app.uiState.selectedCardIds.clear();

  const myEpoch = app.epoch;
  await vfx.flyCard({
    fromEl: stockEl,
    toEl: document.getElementById('hand-cards'),
    faceDown: true,
    duration: 260,
  });
  if (myEpoch !== app.epoch) return;

  checkDrawSynergy(app.match.players[0], res.card);
  refreshTable();
}

async function handleHumanThrow() {
  audio.unlock();
  if (!app.match) return;
  const current = getCurrentPlayer(app.match);
  if (!current || !current.isHuman || app.match.phase !== 'turn_throw') return;

  const ids = [...app.uiState.selectedCardIds];
  const human = app.match.players[0];
  const cards = human.hand.filter((c) => ids.includes(c.id));
  const check = validateThrow(cards, app.match.config.faceValueMode);
  if (!check.valid) {
    audio.error();
    showToast(check.reason, 'warn');
    return;
  }

  const fromEl = document.getElementById('hand-cards');
  const toEl = document.getElementById('tray-slots');

  const res = performThrow(app.match, ids);
  if (!res.ok) {
    audio.error();
    showToast(res.error, 'warn');
    return;
  }

  app.uiState.selectedCardIds.clear();
  app.uiState.justDrawnCardId = null;

  // Audio & VFX scaled by throw size/type
  audio.throwCards(cards.length, res.validation.type);
  audio.lock();
  const myEpoch = app.epoch;
  if (res.unlockedNow.length > 0) {
    audio.unlockTray();
    scheduleUnlockFlash(res.unlockedNow, myEpoch);
  }

  const trayCenter = centerOf(toEl);
  if (res.validation.type !== 'single') {
    vfx.shakeTable('normal');
    vfx.burstSparks(trayCenter.x, trayCenter.y, { count: 22, speed: 240 });
    vfx.floatText(trayCenter.x, trayCenter.y - 28, `${res.validation.type.toUpperCase()}! −${res.validation.points}`, 'gold');
  }

  await Promise.all(
    cards.slice(0, 4).map((card, i) =>
      vfx.flyCard({
        fromEl,
        toEl,
        cardHtml: cardInnerHtml(card),
        suit: card.suit,
        rank: card.rank,
        faceDown: false,
        duration: 280,
        delay: i * 45,
        rotation: (i - 1) * 7,
      })
    )
  );
  if (myEpoch !== app.epoch) return;

  refreshTable();
  handlePostThrowTrigger(res, myEpoch);
}

async function handleHumanCallTractor() {
  audio.unlock();
  if (!app.match) return;
  const current = getCurrentPlayer(app.match);
  if (!current || !current.isHuman || app.match.phase !== 'turn_draw') return;

  const res = performCallTractor(app.match);
  if (!res.ok) {
    audio.error();
    showToast(res.error, 'warn');
    return;
  }

  triggerCallVfx(res.summary);
  refreshTable();
  await presentShowdown(res.summary, app.epoch);
}

function triggerCallVfx(summary) {
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const isBad = summary.outcomeType === 'undercut' || summary.outcomeType === 'deckout_undercut';
  if (isBad) {
    audio.undercut();
    vfx.shakeTable('hard');
    vfx.pulseVignette('red');
    vfx.shockwave(cx, cy, { color: '#ef4444', endRadius: 340 });
    vfx.floatText(cx, cy - 30, '💥 UNDERCUT!', 'danger');
  } else {
    audio.callTractor();
    vfx.shakeTable('normal');
    vfx.pulseVignette('gold');
    vfx.shockwave(cx, cy, { color: '#f5c451', endRadius: 320 });
    vfx.burstSparks(cx, cy, { count: 38, speed: 340 });
    vfx.floatText(cx, cy - 30, summary.outcomeType === 'empty_hand' ? '🔥 EMPTY HAND −10!' : '📣 TRACTOR!', 'gold');
  }
  // Organic bot table reactions!
  if (app.match) {
    const myEpoch = app.epoch;
    const bots = getActivePlayers(app.match).filter((p) => !p.isHuman);
    bots.slice(0, 3).forEach((b, i) => {
      const emoji = isBad
        ? (summary.winnerIds.includes(b.id) ? '😈' : ['😱', '💥', '😮'][i % 3])
        : (summary.winnerIds.includes(b.id) ? '🔥' : ['👏', '😅', '🎩'][i % 3]);
      setTimeout(() => {
        if (myEpoch !== app.epoch) return;
        showBotReaction(b.id, emoji);
      }, 160 + i * 110);
    });
  }
}

async function handlePostThrowTrigger(res, myEpoch) {
  if (res.trigger === 'empty_hand') {
    triggerCallVfx(res.summary);
    await sleep(420, myEpoch);
    if (myEpoch !== app.epoch) return;
    await presentShowdown(res.summary, myEpoch);
    return;
  }
  if (res.trigger === 'sealed_deckout') {
    startSealedDeckout(myEpoch);
    return;
  }
  advanceLoop(myEpoch);
}

async function advanceLoop(myEpoch) {
  if (!app.match || myEpoch !== app.epoch) return;
  if (app.match.phase === 'showdown' || app.match.phase === 'match_over') return;
  if (app.match.phase === 'sealed_deckout') {
    startSealedDeckout(myEpoch);
    return;
  }

  const current = getCurrentPlayer(app.match);
  if (!current) return;

  refreshTable();

  if (current.isHuman && !current.eliminated) {
    audio.yourTurn();
    return;
  }

  // Bot turn
  const pace = BOT_PACES[app.match.config.botPace] || BOT_PACES.normal;
  const thinkMs = pace.thinkMin + Math.floor(Math.random() * (pace.thinkMax - pace.thinkMin));
  const ok1 = await sleep(thinkMs, myEpoch);
  if (!ok1 || !app.match) return;

  // Check if bot calls TRACTOR!
  if (botShouldCallTractor(app.match, current)) {
    const callRes = performCallTractor(app.match);
    if (callRes.ok) {
      triggerCallVfx(callRes.summary);
      refreshTable();
      await sleep(pace.revealPause, myEpoch);
      if (myEpoch !== app.epoch) return;
      await presentShowdown(callRes.summary, myEpoch);
      return;
    }
  }

  // Step ①: Bot draw
  const drawChoice = botChooseDraw(app.match, current);
  const seatEl = document.getElementById(`seat-${current.id}`);
  const stockEl = document.getElementById('btn-draw-stock');
  let trayEl = null;
  if (drawChoice.source === 'tray' && drawChoice.trayCardId) {
    trayEl = document.querySelector(`.tray-batch-cards [data-card-id="${drawChoice.trayCardId}"]`);
  }
  const drawRes = performDraw(app.match, drawChoice.source, drawChoice.trayCardId);
  if (!drawRes.ok) {
    // Emergency fallback to stock if tray pick vanished
    const fallback = performDraw(app.match, 'stock');
    if (!fallback.ok) {
      app.match.phase = 'sealed_deckout';
      startSealedDeckout(myEpoch);
      return;
    }
  } else {
    audio.draw(drawRes.source === 'tray');
    await vfx.flyCard({
      fromEl: drawRes.source === 'tray' && trayEl ? trayEl : stockEl,
      toEl: seatEl,
      cardHtml: drawRes.source === 'tray' ? cardInnerHtml(drawRes.card) : null,
      suit: drawRes.source === 'tray' ? drawRes.card.suit : null,
      rank: drawRes.source === 'tray' ? drawRes.card.rank : null,
      faceDown: drawRes.source !== 'tray',
      duration: 240,
    });
    if (myEpoch !== app.epoch) return;
  }

  refreshTable();

  // Step ②: Bot throw
  const ok2 = await sleep(pace.throwDelay, myEpoch);
  if (!ok2 || !app.match) return;

  let throwIds = botChooseThrow(app.match, current);
  let throwCards = current.hand.filter((c) => throwIds.includes(c.id));
  let throwRes = performThrow(app.match, throwIds);
  if (!throwRes.ok && current.hand.length > 0) {
    // Guaranteed recovery fallback: throw a single card
    throwIds = [current.hand[0].id];
    throwCards = [current.hand[0]];
    throwRes = performThrow(app.match, throwIds);
  }
  if (throwRes.ok) {
    audio.throwCards(throwCards.length, throwRes.validation.type);
    audio.lock();
    scheduleUnlockFlash(throwRes.unlockedNow, myEpoch);
    const trayElTarget = document.getElementById('tray-slots');
    await Promise.all(
      throwCards.slice(0, 3).map((card, i) =>
        vfx.flyCard({
          fromEl: seatEl,
          toEl: trayElTarget,
          cardHtml: cardInnerHtml(card),
          suit: card.suit,
          rank: card.rank,
          faceDown: false,
          duration: 240,
          delay: i * 35,
          rotation: (i - 1) * 7,
        })
      )
    );
    if (myEpoch !== app.epoch) return;
    refreshTable();
    await handlePostThrowTrigger(throwRes, myEpoch);
  }
}

/**
 * Sealed 3-second deck-out countdown phase!
 */
function startSealedDeckout(myEpoch) {
  if (app.sealedInterval) clearInterval(app.sealedInterval);
  const totalMs = SEALED_CALL_MS;
  const startAt = Date.now();
  let lastSec = 4;

  // Schedule bots to lock in secretly at staggered moments
  const bots = getActivePlayers(app.match).filter((p) => !p.isHuman);
  bots.forEach((bot) => {
    const delay = 400 + Math.random() * 1900;
    setTimeout(() => {
      if (myEpoch !== app.epoch || app.match?.phase !== 'sealed_deckout') return;
      submitSealedDecision(app.match, bot.id, botSealedDecision(app.match, bot));
    }, delay);
  });

  // If human is eliminated, auto-pass so countdown resolves swiftly
  if (app.match.players[0].eliminated) {
    submitSealedDecision(app.match, 'p0', 'pass');
  }

  const tick = () => {
    if (myEpoch !== app.epoch || !app.match || app.match.phase !== 'sealed_deckout') {
      clearInterval(app.sealedInterval);
      app.sealedInterval = null;
      return;
    }

    const elapsed = Date.now() - startAt;
    const remaining = Math.max(0, totalMs - elapsed);
    const allDone = getActivePlayers(app.match).every((p) => Boolean(app.match.sealedCalls[p.id]));

    if (remaining <= 0 || allDone) {
      clearInterval(app.sealedInterval);
      app.sealedInterval = null;
      document.getElementById('sealed-overlay').classList.add('hidden');
      const summary = finalizeSealedDeckout(app.match);
      if (summary) {
        triggerCallVfx(summary);
        refreshTable();
        presentShowdown(summary, myEpoch);
      }
      return;
    }

    const secCeil = Math.ceil(remaining / 1000);
    if (secCeil < lastSec && secCeil > 0) {
      lastSec = secCeil;
      audio.countdownTick(secCeil === 1);
    }

    const humanCommitted = Boolean(app.match.sealedCalls['p0']);
    renderSealedOverlay(app.match, remaining, totalMs, humanCommitted);
  };

  tick();
  app.sealedInterval = setInterval(tick, 75);
}

function commitHumanSealed(decision) {
  audio.unlock();
  if (!app.match || app.match.phase !== 'sealed_deckout') return;
  submitSealedDecision(app.match, 'p0', decision);
  audio.lock();
  // Ensure all remaining bots lock right after human commits for snappy pacing
  getActivePlayers(app.match)
    .filter((p) => !p.isHuman && !app.match.sealedCalls[p.id])
    .forEach((b) => submitSealedDecision(app.match, b.id, botSealedDecision(app.match, b)));
}

/**
 * Present slow-roll sequential showdown modal with near-miss sweat pause + Rabbit Hunt!
 */
async function presentShowdown(summary, myEpoch) {
  if (!app.match || myEpoch !== app.epoch) return;

  // Record persistent stats for human
  const humanRow = summary.rows.find((r) => r.isHuman);
  if (humanRow && !summary.isSuddenDeath) {
    const cleanCall = summary.mode === 'call' && summary.primaryCallerId === 'p0' && summary.outcomeType === 'clean_call';
    const undercutScored = (summary.outcomeType === 'undercut' || summary.outcomeType === 'deckout_undercut') && humanRow.isWinner ? 1 : 0;
    app.stats = recordRoundStats(app.stats, humanRow.delta, humanRow.badges, cleanCall, undercutScored);
  }
  if (summary.nextAction === 'match_over') {
    const won = app.match.matchWinnerIds.includes('p0');
    app.stats = recordMatchResult(app.stats, won);
    audio.victory();
    if (won) vfx.confetti(110);
  } else if (summary.newlyEliminated.includes('p0')) {
    audio.eliminated();
  }

  const modal = document.getElementById('showdown-modal');
  const banner = document.getElementById('showdown-banner');
  const titleEl = document.getElementById('showdown-title');
  const subEl = document.getElementById('showdown-subtitle');
  const rowsEl = document.getElementById('showdown-rows');
  const rabbitPanel = document.getElementById('rabbit-hunt-panel');
  const rabbitBtn = document.getElementById('btn-rabbit-hunt');
  const copyBtn = document.getElementById('btn-copy-recap');
  const lobbyBtn = document.getElementById('btn-showdown-lobby');
  const nextBtn = document.getElementById('btn-showdown-next');

  rabbitPanel.classList.add('hidden');
  rabbitBtn.classList.toggle('hidden', app.match.stock.length === 0);
  copyBtn.classList.toggle('hidden', summary.nextAction !== 'match_over');
  lobbyBtn.classList.toggle('hidden', summary.nextAction !== 'match_over');

  const isUndercut = summary.outcomeType === 'undercut' || summary.outcomeType === 'deckout_undercut';
  banner.className = `showdown-banner ${isUndercut ? 'is-undercut' : ''}`;

  const winners = summary.winnerIds.map((id) => getPlayerById(app.match, id)?.name).filter(Boolean).join(', ');
  const callerName = summary.primaryCallerId ? getPlayerById(app.match, summary.primaryCallerId)?.name : null;

  if (summary.nextAction === 'match_over') {
    const champNames = app.match.matchWinnerIds.map((id) => getPlayerById(app.match, id)?.name).join(' & ');
    titleEl.textContent = app.match.matchWinnerIds.includes('p0') ? '👑 VICTORY!' : `🏆 ${champNames} Wins!`;
    subEl.textContent = `Match complete after ${app.match.roundNumber} rounds.`;
    nextBtn.textContent = 'Play Again ↻';
  } else if (summary.nextAction === 'sudden_death') {
    titleEl.textContent = '⚡ SUDDEN DEATH!';
    subEl.textContent = `Tied contenders face off in a high-stakes showdown!`;
    nextBtn.textContent = 'Deal Sudden Death →';
  } else if (summary.outcomeType === 'empty_hand') {
    titleEl.textContent = `🔥 ${callerName} — Empty Hand!`;
    subEl.textContent = `Shed every last card for a −10 bonus!`;
    nextBtn.textContent = `Next Round (${app.match.roundNumber + 1}) →`;
  } else if (isUndercut) {
    titleEl.textContent = '💥 UNDERCUT!';
    subEl.textContent = winners
      ? `${winners} matched or beat the Tractor call!`
      : summary.outcomeType === 'deckout_undercut'
        ? 'Every sealed call failed!'
        : 'The Tractor call was matched or beaten!';
    nextBtn.textContent = `Next Round (${app.match.roundNumber + 1}) →`;
  } else if (summary.mode === 'deckout') {
    titleEl.textContent = '🔒 Sealed Deck-Out Reveal';
    subEl.textContent = `Lowest total: ${winners} (${summary.minSum} pts).`;
    nextBtn.textContent = `Next Round (${app.match.roundNumber + 1}) →`;
  } else {
    titleEl.textContent = `📣 ${callerName} wins TRACTOR!`;
    subEl.textContent = `Lowest hand at ${summary.minSum} pts.`;
    nextBtn.textContent = `Next Round (${app.match.roundNumber + 1}) →`;
  }

  // Slow-roll rows
  rowsEl.innerHTML = '';
  modal.classList.remove('hidden');

  const isFast = app.match.config.botPace === 'fast' || summary.rows.length >= 7;
  const baseStep = isFast ? 110 : 210;

  summary.rows.forEach((row, idx) => {
    const el = document.createElement('div');
    const rowUndercut = row.badges.some((b) => b.includes('UNDERCUT') || b.includes('MISS'));
    el.className = `showdown-row ${row.isWinner ? 'is-winner' : ''} ${rowUndercut ? 'is-undercut' : ''}`;
    el.style.animationDelay = `${idx * baseStep}ms`;

    const handDiv = document.createElement('div');
    handDiv.className = 'showdown-hand';
    if (row.hand.length === 0) {
      handDiv.innerHTML = '<span style="font-size:12px;color:#6ee7b7;font-weight:800;">EMPTY HAND (0 cards)</span>';
    } else {
      row.hand.forEach((c) => handDiv.appendChild(createCardElement(c)));
    }

    const deltaSign = row.delta > 0 ? `+${row.delta}` : String(row.delta);
    const deltaCls = row.delta <= 0 ? 'is-good' : rowUndercut ? 'is-bad' : '';
    const badgesHtml = row.badges
      .map((b) => `<span class="sd-badge ${b.includes('UNDERCUT') || b.includes('MISS') ? 'is-danger' : ''}">${escapeHtml(b)}</span>`)
      .join('');

    el.innerHTML = `
      <div>
        <div style="font-weight:700;font-size:13px;">${row.emoji} ${escapeHtml(row.name)}${row.isHuman ? ' <span style="color:var(--gold);">(you)</span>' : ''}</div>
        <div style="font-size:11px;color:var(--text-muted);">Hand: ${row.handSum} pts${row.eliminated ? ' · 💀 OUT' : ''}</div>
        ${badgesHtml ? `<div class="showdown-badges">${badgesHtml}</div>` : ''}
      </div>
    `;
    el.appendChild(handDiv);
    el.insertAdjacentHTML(
      'beforeend',
      `
      <div class="showdown-points">
        <div class="sd-delta ${deltaCls}">${deltaSign}</div>
        <div class="sd-total">Total: ${row.newScore}</div>
      </div>
    `
    );

    rowsEl.appendChild(el);
    setTimeout(() => {
      if (myEpoch !== app.epoch) return;
      audio.flipReveal(idx);
      if (row.delta < 0) audio.bonus();
    }, idx * baseStep);
  });
}

function handleRabbitHunt() {
  if (!app.match || app.match.stock.length === 0) return;
  audio.unlock();
  audio.rabbitPeek();
  const next3 = app.match.stock.slice(-3).reverse();
  const panel = document.getElementById('rabbit-hunt-panel');
  const wrap = document.getElementById('rabbit-hunt-cards');
  wrap.innerHTML = '';
  next3.forEach((c) => wrap.appendChild(createCardElement(c)));
  panel.classList.remove('hidden');
  document.getElementById('btn-rabbit-hunt').classList.add('hidden');
}

function handleKnockTable() {
  const now = performance.now();
  if (now - app.lastKnockAt < 600) return;
  app.lastKnockAt = now;
  audio.unlock();
  audio.knock();
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight * 0.62;
  vfx.shockwave(cx, cy, { color: 'rgba(245, 196, 81, 0.55)', endRadius: 110, duration: 0.35, lineWidth: 3 });
  vfx.floatText(cx, cy - 18, '👊 *knock knock*', 'gold');
  if (app.match) {
    addLog(app.match, `${app.match.players[0].name} knocked the table.`, 'neutral');
    refreshTable();
  }
}

function handleShowdownNext() {
  audio.unlock();
  audio.click();
  if (!app.match || !app.match.lastRoundSummary) return;
  const action = app.match.lastRoundSummary.nextAction;
  if (action === 'match_over') {
    startNewMatch();
  } else if (action === 'sudden_death') {
    beginRound({
      suddenDeath: true,
      contenders: app.match.lastRoundSummary.nextSuddenDeathContenders,
      handSize: app.match.isSuddenDeath ? 3 : 5,
    });
  } else {
    beginRound({ suddenDeath: false });
  }
}

function bindEvents() {
  // Header popovers & synced sound toggle
  const feltBtn = document.getElementById('btn-felt-menu');
  const feltPop = document.getElementById('theme-popover');
  feltBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.unlock();
    audio.click();
    const open = feltPop.classList.toggle('hidden') === false;
    feltBtn.setAttribute('aria-expanded', String(open));
  });
  feltPop.addEventListener('click', (e) => {
    e.stopPropagation();
    const sw = e.target.closest('[data-felt-choice]');
    if (sw) {
      audio.click();
      setPref({ feltTheme: sw.dataset.feltChoice });
    }
  });
  document.addEventListener('click', (e) => {
    if (!feltPop.classList.contains('hidden') && !feltPop.contains(e.target) && e.target !== feltBtn) {
      feltPop.classList.add('hidden');
      feltBtn.setAttribute('aria-expanded', 'false');
    }
  });

  // Single-source-of-truth sound toggle (header + lobby!)
  const toggleSound = () => {
    const next = !app.prefs.sound;
    setPref({ sound: next }, { rerenderLobby: false, toast: next ? 'Sound ON' : 'Sound muted' });
    if (next) {
      audio.unlock();
      audio.click();
    }
  };
  document.getElementById('btn-header-sound').addEventListener('click', toggleSound);
  document.getElementById('toggle-sound').addEventListener('change', (e) => {
    const next = Boolean(e.target.checked);
    setPref({ sound: next }, { rerenderLobby: false });
    if (next) {
      audio.unlock();
      audio.click();
    }
  });

  // 4-color suit toggle sync (also updates lobby room code!)
  const set4c = (val) => {
    audio.unlock();
    audio.click();
    setPref({ fourColor: Boolean(val) }, { rerenderLobby: !app.match });
    if (app.match) refreshTable();
  };
  document.getElementById('toggle-four-color').addEventListener('change', (e) => set4c(e.target.checked));
  document.getElementById('pop-four-color').addEventListener('change', (e) => set4c(e.target.checked));
  document.getElementById('pop-auto-sort').addEventListener('change', (e) => {
    audio.click();
    const val = Boolean(e.target.checked);
    setPref({ autoSort: val }, { rerenderLobby: false });
    if (app.match) app.match.config.autoSort = val;
  });
  document.getElementById('pop-reduced-motion').addEventListener('change', (e) => {
    setPref({ reducedMotion: Boolean(e.target.checked) }, { rerenderLobby: false });
  });

  // Rules modal
  const rulesModal = document.getElementById('rules-modal');
  const openRules = () => { audio.unlock(); audio.click(); rulesModal.classList.remove('hidden'); };
  const closeRules = () => { audio.click(); rulesModal.classList.add('hidden'); };
  document.getElementById('btn-rules').addEventListener('click', openRules);
  document.getElementById('btn-close-rules').addEventListener('click', closeRules);
  document.getElementById('btn-rules-ok').addEventListener('click', closeRules);
  rulesModal.addEventListener('click', (e) => { if (e.target === rulesModal) closeRules(); });

  // Lobby inputs
  document.getElementById('input-player-name').addEventListener('input', (e) => {
    const name = e.target.value.slice(0, 18);
    setPref({ playerName: name || 'You' });
  });
  document.getElementById('btn-players-minus').addEventListener('click', () => {
    audio.unlock();
    audio.click();
    setPref({ playerCount: clamp(app.prefs.playerCount - 1, 2, 12) });
  });
  document.getElementById('btn-players-plus').addEventListener('click', () => {
    audio.unlock();
    audio.click();
    setPref({ playerCount: clamp(app.prefs.playerCount + 1, 2, 12) });
  });

  // Optional house rules
  document.getElementById('btn-fv-ten').addEventListener('click', () => {
    audio.click();
    setPref({ faceValueMode: 'ten' });
  });
  document.getElementById('btn-fv-esc').addEventListener('click', () => {
    audio.click();
    setPref({ faceValueMode: 'escalating' });
  });
  document.getElementById('toggle-lucky-reset').addEventListener('change', (e) => {
    audio.click();
    setPref({ luckyReset: Boolean(e.target.checked) });
  });

  // Local Room Codes
  document.getElementById('btn-copy-code').addEventListener('click', async () => {
    audio.unlock();
    audio.click();
    const code = encodeRoomCode(app.prefs);
    saveLocalRoom(code, app.prefs);
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Copied room code ${code}!`, 'gold');
    } catch {
      showToast(`Room code: ${code}`, 'gold');
    }
  });
  document.getElementById('btn-load-room').addEventListener('click', () => {
    audio.unlock();
    const raw = document.getElementById('input-join-code').value;
    const clean = String(raw || '').toUpperCase().replace(/[\s-]+/g, '');
    const decoded = decodeRoomCode(clean);
    const saved = decoded ? loadLocalRoom(clean) : null;
    if (!decoded) {
      audio.error();
      showToast('Invalid room code — check all 6 characters.', 'danger');
      return;
    }
    audio.bonus();
    setPref(saved ? { ...decoded, ...saved } : decoded, { toast: `Loaded room ${clean}!` });
  });

  // Deal Me In
  document.getElementById('btn-deal-in').addEventListener('click', startNewMatch);

  // Top-left collapsible Score Dropdown (starts COLLAPSED by default!)
  const scoreBtn = document.getElementById('btn-score-dropdown');
  const scorePanel = document.getElementById('score-dropdown-panel');
  scoreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.unlock();
    audio.click();
    const willOpen = scorePanel.classList.contains('hidden');
    setScoreDropdownOpen(willOpen);
  });
  document.getElementById('btn-score-dd-log').addEventListener('click', () => {
    audio.click();
    setScoreDropdownOpen(false);
    drawer.classList.add('is-open');
  });
  document.addEventListener('click', (e) => {
    if (!scorePanel.classList.contains('hidden') && !scorePanel.contains(e.target) && e.target !== scoreBtn && !scoreBtn.contains(e.target)) {
      setScoreDropdownOpen(false);
    }
  });

  // Back to lobby / Drawer
  document.getElementById('btn-back-lobby').addEventListener('click', () => {
    audio.click();
    cancelPendingAsync();
    app.match = null;
    showView('lobby');
    renderLobby(app.prefs, app.stats, lobbyHandlers);
  });
  const drawer = document.getElementById('scoreboard-drawer');
  document.getElementById('btn-toggle-drawer').addEventListener('click', () => {
    audio.click();
    setScoreDropdownOpen(false);
    drawer.classList.toggle('is-open');
  });
  document.getElementById('btn-close-drawer').addEventListener('click', () => {
    audio.click();
    drawer.classList.remove('is-open');
  });

  // Table Controls
  document.getElementById('btn-draw-stock').addEventListener('click', handleHumanDrawStock);
  document.getElementById('btn-throw-cards').addEventListener('click', handleHumanThrow);
  document.getElementById('btn-call-tractor').addEventListener('click', handleHumanCallTractor);
  document.getElementById('btn-knock-table').addEventListener('click', handleKnockTable);

  // Interactive quick reaction popover
  const emoteBtn = document.getElementById('btn-emote-menu');
  const emotePop = document.getElementById('emote-popover');
  const seatPeek = document.getElementById('seat-peek-card');
  emoteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.unlock();
    audio.click();
    const willOpen = emotePop.classList.contains('hidden');
    emotePop.classList.toggle('hidden', !willOpen);
    emoteBtn.setAttribute('aria-expanded', String(willOpen));
  });
  emotePop.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.target.closest('[data-emote]');
    if (!btn) return;
    const now = performance.now();
    if (now - app.lastEmoteAt < 450) {
      emotePop.classList.add('hidden');
      emoteBtn.setAttribute('aria-expanded', 'false');
      return;
    }
    app.lastEmoteAt = now;
    audio.unlock();
    audio.synergy();
    const emoji = btn.dataset.emote;
    const label = btn.dataset.label;
    vfx.floatText(window.innerWidth / 2, window.innerHeight * 0.62, `${emoji} ${label}`, 'gold');
    if (app.match) {
      addLog(app.match, `${app.match.players[0].name}: ${emoji} ${label}`, 'neutral');
      refreshTable();
    }
    emotePop.classList.add('hidden');
    emoteBtn.setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('click', (e) => {
    if (!emotePop.classList.contains('hidden') && !emotePop.contains(e.target) && e.target !== emoteBtn) {
      emotePop.classList.add('hidden');
      emoteBtn.setAttribute('aria-expanded', 'false');
    }
    if (seatPeek && !seatPeek.classList.contains('hidden') && !seatPeek.contains(e.target)) {
      seatPeek.classList.add('hidden');
    }
  });

  // Subtle foil glare tracking on desktop pointer hover over cards
  document.addEventListener('pointermove', (e) => {
    if (app.prefs.reducedMotion || e.pointerType !== 'mouse') return;
    const card = e.target?.closest?.('.playing-card');
    if (!card || card.classList.contains('is-back')) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--glare-x', `${Math.round(((e.clientX - r.left) / r.width) * 100)}%`);
    card.style.setProperty('--glare-y', `${Math.round(((e.clientY - r.top) / r.height) * 100)}%`);
  }, { passive: true });

  document.getElementById('btn-sort-rank').addEventListener('click', () => {
    if (!app.match) return;
    audio.select(true);
    app.match.players[0].hand = sortHand(app.match.players[0].hand, 'rank');
    refreshTable();
  });
  document.getElementById('btn-sort-suit').addEventListener('click', () => {
    if (!app.match) return;
    audio.select(true);
    app.match.players[0].hand = sortHand(app.match.players[0].hand, 'suit');
    refreshTable();
  });
  document.getElementById('btn-clear-sel').addEventListener('click', () => {
    audio.select(false);
    app.uiState.selectedCardIds.clear();
    refreshTable();
  });
  document.getElementById('btn-hint-meld').addEventListener('click', () => {
    if (!app.match) return;
    const human = app.match.players[0];
    if (human.hand.length === 0) return;
    const best = bestDiscardOption(human.hand, app.match.config.faceValueMode);
    if (best) {
      audio.synergy();
      app.uiState.selectedCardIds = new Set(best.cards.map((c) => c.id));
      refreshTable();
    }
  });

  // Sealed Overlay Controls
  document.getElementById('btn-sealed-call').addEventListener('click', () => commitHumanSealed('call'));
  document.getElementById('btn-sealed-pass').addEventListener('click', () => commitHumanSealed('pass'));

  // Showdown Controls
  document.getElementById('btn-showdown-next').addEventListener('click', handleShowdownNext);
  document.getElementById('btn-showdown-lobby').addEventListener('click', () => {
    audio.click();
    cancelPendingAsync();
    app.match = null;
    showView('lobby');
    renderLobby(app.prefs, app.stats, lobbyHandlers);
  });
  document.getElementById('btn-rabbit-hunt').addEventListener('click', handleRabbitHunt);
  document.getElementById('btn-copy-recap').addEventListener('click', async () => {
    if (!app.match) return;
    const txt = buildMatchRecapText(app.match);
    try {
      await navigator.clipboard.writeText(txt);
      showToast('Match recap copied!', 'gold');
    } catch {
      console.log(txt);
      showToast('Recap logged to console.', 'info');
    }
  });

  // Keyboard shortcuts (safely guarded against text entry, open modals, overlays & focused controls!)
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    const isTextInput =
      tag === 'TEXTAREA' ||
      (tag === 'INPUT' && !['checkbox', 'radio', 'button'].includes(e.target.type));
    if (isTextInput) return;
    const key = e.key.toLowerCase();

    if (key === 'm') {
      toggleSound();
      return;
    }
    if (key === 'escape') {
      if (!rulesModal.classList.contains('hidden')) closeRules();
      else if (!feltPop.classList.contains('hidden')) {
        feltPop.classList.add('hidden');
        feltBtn.setAttribute('aria-expanded', 'false');
      } else if (!emotePop.classList.contains('hidden')) {
        emotePop.classList.add('hidden');
        emoteBtn.setAttribute('aria-expanded', 'false');
      } else if (seatPeek && !seatPeek.classList.contains('hidden')) {
        seatPeek.classList.add('hidden');
      } else if (!scorePanel.classList.contains('hidden')) {
        setScoreDropdownOpen(false);
      } else if (drawer.classList.contains('is-open')) {
        drawer.classList.remove('is-open');
      } else if (app.match && document.getElementById('sealed-overlay').classList.contains('hidden') && document.getElementById('showdown-modal').classList.contains('hidden')) {
        app.uiState.selectedCardIds.clear();
        refreshTable();
      }
      return;
    }

    // Block gameplay shortcuts while any modal/overlay is open!
    const modalOpen =
      !rulesModal.classList.contains('hidden') ||
      !document.getElementById('showdown-modal').classList.contains('hidden') ||
      !document.getElementById('sealed-overlay').classList.contains('hidden');
    if (!app.match || modalOpen) return;

    if (key === 'd') handleHumanDrawStock();
    else if (key === 't') handleHumanCallTractor();
    else if (key === 'k') handleKnockTable();
    else if (key === 'h') document.getElementById('btn-hint-meld').click();
    else if (key === 's') document.getElementById('btn-sort-rank').click();
    else if ((key === 'enter' || key === ' ') && app.match.phase === 'turn_throw') {
      if (e.target?.closest?.('button, summary, a')) return;
      e.preventDefault();
      handleHumanThrow();
    }
  });
}

function init() {
  // Honor OS prefers-reduced-motion if user hasn't explicitly toggled a saved pref
  try {
    if (!window.localStorage.getItem('tractor_prefs_v2') && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      app.prefs.reducedMotion = true;
    }
  } catch {
    // storage unavailable
  }

  layout.start();
  layout.onChange(() => {
    if (app.match) {
      const handEl = document.getElementById('hand-cards');
      layout.applyHandSizing(handEl, app.match.players[0].hand.length);
      refreshTable();
    }
    vfx.resize();
  });

  audio.setEnabled(app.prefs.sound);
  vfx.mount(document.getElementById('fx-canvas'));
  vfx.setReducedMotion(app.prefs.reducedMotion);
  applyThemePrefs(app.prefs);
  mountAmbientMotes();
  renderHeroFan((el) => {
    audio.unlock();
    audio.select(true);
    const p = centerOf(el);
    vfx.burstSparks(p.x, p.y - 12, { count: 12, speed: 150 });
  });
  renderLobby(app.prefs, app.stats, lobbyHandlers);
  bindEvents();
  showView('lobby');
}

init();
