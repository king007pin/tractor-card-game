/**
 * TRACTOR — Safe localStorage persistence (stats, preferences, saved room setups).
 * Guards against corrupted JSON or disabled storage in restricted browser contexts.
 */

import { DEFAULT_CONFIG } from './config.js';

const KEYS = {
  PREFS: 'tractor_prefs_v2',
  STATS: 'tractor_stats_v2',
  ROOMS: 'tractor_rooms_v2',
};

const DEFAULT_STATS = {
  matches: 0,
  wins: 0,
  bestRound: null,
  cleanCalls: 0,
  undercutsScored: 0,
  emptyHands: 0,
  winStreak: 0,
  bestStreak: 0,
};

function safeRead(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return structuredClone(fallback);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return structuredClone(fallback);
    const out = structuredClone(fallback);
    for (const k of Object.keys(fallback)) {
      if (Object.hasOwn(parsed, k)) out[k] = parsed[k];
    }
    return out;
  } catch {
    return structuredClone(fallback);
  }
}

function safeReadMap(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return Object.create(null);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return Object.create(null);
    const map = Object.create(null);
    for (const k of Object.keys(parsed)) {
      if (parsed[k] && typeof parsed[k] === 'object' && !Array.isArray(parsed[k])) {
        map[k] = parsed[k];
      }
    }
    return map;
  } catch {
    return Object.create(null);
  }
}

function toSafeCount(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function sanitizeStats(raw) {
  return {
    matches: toSafeCount(raw.matches),
    wins: toSafeCount(raw.wins),
    bestRound: raw.bestRound !== null && Number.isFinite(Number(raw.bestRound)) ? Number(raw.bestRound) : null,
    cleanCalls: toSafeCount(raw.cleanCalls),
    undercutsScored: toSafeCount(raw.undercutsScored),
    emptyHands: toSafeCount(raw.emptyHands),
    winStreak: toSafeCount(raw.winStreak),
    bestStreak: toSafeCount(raw.bestStreak),
  };
}

function safeWrite(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadPrefs() {
  const saved = safeRead(KEYS.PREFS, DEFAULT_CONFIG);
  // Sanitize ranges
  saved.playerCount = Math.min(12, Math.max(2, Math.floor(Number(saved.playerCount) || 4)));
  saved.handSize = [8, 9, 10].includes(Number(saved.handSize)) ? Number(saved.handSize) : 8;
  saved.matchCap = [100, 200, 300].includes(Number(saved.matchCap)) ? Number(saved.matchCap) : 200;
  saved.botPace = ['relaxed', 'normal', 'fast'].includes(saved.botPace) ? saved.botPace : 'normal';
  saved.feltTheme = ['emerald', 'burgundy', 'midnight', 'obsidian'].includes(saved.feltTheme) ? saved.feltTheme : 'emerald';
  saved.faceValueMode = saved.faceValueMode === 'escalating' ? 'escalating' : 'ten';
  saved.sound = Boolean(saved.sound);
  saved.fourColor = Boolean(saved.fourColor);
  saved.luckyReset = Boolean(saved.luckyReset);
  saved.autoSort = saved.autoSort !== false;
  saved.reducedMotion = Boolean(saved.reducedMotion);
  saved.playerName = typeof saved.playerName === 'string' && saved.playerName.trim() ? saved.playerName.trim().slice(0, 18) : 'You';
  const seed = Number(saved.opponentSeed);
  saved.opponentSeed = Number.isFinite(seed) && seed >= 1 ? Math.floor(seed) : 101;
  return saved;
}

export function savePrefs(prefs) {
  return safeWrite(KEYS.PREFS, prefs);
}

export function loadStats() {
  return sanitizeStats(safeRead(KEYS.STATS, DEFAULT_STATS));
}

export function recordRoundStats(stats, roundDelta, badges = [], isCleanCall = false, undercutDelta = 0) {
  const next = { ...DEFAULT_STATS, ...stats };
  if (next.bestRound === null || roundDelta < next.bestRound) {
    next.bestRound = roundDelta;
  }
  if (isCleanCall) next.cleanCalls += 1;
  if (badges.some((b) => b.includes('EMPTY HAND'))) next.emptyHands += 1;
  next.undercutsScored += undercutDelta;
  safeWrite(KEYS.STATS, next);
  return next;
}

export function recordMatchResult(stats, didWin) {
  const next = { ...DEFAULT_STATS, ...stats };
  next.matches += 1;
  if (didWin) {
    next.wins += 1;
    next.winStreak += 1;
    next.bestStreak = Math.max(next.bestStreak, next.winStreak);
  } else {
    next.winStreak = 0;
  }
  safeWrite(KEYS.STATS, next);
  return next;
}

const ROOM_FIELDS = ['playerCount', 'handSize', 'matchCap', 'botPace', 'fourColor', 'faceValueMode', 'luckyReset', 'opponentSeed'];

function sanitizeRoomFields(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (raw.playerCount !== undefined) out.playerCount = Math.min(12, Math.max(2, Number(raw.playerCount) || 4));
  if (raw.handSize !== undefined) out.handSize = [8, 9, 10].includes(Number(raw.handSize)) ? Number(raw.handSize) : 8;
  if (raw.matchCap !== undefined) out.matchCap = [100, 200, 300].includes(Number(raw.matchCap)) ? Number(raw.matchCap) : 200;
  if (raw.botPace !== undefined) out.botPace = ['relaxed', 'normal', 'fast'].includes(raw.botPace) ? raw.botPace : 'normal';
  if (raw.fourColor !== undefined) out.fourColor = Boolean(raw.fourColor);
  if (raw.faceValueMode !== undefined) out.faceValueMode = raw.faceValueMode === 'escalating' ? 'escalating' : 'ten';
  if (raw.luckyReset !== undefined) out.luckyReset = Boolean(raw.luckyReset);
  if (raw.opponentSeed !== undefined) out.opponentSeed = Math.max(1, Number(raw.opponentSeed) || 101);
  return out;
}

const VALID_ROOM_CODE = /^[2-9A-HJ-NP-Z]{6}$/;

export function saveLocalRoom(code, config) {
  if (!VALID_ROOM_CODE.test(code)) return;
  try {
    const rooms = safeReadMap(KEYS.ROOMS);
    const pick = {};
    for (const k of ROOM_FIELDS) {
      if (config[k] !== undefined) pick[k] = config[k];
    }
    rooms[code] = { ...pick, savedAt: Date.now() };
    // Keep max 20 recent valid local rooms
    const entries = Object.entries(rooms)
      .filter(([k, v]) => VALID_ROOM_CODE.test(k) && v && typeof v === 'object')
      .sort((a, b) => (Number(b[1]?.savedAt) || 0) - (Number(a[1]?.savedAt) || 0))
      .slice(0, 20);
    safeWrite(KEYS.ROOMS, Object.fromEntries(entries));
  } catch {
    // no-op
  }
}

export function loadLocalRoom(code) {
  if (!VALID_ROOM_CODE.test(code)) return null;
  const rooms = safeReadMap(KEYS.ROOMS);
  return Object.hasOwn(rooms, code) ? sanitizeRoomFields(rooms[code]) : null;
}
