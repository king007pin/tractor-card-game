# Tractor Card Game 🃏

**Draw First, Low Points Win** — a fast, tactile, mobile-responsive web card game built with vanilla HTML, CSS, and ES modules. Zero build step, zero external audio assets, procedural Web Audio foley, flying-card & particle VFX, multi-personality bot AI, and an automated unit + stress + Playwright E2E test suite.

![Version](https://img.shields.io/badge/version-2.1-f5c451?style=flat-square&labelColor=0b261d)
![Players](https://img.shields.io/badge/seats-2%E2%80%9312%20players-34d399?style=flat-square&labelColor=0b261d)
![Zero Build](https://img.shields.io/badge/stack-HTML%20%7C%20CSS%20%7C%20ES%20Modules-60a5fa?style=flat-square&labelColor=0b261d)
![Tests](https://img.shields.io/badge/tests-47%20unit%20%2B%20504%20sims%20%2B%2062%20E2E-4ade80?style=flat-square&labelColor=0b261d)

---

## 🎮 How a Turn Plays

```mermaid
flowchart LR
    Start["Start of Turn"] --> Check{"Hand ≤ 9 pts?"}
    Check -- "Yes (optional)" --> Call["📣 Call TRACTOR!"]
    Call --> Showdown["Showdown Reveal"]
    Check -- "Draw first" --> Draw["① Draw 1 Card\nStock or Open Tray"]
    Draw --> Throw["② Throw Valid Meld\nSingle · Set · Run"]
    Throw --> Lock["🔒 Tray Locked 1 Turn"]
    Lock --> Empty{"0 cards or\n0 stock?"}
    Empty -- "0 cards" --> Bonus["🔥 Empty Hand −10"]
    Empty -- "0 stock" --> Sealed["⏳ 3s Sealed Calls"]
    Empty -- "No" --> Next["Next Seat"]
    Bonus --> Showdown
    Sealed --> Showdown
```

---

## ✨ Highlights

| Category | What's Inside |
|---|---|
| **Table Scale** | **2–12 seats** with automatic multi-deck scaling (`4 players × 8 cards → 2 decks · 104 cards · 71 stock`) and 5 named AI styles (*counter*, *shark*, *aggressive*, *steady*, *cautious*). |
| **Draw-First Strategy** | Draw secretly from **Stock** or scoop an **open** card from the **Public Tray**. Newly thrown batches stay **🔒 locked for 1 turn** to stop instant ping-pong feeding. |
| **Interactive Polish** | Tappable lobby card fan (`2♥ 3♥ K♠ K♦`) with move previews, subtle card **foil glare**, ambient felt motes, **gold call-ready rim glow** at `≤ 9 pts`, **seat-peek inspector** on tap, **Quick Reactions** (`🔥 😅 👀 🎩 👏`), **👊 Table Knock**, and organic bot reactions. |
| **Procedural Audio & VFX** | Zero-asset **Web Audio** engine (riffle shuffle, draw snaps, scaled throw thumps, lock/unlock chimes, draw-synergy sparkle, sealed countdown ticks, Tractor chord sting, Undercut drop, flip arpeggios, victory fanfare), canvas sparks/confetti, shockwaves, flying-card arcs, and `prefers-reduced-motion` support. |
| **Adaptive Devices** | Live sensing of device class (`mobile` / `tablet` / `desktop`), orientation, touch vs. pointer input, `visualViewport` size, and hand count — radial oval on desktop, scrollable horizontal rail on mobile/portrait, collapsed-by-default **Scores** dropdown top-left. |
| **Customization** | 4 felt themes (*Emerald*, *Royal Burgundy*, *Midnight Navy*, *Velvet Slate*), WCAG AA **4-color suits** toggle, **Auto-sort**, **Lucky Reset**, **J/Q/K = 10 vs 11/12/13**, and 6-char local room-code save/restore with checksum validation. |

---

## 📖 Quick Rules & Scoring

<details>
<summary><strong>Click to expand full rules & scoring table</strong></summary>

- **Goal:** Stay below the match cap (**100 / 200 / 300**). Last player standing wins!
- **Card Values (no jokers):** `A = 1`, `2–10 = face value`, `J/Q/K = 10` *(optional House Rule: `J=11, Q=12, K=13`)*.
- **Valid Throws:**
  - **Single:** any 1 card
  - **Set:** 2+ cards of the same rank (e.g., `K♠ K♦`, multi-deck duplicates allowed)
  - **Run:** 3+ consecutive same-suit cards, A-low only (e.g., `2♥ 3♥ 4♥`; `Q-K-A` invalid)
- **Scoring:**

| Outcome | Score Change |
|---|---|
| Clean normal `TRACTOR!` call (`4–9` pts) | `0` pts |
| Clean low normal `TRACTOR!` call (`≤ 3` pts) | **`−5` bonus** |
| Normal-call undercut (rival `≤` caller) | **`+30 + hand total`** *(lowest rival gets `0`)* |
| Empty Hand (throw last card(s)) | **`−10` bonus** |
| Comeback Hand (trailing badly & wins) | **`−15` bonus** |
| Sealed 3s Deck-Out, nobody calls | Everyone scores their **hand total** |
| Sealed 3s Deck-Out, call succeeds (caller strictly lowest, ≤ 9) | Caller **`0`**, others their **hand totals** *(other failed callers `25`)* |
| Sealed 3s Deck-Out, call fails (rival ties or beats caller) | Caller **flat `25`**, everyone else **`0`** |
| Lucky Reset *(optional)* | Exact `50 → 0`, exact `100 → 50` (on upward hits) |
| Sudden Death | Tied simultaneous bust → 5-card showdown (3-card blitz on replay) |

</details>

<details>
<summary><strong>Keyboard Shortcuts</strong></summary>

| Key | Action |
|---|---|
| `D` | Draw from stock |
| `T` | Call `TRACTOR!` (when `≤ 9` pts) |
| `Enter` / `Space` | Throw selected cards |
| `H` | Select **Best Throw** hint |
| `S` | Sort hand by rank |
| `K` | Knock table |
| `M` | Mute / unmute sound |
| `Esc` | Close active popover/modal/drawer or clear selection |

</details>

<details>
<summary><strong>Project Structure</strong></summary>

```text
├── index.html          # Semantic shell, lobby, table, modals & VFX layers
├── package.json        # ESM configuration & test script
├── styles/
│   ├── theme.css       # Tokens, felt themes, 4-color suit palette & shared UI
│   ├── lobby.css       # Responsive "Set the table" lobby & interactive hero fan
│   ├── table.css       # 2–12 seat table, tray, dock, emotes & collapsed Scores dropdown
│   └── fx.css          # Ambient motes, flying cards, reaction bubbles & animations
├── js/
│   ├── config.js       # Constants, deck-scaling math, bots & checksummed room codes
│   ├── rules.js        # Pure deterministic rules & scoring engine
│   ├── ai.js           # Multi-personality bot decision engine
│   ├── audio.js        # Procedural Web Audio foley & synth engine
│   ├── vfx.js          # Canvas particle system & flying-card choreographer
│   ├── device.js       # Device/viewport/orientation sensing & dynamic hand sizing
│   ├── storage.js      # Safe localStorage wrapper (prefs, stats, local rooms)
│   ├── ui.js           # Lobby, table, seat peek, sealed overlay & recap renderer
│   └── main.js         # Turn loop, epoch-safe bot scheduler & interaction wiring
└── tests/
    ├── rules.test.mjs  # Rules, scoring, lock lifecycle & room-code tests
    ├── sim.test.mjs    # 504-match headless stress simulation
    ├── extra.test.mjs  # Storage, device sizing, AI & edge-case tests
    └── e2e_verify.py   # Playwright Chromium end-to-end QA suite
```

</details>

---

## 🚀 Run Locally

No build step required — serve with any static server:

```bash
python3 -m http.server 8173 --bind 127.0.0.1
```

Open `http://127.0.0.1:8173/`.

## ✅ Run Tests

```bash
npm test                     # 47 unit & edge-case checks + 504 simulated matches
python3 tests/e2e_verify.py  # Optional Playwright E2E suite (while local server runs)
```

| Suite | Result |
|---|---|
| `rules.test.mjs` + `sim.test.mjs` | **29 / 29 passed** · 504 matches, 15,224 rounds, 446,681 turns |
| `extra.test.mjs` | **13 / 13 passed** · storage, AI, device sizing & edge cases |
| `e2e_verify.py` | **62 / 62 passed** · 0 console errors, 6 responsive viewports (`360px–1440px`) |
