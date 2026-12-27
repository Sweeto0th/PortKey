(() => {
  if (window.SweetoothStoryLoader) return;

  const PILL_ID = "canon-porter-host";
  const CREATOR_URL_RX = /\/(?:create|maker|build|wizard|new-story|stor(?:y|ies)\/(?:create|edit))(?:[/?#]|$)/i;
  const STEP_ORDER = ["profile", "basic", "intro", "kbs", "slash", "publish"];
  const STEP_LABELS = {
    profile: "Profile",
    basic: "Basic Settings",
    intro: "Intro",
    media: "Media",
    kbs: "Keyword Book",
    slash: "Slash Command",
    publish: "Publish"
  };

  const runState = {
    running: false,
    cancelled: false
  };

  const norm = (s) => String(s || "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  const stripMark = (s) => norm(s).replace(/[*?]+/g, "").trim();
  const clip = (v, max) => String(v ?? "").slice(0, max);
  const cleanName = (r) => String(r || "").replace(/[^a-zA-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);

  function emit(payload) { if (typeof window.CanonPorter?.onProgress === "function") { try { window.CanonPorter.onProgress(payload); } catch (_) {} }
    try {
      chrome.runtime.sendMessage({ action: "LOADER_PROGRESS", ts: Date.now(), ...payload });
    } catch (_) {}
  }

  function checkCancel() {
    if (runState.cancelled) {
      const err = new Error("CANCELLED");
      err.isCancelled = true;
      throw err;
    }
  }

  function sleep(ms) {
    return new Promise((resolve, reject) => {
      try {
        checkCancel();
      } catch (e) {
        reject(e);
        return;
      }
      let done = 0;
      const tick = () => {
        if (runState.cancelled) {
          const err = new Error("CANCELLED");
          err.isCancelled = true;
          reject(err);
          return;
        }
        done += 100;
        if (done >= ms) resolve();
        else setTimeout(tick, Math.min(100, ms - done));
      };
      setTimeout(tick, Math.min(100, ms));
    });
  }

  async function waitFor(fn, timeout = 2500, interval = 100) {
    const start = Date.now();
    while (Date.now() - start <= timeout) {
      checkCancel();
      try {
        const val = fn();
        if (val) return val;
      } catch (_) {}
      await sleep(interval);
    }
    return null;
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element) || el.getAttribute("aria-hidden") === "true") return false;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.right < -20 || r.left > window.innerWidth + 20) return false;
    return true;
  }

  function normalizeHashtags(rawList) {
    // Keeps the creator's own tags as given (no tag is added or removed on purpose).
    const seen = new Set();
    const others = [];
    for (const raw of Array.isArray(rawList) ? rawList : []) {
      const clean = norm(raw).replace(/^#+/, "");
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      others.push(clean);
    }
    return others.slice(0, 10);
  }

  // ---------------------------------------------------------------------------
  // React / Radix Safe Interaction Primitives
  // ---------------------------------------------------------------------------

  function fireClick(el) {
    if (!el) return false;
    try { el.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" }); } catch (_) {}
    const r = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
      button: 0
    };
    try { el.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, pointerType: "mouse", ...init })); } catch (_) {}
    el.dispatchEvent(new MouseEvent("mousedown", init));
    try { el.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, pointerType: "mouse", ...init })); } catch (_) {}
    el.dispatchEvent(new MouseEvent("mouseup", init));
    el.dispatchEvent(new MouseEvent("click", init));
    return true;
  }

  function pressEnter(el) {
    const init = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    el.dispatchEvent(new KeyboardEvent("keydown", init));
    el.dispatchEvent(new KeyboardEvent("keypress", init));
    el.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  function setNativeValue(el, value, { keepFocus = false } = {}) {
    if (!el) return false;
    const str = String(value ?? "");
    try { el.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" }); } catch (_) {}
    el.focus();

    if (el.isContentEditable) {
      el.textContent = str;
    } else {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (el._valueTracker?.setValue) el._valueTracker.setValue(el.value === str ? "" : el.value);
      if (setter) setter.call(el, str);
      else el.value = str;
      if (el._valueTracker?.setValue) el._valueTracker.setValue("");
    }

    try {
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: str }));
    } catch (_) {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));

    // Fallback for pre-filled controlled inputs (e.g. "Default") if value didn't stick
    if (!el.isContentEditable && el.value !== str) {
      el.focus();
      try {
        document.execCommand("selectAll", false, null);
        document.execCommand("insertText", false, str);
      } catch (_) {}
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    if (!keepFocus) el.blur();
    return true;
  }

  async function addChipItems(inputEl, items, maxItems = 5, stepLabel = null) {
    if (!inputEl) return 0;
    const seen = new Set();
    const list = [];
    for (const raw of Array.isArray(items) ? items : []) {
      const t = norm(raw).replace(/^#+/, "");
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      list.push(t);
      if (list.length >= maxItems) break;
    }

    fireClick(inputEl);
    inputEl.focus();
    let added = 0;

    for (let i = 0; i < list.length; i++) {
      checkCancel();
      const item = list[i];
      inputEl.focus();
      setNativeValue(inputEl, item, { keepFocus: true });
      await sleep(70);
      pressEnter(inputEl);
      await sleep(140);

      // Fallback 1 if React ignored synthetic value change and kept text in input
      if ((inputEl.value || "").trim() !== "") {
        inputEl.focus();
        try {
          document.execCommand("selectAll", false, null);
          document.execCommand("insertText", false, item);
        } catch (_) {}
        await sleep(70);
        pressEnter(inputEl);
        await sleep(140);
      }

      // Fallback 2: click adjacent circular "+" submit button (used by EKA Keywords & Tags!)
      if ((inputEl.value || "").trim() !== "") {
        const ir = inputEl.getBoundingClientRect();
        let plusBtn = null;
        let container = inputEl.parentElement;
        for (let d = 0; d < 3 && container && container !== document.body && !plusBtn; d++, container = container.parentElement) {
          plusBtn = [...container.querySelectorAll('button,[role="button"]')].find((b) => {
            if (!isVisible(b) || b.disabled) return false;
            const br = b.getBoundingClientRect();
            if (br.left < ir.right - 24 || br.left > ir.right + 110) return false;
            if (Math.abs((br.top + br.height / 2) - (ir.top + ir.height / 2)) > 26) return false;
            const t = norm(b.innerText || b.textContent || "");
            return t === "+" || t === "Add" || (t === "" && !!b.querySelector("svg") && br.width <= 48);
          });
        }
        if (plusBtn) {
          fireClick(plusBtn);
          await sleep(150);
        }
      }

      added++;
      if (stepLabel) {
        emit({ step: stepLabel, message: `  ↳ chip ${i + 1}/${list.length}: ${item}` });
      }
    }

    inputEl.blur();
    return added;
  }

  // ---------------------------------------------------------------------------
  // Wizard Detection & DOM Query Helpers
  // ---------------------------------------------------------------------------

  function hasWizardStepper() {
    const t = (document.body?.innerText || "").slice(0, 3000);
    return ["Profile", "Basic Settings", "Intro", "Keyword Book", "Slash Command"]
      .filter((m) => t.includes(m)).length >= 4;
  }

  function isCreatorPage() {
    try {
      if (CREATOR_URL_RX.test(new URL(location.href).pathname)) return true;
    } catch (_) {}
    return hasWizardStepper();
  }

  function getInputs(scope = document, sel = "input, textarea") {
    return [...scope.querySelectorAll(sel)].filter(
      (el) =>
        !el.disabled &&
        el.type !== "hidden" &&
        el.type !== "file" &&
        !el.closest(`#${PILL_ID}`) &&
        isVisible(el)
    );
  }

  function byPlaceholder(pats, scope = document, tag = null) {
    const els = getInputs(scope, tag || "input, textarea");
    for (const p of pats.map((x) => x.toLowerCase())) {
      const f = els.find((el) => (el.getAttribute("placeholder") || "").toLowerCase().includes(p));
      if (f) return f;
    }
    return null;
  }

  function getHeading(headings, scope = document) {
    const cands = [...scope.querySelectorAll("label,h1,h2,h3,h4,h5,h6,legend,p,span,div")].filter((el) => {
      if (!isVisible(el) || el.closest(`#${PILL_ID}`) || el.children.length > 3) return false;
      const t = stripMark(el.textContent).toLowerCase();
      return t && t.length <= 60;
    });
    for (const h of headings.map((x) => x.toLowerCase())) {
      const hit =
        cands.find((el) => stripMark(el.textContent).toLowerCase() === h) ||
        cands.find((el) => stripMark(el.textContent).toLowerCase().startsWith(h));
      if (hit) return hit;
    }
    return null;
  }

  function findField({ placeholders = [], headings = [], tag = null, scope = document }) {
    if (placeholders.length) {
      const f = byPlaceholder(placeholders, scope, tag);
      if (f) return f;
    }
    if (headings.length) {
      const hEl = getHeading(headings, scope);
      if (hEl) {
        const hTop = hEl.getBoundingClientRect().top;
        let cur = hEl;
        for (let d = 0; d < 5 && cur && cur !== document.body; d++) {
          cur = cur.parentElement;
          if (!cur) break;
          const hits = getInputs(cur, tag || "textarea, input");
          const below = hits.filter((el) => el.getBoundingClientRect().top >= hTop - 6);
          if (below.length) return below[0];
          if (hits.length) return hits[0];
          if (cur === scope) break;
        }
      }
    }
    return null;
  }

  function findClickable(patterns, { scope = document, exactOnly = false, preferTags = null } = {}) {
    const pats = (Array.isArray(patterns) ? patterns : [patterns]).map((p) => String(p).trim().toLowerCase());
    const sel = (preferTags || [
      "button", '[role="button"]', '[role="menuitem"]',
      '[role="option"]', '[role="tab"]', '[role="radio"]', "label", "a"
    ]).join(",");

    const score = (el) => {
      const t = stripMark(el.innerText || el.textContent).toLowerCase();
      if (!t || t.length > 140) return 0;
      for (const p of pats) {
        if (t === p) return 3;
        if (!exactOnly && t.startsWith(p)) return 2;
        if (!exactOnly && t.includes(p)) return 1;
      }
      return 0;
    };

    const bestOf = (list) => {
      let best = null;
      let bs = 0;
      let bl = Infinity;
      for (const el of list) {
        if (!isVisible(el) || el.closest(`#${PILL_ID}`)) continue;
        const s = score(el);
        if (!s) continue;
        const len = norm(el.innerText || el.textContent).length;
        if (s > bs || (s === bs && len < bl)) {
          best = el;
          bs = s;
          bl = len;
        }
      }
      return best;
    };

    return (
      bestOf([...scope.querySelectorAll(sel)]) ||
      bestOf([...scope.querySelectorAll("div,span,li")].filter((el) => el.children.length <= 4))
    );
  }

  function findPortalOption(text, triggerEl = null) {
    const target = String(text || "").trim().toLowerCase();
    if (!target) return null;

    const isInvalid = (el) =>
      !el ||
      !isVisible(el) ||
      el.closest(`#${PILL_ID}`) ||
      (triggerEl && (el === triggerEl || triggerEl.contains(el)));

    const climbRow = (el) => {
      if (!el) return null;
      const semantic = el.closest('[role="option"],[role="menuitem"],[role="menuitemradio"],button,li');
      if (semantic && !isInvalid(semantic) && semantic.getBoundingClientRect().height < 110) return semantic;
      let cur = el;
      for (let d = 0; d < 3 && cur?.parentElement && cur.parentElement !== document.body; d++) {
        const p = cur.parentElement;
        if (isInvalid(p)) break;
        const h = p.getBoundingClientRect().height;
        const lines = (p.innerText || "").split(/\n+/).map((l) => norm(l).toLowerCase()).filter(Boolean);
        if (h > 0 && h < 105 && lines.length <= 3 && lines[0]?.startsWith(target)) {
          cur = p;
        } else {
          break;
        }
      }
      return cur;
    };

    const firstLineMatches = (el) => {
      const first = (el.innerText || el.textContent || "")
        .split(/\n+/)
        .map((l) => norm(l).toLowerCase())
        .find(Boolean);
      return !!first && (first === target || first.startsWith(target));
    };

    const sel = [
      '[role="option"]', '[role="menuitem"]', '[role="menuitemradio"]',
      '[role="listbox"] button', '[role="listbox"] li', '[role="listbox"] div',
      '[data-radix-popper-content-wrapper] button',
      '[data-radix-popper-content-wrapper] li',
      '[data-radix-popper-content-wrapper] div'
    ].join(",");

    const portalCands = [...document.querySelectorAll(sel)].filter((el) => !isInvalid(el));
    const portalHit =
      portalCands.find((el) => norm(el.textContent).toLowerCase() === target) ||
      portalCands.find(firstLineMatches) ||
      portalCands
        .filter((el) => el.children.length <= 4 && norm(el.textContent).toLowerCase().includes(target))
        .sort((a, b) => norm(a.textContent).length - norm(b.textContent).length)[0];
    if (portalHit) return climbRow(portalHit);

    // Fallback for custom dark <div> dropdown menus without ARIA roles
    const genericCands = [...document.querySelectorAll("button,li,div,span")].filter((el) => {
      if (isInvalid(el) || el.children.length > 4) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.height > 105) return false;
      const t = norm(el.innerText || el.textContent).toLowerCase();
      return t && t.length <= 140 && (t === target || firstLineMatches(el));
    });
    genericCands.sort((a, b) => norm(a.innerText || a.textContent).length - norm(b.innerText || b.textContent).length);
    return genericCands.length ? climbRow(genericCands[0]) : null;
  }

  function findDropdownTrigger(triggerTexts = [], heading = null, scope = document) {
    const isFullBar = (el) => {
      if (!el || !isVisible(el) || el.closest(`#${PILL_ID}`)) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 140 && r.height >= 28 && r.height <= 95;
    };

    let trig = triggerTexts.length
      ? findClickable(triggerTexts, {
          scope,
          preferTags: ['button[role="combobox"]', '[role="combobox"]', "button", '[role="button"]']
        })
      : null;

    if (trig && !isFullBar(trig)) trig = null;

    if (!trig && heading) {
      const hEl = getHeading([heading], scope);
      if (hEl) {
        const hTop = hEl.getBoundingClientRect().top;
        let cur = hEl;
        for (let d = 0; d < 4 && cur && cur !== document.body && !trig; d++) {
          cur = cur.parentElement;
          if (!cur) break;
          // Prefer full-width combobox / button (never tiny chip "×" close buttons!)
          trig = [...cur.querySelectorAll('[role="combobox"],button[role="combobox"],button,[role="button"]')].find(
            (el) => isFullBar(el) && el.getBoundingClientRect().top >= hTop - 6
          );
          if (!trig) {
            const divs = [...cur.querySelectorAll("div")].filter((el) => {
              if (!isFullBar(el)) return false;
              const r = el.getBoundingClientRect();
              if (r.top < hTop - 6) return false;
              const hasChevron = !!el.querySelector("svg");
              const txt = norm(el.innerText || "");
              if (!hasChevron || txt.length > 140) return false;
              if (txt.toLowerCase().includes(heading.toLowerCase())) return false;
              return true;
            });
            if (divs.length) {
              // Exclude narrow inner chips (e.g. "Play WITH Misty ×") when a wider bar exists
              const maxW = Math.max(...divs.map((el) => el.getBoundingClientRect().width));
              const wide = maxW >= 220
                ? divs.filter((el) => el.getBoundingClientRect().width >= maxW * 0.85)
                : divs.filter((el) => !(norm(el.innerText || "").endsWith("×") && el.getBoundingClientRect().width < maxW * 0.7));
              const pool = wide.length ? wide : divs;
              // Prefer widest outer bar first, then compact height
              pool.sort((a, b) => {
                const ar = a.getBoundingClientRect();
                const br = b.getBoundingClientRect();
                return (br.width - ar.width) || (ar.height - br.height);
              });
              trig = pool[0];
            }
          }
        }
      }
    }

    if (trig) {
      const outer = trig.closest('button[role="combobox"],[role="combobox"],button,[role="button"]');
      if (outer && isFullBar(outer)) return outer;
    }
    return trig;
  }

  async function openDropdownAndFind(trig, optionText) {
    const findOpt = () => findPortalOption(optionText, trig);

    // Strategy 1: single native click (avoids double-toggle on React state menus)
    try { trig.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
    try { trig.focus(); trig.click(); } catch (_) {}
    let opt = await waitFor(findOpt, 650, 90);
    if (opt) return opt;

    // Strategy 2: full pointer/mouse sequence (needed by Radix Select)
    fireClick(trig);
    opt = await waitFor(findOpt, 650, 90);
    if (opt) return opt;

    // Strategy 3: keyboard open (ArrowDown / Space)
    try {
      trig.focus();
      trig.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, bubbles: true }));
      trig.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", keyCode: 32, bubbles: true }));
    } catch (_) {}
    return waitFor(findOpt, 500, 90);
  }

  async function selectDropdown({ triggerTexts = [], heading = null, optionText, scope = document }) {
    const targetLower = String(optionText || "").trim().toLowerCase();
    const trig = findDropdownTrigger(triggerTexts, heading, scope);
    if (!trig) return false;

    const readTrig = () => norm(trig.innerText || trig.textContent).toLowerCase();
    if (readTrig().includes(targetLower)) return true;

    const opt = await openDropdownAndFind(trig, optionText);
    if (!opt) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return false;
    }

    // Click option once via native click and verify switch
    try { opt.scrollIntoView({ behavior: "auto", block: "center" }); opt.click(); } catch (_) {}
    await sleep(260);
    if (readTrig().includes(targetLower)) return true;

    // If still visible and unchanged, fallback to full pointer sequence
    if (isVisible(opt)) {
      fireClick(opt);
      await sleep(260);
      if (readTrig().includes(targetLower)) return true;
    }

    // If option vanished (menu closed cleanly), re-check trigger or current DOM text
    const refreshed = findDropdownTrigger(triggerTexts, heading, scope);
    if (refreshed && norm(refreshed.innerText || refreshed.textContent).toLowerCase().includes(targetLower)) {
      return true;
    }
    return !isVisible(opt) && !readTrig().includes("select a ") && !readTrig().includes("set the expected");
  }

  async function applyKbScope(card, kb = {}, scopeSetting = "auto", knownScenarios = []) {
    if (scopeSetting === "keep_default") return { ok: true, skipped: true };

    const countScopeHeadings = (root) => {
      if (!root) return 0;
      return [...root.querySelectorAll("label,h1,h2,h3,h4,legend,span,div,p")].filter((el) => {
        if (el.children.length > 1 || !isVisible(el)) return false;
        return /^application scope\s*\*?$/i.test(norm(el.innerText || el.textContent || ""));
      }).length;
    };

    const findScopeHeadingAndRoot = () => {
      let root = card || document;
      let h = getHeading(["Application Scope"], root);
      if (h) return { h, root };
      let cur = root;
      for (let d = 0; d < 3 && cur && cur !== document.body; d++) {
        cur = cur.parentElement;
        if (!cur || countScopeHeadings(cur) > 1) break;
        h = getHeading(["Application Scope"], cur);
        if (h) return { h, root: cur };
      }
      return { h: null, root };
    };

    const findScopeTrigger = () => {
      const { h, root } = findScopeHeadingAndRoot();
      if (!h) return { trig: null, h: null, root };
      const hTop = h.getBoundingClientRect().top;

      let trig = null;
      let cur = h;
      for (let d = 0; d < 4 && cur && cur !== document.body && !trig; d++) {
        cur = cur.parentElement;
        if (!cur || (cur !== root && countScopeHeadings(cur) > 1)) break;

        const cands = [...cur.querySelectorAll('[role="combobox"],button[role="combobox"],button,[role="button"],div')].filter((el) => {
          if (!isVisible(el) || el.closest(`#${PILL_ID}`)) return false;
          const r = el.getBoundingClientRect();
          if (r.top < hTop - 6) return false;
          if (r.width < 200 || r.height < 32 || r.height > 120) return false;
          const txt = norm(el.innerText || el.textContent || "").toLowerCase();
          if (txt.includes("application scope") || txt.includes("can be applied")) return false;
          const isRoleCombo = el.getAttribute("role") === "combobox" || el.tagName === "BUTTON" || el.getAttribute("role") === "button";
          if (!isRoleCombo) {
            // Require a right-hand chevron/arrow svg
            const svgs = [...el.querySelectorAll("svg")].filter(isVisible);
            const hasRightSvg = svgs.some((s) => s.getBoundingClientRect().left > r.left + r.width * 0.7);
            if (!hasRightSvg) return false;
          }
          return true;
        });

        if (cands.length) {
          const maxW = Math.max(...cands.map((e) => e.getBoundingClientRect().width));
          const wideCombos = cands.filter((e) => {
            const isRoleCombo = e.getAttribute("role") === "combobox" || e.tagName === "BUTTON" || e.getAttribute("role") === "button";
            return isRoleCombo && e.getBoundingClientRect().width >= Math.max(220, maxW * 0.88);
          });
          const pool = wideCombos.length
            ? wideCombos
            : cands.filter((e) => e.getBoundingClientRect().width >= maxW * 0.88);
          pool.sort((a, b) => {
            const ar = a.getBoundingClientRect();
            const br = b.getBoundingClientRect();
            return (br.width - ar.width) || (ar.height - br.height);
          });
          trig = pool[0];
        }
      }
      return { trig, h, root };
    };

    const { trig: initialTrig, h: scopeHeading } = findScopeTrigger();
    if (!initialTrig) return { ok: false, reason: "Application Scope control not found" };

    const getActiveTrig = () => (document.body.contains(initialTrig) && isVisible(initialTrig) ? initialTrig : findScopeTrigger().trig);

    const getSelectedChips = () => {
      const trig = getActiveTrig();
      if (!trig) return { display: [], lower: [] };

      const tr = trig.getBoundingClientRect();
      const rawLabels = [];

      // First try distinct chip sub-elements (pills with close button / × / svg)
      const chipEls = [...trig.querySelectorAll("span,div,button")].filter((el) => {
        if (!isVisible(el) || el === trig) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 24 || r.width > tr.width * 0.82 || r.height < 16 || r.height > 44) return false;
        // Must contain a close indicator (× or small svg or close button)
        const hasClose =
          el.textContent.includes("×") ||
          el.querySelector("button") ||
          [...el.querySelectorAll("svg")].some((s) => {
            const sr = s.getBoundingClientRect();
            return sr.width > 0 && sr.width <= 18 && sr.left > r.left + 12;
          });
        if (!hasClose) return false;
        const txt = norm(el.innerText || el.textContent || "").replace(/[×✓]/g, "").trim();
        return txt.length > 0 && txt.length <= 60 && !/^select$/i.test(txt);
      });

      // Keep innermost chip wrappers
      const leafChips = chipEls.filter((el) => !chipEls.some((other) => other !== el && el.contains(other)));
      if (leafChips.length) {
        for (const c of leafChips) {
          const t = norm(c.innerText || c.textContent || "").replace(/[×✓]/g, "").trim();
          if (t && !rawLabels.some((x) => x.toLowerCase() === t.toLowerCase())) rawLabels.push(t);
        }
      } else {
        // Fallback: split innerText on × or newlines
        const parts = (trig.innerText || trig.textContent || "")
          .split(/[×\n]+/)
          .map((s) => norm(s).replace(/✓/g, "").trim())
          .filter((s) => s.length > 0 && s.length <= 60 && !/^select$/i.test(s));
        for (const t of parts) {
          if (!rawLabels.some((x) => x.toLowerCase() === t.toLowerCase())) rawLabels.push(t);
        }
      }

      return { display: rawLabels, lower: rawLabels.map((s) => s.toLowerCase()) };
    };

    const labelOf = (el) => norm(el.innerText || el.textContent || "").replace(/[×✓]/g, "").trim();
    const knownLower = (Array.isArray(knownScenarios) ? knownScenarios : [])
      .map((s) => norm(s).toLowerCase())
      .filter(Boolean);

    const scanCandidateRows = () => {
      const trig = getActiveTrig();
      if (!trig) return [];
      const tr = trig.getBoundingClientRect();

      const ariaOpts = [...document.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemcheckbox"]')]
        .filter((el) => isVisible(el) && !el.closest(`#${PILL_ID}`) && el !== trig && !trig.contains(el));

      const genericOpts = [...document.querySelectorAll("button,li,div")].filter((el) => {
        if (!isVisible(el) || el.closest(`#${PILL_ID}`) || el === trig || trig.contains(el) || el.contains(trig)) return false;
        const r = el.getBoundingClientRect();
        const rawTxt = (el.innerText || el.textContent || "").replace(/[×✓]/g, "");
        const lines = rawTxt.split(/\n+/).map((l) => norm(l)).filter(Boolean);
        if (lines.length !== 1) return false;
        const txt = lines[0];
        const low = txt.toLowerCase();
        if (!txt || txt.length > 60 || low === "select" || low.includes("application scope") || low.includes("can be applied")) return false;

        const alignedX = r.left >= tr.left - 48 && r.right <= tr.right + 48;
        const below = r.top >= tr.bottom - 12 && r.top <= tr.bottom + 360;
        const above = r.bottom <= tr.top + 12 && r.bottom >= tr.top - 360;
        const goodHeight = r.height >= 24 && r.height <= 64;
        if (!alignedX || (!below && !above) || !goodHeight) return false;

        const matchesKnown = knownLower.some((k) => low === k || low.includes(k) || k.includes(low));
        return r.width >= tr.width * 0.5 || matchesKnown;
      });

      return [...new Set([...ariaOpts, ...genericOpts])];
    };

    const getVisiblePortals = () =>
      [...document.querySelectorAll('[role="listbox"],[role="menu"],[data-radix-popper-content-wrapper]')]
        .filter((el) => isVisible(el) && !el.closest(`#${PILL_ID}`));

    // Guarantee any stale popup is closed, then snapshot pre-existing DOM nodes so
    // page buttons like "+ Add Keyword Note" are NEVER mistaken for dropdown options.
    try { initialTrig.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(120);
    const beforeVisible = new Set(scanCandidateRows());
    const beforePortals = new Set(getVisiblePortals());

    const collectNewOptions = () => {
      const trig = getActiveTrig();
      if (!trig) return [];
      const tr = trig.getBoundingClientRect();

      const newPortals = getVisiblePortals().filter((p) => !beforePortals.has(p));
      let candidates = [];
      for (const p of newPortals) {
        const pAria = [...p.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemcheckbox"]')]
          .filter((el) => isVisible(el) && !el.closest(`#${PILL_ID}`) && el !== trig && !trig.contains(el));
        candidates.push(...pAria);
      }
      if (!candidates.length) {
        candidates = scanCandidateRows().filter((el) => !beforeVisible.has(el));
      }
      if (!candidates.length) return [];

      // Keep only valid single-line rows (never tall popup containers), then pick the
      // WIDEST row container per vertical band so it includes both label text and ✓ SVG.
      const validRows = candidates.filter((el) => {
        const r = el.getBoundingClientRect();
        const rawTxt = (el.innerText || el.textContent || "").replace(/[×✓]/g, "");
        const lines = rawTxt.split(/\n+/).map((l) => norm(l)).filter(Boolean);
        return lines.length === 1 && r.height >= 22 && r.height <= 64 && r.width <= tr.width + 24;
      });
      const pool = validRows.length ? validRows : candidates;

      const bands = [];
      pool.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      for (const row of pool) {
        const rr = row.getBoundingClientRect();
        const existingIdx = bands.findIndex((b) => Math.abs(b.getBoundingClientRect().top - rr.top) < 10);
        if (existingIdx === -1) {
          bands.push(row);
        } else {
          const cur = bands[existingIdx];
          const cr = cur.getBoundingClientRect();
          const rowIsRole = row.getAttribute("role") === "option" || row.getAttribute("role") === "menuitem" || row.getAttribute("role") === "menuitemcheckbox" || row.tagName === "BUTTON" || row.tagName === "LI";
          const curIsRole = cur.getAttribute("role") === "option" || cur.getAttribute("role") === "menuitem" || cur.getAttribute("role") === "menuitemcheckbox" || cur.tagName === "BUTTON" || cur.tagName === "LI";
          if (
            (rowIsRole && !curIsRole) ||
            (rowIsRole === curIsRole && rr.width > cr.width + 2) ||
            (rowIsRole === curIsRole && Math.abs(rr.width - cr.width) <= 2 && row.querySelector("svg") && !cur.querySelector("svg"))
          ) {
            bands[existingIdx] = row;
          }
        }
      }
      return bands.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    };

    const getChevronPoint = (trig) => {
      const tr = trig.getBoundingClientRect();
      const rightSvgs = [...trig.querySelectorAll("svg")]
        .filter(isVisible)
        .filter((s) => s.getBoundingClientRect().left > tr.left + tr.width * 0.7)
        .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
      if (rightSvgs.length) {
        const sr = rightSvgs[0].getBoundingClientRect();
        return { x: Math.round(sr.left + sr.width / 2), y: Math.round(sr.top + sr.height / 2) };
      }
      return { x: Math.round(tr.right - 16), y: Math.round(tr.top + tr.height / 2) };
    };

    const dispatchPointClick = (target, cx, cy, fullPointer = false) => {
      const init = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0 };
      if (fullPointer) {
        try { target.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, pointerType: "mouse", ...init })); } catch (_) {}
      }
      target.dispatchEvent(new MouseEvent("mousedown", init));
      if (fullPointer) {
        try { target.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, pointerType: "mouse", ...init })); } catch (_) {}
      }
      target.dispatchEvent(new MouseEvent("mouseup", init));
      target.dispatchEvent(new MouseEvent("click", init));
    };

    const openScopeMenu = async () => {
      const alreadyOpen = collectNewOptions();
      if (alreadyOpen.length > 0) return alreadyOpen;
      const trig = getActiveTrig();
      if (!trig) return [];
      try { trig.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
      await sleep(120);

      const { x, y } = getChevronPoint(trig);
      const hit = document.elementFromPoint(x, y);
      const htmlHit = hit ? hit.closest('button,[role="combobox"],[role="button"],div') : null;
      const target = htmlHit && !htmlHit.closest(`#${PILL_ID}`) && trig.contains(htmlHit) ? htmlHit : trig;

      // Strategy 1: clean single mouse click on right-side chevron (never touches left chips)
      dispatchPointClick(target, x, y, false);
      let opts = await waitFor(() => {
        const list = collectNewOptions();
        return list.length ? list : null;
      }, 750, 90);
      if (opts) return opts;

      // Strategy 2: full pointer + mouse sequence at chevron coords
      dispatchPointClick(target, x, y, true);
      opts = await waitFor(() => {
        const list = collectNewOptions();
        return list.length ? list : null;
      }, 750, 90);
      if (opts) return opts;

      // Strategy 3: native click on outer trigger
      try { trig.focus(); trig.click(); } catch (_) {}
      opts = await waitFor(() => {
        const list = collectNewOptions();
        return list.length ? list : null;
      }, 750, 90);
      return opts || [];
    };

    const matchesChip = (chipLowerList, labelLower) =>
      !!labelLower && chipLowerList.some((c) => c === labelLower || c.includes(labelLower) || labelLower.includes(c));

    const isRowSelected = (row) => {
      const lbl = labelOf(row).toLowerCase();
      if (row.getAttribute("aria-selected") === "true") return true;
      if (row.getAttribute("data-state") === "checked") return true;
      if ([...row.querySelectorAll("svg")].some(isVisible)) return true;
      return matchesChip(getSelectedChips().lower, lbl);
    };

    const removeChipDirect = async (lblLower) => {
      const trig = getActiveTrig();
      if (!trig) return false;
      const tr = trig.getBoundingClientRect();
      const chipEls = [...trig.querySelectorAll("span,div,button")].filter((el) => {
        if (!isVisible(el) || el === trig) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.width > tr.width * 0.85 || r.height < 16 || r.height > 44) return false;
        const t = norm(el.innerText || el.textContent || "").replace(/[×✓]/g, "").trim().toLowerCase();
        return t === lblLower || t.includes(lblLower) || lblLower.includes(t);
      });
      const chip = chipEls.filter((el) => !chipEls.some((o) => o !== el && el.contains(o)))[0];
      if (!chip) return false;

      const closeBtn =
        [...chip.querySelectorAll("button")].find(isVisible) ||
        [...chip.querySelectorAll("svg")].filter(isVisible).sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
      if (!closeBtn) return false;
      const cr = closeBtn.getBoundingClientRect();
      dispatchPointClick(closeBtn, Math.round(cr.left + cr.width / 2), Math.round(cr.top + cr.height / 2), true);
      await sleep(180);
      return !matchesChip(getSelectedChips().lower, lblLower);
    };

    const options = await openScopeMenu();
    if (!options.length) {
      return { ok: false, verified: false, reason: "Application Scope menu not found or empty" };
    }

    const optionLabels = options.map((row, idx) => ({
      idx,
      label: labelOf(row),
      lower: labelOf(row).toLowerCase()
    }));

    // Determine target mode: "all" | "first" | "names"
    const jsonMode = String(kb.scopeMode || "").toLowerCase();
    const jsonScopes = Array.isArray(kb.scopes) ? kb.scopes.map((s) => norm(s)).filter(Boolean) : [];
    const jsonIndices = Array.isArray(kb.scopeIndices)
      ? kb.scopeIndices.map((n) => parseInt(n, 10)).filter((n) => !Number.isNaN(n))
      : [];
    const jsonAll = jsonMode === "all" || jsonScopes.some((s) => s.toLowerCase() === "all");

    let targetMode = "first";
    let targetTokens = [];
    if (scopeSetting === "all") {
      targetMode = "all";
    } else if (scopeSetting === "current_only") {
      targetMode = "first";
    } else if (jsonAll) {
      targetMode = "all";
    } else if (jsonIndices.length || (jsonScopes.length && !(jsonScopes.length === 1 && jsonScopes[0].toLowerCase() === "default"))) {
      targetMode = "names";
      targetTokens = jsonScopes.map((s) => s.toLowerCase());
    } else {
      targetMode = "first";
    }

    const wanted = optionLabels.map((opt) => {
      if (targetMode === "all") return { ...opt, want: true };
      if (targetMode === "first") return { ...opt, want: opt.idx === 0 };
      const byIndex = jsonIndices.includes(opt.idx);
      const byToken = targetTokens.some((tok) => {
        if (tok === `index:${opt.idx}` || tok === `s${opt.idx + 1}`) return true;
        return opt.lower === tok || opt.lower.includes(tok) || tok.includes(opt.lower);
      });
      return { ...opt, want: byIndex || byToken };
    });

    let warning = null;
    if (!wanted.some((w) => w.want)) {
      wanted[0].want = true;
      const asked = [...jsonScopes, ...jsonIndices.map((n) => `S${n + 1}`)].join(", ");
      warning = `Requested scenario(s) not found on OOC.ai (${asked}) — falling back to "${wanted[0].label}"`;
    }

    const wantedDisplay = wanted.filter((w) => w.want).map((w) => w.label);

    const closeMenuCleanly = async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(100);
      if (collectNewOptions().length > 0 && scopeHeading) {
        try { scopeHeading.click(); } catch (_) {}
        await sleep(100);
      }
    };

    const checkVerified = (wantedList) => {
      const selObj = getSelectedChips();
      const missing = wantedList.filter((w) => w.want && !matchesChip(selObj.lower, w.lower)).map((w) => w.label);
      const extra = wantedList.filter((w) => !w.want && matchesChip(selObj.lower, w.lower)).map((w) => w.label);
      return { ok: missing.length === 0 && extra.length === 0, missing, extra, actual: selObj.display };
    };

    if (optionLabels.length <= 1) {
      await closeMenuCleanly();
      const ver = checkVerified(wanted);
      const onlyWarn =
        wanted.length === 1 &&
        targetMode === "names" &&
        targetTokens.some((t) => t !== optionLabels[0].lower && !optionLabels[0].lower.includes(t) && !t.includes(optionLabels[0].lower))
          ? warning || `Only 1 scenario detected on OOC.ai ("${optionLabels[0].label}")`
          : warning;
      return {
        ok: true,
        verified: ver.ok,
        mode: targetMode,
        selected: ver.actual.length ? ver.actual : [optionLabels[0].label],
        expected: wantedDisplay,
        total: 1,
        changed: 0,
        warning: onlyWarn
      };
    }

    const toggleOptionByLabel = async (lbl, shouldBeSelected) => {
      let curOpts = collectNewOptions();
      if (!curOpts.length) curOpts = await openScopeMenu();
      const row = curOpts.find((el) => labelOf(el).toLowerCase() === lbl.toLowerCase());
      if (!row) {
        if (!shouldBeSelected) return removeChipDirect(lbl.toLowerCase());
        return false;
      }

      const already = isRowSelected(row);
      if (already === shouldBeSelected) return false;

      try { row.scrollIntoView({ behavior: "auto", block: "nearest" }); row.click(); } catch (_) {}
      await sleep(180);

      if (matchesChip(getSelectedChips().lower, lbl.toLowerCase()) === shouldBeSelected) return true;

      // Retry with full pointer sequence if menu row didn't toggle
      let retryOpts = collectNewOptions();
      if (!retryOpts.length) retryOpts = await openScopeMenu();
      const retryRow = retryOpts.find((el) => labelOf(el).toLowerCase() === lbl.toLowerCase());
      if (retryRow) {
        fireClick(retryRow);
        await sleep(220);
        if (matchesChip(getSelectedChips().lower, lbl.toLowerCase()) === shouldBeSelected) return true;
      }

      // Direct chip "×" fallback for removals
      if (!shouldBeSelected) {
        return removeChipDirect(lbl.toLowerCase());
      }
      return false;
    };

    let changed = 0;
    let ver = { ok: false, missing: wantedDisplay, extra: [], actual: getSelectedChips().display };

    for (let attempt = 0; attempt < 3; attempt++) {
      checkCancel();
      // Pass 1: Add all missing wanted scenarios first (avoids "at least 1 scope required" block)
      for (const item of wanted) {
        checkCancel();
        if (item.want) {
          const did = await toggleOptionByLabel(item.label, true);
          if (did) changed++;
        }
      }

      // Pass 2: Remove unwanted scenarios (only if at least 1 wanted scenario is confirmed selected)
      const afterAddChips = getSelectedChips().lower;
      const confirmedWantedCount = wanted.filter((w) => w.want && matchesChip(afterAddChips, w.lower)).length;

      if (confirmedWantedCount > 0) {
        for (const item of wanted) {
          checkCancel();
          if (!item.want) {
            const did = await toggleOptionByLabel(item.label, false);
            if (did) changed++;
          }
        }
      }

      await closeMenuCleanly();
      await sleep(140);
      ver = checkVerified(wanted);
      if (ver.ok) break;

      if (attempt < 2) {
        const trigRetry = getActiveTrig();
        if (trigRetry) {
          try { trigRetry.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
          await sleep(120);
        }
        await openScopeMenu();
      }
    }

    if (!ver.ok) {
      const mismatch = `Incomplete scope (expected: ${wantedDisplay.join(" + ")} | actual: ${ver.actual.join(" + ") || "none"})`;
      warning = warning ? `${warning} · ${mismatch}` : mismatch;
    }

    return {
      ok: true,
      verified: ver.ok,
      mode: targetMode,
      selected: ver.actual,
      expected: wantedDisplay,
      total: wanted.length,
      changed,
      warning
    };
  }

  async function selectRadio(labelText) {
    const t = String(labelText || "").trim().toLowerCase();
    if (!t) return false;
    for (const r of document.querySelectorAll('label,[role="radio"],button[role="radio"],input[type="radio"]')) {
      const box = r.tagName === "INPUT" ? (r.closest("label") || r.parentElement) : r;
      if (r.type !== "radio" && !isVisible(r)) continue;
      const txt = norm(box?.innerText || box?.textContent || "").toLowerCase();
      if (txt && (txt === t || txt.startsWith(t) || txt.includes(t))) {
        fireClick(box || r);
        if (r.tagName === "INPUT" && !r.checked) {
          r.checked = true;
          r.dispatchEvent(new Event("change", { bubbles: true }));
        }
        await sleep(140);
        return true;
      }
    }
    const row = findClickable([labelText]);
    if (row) {
      fireClick(row);
      await sleep(140);
      return true;
    }
    return false;
  }

  function detectActiveStep() {
    if (
      (getHeading(["Story Description"]) || getHeading(["Genre"]) || getHeading(["Rating"])) &&
      (getHeading(["Target Audience"]) || getHeading(["Age Restrictions"]) || getHeading(["Hashtags"]) || getHeading(["Tags"]))
    ) return "publish";
    if (findClickable(["Add slash command"], { preferTags: ["button", '[role="button"]'] }) || getHeading(["Slash Command Name"])) return "slash";
    if (findClickable(["Add Keyword Note"], { preferTags: ["button", '[role="button"]'] }) || getHeading(["Retrievable Body", "Retrievable Info"])) return "kbs";
    if ((getHeading(["Starting Scenario Name"]) || getHeading(["Prologue"])) && !getHeading(["Story Description"])) return "intro";
    if (getHeading(["Prompt Template", "Story Details"])) return "basic";
    if (byPlaceholder(["Enter the story name", "Write a short description of the story"])) return "profile";
    if (getHeading(["Image settings"]) || (getHeading(["Card 3:4"]) && getHeading(["Profile 1:1"]))) return "profile";
    if (
      (getHeading(["Media", "Gallery", "Event Image", "Image List", "Story Media"]) ||
        findClickable(["Add Media", "Add Image", "Upload Media"], { preferTags: ["button", '[role="button"]'] })) &&
      !getHeading(["Title Image"]) &&
      !getHeading(["Story Details"])
    ) return "media";
    return "unknown";
  }

  function stepperContainer() {
    return (
      [...document.querySelectorAll("nav,header,div,ol,ul")]
        .filter(
          (el) =>
            isVisible(el) &&
            !el.closest(`#${PILL_ID}`) &&
            (el.innerText || "").length <= 350 &&
            ["Profile", "Basic Settings", "Intro", "Keyword Book"].every((k) => el.innerText.includes(k))
        )
        .sort((a, b) => a.innerText.length - b.innerText.length)[0] || document
    );
  }

  async function navigateToStep(stepKey) {
    if (detectActiveStep() === stepKey) return { ok: true };
    const label = STEP_LABELS[stepKey];
    if (!label) return { ok: false, reason: `Unknown step: ${stepKey}` };

    const clickNav = async () => {
      const btn = findClickable([label], {
        scope: stepperContainer(),
        preferTags: ["button", '[role="button"]', '[role="tab"]', "a", "li", "span", "div"]
      });
      if (!btn) return false;
      try { btn.click(); } catch (_) {}
      if (await waitFor(() => detectActiveStep() === stepKey, 800, 100)) return true;
      fireClick(btn);
      return !!(await waitFor(() => detectActiveStep() === stepKey, 900, 100));
    };

    if (await clickNav()) {
      await sleep(180);
      return { ok: true };
    }

    // General multi-hop "Next" navigation fallback from ANY step
    for (let hop = 0; hop < 6; hop++) {
      checkCancel();
      const beforeStep = detectActiveStep();
      const beforeSig = (document.body?.innerText || "").slice(0, 400);
      const nextBtn = findClickable(["Next"], { exactOnly: true, preferTags: ["button", '[role="button"]'] });
      if (!nextBtn) break;

      try { nextBtn.scrollIntoView({ behavior: "auto", block: "center" }); nextBtn.click(); } catch (_) {}
      let moved = await waitFor(
        () =>
          detectActiveStep() === stepKey ||
          detectActiveStep() !== beforeStep ||
          (document.body?.innerText || "").slice(0, 400) !== beforeSig,
        900,
        100
      );
      if (!moved) {
        fireClick(nextBtn);
        moved = await waitFor(
          () =>
            detectActiveStep() === stepKey ||
            detectActiveStep() !== beforeStep ||
            (document.body?.innerText || "").slice(0, 400) !== beforeSig,
          1200,
          100
        );
      }

      if (!moved) {
        if (beforeStep === "profile") {
          return {
            ok: false,
            blocked: true,
            reason: "Complete required Profile fields (Title Image, Story Name, One-line intro), then re-run Auto-Fill."
          };
        }
        break;
      }

      await sleep(200);
      if (detectActiveStep() === stepKey) return { ok: true };
      if (await clickNav()) {
        await sleep(180);
        return { ok: true };
      }
    }

    return { ok: false, blocked: true, reason: `Could not open "${label}". Please click it manually.` };
  }

  function enclosingCard(el, marker, extraMarker = null) {
    let cur = el;
    let best = el?.parentElement || document;
    for (let d = 0; d < 10 && cur && cur !== document.body; d++) {
      cur = cur.parentElement;
      if (!cur) break;
      const taCount = cur.querySelectorAll("textarea").length;
      if (taCount > 2) break;
      const t = cur.innerText || "";
      if (t.includes(marker) && t.length < 6000) {
        best = cur;
        const hasExtra = !extraMarker || t.includes(extraMarker);
        if (hasExtra && taCount >= 1 && cur.querySelectorAll("input").length >= 1) {
          return cur;
        }
      }
    }
    return best;
  }

  function inspectDom() {
    return {
      ok: true,
      url: location.href,
      isCreatorPage: isCreatorPage(),
      activeStep: detectActiveStep(),
      headings: [...new Set(
        [...document.querySelectorAll("label,h1,h2,h3,h4,legend")]
          .filter((e) => isVisible(e) && !e.closest(`#${PILL_ID}`))
          .map((e) => norm(e.textContent).slice(0, 80))
          .filter(Boolean)
      )].slice(0, 40),
      fields: getInputs(document, "input,textarea,select").slice(0, 40).map((e) => ({
        tag: e.tagName,
        type: e.type || null,
        placeholder: e.getAttribute("placeholder") || null,
        maxLength: e.maxLength > 0 ? e.maxLength : null,
        valueLen: (e.value || "").length
      })),
      buttons: [...new Set(
        [...document.querySelectorAll('button,[role="button"],[role="combobox"]')]
          .filter((e) => isVisible(e) && !e.closest(`#${PILL_ID}`))
          .map((e) => norm(e.innerText || e.textContent).slice(0, 60))
          .filter(Boolean)
      )].slice(0, 40)
    };
  }

  window.CanonOocDom = window.SweetoothStoryLoader = {
    PILL_ID,
    STEP_ORDER,
    STEP_LABELS,
    runState,
    norm,
    clip,
    cleanName,
    normalizeHashtags,
    emit,
    checkCancel,
    sleep,
    waitFor,
    isVisible,
    fireClick,
    pressEnter,
    setNativeValue,
    addChipItems,
    isCreatorPage,
    getInputs,
    byPlaceholder,
    getHeading,
    findField,
    findClickable,
    findPortalOption,
    selectDropdown,
    selectRadio,
    applyKbScope,
    detectActiveStep,
    navigateToStep,
    enclosingCard,
    inspectDom
  };
})();
