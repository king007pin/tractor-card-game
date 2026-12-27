/**
 * TRACTOR — UI Rendering Layer
 * Renders lobby, elliptical 2–12 seat game table, interactive hand fan with combo/partner hints,
 * locked public tray, sealed 3-second deck-out countdown, slow-roll showdown with Rabbit Hunt,
 * scoreboard drawer, and match recap copy.
 */

import {
  RANK_LABELS,
  SUIT_META,
  HAND_SIZES,
  MATCH_LENGTHS,
  BOT_PACES,
  FELT_THEMES,
  CALL_THRESHOLD,
  HUMAN_AVATAR,
  computeDeckBreakdown,
  cardPointValue,
  pickOpponents,
  encodeRoomCode,
} from './config.js';

import {
  handTotal,
  validateThrow,
  formatCard,
  getCurrentPlayer,
  canPlayerCallTractor,
  getActivePlayers,
} from './rules.js';

import { layout } from './device.js';

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function cardInnerHtml(card) {
  const rank = RANK_LABELS[card.rank];
  const sym = SUIT_META[card.suit].symbol;
  const center = card.rank >= 11 ? rank : sym;
  return `
    <span class="card-corner top">
      <span class="card-rank">${rank}</span>
      <span class="card-suit-sm">${sym}</span>
    </span>
    <span class="card-center">${center}</span>
    <span class="card-corner bottom" aria-hidden="true">
      <span class="card-rank">${rank}</span>
      <span class="card-suit-sm">${sym}</span>
    </span>
  `;
}

export function createCardElement(card, extraClass = '') {
  const el = document.createElement('div');
  const isFace = card.rank >= 11;
  el.className = `playing-card ${isFace ? 'is-face-card' : ''} ${extraClass}`.trim();
  el.dataset.suit = card.suit;
  el.dataset.rank = String(card.rank);
  el.dataset.cardId = card.id;
  el.innerHTML = cardInnerHtml(card);
  el.setAttribute('aria-label', `${RANK_LABELS[card.rank]} of ${SUIT_META[card.suit].name}`);
  return el;
}

export function applyThemePrefs(prefs) {
  const root = document.documentElement;
  root.dataset.felt = prefs.feltTheme || 'emerald';
  root.dataset.fourColor = prefs.fourColor ? 'true' : 'false';
  root.dataset.reducedMotion = prefs.reducedMotion ? 'true' : 'false';

  // Single source of truth for BOTH sound toggles (header + lobby panel)
  const headerIcon = document.getElementById('header-sound-icon');
  const headerBtn = document.getElementById('btn-header-sound');
  const lobbyToggle = document.getElementById('toggle-sound');
  const lobbyBox = document.getElementById('box-sound');

  if (headerIcon) headerIcon.textContent = prefs.sound ? '🔊' : '🔇';
  if (headerBtn) {
    headerBtn.classList.toggle('is-muted', !prefs.sound);
    headerBtn.setAttribute('aria-pressed', String(!prefs.sound));
    headerBtn.title = prefs.sound ? 'Mute sound (M)' : 'Unmute sound (M)';
  }
  if (lobbyToggle) lobbyToggle.checked = Boolean(prefs.sound);
  if (lobbyBox) lobbyBox.classList.toggle('is-on', Boolean(prefs.sound));

  // Sync 4-color toggles
  const lobby4c = document.getElementById('toggle-four-color');
  const box4c = document.getElementById('box-four-color');
  const pop4c = document.getElementById('pop-four-color');
  if (lobby4c) lobby4c.checked = Boolean(prefs.fourColor);
  if (box4c) box4c.classList.toggle('is-on', Boolean(prefs.fourColor));
  if (pop4c) pop4c.checked = Boolean(prefs.fourColor);

  const popSort = document.getElementById('pop-auto-sort');
  const popRM = document.getElementById('pop-reduced-motion');
  if (popSort) popSort.checked = prefs.autoSort !== false;
  if (popRM) popRM.checked = Boolean(prefs.reducedMotion);

  // Swatches
  const swatches = document.getElementById('felt-swatches');
  if (swatches) {
    swatches.innerHTML = '';
    for (const theme of Object.values(FELT_THEMES)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `felt-swatch ${prefs.feltTheme === theme.id ? 'is-active' : ''}`;
      b.dataset.feltChoice = theme.id;
      b.innerHTML = `<span class="felt-swatch-dot" style="background:${theme.dot}"></span><span>${theme.label}</span>`;
      swatches.appendChild(b);
    }
  }
}

export function renderHeroFan(onCardInteract) {
  const fan = document.getElementById('hero-card-fan');
  const caption = document.getElementById('hero-card-caption');
  if (!fan) return;
  fan.innerHTML = '';
  const demo = [
    { id: 'h1', suit: 'hearts', rank: 2, tip: '2♥ (2 pts) — low card, great for holding Tractor (≤ 9)!' },
    { id: 'h2', suit: 'hearts', rank: 3, tip: '2♥ + 3♥ — pair with 4♥ or A♥ to drop a 3-card run!' },
    { id: 'h3', suit: 'spades', rank: 13, tip: 'K♠ (10 pts) — dump heavy face cards early!' },
    { id: 'h4', suit: 'diamonds', rank: 13, tip: 'K♠ + K♦ — matching pair sheds 20 pts in one turn!' },
  ];
  demo.forEach((c) => {
    const el = createCardElement(c);
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.title = c.tip;
    const activate = () => {
      fan.querySelectorAll('.playing-card').forEach((n) => n.classList.remove('is-demo-active'));
      el.classList.add('is-demo-active');
      if (caption) caption.textContent = c.tip;
      if (onCardInteract) onCardInteract(el, c);
    };
    el.addEventListener('click', activate);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
    fan.appendChild(el);
  });
}

export function mountAmbientMotes() {
  const wrap = document.getElementById('ambient-motes');
  if (!wrap || wrap.childElementCount > 0) return;
  const glyphs = ['♠', '♥', '♦', '♣', '✦'];
  for (let i = 0; i < 10; i++) {
    const el = document.createElement('span');
    el.className = 'ambient-mote';
    el.textContent = glyphs[i % glyphs.length];
    el.style.left = `${6 + i * 9 + (i % 2) * 3}%`;
    el.style.setProperty('--mote-size', `${12 + (i % 4) * 5}px`);
    el.style.setProperty('--mote-dur', `${15 + (i % 5) * 4}s`);
    el.style.setProperty('--mote-delay', `-${i * 2.1}s`);
    el.style.setProperty('--mote-sway', `${(i % 2 === 0 ? 1 : -1) * (20 + (i % 3) * 14)}px`);
    wrap.appendChild(el);
  }
}

export function renderSeatPeekCard(player, match) {
  const card = document.getElementById('seat-peek-card');
  if (!card) return;
  if (!player || !match) {
    card.classList.add('hidden');
    return;
  }
  const knownArr = Object.values(player.knownByBots || {});
  const knownStr = knownArr.length
    ? knownArr.map((c) => `${RANK_LABELS[c.rank]}${SUIT_META[c.suit].symbol}`).join(', ')
    : 'None visible';
  card.innerHTML = `
    <div class="seat-peek-head">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <span class="seat-avatar" style="--seat-color:${player.color};width:30px;height:30px;font-size:16px;">${player.emoji}</span>
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;color:var(--gold-bright);">${escapeHtml(player.name)}</div>
          <div style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.08em;">${escapeHtml(player.style)} · ${escapeHtml(player.tagline || '')}</div>
        </div>
      </div>
      <button id="btn-close-peek" class="icon-btn" style="width:26px;height:26px;font-size:12px;" type="button" aria-label="Close player info">✕</button>
    </div>
    <div class="seat-peek-stats">
      <div class="seat-peek-stat"><strong>${player.score}</strong><span>Score</span></div>
      <div class="seat-peek-stat"><strong>${player.cleanCalls}</strong><span>Calls</span></div>
      <div class="seat-peek-stat"><strong>${player.undercutsScored}</strong><span>Catches</span></div>
    </div>
    <div style="font-size:11px;color:var(--text-muted);">
      Cards in hand: <strong style="color:var(--text-main);">${player.hand.length}</strong> · Public picks: <strong style="color:var(--gold-bright);">${escapeHtml(knownStr)}</strong>
    </div>
  `;
  card.classList.remove('hidden');
  card.querySelector('#btn-close-peek')?.addEventListener('click', (e) => {
    e.stopPropagation();
    card.classList.add('hidden');
  });
}

export function showBotReaction(playerId, emoji) {
  const pod = document.getElementById(`seat-${playerId}`);
  if (!pod) return;
  pod.querySelectorAll('.seat-emote-bubble').forEach((n) => n.remove());
  const b = document.createElement('span');
  b.className = 'seat-emote-bubble';
  b.textContent = emoji;
  pod.appendChild(b);
  setTimeout(() => b.remove(), 1650);
}

export function renderLobby(prefs, stats, handlers) {
  const nameInput = document.getElementById('input-player-name');
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = prefs.playerName || 'You';
  }

  document.getElementById('display-player-count').textContent = String(prefs.playerCount);
  document.getElementById('btn-players-minus').disabled = prefs.playerCount <= 2;
  document.getElementById('btn-players-plus').disabled = prefs.playerCount >= 12;

  const bd = computeDeckBreakdown(prefs.playerCount, prefs.handSize);
  document.getElementById('display-deck-breakdown').textContent =
    `${bd.decks} ${bd.decks === 1 ? 'DECK' : 'DECKS'} · ${bd.totalCards} CARDS · ${bd.stock} STOCK`;

  // Roster chips
  const roster = document.getElementById('roster-chips');
  roster.innerHTML = '';
  const youChip = document.createElement('span');
  youChip.className = 'roster-chip is-you';
  youChip.innerHTML = `<span>${HUMAN_AVATAR.emoji}</span><span>${escapeHtml(prefs.playerName || 'You')} (you)</span>`;
  roster.appendChild(youChip);

  const opponents = pickOpponents(prefs.playerCount, prefs.opponentSeed);
  opponents.forEach((bot) => {
    const chip = document.createElement('span');
    chip.className = 'roster-chip';
    chip.title = bot.tagline;
    chip.innerHTML = `<span>${bot.emoji}</span><span>${escapeHtml(bot.name)}</span><span class="roster-dot" style="background:${bot.color}"></span>`;
    roster.appendChild(chip);
  });

  const reroll = document.createElement('button');
  reroll.type = 'button';
  reroll.className = 'reroll-btn';
  reroll.textContent = '🎲 Reroll opponents';
  reroll.addEventListener('click', handlers.onReroll);
  roster.appendChild(reroll);

  // Segmented pickers
  renderSegmented('seg-hand-size', HAND_SIZES, prefs.handSize, handlers.onHandSize);
  renderSegmented('seg-match-cap', MATCH_LENGTHS, prefs.matchCap, handlers.onMatchCap);
  renderSegmented(
    'seg-bot-pace',
    Object.entries(BOT_PACES).map(([value, m]) => ({ value, label: m.label, sub: m.sub })),
    prefs.botPace,
    handlers.onBotPace
  );

  // Optional house rules
  document.getElementById('btn-fv-ten').classList.toggle('is-active', prefs.faceValueMode === 'ten');
  document.getElementById('btn-fv-esc').classList.toggle('is-active', prefs.faceValueMode === 'escalating');
  document.getElementById('toggle-lucky-reset').checked = Boolean(prefs.luckyReset);

  // Room code (compact 6-char display; CSS letter-spacing adds visual breathing room)
  const code = encodeRoomCode(prefs);
  document.getElementById('room-code-display').textContent = code;

  // Persistent stats
  document.getElementById('stat-matches').textContent = String(stats.matches || 0);
  document.getElementById('stat-wins').textContent = String(stats.wins || 0);
  document.getElementById('stat-best').textContent = stats.bestRound === null || stats.bestRound === undefined ? '—' : String(stats.bestRound);
}

function renderSegmented(containerId, items, activeValue, onSelect) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = '';
  for (const item of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `seg-btn ${item.value === activeValue ? 'is-active' : ''}`;
    b.innerHTML = `<strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.sub)}</span>`;
    b.addEventListener('click', () => onSelect(item.value));
    el.appendChild(b);
  }
}

/**
 * Compute radial coordinates (% within .seats-layer) around the top/side arc for opponent seats.
 * For 7–11 opponents (8–12 seats total), uses a crisp two-tier perimeter arc so pods never overlap!
 */
function getOpponentSeatCoords(index, count) {
  if (count === 1) return { x: 50, y: 15, compact: false };
  if (count <= 5) {
    const startDeg = 198;
    const endDeg = 342;
    const t = index / (count - 1);
    const rad = ((startDeg + (endDeg - startDeg) * t) * Math.PI) / 180;
    return {
      x: 50 + Math.cos(rad) * 41,
      y: 53 + Math.sin(rad) * 39,
      compact: false,
    };
  }
  // 6–11 opponents: clean 2-row stadium ring above & flanking the center tray (zero overlap at 1280×720)
  const topCount = Math.ceil(count / 2);
  if (index < topCount) {
    const frac = topCount === 1 ? 0.5 : index / (topCount - 1);
    const x = 14 + frac * 72;
    const arcLift = Math.sin(frac * Math.PI) * 5;
    return { x, y: 14 - arcLift + 2, compact: true };
  }
  const sideIdx = index - topCount;
  const sideCount = count - topCount;
  // Place remaining on left & right wings clear of the center tray
  const leftCount = Math.ceil(sideCount / 2);
  if (sideIdx < leftCount) {
    const lf = leftCount === 1 ? 0.5 : sideIdx / (leftCount - 1);
    return { x: 9, y: 34 + lf * 36, compact: true };
  }
  const rfIdx = sideIdx - leftCount;
  const rightCount = sideCount - leftCount;
  const rf = rightCount === 1 ? 0.5 : rfIdx / (rightCount - 1);
  return { x: 91, y: 34 + rf * 36, compact: true };
}

export function renderScoreDropdown(match) {
  const listEl = document.getElementById('score-dd-list');
  const capEl = document.getElementById('score-dd-cap');
  if (!listEl || !match) return;
  if (capEl) capEl.textContent = `Cap ${match.config.matchCap}`;
  const sorted = [...match.players].sort((a, b) => Number(a.eliminated) - Number(b.eliminated) || a.score - b.score);
  listEl.innerHTML = sorted
    .map(
      (p, i) => `
      <div class="score-dd-row ${p.isHuman ? 'is-you' : ''} ${p.eliminated ? 'is-eliminated' : ''}">
        <span style="font-weight:800;color:var(--text-dim);">${p.eliminated ? '💀' : `#${i + 1}`}</span>
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${p.emoji} ${escapeHtml(p.name)}${p.comebackActive ? ' 🔥' : ''}</span>
        <span class="score-dd-val">${p.score}</span>
      </div>
    `
    )
    .join('');
}

export function renderTable(match, uiState, handlers) {
  if (!match) return;
  const human = match.players[0];
  const current = getCurrentPlayer(match);
  const isDealing = match.phase === 'dealing';
  const isHumanTurn = !isDealing && current && current.isHuman && !human.eliminated;
  const fvm = match.config.faceValueMode;

  // Compact HUD + Top-left Score Dropdown (remains collapsed unless user toggled it open)
  const hudRound = document.getElementById('hud-round');
  hudRound.textContent = match.isSuddenDeath ? `⚡ SD (${match.suddenDeathHandSize}c)` : `R${match.roundNumber}`;
  hudRound.className = `hud-pill ${match.isSuddenDeath ? 'is-sd' : ''}`;
  const lowStock = match.stock.length > 0 && match.stock.length <= 6;
  const hudStock = document.getElementById('hud-stock');
  hudStock.textContent = `Stock ${match.stock.length}${lowStock ? ' · LOW!' : ''}`;
  hudStock.className = `hud-pill ${lowStock ? 'is-sd' : ''}`;
  const youMini = document.getElementById('hud-you-score-mini');
  if (youMini) {
    youMini.textContent = `${human.score}/${match.config.matchCap}${human.comebackActive ? ' 🔥' : ''}`;
  }
  renderScoreDropdown(match);

  const latest = match.log[0];
  document.getElementById('hud-ticker').textContent = latest ? latest.text : 'Ready.';

  // Opponent Seats
  const seatsLayer = document.getElementById('seats-layer');
  seatsLayer.innerHTML = '';
  const opponents = match.players.slice(1);
  opponents.forEach((p, idx) => {
    const { x, y, compact } = getOpponentSeatCoords(idx, opponents.length);
    const pod = document.createElement('div');
    pod.id = `seat-${p.id}`;
    const isActive = current && current.id === p.id && (match.phase === 'turn_draw' || match.phase === 'turn_throw');
    pod.className = `seat-pod ${compact ? 'is-compact-pod' : ''} ${isActive ? 'is-active' : ''} ${p.eliminated ? 'is-eliminated' : ''} ${p.comebackActive ? 'is-comeback' : ''}`;
    pod.style.left = `${x}%`;
    pod.style.top = `${y}%`;
    pod.style.setProperty('--seat-color', p.color);
    pod.title = p.tagline || '';

    const pipsCount = Math.min(compact ? 4 : 6, p.hand.length);
    const pips = Array.from({ length: pipsCount }).map(() => '<span class="mini-card-pip"></span>').join('');
    const knownArr = Object.values(p.knownByBots || {});
    const knownPick = knownArr.length > 0 ? knownArr[knownArr.length - 1] : null;
    const knownTag = knownPick
      ? `<span class="seat-chip" title="Most recent public pickup">${RANK_LABELS[knownPick.rank]}${SUIT_META[knownPick.suit].symbol}${knownArr.length > 1 ? ` +${knownArr.length - 1}` : ''}</span>`
      : '';
    const badges = [
      p.eliminated ? '<span class="seat-chip is-danger">OUT</span>' : '',
      p.comebackActive ? '<span class="seat-chip is-emerald">COMEBACK</span>' : '',
      p.streak >= 2 && !p.eliminated ? `<span class="seat-chip">🔥${p.streak}</span>` : '',
      knownTag,
    ].filter(Boolean).join('');

    pod.innerHTML = `
      <div class="seat-top">
        <div class="seat-avatar">${p.emoji}</div>
        <div class="seat-info">
          <div class="seat-name">${escapeHtml(p.name)}${isActive ? '<span class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span>' : ''}</div>
          <div class="seat-score">${p.score} / ${match.config.matchCap}</div>
        </div>
      </div>
      <div class="seat-meta">
        <span class="seat-cards-pill"><span class="mini-card-stack">${pips}</span> ${p.hand.length}</span>
        <span class="seat-action-tag">${escapeHtml(p.lastAction || p.style)}</span>
      </div>
      ${badges ? `<div class="seat-badge-row">${badges}</div>` : ''}
    `;
    pod.addEventListener('click', (e) => {
      e.stopPropagation();
      if (handlers.onInspectSeat) handlers.onInspectSeat(p.id);
    });
    seatsLayer.appendChild(pod);
  });

  // Stock Deck
  const stockBtn = document.getElementById('btn-draw-stock');
  const canDrawStock = isHumanTurn && match.phase === 'turn_draw' && match.stock.length > 0;
  stockBtn.disabled = !canDrawStock;
  stockBtn.className = `stock-pile ${canDrawStock ? 'can-draw' : ''} ${match.stock.length === 0 ? 'is-empty' : ''} ${lowStock ? 'is-low' : ''}`;
  if (match.stock.length === 0) {
    stockBtn.innerHTML = '<span>EMPTY</span>';
  } else {
    const layers = match.stock.length > 10 ? 3 : match.stock.length > 3 ? 2 : 1;
    stockBtn.innerHTML =
      (layers >= 3 ? '<div class="playing-card is-back layer-2"></div>' : '') +
      (layers >= 2 ? '<div class="playing-card is-back layer-1"></div>' : '') +
      '<div class="playing-card is-back layer-top"></div>';
  }
  document.getElementById('stock-count-label').textContent = String(match.stock.length);

  // Public Tray
  const traySlots = document.getElementById('tray-slots');
  traySlots.innerHTML = '';
  let lockedCount = 0;
  if (match.tray.length === 0) {
    traySlots.innerHTML = '<span style="color:var(--text-dim);font-size:12px;">Tray is empty</span>';
  } else {
    for (const batch of match.tray) {
      if (batch.lockTurns > 0) lockedCount += batch.cards.length;
      const box = document.createElement('div');
      const isLocked = batch.lockTurns > 0;
      const justUnlocked = uiState.justUnlockedIds && uiState.justUnlockedIds.has(batch.id);
      box.className = `tray-batch ${isLocked ? 'is-locked' : 'is-unlocked'} ${justUnlocked ? 'just-unlocked' : ''}`;
      box.dataset.batchId = batch.id;

      const cardsWrap = document.createElement('div');
      cardsWrap.className = 'tray-batch-cards';
      for (const card of batch.cards) {
        const canPick = isHumanTurn && match.phase === 'turn_draw' && !isLocked;
        const cEl = createCardElement(card, canPick ? 'can-pick' : '');
        if (canPick) {
          cEl.setAttribute('role', 'button');
          cEl.title = `Pick up ${formatCard(card)} (${cardPointValue(card.rank, fvm)} pts)`;
          cEl.addEventListener('click', () => handlers.onDrawTray(card.id, cEl));
        } else if (isLocked) {
          cEl.title = 'Locked for 1 turn — unlocks after next turn';
        }
        cardsWrap.appendChild(cEl);
      }

      const badge = document.createElement('div');
      badge.className = `tray-lock-badge ${isLocked ? '' : 'is-open'}`;
      badge.textContent = isLocked ? `🔒 ${batch.ownerName || 'Locked'} · 1t` : (batch.ownerName === 'Opening flip' ? 'OPEN' : `OPEN · ${batch.ownerName}`);

      box.appendChild(cardsWrap);
      box.appendChild(badge);
      traySlots.appendChild(box);
    }
  }
  const meta = document.getElementById('tray-caption-meta');
  traySlots.classList.toggle('is-dense', match.tray.length >= 4);
  if (meta) {
    meta.textContent = match.tray.length === 0
      ? 'No cards on tray'
      : lockedCount > 0
        ? `🔒 ${lockedCount} locked · click open cards to draw`
        : 'All visible cards open';
  }

  // Human Dock & Hand Fan
  const total = handTotal(human.hand, fvm);
  const canCall = isHumanTurn && match.phase === 'turn_draw' && canPlayerCallTractor(match, human);

  const banner = document.getElementById('turn-banner');
  if (human.eliminated) {
    banner.textContent = 'Spectating (eliminated)';
    banner.className = 'turn-banner';
  } else if (isDealing) {
    banner.textContent = 'Dealing cards…';
    banner.className = 'turn-banner';
  } else if (isHumanTurn && match.phase === 'turn_draw') {
    banner.textContent = '① Draw first (or call Tractor!)';
    banner.className = 'turn-banner is-your-turn';
  } else if (isHumanTurn && match.phase === 'turn_throw') {
    banner.textContent = '② Select & throw cards';
    banner.className = 'turn-banner is-your-turn';
  } else if (match.phase === 'sealed_deckout') {
    banner.textContent = 'Sealed deck-out countdown!';
    banner.className = 'turn-banner is-your-turn';
  } else {
    banner.textContent = current ? `${current.name}'s turn…` : 'Waiting…';
    banner.className = 'turn-banner';
  }

  const meterVal = document.getElementById('hand-total-val');
  meterVal.textContent = String(total);
  meterVal.className = `hand-meter-val ${total <= CALL_THRESHOLD ? 'is-ready' : ''}`;

  const barFill = document.getElementById('hand-bar-fill');
  const pct = Math.min(100, Math.round((total / 50) * 100));
  barFill.style.width = `${pct}%`;
  barFill.className = `hand-bar-fill ${total > CALL_THRESHOLD ? 'is-high' : ''}`;

  // Partner / run-neighbor hints when 1+ cards selected
  const selectedIds = uiState.selectedCardIds;
  const selectedCards = human.hand.filter((c) => selectedIds.has(c.id));
  const partnerIds = new Set();
  if (selectedCards.length > 0) {
    for (const sel of selectedCards) {
      for (const c of human.hand) {
        if (selectedIds.has(c.id)) continue;
        const sameRank = c.rank === sel.rank;
        const adjRun = c.suit === sel.suit && Math.abs(c.rank - sel.rank) === 1;
        if (sameRank || adjRun) partnerIds.add(c.id);
      }
    }
  }

  const handEl = document.getElementById('hand-cards');
  layout.applyHandSizing(handEl, human.hand.length);
  handEl.innerHTML = '';
  human.hand.forEach((card) => {
    const isSel = selectedIds.has(card.id);
    const isNew = uiState.justDrawnCardId === card.id;
    const isHint = partnerIds.has(card.id);
    const cls = [
      isSel ? 'is-selected' : '',
      isNew ? 'is-just-drawn' : '',
      isHint ? 'is-meld-hint' : '',
    ].filter(Boolean).join(' ');
    const el = createCardElement(card, cls);
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', String(isSel));
    el.title = `${formatCard(card)} · ${cardPointValue(card.rank, fvm)} pts`;
    el.addEventListener('click', () => handlers.onToggleCard(card.id));
    el.addEventListener('mouseenter', handlers.onCardHover);
    handEl.appendChild(el);
  });

  // Selection status & live delta preview ("18 → 8 pts!")
  const statusEl = document.getElementById('selection-status');
  const throwBtn = document.getElementById('btn-throw-cards');
  const callBtn = document.getElementById('btn-call-tractor');
  const hintBtn = document.getElementById('btn-hint-meld');

  if (selectedCards.length > 0) {
    const check = validateThrow(selectedCards, fvm);
    if (check.valid) {
      const after = Math.max(0, total - check.points);
      statusEl.textContent = `${check.label} · ${total} → ${after} pts${after <= CALL_THRESHOLD ? ' (Tractor range!)' : ''}`;
      statusEl.className = 'selection-status is-valid';
      throwBtn.disabled = !(isHumanTurn && match.phase === 'turn_throw');
      throwBtn.textContent = isHumanTurn && match.phase === 'turn_throw'
        ? `Throw (${selectedCards.length}) · −${check.points}`
        : 'Draw First…';
    } else {
      statusEl.textContent = check.reason;
      statusEl.className = 'selection-status is-invalid';
      throwBtn.disabled = true;
      throwBtn.textContent = 'Invalid Throw';
    }
  } else {
    statusEl.textContent = human.eliminated
      ? 'Spectating — round in progress'
      : isDealing
        ? 'Dealing cards — hold tight…'
        : isHumanTurn
          ? (match.phase === 'turn_draw'
            ? (canCall ? 'Draw a card or slam Call Tractor!' : '① Click stock or an open tray card')
            : '② Pick 1 card, a pair/set, or a 3+ run')
          : 'You can pre-select cards while waiting';
    statusEl.className = 'selection-status';
    throwBtn.disabled = true;
    throwBtn.textContent = 'Throw Selected';
  }

  callBtn.disabled = !canCall;
  callBtn.classList.toggle('is-ready', canCall);
  callBtn.textContent = canCall ? `📣 Call Tractor! (${total})` : `📣 Tractor (≤ 9)`;
  document.getElementById('table-view')?.classList.toggle('is-call-ready', canCall);
  hintBtn.disabled = human.hand.length === 0;

  renderDrawer(match);
}

export function renderDrawer(match) {
  if (!match) return;
  const sbList = document.getElementById('sb-list');
  const sorted = [...match.players].sort((a, b) => Number(a.eliminated) - Number(b.eliminated) || a.score - b.score);
  sbList.innerHTML = sorted
    .map(
      (p, i) => `
      <div class="sb-row ${p.isHuman ? 'is-you' : ''} ${p.eliminated ? 'is-eliminated' : ''}">
        <span style="font-weight:800;color:var(--text-dim);">${p.eliminated ? '💀' : `#${i + 1}`}</span>
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${p.emoji} ${escapeHtml(p.name)}${p.comebackActive ? ' 🔥' : ''}</span>
        <span class="sb-score">${p.score}</span>
      </div>
    `
    )
    .join('');

  const logList = document.getElementById('log-list');
  logList.innerHTML = match.log
    .map((entry) => `<div class="log-item is-${entry.tone}">R${entry.round}: ${escapeHtml(entry.text)}</div>`)
    .join('');
}

export function renderSealedOverlay(match, remainingMs, totalMs, humanCommitted) {
  const overlay = document.getElementById('sealed-overlay');
  overlay.classList.remove('hidden');

  const secs = Math.max(0, Math.ceil(remainingMs / 1000));
  const numEl = document.getElementById('sealed-countdown-num');
  numEl.textContent = String(secs);

  const circumference = 276.46;
  const frac = Math.max(0, Math.min(1, remainingMs / totalMs));
  const ring = document.getElementById('sealed-ring-fg');
  ring.style.strokeDashoffset = String(circumference * (1 - frac));
  ring.style.stroke = remainingMs <= 1100 ? '#f87171' : '#f5c451';

  const human = match.players[0];
  const eligible = canPlayerCallTractor(match, human);
  const hTotal = handTotal(human.hand, match.config.faceValueMode);

  const desc = document.getElementById('sealed-desc');
  if (human.eliminated) {
    desc.textContent = 'Spectating — waiting for active players to seal decisions…';
  } else if (humanCommitted) {
    desc.textContent = 'Decision sealed! Waiting for simultaneous table reveal…';
  } else if (eligible) {
    desc.textContent = `You hold ${hTotal} pts! Call succeeds only if strictly lowest: you score 0, others their hand totals. Tied or beaten: you score 25, others 0. Nobody calls: everyone scores their hand total.`;
  } else {
    desc.textContent = `You hold ${hTotal} pts (above ${CALL_THRESHOLD}) — you must Hold & watch the reveal!`;
  }

  document.getElementById('btn-sealed-call').disabled = human.eliminated || !eligible || humanCommitted;
  document.getElementById('btn-sealed-pass').disabled = human.eliminated || humanCommitted;

  const chips = document.getElementById('sealed-chips');
  chips.innerHTML = getActivePlayers(match)
    .map((p) => {
      const locked = Boolean(match.sealedCalls[p.id]);
      return `<span class="sealed-chip ${locked ? 'is-locked' : ''}">${p.emoji} ${escapeHtml(p.name)} ${locked ? '🔒' : '…'}</span>`;
    })
    .join('');
}

export function buildMatchRecapText(match) {
  const winners = match.matchWinnerIds.map((id) => match.players.find((p) => p.id === id)?.name).filter(Boolean);
  const human = match.players[0];
  return [
    `Tractor Card Game 🃏 · Draw-First v2.1`,
    `Cap ${match.config.matchCap} · ${match.players.length} seats · ${match.roundNumber} rounds`,
    `🏆 Winner: ${winners.join(', ')}`,
    `You: ${human.score} pts · ${human.roundsWon} rounds won · ${human.cleanCalls} clean calls · ${human.undercutsScored} undercuts · Best: ${human.bestRound ?? '—'}`,
  ].join('\n');
}

export function showToast(text, tone = 'neutral') {
  const wrap = document.getElementById('toast-container');
  if (!wrap) return;
  const t = document.createElement('div');
  t.className = `toast ${tone !== 'neutral' ? `is-${tone}` : ''}`;
  t.textContent = text;
  wrap.appendChild(t);
  while (wrap.children.length > 3) wrap.firstElementChild.remove();
  setTimeout(() => t.remove(), 2700);
}
