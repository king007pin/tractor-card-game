/**
 * TRACTOR — Draw First, Low Points Win
 * Central configuration, deck-scaling math, suit palettes, bot roster, and room-code codec.
 */

export const GAME_VERSION = '2.1';
export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];
export const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

export const RANK_LABELS = {
  1: 'A',
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
};

export const SUIT_META = {
  spades:   { symbol: '♠', name: 'Spades',   classic: '#17211e', fourColor: '#18202b' },
  hearts:   { symbol: '♥', name: 'Hearts',   classic: '#b92330', fourColor: '#b91c2b' },
  diamonds: { symbol: '♦', name: 'Diamonds', classic: '#b92330', fourColor: '#1558bd' },
  clubs:    { symbol: '♣', name: 'Clubs',    classic: '#17211e', fourColor: '#126b32' },
};

export const HAND_SIZES = [
  { value: 8,  label: '8 cards',  sub: 'classic' },
  { value: 9,  label: '9 cards',  sub: 'longer' },
  { value: 10, label: '10 cards', sub: 'epic' },
];

export const MATCH_LENGTHS = [
  { value: 100, label: 'Quick',    sub: 'cap 100' },
  { value: 200, label: 'Classic',  sub: 'cap 200' },
  { value: 300, label: 'Marathon', sub: 'cap 300' },
];

export const BOT_PACES = {
  relaxed: { label: 'Relaxed', sub: 'learn as you go', thinkMin: 1150, thinkMax: 1650, throwDelay: 850, revealPause: 900 },
  normal:  { label: 'Normal',  sub: 'table tempo',     thinkMin: 650,  thinkMax: 1000, throwDelay: 520, revealPause: 600 },
  fast:    { label: 'Fast',    sub: 'no mercy',        thinkMin: 260,  thinkMax: 440,  throwDelay: 250, revealPause: 350 },
};

export const FELT_THEMES = {
  emerald:  { id: 'emerald',  label: 'Emerald Felt',   dot: '#1a6b4a' },
  burgundy: { id: 'burgundy', label: 'Royal Burgundy', dot: '#6e2136' },
  midnight: { id: 'midnight', label: 'Midnight Navy',  dot: '#1c3a5f' },
  obsidian: { id: 'obsidian', label: 'Velvet Slate',   dot: '#363d47' },
};

export const CALL_THRESHOLD = 9;
export const UNDERCUT_PENALTY = 30;
export const DECKOUT_UNDERCUT_PENALTY = 25;
export const PURE_EMPTY_BONUS = -10;
export const LOW_CALL_BONUS = -5; // clean Tractor call holding <= 3
export const COMEBACK_BONUS = -15;
export const SEALED_CALL_MS = 3000;
export const MAX_VISIBLE_TRAY_GROUPS = 5;

export const BOT_AVATARS = [
  { name: 'Anaya',  emoji: '🍀', color: '#4ade80', style: 'counter',    tagline: 'Tracks every locked throw' },
  { name: 'Aarav',  emoji: '🐊', color: '#60a5fa', style: 'shark',      tagline: 'Snipes low calls relentlessly' },
  { name: 'Priya',  emoji: '🦊', color: '#fb923c', style: 'aggressive', tagline: 'Calls Tractor early & bold' },
  { name: 'Kabir',  emoji: '🦉', color: '#c084fc', style: 'steady',     tagline: 'Builds quiet runs & pairs' },
  { name: 'Meera',  emoji: '🦚', color: '#2dd4bf', style: 'counter',    tagline: 'Reads tray pickups fast' },
  { name: 'Rohan',  emoji: '🐅', color: '#facc15', style: 'aggressive', tagline: 'Dumps face cards first' },
  { name: 'Zoya',   emoji: '🦋', color: '#f472b6', style: 'cautious',   tagline: 'Waits for bulletproof calls' },
  { name: 'Vikram', emoji: '🦅', color: '#a3e635', style: 'shark',      tagline: 'Hunts undercuts ruthlessly' },
  { name: 'Diya',   emoji: 'Lotus', icon: '🪷', color: '#fb7185', style: 'steady', tagline: 'Patient multi-card shedder' },
  { name: 'Dev',    emoji: '🐺', color: '#94a3b8', style: 'cautious',   tagline: 'Holds Aces for endgame' },
  { name: 'Naina',  emoji: '🐝', color: '#fcd34d', style: 'aggressive', tagline: 'Loves risky deck-out calls' },
  { name: 'Arjun',  emoji: '🦈', color: '#38bdf8', style: 'shark',      tagline: 'Never forgets a discard' },
].map((b) => ({
  ...b,
  emoji: b.icon || b.emoji,
}));

export const HUMAN_AVATAR = { emoji: '🤠', color: '#f5c451' };

export const DEFAULT_CONFIG = {
  playerName: 'You',
  playerCount: 4,
  handSize: 8,
  matchCap: 200,
  botPace: 'normal',
  fourColor: false,
  sound: true,
  feltTheme: 'emerald',
  faceValueMode: 'ten',      // 'ten' (J/Q/K = 10) | 'escalating' (J=11, Q=12, K=13)
  luckyReset: false,         // Optional Yaniv-style exact 50/100 half-reset
  autoSort: true,
  reducedMotion: false,
  opponentSeed: 101,
};

/**
 * Multi-deck scaling:
 * For 4 players × 8 cards => 2 decks (104 cards), 32 dealt + 1 initial tray = 71 stock.
 */
export function computeDeckCount(playerCount, handSize) {
  const n = clamp(Math.floor(playerCount), 2, 12);
  const h = clamp(Math.floor(handSize), 3, 12);
  const needed = n * h + 1 + Math.max(18, n * 6);
  return Math.max(1, Math.ceil(needed / 52));
}

export function computeDeckBreakdown(playerCount, handSize) {
  const n = clamp(Math.floor(playerCount), 2, 12);
  const h = clamp(Math.floor(handSize), 3, 12);
  const decks = computeDeckCount(n, h);
  const totalCards = decks * 52;
  const dealt = n * h;
  const trayStart = 1;
  const stock = Math.max(0, totalCards - dealt - trayStart);
  return { decks, totalCards, dealt, trayStart, stock };
}

export function cardPointValue(rank, faceValueMode = 'ten') {
  if (rank === 1) return 1;
  if (rank >= 2 && rank <= 10) return rank;
  if (faceValueMode === 'escalating') return rank; // 11, 12, 13
  return 10;
}

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * Deterministic PRNG (Mulberry32) so seeds/tests/room codes behave reproducibly.
 */
export function createRng(seed) {
  let s = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickOpponents(playerCount, seed = 101) {
  const count = clamp(playerCount - 1, 1, 11);
  const rng = createRng(seed);
  const pool = [...BOT_AVATARS];
  // Fisher-Yates using seeded RNG
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

/**
 * 6-character local room code encoding setup parameters (base32 alphabet without ambiguous 0/O/1/I).
 */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function roomChecksum(payload) {
  // Position-weighted sum over the 6 base32 digits of (payload * 4) so any ±1..±3 single-char mutation ALWAYS fails!
  let rem = (payload >>> 0) * 4;
  let sum = 0;
  for (let i = 0; i < 6; i++) {
    const d = rem % 32;
    rem = Math.floor(rem / 32);
    sum += d; // i=0 gives upper 3 bits of last char; i=1..5 give full chars 4..0
  }
  return sum & 0x03;
}

export function encodeRoomCode(cfg) {
  const pIdx = clamp(cfg.playerCount - 2, 0, 10);               // 0..10 (4 bits)
  const hIdx = clamp(cfg.handSize - 8, 0, 2);                   // 0..2  (2 bits)
  const mIdx = cfg.matchCap === 100 ? 0 : cfg.matchCap === 300 ? 2 : 1; // 2 bits
  const paceIdx = cfg.botPace === 'relaxed' ? 0 : cfg.botPace === 'fast' ? 2 : 1; // 2 bits
  const flags =
    (cfg.fourColor ? 1 : 0) |
    (cfg.faceValueMode === 'escalating' ? 2 : 0) |
    (cfg.luckyReset ? 4 : 0); // 3 bits
  const rawSeed = Math.abs(Math.floor(Number(cfg.opponentSeed) || 1));
  const seedPart = rawSeed === 0 ? 1 : (rawSeed > 32767 ? ((rawSeed - 1) % 32767) + 1 : rawSeed); // preserves 1..32767 exact!

  // Pack 28 bits + 2-bit mixed checksum into 30 bits = 6 × 5-bit base32 chars
  const payload =
    ((pIdx << 24) |
      (hIdx << 22) |
      (mIdx << 20) |
      (paceIdx << 18) |
      (flags << 15) |
      (seedPart & 0x7fff)) >>> 0;
  const check = roomChecksum(payload);
  const packed = payload * 4 + check;

  let out = '';
  let rem = packed;
  for (let i = 0; i < 6; i++) {
    out = CODE_ALPHABET[rem % 32] + out;
    rem = Math.floor(rem / 32);
  }
  return out;
}

export function decodeRoomCode(raw) {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  // Strip only intentional separators (whitespace & hyphens); reject any illegal characters!
  const clean = raw.toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[2-9A-HJ-NP-Z]{6}$/.test(clean)) return null;
  let packed = 0;
  for (let i = 0; i < 6; i++) {
    const idx = CODE_ALPHABET.indexOf(clean[i]);
    if (idx === -1) return null;
    packed = packed * 32 + idx;
  }
  const check = packed % 4;
  const payload = Math.floor(packed / 4) >>> 0;
  if (roomChecksum(payload) !== check) return null;

  const pIdx = (payload >>> 24) & 0x0f;
  const hIdx = (payload >>> 22) & 0x03;
  const mIdx = (payload >>> 20) & 0x03;
  const paceIdx = (payload >>> 18) & 0x03;
  const flags = (payload >>> 15) & 0x07;
  const seedPart = payload & 0x7fff;

  if (pIdx > 10 || hIdx > 2 || mIdx > 2 || paceIdx > 2) return null;

  return {
    playerCount: pIdx + 2,
    handSize: hIdx + 8,
    matchCap: mIdx === 0 ? 100 : mIdx === 2 ? 300 : 200,
    botPace: paceIdx === 0 ? 'relaxed' : paceIdx === 2 ? 'fast' : 'normal',
    fourColor: Boolean(flags & 1),
    faceValueMode: (flags & 2) ? 'escalating' : 'ten',
    luckyReset: Boolean(flags & 4),
    opponentSeed: seedPart || 1,
  };
}
