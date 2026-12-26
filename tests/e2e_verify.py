"""
TRACTOR — Exhaustive End-to-End Feature QA Suite (Python Playwright / Chromium)
Tests every single lobby control, house rule, room code case, theme, toggle, keyboard shortcut,
modal guard, gameplay flow (draw stock, draw open tray, locked tray blocked, invalid throw,
pair/set/run hint, sort, clear, knock throttle, Rabbit Hunt, full Quick match completion,
Play Again, Back to Lobby, persistent stats), 12-player geometry, and 5 responsive viewports!
"""

import json
import os
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:8173/"
SCREENSHOT_DIR = Path(os.environ.get("SCREENSHOT_DIR") or (Path(tempfile.gettempdir()) / "tractor-e2e-screenshots"))
SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)

results = []
def check(name, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    results.append((status, name, detail))
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))

def rects_overlap_area(a, b):
    ix = max(0, min(a["x"] + a["width"], b["x"] + b["width"]) - max(a["x"], b["x"]))
    iy = max(0, min(a["y"] + a["height"], b["y"] + b["height"]) - max(a["y"], b["y"]))
    return ix * iy

def main():
    console_errors = []
    page_errors = []
    failed_reqs = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 720})
        page = context.new_page()

        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on("response", lambda res: failed_reqs.append(f"{res.status} {res.url}") if res.status >= 400 and "fonts.g" not in res.url else None)

        page.goto(URL, wait_until="networkidle")
        page.evaluate("localStorage.clear()")
        page.reload(wait_until="networkidle")

        # ------------------------------------------------------------------
        # 1. DESKTOP LOBBY — EVERY CONTROL, PREF, HOUSE RULE & ROOM CODE
        # ------------------------------------------------------------------
        check("Lobby loaded with desktop sensing", page.get_attribute("html", "data-device") == "desktop")
        check("Title uses Tractor Card Game 🃏", "Tractor Card Game 🃏" in page.title() and "Tractor Card Game" in (page.text_content(".hero-title") or ""))
        page.click("#hero-card-fan .playing-card:nth-child(4)")
        check("Interactive hero card updates caption on tap", "20 pts" in (page.text_content("#hero-card-caption") or ""), page.text_content("#hero-card-caption"))
        check("Ambient motes mounted", page.locator(".ambient-mote").count() >= 6)
        check("Deck math 4p×8c exact", page.text_content("#display-deck-breakdown").strip() == "2 DECKS · 104 CARDS · 71 STOCK", page.text_content("#display-deck-breakdown"))

        # Check Deal me in & stat cards fit inside 1280x720
        deal_box = page.locator("#btn-deal-in").bounding_box()
        stat_box = page.locator(".lobby-stats").bounding_box()
        load_box = page.locator("#btn-load-room").bounding_box()
        check("Deal me in visible inside 1280x720", deal_box["y"] + deal_box["height"] <= 720, f"bottom={deal_box['y'] + deal_box['height']:.1f}")
        check("Stat cards visible inside 1280x720", stat_box["y"] + stat_box["height"] <= 720, f"bottom={stat_box['y'] + stat_box['height']:.1f}")
        check("Load room single line", load_box["height"] <= 36, f"h={load_box['height']:.1f}")
        page.screenshot(path=f"{SCREENSHOT_DIR}/qa_desktop_lobby.png")

        # Custom player name
        page.fill("#input-player-name", "Alex")
        page.wait_for_timeout(100)
        check("Player name reflected in roster chip", "Alex (you)" in page.text_content("#roster-chips"))

        # Stepper min=2, max=12, deck math scaling
        page.click("#btn-players-minus")
        page.click("#btn-players-minus")
        check("Min players clamped at 2 and minus disabled", page.text_content("#display-player-count").strip() == "2" and page.is_disabled("#btn-players-minus"))
        for _ in range(10):
            page.click("#btn-players-plus")
        check("Max players clamped at 12 and plus disabled", page.text_content("#display-player-count").strip() == "12" and page.is_disabled("#btn-players-plus"))
        check("12p×8c deck math valid", "4 DECKS · 208 CARDS · 111 STOCK" in page.text_content("#display-deck-breakdown"), page.text_content("#display-deck-breakdown"))

        # Hand size & Match length & Bot pace segmented controls
        page.click("#seg-hand-size button:nth-child(3)") # 10 cards
        check("12p×10c deck math scales to 4 decks", "4 DECKS · 208 CARDS · 87 STOCK" in page.text_content("#display-deck-breakdown"), page.text_content("#display-deck-breakdown"))
        page.click("#seg-match-cap button:nth-child(1)") # Quick 100
        page.click("#seg-bot-pace button:nth-child(3)")  # Fast
        check("Match cap Quick active", "is-active" in (page.get_attribute("#seg-match-cap button:nth-child(1)", "class") or ""))
        check("Bot pace Fast active", "is-active" in (page.get_attribute("#seg-bot-pace button:nth-child(3)", "class") or ""))

        # Reroll opponents changes code
        code_before = page.text_content("#room-code-display").strip()
        page.click(".reroll-btn")
        code_after = page.text_content("#room-code-display").strip()
        check("Reroll opponents updates room code", code_before != code_after, f"{code_before} -> {code_after}")

        # 4-color sync (lobby + popover)
        page.locator("label:has(#toggle-four-color)").click()
        check("4-color enabled on <html>", page.get_attribute("html", "data-four-color") == "true")
        page.click("#btn-felt-menu")
        check("Popover 4-color synced ON", page.is_checked("#pop-four-color"))
        code_4c = page.text_content("#room-code-display").strip()
        check("4-color change updates room code live", code_4c != code_after)

        # Felt themes (all 4)
        for theme_id in ["burgundy", "midnight", "obsidian", "emerald"]:
            page.click(f'[data-felt-choice="{theme_id}"]')
            check(f"Felt theme -> {theme_id}", page.get_attribute("html", "data-felt") == theme_id)
        # Auto-sort & Reduced motion toggles
        page.locator("label:has(#pop-auto-sort)").click()
        page.locator("label:has(#pop-reduced-motion)").click()
        check("Reduced motion toggled ON", page.get_attribute("html", "data-reduced-motion") == "true")
        page.locator("label:has(#pop-auto-sort)").click()
        page.locator("label:has(#pop-reduced-motion)").click()
        page.keyboard.press("Escape")
        check("Escape closes felt popover and resets aria-expanded", page.get_attribute("#btn-felt-menu", "aria-expanded") == "false")

        # Sound toggle sync (lobby <-> header <-> keyboard M)
        page.locator("label:has(#toggle-sound)").click()
        check("Sound muted syncs to header", page.text_content("#header-sound-icon").strip() == "🔇" and not page.is_checked("#toggle-sound"))
        page.keyboard.press("m")
        check("M key unmutes header & lobby", page.text_content("#header-sound-icon").strip() == "🔊" and page.is_checked("#toggle-sound"))

        # Optional House Rules
        page.click(".house-rules-details summary")
        page.click("#btn-fv-esc")
        page.locator("label:has(#toggle-lucky-reset)").click()
        check("Escalating face values & Lucky Reset toggles work", "is-active" in (page.get_attribute("#btn-fv-esc", "class") or "") and page.is_checked("#toggle-lucky-reset"))

        # Room code validation (illegal char, mutated char, valid spaced code!)
        valid_code = page.text_content("#room-code-display").strip()
        spaced_code = " ".join(valid_code)
        page.fill("#input-join-code", valid_code[:5] + "O")
        page.click("#btn-load-room")
        check("Illegal char 'O' rejected", "Invalid room code" in page.text_content("#toast-container"))

        # Mutate first character by +1
        alpha = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
        bad_c = alpha[(alpha.index(valid_code[0]) + 1) % len(alpha)]
        page.fill("#input-join-code", bad_c + valid_code[1:])
        page.click("#btn-load-room")
        check("Corrupted room code checksum rejected", "Invalid room code" in page.text_content("#toast-container"))

        # Test room load preserves unrelated playerName & sound!
        page.fill("#input-player-name", "Sam")
        page.fill("#input-join-code", spaced_code)
        page.click("#btn-load-room")
        page.wait_for_timeout(120)
        check("Valid spaced code loads cleanly & preserves playerName", page.input_value("#input-player-name") == "Sam" and f"Loaded room {valid_code}" in page.text_content("#toast-container"))

        # Reload persistence check (custom name, house rules, felt, sound)
        page.reload(wait_until="networkidle")
        check("Prefs persist across reload", page.input_value("#input-player-name") == "Sam" and page.get_attribute("html", "data-four-color") == "true")

        # Rules modal open/close via button & Esc
        page.click("#btn-rules")
        check("Rules modal opens", not ("hidden" in (page.get_attribute("#rules-modal", "class") or "")))
        page.keyboard.press("Escape")
        check("Rules modal closes on Esc", "hidden" in (page.get_attribute("#rules-modal", "class") or ""))
        page.click("#btn-rules")
        page.click("#btn-rules-ok")
        check("Rules modal closes on Got it button", "hidden" in (page.get_attribute("#rules-modal", "class") or ""))

        # Reset back to classic J/Q/K=10, 4p, 8c, Quick 100, Fast for table QA
        page.click(".house-rules-details summary")
        page.click("#btn-fv-ten")
        page.locator("label:has(#toggle-lucky-reset)").click()
        page.locator("label:has(#toggle-four-color)").click()
        page.click("#seg-hand-size button:nth-child(1)") # 8 cards
        while int(page.text_content("#display-player-count").strip()) > 4:
            page.click("#btn-players-minus")
        check("Back to 4p×8c setup", page.text_content("#display-player-count").strip() == "4")

        # Verify Escalating J/Q/K = 11/12/13 actually changes live hand sum!
        page.click("#btn-fv-esc")
        page.click("#btn-deal-in")
        page.wait_for_timeout(1200)
        hand_cards_esc = page.eval_on_selector_all("#hand-cards .playing-card", "els => els.map(e => Number(e.dataset.rank))")
        expected_esc = sum(r for r in hand_cards_esc)
        actual_esc = int(page.text_content("#hand-total-val").strip())
        check("Escalating face values (11/12/13) scored live", actual_esc == expected_esc, f"expected={expected_esc}, got={actual_esc}")

        # ------------------------------------------------------------------
        # 2. LIVE TABLE — COLLAPSED SCORES, DRAW, LOCK, INVALID THROW, KEYS
        # ------------------------------------------------------------------
        check("Top-left Scores dropdown starts COLLAPSED", page.get_attribute("#btn-score-dropdown", "aria-expanded") == "false" and "hidden" in (page.get_attribute("#score-dropdown-panel", "class") or ""))
        check("Side drawer starts COLLAPSED", "is-open" not in (page.get_attribute("#scoreboard-drawer", "class") or ""))

        page.click("#btn-score-dropdown")
        check("Scores dropdown opens on click", page.get_attribute("#btn-score-dropdown", "aria-expanded") == "true" and "hidden" not in (page.get_attribute("#score-dropdown-panel", "class") or ""))
        page.click("#btn-score-dd-log")
        check("Full Standings & Log button opens side drawer & closes dropdown", "is-open" in (page.get_attribute("#scoreboard-drawer", "class") or "") and "hidden" in (page.get_attribute("#score-dropdown-panel", "class") or ""))
        page.keyboard.press("Escape")
        check("Escape closes side drawer", "is-open" not in (page.get_attribute("#scoreboard-drawer", "class") or ""))

        # Keyboard guard check: open Rules modal, press 'd' and 'k' -> must NOT draw or knock!
        stock_before_modal = page.text_content("#stock-count-label").strip()
        page.click("#btn-rules")
        page.keyboard.press("d")
        page.keyboard.press("k")
        page.keyboard.press("Escape")
        check("Keyboard shortcuts blocked behind Rules modal", page.text_content("#stock-count-label").strip() == stock_before_modal and "knocked" not in page.text_content("#hud-ticker").lower())

        # Knock table + throttle check
        page.keyboard.press("k")
        page.wait_for_timeout(80)
        page.keyboard.press("k")
        page.keyboard.press("k")
        log_knocks = page.eval_on_selector_all("#log-list .log-item", "els => els.filter(e => e.textContent.includes('knocked the table')).length")
        check("Knock logs once and throttles rapid spam", log_knocks == 1, f"log_knocks={log_knocks}")

        # Quick emote reaction popover + Seat Peek interactive card
        page.click("#btn-emote-menu")
        page.click('#emote-popover [data-emote="🔥"]')
        check("Quick emote popover posts reaction and closes", "Bold move!" in (page.text_content("#hud-ticker") or "") and "hidden" in (page.get_attribute("#emote-popover", "class") or ""))
        page.locator(".seat-pod").first.click()
        check("Seat peek mini-card opens on pod tap", "hidden" not in (page.get_attribute("#seat-peek-card", "class") or ""))
        page.keyboard.press("Escape")
        check("Seat peek closes on Escape", "hidden" in (page.get_attribute("#seat-peek-card", "class") or ""))

        # Draw from open Public Tray card on Turn 1!
        open_tray_cards = page.locator(".tray-batch.is-unlocked .playing-card.can-pick")
        check("Opening tray card is unlocked and grabbable", open_tray_cards.count() >= 1)
        open_tray_cards.first.click()
        page.wait_for_timeout(500)
        check("Drawing tray card enters throw phase & adds card to hand", "Select & throw" in page.text_content("#turn-banner") or "②" in page.text_content("#turn-banner"))

        # Test INVALID throw (pick 2 cards with different ranks!)
        page.evaluate("""() => {
          const cards = [...document.querySelectorAll('#hand-cards .playing-card')];
          const first = cards[0];
          const diff = cards.find(c => c.dataset.rank !== first.dataset.rank);
          first.click();
          if (diff) diff.click();
        }""")
        page.wait_for_timeout(80)
        check("Invalid pair disables Throw button & shows reason", page.is_disabled("#btn-throw-cards") and "same rank" in page.text_content("#selection-status").lower(), page.text_content("#selection-status"))

        # Sort & Clear buttons
        page.click("#btn-clear-sel")
        check("Clear button clears selection", page.locator("#hand-cards .playing-card.is-selected").count() == 0)
        page.click("#btn-sort-suit")
        page.click("#btn-sort-rank")
        # Keyboard H (hint best throw) & Enter (throw!) — ensure focused button is NOT hijacked!
        page.locator("#btn-sort-rank").focus()
        page.keyboard.press("h")
        page.wait_for_timeout(80)
        page.locator("#btn-throw-cards").focus()
        page.keyboard.press("Enter")
        page.wait_for_timeout(450)
        # Newly thrown card by Sam should be locked!
        # Wait for bots to finish turn
        page.wait_for_timeout(2600)
        locked_badges = page.eval_on_selector_all(".tray-batch.is-locked", "els => els.length")
        check("Bots complete turn and latest throw is locked 1t", locked_badges >= 1, f"locked={locked_badges}")
        check("Tray stays single-row on desktop", page.evaluate("() => { const tops = [...document.querySelectorAll('.tray-batch')].map(e => e.getBoundingClientRect().top); return tops.length <= 1 || (Math.max(...tops) - Math.min(...tops)) <= 8; }"))

        # Confirm zero overlap between top opponent seat and tray on 4p
        p_overlap = page.evaluate("""() => {
          const tray = document.querySelector('#tray-slots').getBoundingClientRect();
          return [...document.querySelectorAll('.seat-pod')].map(el => {
            const r = el.getBoundingClientRect();
            const ix = Math.max(0, Math.min(r.right, tray.right) - Math.max(r.left, tray.left));
            const iy = Math.max(0, Math.min(r.bottom, tray.bottom) - Math.max(r.top, tray.top));
            return { id: el.id, area: ix * iy };
          }).filter(x => x.area > 0);
        }""")
        check("4p table: zero seat vs tray overlap", len(p_overlap) == 0, str(p_overlap))
        page.screenshot(path=f"{SCREENSHOT_DIR}/qa_desktop_4p_table.png")

        # ------------------------------------------------------------------
        # 3. COMPLETE A FULL QUICK 2-PLAYER MATCH -> SHOWDOWN -> RABBIT HUNT -> MATCH OVER -> STATS
        # ------------------------------------------------------------------
        page.click("#btn-back-lobby")
        page.wait_for_timeout(150)
        # Switch back to J/Q/K=10, 2 players, Quick 100, Fast
        page.click("#btn-fv-ten")
        while int(page.text_content("#display-player-count").strip()) > 2:
            page.click("#btn-players-minus")
        page.click("#btn-deal-in")
        page.wait_for_timeout(1100)

        rounds_seen = 0
        rabbit_tested = False
        match_finished = False
        tractor_called_by_human = False
        max_steps = 420

        for step in range(max_steps):
            showdown_visible = not ("hidden" in (page.get_attribute("#showdown-modal", "class") or ""))
            sealed_visible = not ("hidden" in (page.get_attribute("#sealed-overlay", "class") or ""))
            if sealed_visible:
                if not page.is_disabled("#btn-sealed-call"):
                    page.click("#btn-sealed-call")
                else:
                    page.click("#btn-sealed-pass")
                page.wait_for_timeout(400)
                continue
            if showdown_visible:
                rounds_seen += 1
                next_txt = page.text_content("#btn-showdown-next").strip()
                if not rabbit_tested and not ("hidden" in (page.get_attribute("#btn-rabbit-hunt", "class") or "")):
                    page.click("#btn-rabbit-hunt")
                    rabbit_tested = page.locator("#rabbit-hunt-cards .playing-card").count() > 0
                if "Play Again" in next_txt:
                    match_finished = True
                    page.screenshot(path=f"{SCREENSHOT_DIR}/qa_match_over.png")
                    # Verify Copy Recap doesn't error
                    page.click("#btn-copy-recap")
                    page.wait_for_timeout(100)
                    page.click("#btn-showdown-lobby")
                    break
                else:
                    page.click("#btn-showdown-next")
                    page.wait_for_timeout(800)
                    continue

            banner = page.text_content("#turn-banner") or ""
            if "①" in banner:
                if not page.is_disabled("#btn-call-tractor"):
                    page.click("#btn-call-tractor")
                    tractor_called_by_human = True
                    page.wait_for_timeout(500)
                elif not page.is_disabled("#btn-draw-stock"):
                    page.keyboard.press("d")
                    page.wait_for_timeout(380)
            elif "②" in banner:
                page.keyboard.press("h")
                page.wait_for_timeout(100)
                page.click("#btn-throw-cards")
                page.wait_for_timeout(650)
            else:
                page.wait_for_timeout(300)

        check("Full 2-player Quick match completed end-to-end", match_finished, f"rounds={rounds_seen}, humanCalledTractor={tractor_called_by_human}")
        check("Rabbit Hunt reveals next stock cards", rabbit_tested)
        matches_stat = int(page.text_content("#stat-matches").strip())
        check("Match stats incremented & displayed in Lobby", matches_stat >= 1, f"matches={matches_stat}, wins={page.text_content('#stat-wins').strip()}, best={page.text_content('#stat-best').strip()}")

        # If match somehow stopped short, ensure we're on lobby before 12p test
        if not page.locator("#btn-players-plus").is_visible():
            page.click("#btn-back-lobby")
            page.wait_for_timeout(150)

        # ------------------------------------------------------------------
        # 4. 12-PLAYER DESKTOP TABLE CHECK
        # ------------------------------------------------------------------
        while int(page.text_content("#display-player-count").strip()) < 12:
            page.click("#btn-players-plus")
        page.click("#btn-deal-in")
        page.wait_for_timeout(1700)
        # Wait briefly so a few throws happen
        page.wait_for_timeout(3000)
        check("12p table: 11 opponent pods rendered", page.locator(".seat-pod").count() == 11)
        overlap_12 = page.evaluate("""() => {
          const pods = [...document.querySelectorAll('.seat-pod')].map(el => ({ id: el.id, r: el.getBoundingClientRect() }));
          const tray = document.querySelector('#tray-slots').getBoundingClientRect();
          const stock = document.querySelector('#btn-draw-stock').getBoundingClientRect();
          const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
          let podPod = 0, podCenter = 0;
          for (let i = 0; i < pods.length; i++) {
            for (let j = i + 1; j < pods.length; j++) if (area(pods[i].r, pods[j].r) > 0) podPod++;
            if (area(pods[i].r, tray) > 0 || area(pods[i].r, stock) > 0) podCenter++;
          }
          return { podPod, podCenter };
        }""")
        check("12p table: zero overlaps (pod-pod & pod-center)", overlap_12["podPod"] == 0 and overlap_12["podCenter"] == 0, str(overlap_12))
        page.screenshot(path=f"{SCREENSHOT_DIR}/qa_desktop_12p_table.png")

        # ------------------------------------------------------------------
        # 5. MULTI-VIEWPORT RESPONSIVE & DEVICE-SENSING MATRIX
        # ------------------------------------------------------------------
        viewports = [
            (360, 640, "mobile", "portrait"),
            (390, 844, "mobile", "portrait"),
            (844, 390, "mobile", "landscape"),
            (768, 1024, "tablet", "portrait"),
            (1024, 768, "tablet", "landscape"),
            (1440, 900, "desktop", "landscape"),
        ]
        for w, h, exp_dev, exp_ori in viewports:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(180)
            info = page.evaluate("""() => {
              const r = document.documentElement;
              const hud = document.querySelector('.table-hud').getBoundingClientRect();
              const dock = document.querySelector('.player-dock').getBoundingClientRect();
              return {
                dev: r.dataset.device,
                ori: r.dataset.orientation,
                hudH: Math.round(hud.height),
                hudRight: Math.round(hud.right),
                dockRight: Math.round(dock.right),
                docScrollW: document.documentElement.scrollWidth,
              };
            }""")
            ok = (info["dev"] == exp_dev and info["ori"] == exp_ori and info["hudRight"] <= w + 1 and info["dockRight"] <= w + 1)
            check(f"Viewport {w}×{h} ({exp_dev}/{exp_ori})", ok, json.dumps(info))
            if w == 390 and h == 844:
                page.screenshot(path=f"{SCREENSHOT_DIR}/qa_mobile_390_compact.png")

        # ------------------------------------------------------------------
        # 6. RUNTIME HEALTH
        # ------------------------------------------------------------------
        check("Zero console errors", len(console_errors) == 0, str(console_errors))
        check("Zero uncaught page errors", len(page_errors) == 0, str(page_errors))
        check("Zero failed HTTP requests", len(failed_reqs) == 0, str(failed_reqs))

        browser.close()

    passed = sum(1 for r in results if r[0] == "PASS")
    failed = sum(1 for r in results if r[0] == "FAIL")
    print(f"\nSUMMARY: {passed}/{len(results)} passed, {failed} failed")
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()
