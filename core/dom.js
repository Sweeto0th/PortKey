// Canon Events Story Porter — Shared Cross-Platform DOM & Media Primitives
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const IGNORE_HOSTS = ["#canon-porter-host", "#kimp-panel-host"];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const clip = (s, max) => (typeof max === "number" ? String(s || "").slice(0, max) : String(s || ""));
  const slugify = (s) =>
    norm(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "story";

  function isIgnored(el) {
    if (!el || !el.closest) return false;
    return IGNORE_HOSTS.some((sel) => !!el.closest(sel));
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    if (isIgnored(el)) return false;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.right < -20 || r.left > window.innerWidth + 20) return false;
    return true;
  }

  async function waitFor(fn, timeout = 2500, step = 90) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const res = fn();
        if (res) return res;
      } catch (_) {}
      await sleep(step);
    }
    return null;
  }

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
    if (typeof el.click === "function") {
      try { el.click(); } catch (_) {}
    }
    return true;
  }

  function pressEnter(el) {
    if (!el) return;
    const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent("keydown", opts));
    el.dispatchEvent(new KeyboardEvent("keypress", opts));
    el.dispatchEvent(new KeyboardEvent("keyup", opts));
  }

  function setNativeValue(el, value, { keepFocus = false } = {}) {
    if (!el) return false;
    const str = String(value ?? "");
    try { el.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
    el.focus();

    if (el.isContentEditable) {
      try {
        document.execCommand("selectAll", false, null);
        document.execCommand("insertText", false, str);
      } catch (_) {
        el.textContent = str;
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: str }));
      if (!keepFocus) el.blur();
      return true;
    }

    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    const prev = el.value;
    if (desc?.set) desc.set.call(el, str);
    else el.value = str;

    const tracker = el._valueTracker;
    if (tracker) tracker.setValue(prev === str ? str + " " : prev);

    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: str }));
    el.dispatchEvent(new Event("change", { bubbles: true }));

    // React/Vue fallback if value didn't stick
    if (str && (el.value || "") !== str) {
      try {
        el.focus();
        document.execCommand("selectAll", false, null);
        document.execCommand("insertText", false, str);
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } catch (_) {}
    }
    if (!keepFocus) el.blur();
    return true;
  }

  async function addChipItems(inputEl, items, maxCount = 10, checkCancel = null) {
    if (!inputEl || !Array.isArray(items) || !items.length) return 0;
    const list = items.map((x) => norm(x)).filter(Boolean).slice(0, maxCount);
    if (!list.length) return 0;

    let added = 0;
    try { inputEl.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
    fireClick(inputEl);
    inputEl.focus();
    await sleep(60);

    for (const item of list) {
      if (typeof checkCancel === "function") checkCancel();
      inputEl.focus();
      setNativeValue(inputEl, item, { keepFocus: true });
      await sleep(70);
      pressEnter(inputEl);
      await sleep(140);

      if ((inputEl.value || "").trim() !== "") {
        try {
          inputEl.focus();
          document.execCommand("selectAll", false, null);
          document.execCommand("insertText", false, item);
          await sleep(70);
          pressEnter(inputEl);
          await sleep(140);
        } catch (_) {}
      }
      if ((inputEl.value || "").trim() === "") added++;
    }
    try { inputEl.blur(); } catch (_) {}
    return added;
  }

  function injectFileInput(inputEl, files) {
    if (!inputEl || !files || !files.length) return false;
    try {
      const dt = new DataTransfer();
      for (const f of files) {
        if (f instanceof File) dt.items.add(f);
        else if (f?.blob) {
          dt.items.add(new File([f.blob], f.filename || "image.webp", { type: f.mime || f.blob.type || "image/webp" }));
        }
      }
      if (!dt.files.length) return false;
      inputEl.files = dt.files;
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    } catch (_) {
      return false;
    }
  }

  function base64ToBlob(base64, mime) {
    const bin = atob(base64);
    const len = bin.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime || "application/octet-stream" });
  }

  // Fetch an image URL as Blob — tries direct fetch first, falls back to isolated bridge -> background SW (CORS-free).
  async function fetchImageAsBlob(url) {
    const clean = String(url || "").trim();
    if (!clean) return null;
    if (/^data:/i.test(clean) || /^blob:/i.test(clean)) {
      try {
        const r = await fetch(clean);
        return r.ok ? await r.blob() : null;
      } catch (_) {
        return null;
      }
    }
    if (!/^https?:\/\//i.test(clean)) return null;

    // 1) Try CORS-free MV3 bridge first for external hosts (avoids console CORS errors)
    const bridgeBlob = await new Promise((resolve) => {
      const id = "img_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      let done = false;
      const onMsg = (ev) => {
        if (ev.source !== window || !ev.data || ev.data.__canonBridge !== true) return;
        if (ev.data.type !== "FETCH_IMAGE_RES" || ev.data.id !== id) return;
        done = true;
        window.removeEventListener("message", onMsg);
        if (ev.data.ok && ev.data.base64) {
          try { resolve(base64ToBlob(ev.data.base64, ev.data.mime)); } catch (_) { resolve(null); }
        } else {
          resolve(null);
        }
      };
      window.addEventListener("message", onMsg);
      window.postMessage({ __canonBridge: true, type: "FETCH_IMAGE", id, url: clean }, "*");
      setTimeout(() => {
        if (!done) {
          window.removeEventListener("message", onMsg);
          resolve(null);
        }
      }, 6500);
    });
    if (bridgeBlob && bridgeBlob.size > 0) return bridgeBlob;

    // 2) Fallback: direct same-origin fetch
    try {
      const r = await fetch(clean, { credentials: "include" });
      if (r.ok) {
        const b = await r.blob();
        if (b && b.size > 0) return b;
      }
    } catch (_) {}
    return null;
  }

  function guessExtFromMime(mime, url = "") {
    const m = String(mime || "").toLowerCase();
    if (m.includes("webp")) return "webp";
    if (m.includes("png")) return "png";
    if (m.includes("avif")) return "avif";
    if (m.includes("gif")) return "gif";
    if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
    const u = String(url || "").match(/\.(webp|png|avif|gif|jpe?g)(?:[?#]|$)/i);
    return u ? u[1].toLowerCase().replace("jpeg", "jpg") : "webp";
  }

  function getInputs(root = document, sel = "input,textarea,select") {
    return [...(root || document).querySelectorAll(sel)].filter((el) => {
      if (isIgnored(el) || el.disabled) return false;
      if (el.tagName === "INPUT" && ["hidden", "checkbox", "radio", "file", "submit", "button"].includes(el.type)) return false;
      return isVisible(el);
    });
  }

  function getHeading(labels, root = document) {
    const targets = labels.map((l) => String(l || "").toLowerCase());
    const nodes = [...(root || document).querySelectorAll("label,h1,h2,h3,h4,h5,legend,span,div,p")];
    for (const target of targets) {
      const hit = nodes.find((el) => {
        if (el.children.length > 2 || !isVisible(el)) return false;
        const txt = norm(el.innerText || el.textContent).replace(/\*+$/, "").trim().toLowerCase();
        return txt === target || (txt.startsWith(target) && txt.length <= target.length + 14);
      });
      if (hit) return hit;
    }
    return null;
  }

  function findFieldNearLabel(labels, { placeholders = [], tag = "input,textarea", scope = document } = {}) {
    for (const ph of placeholders) {
      const pLow = ph.toLowerCase();
      const match = getInputs(scope, tag).find((el) => (el.getAttribute("placeholder") || "").toLowerCase().includes(pLow));
      if (match) return match;
    }
    const h = getHeading(labels, scope);
    if (h) {
      let cur = h;
      for (let d = 0; d < 4 && cur && cur !== document.body; d++) {
        cur = cur.parentElement;
        if (!cur) break;
        const cands = getInputs(cur, tag);
        if (cands.length) {
          const following = cands.filter((el) => h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
          return following[0] || cands[0];
        }
      }
    }
    return null;
  }

  function readChipsNearLabel(labels, scope = document) {
    const h = getHeading(labels, scope);
    if (!h) return [];
    let cur = h;
    for (let d = 0; d < 4 && cur && cur !== document.body; d++) {
      cur = cur.parentElement;
      if (!cur) break;
      if ((cur.innerText || "").length > 1200) break;
      const chipEls = [...cur.querySelectorAll("span,div,button")].filter((el) => {
        if (!isVisible(el)) return false;
        const t = norm(el.innerText || el.textContent || "");
        if (!t || t.length > 48) return false;
        const hasX = el.textContent.includes("×") || !!el.querySelector("button svg, svg");
        const r = el.getBoundingClientRect();
        return hasX && r.height >= 16 && r.height <= 38 && r.width >= 20 && r.width <= 260;
      });
      const leaves = chipEls.filter((el) => !chipEls.some((o) => o !== el && el.contains(o)));
      if (leaves.length) {
        const out = [];
        for (const l of leaves) {
          const clean = norm(l.innerText || l.textContent || "").replace(/[×✓#]+/g, "").trim();
          if (clean && clean.toLowerCase() !== "select" && !out.includes(clean)) out.push(clean);
        }
        if (out.length) return out;
      }
    }
    return [];
  }

  function inspectGenericDom() {
    const headings = [...new Set(
      [...document.querySelectorAll("label,h1,h2,h3,h4,legend")]
        .filter(isVisible)
        .map((e) => norm(e.textContent).slice(0, 80))
        .filter(Boolean)
    )].slice(0, 50);
    const fields = getInputs(document, "input,textarea,select").slice(0, 50).map((e) => ({
      tag: e.tagName,
      type: e.type || null,
      placeholder: e.getAttribute("placeholder") || null,
      maxLength: e.maxLength > 0 ? e.maxLength : null,
      valueLen: (e.value || "").length,
      labelHint: norm(e.getAttribute("aria-label") || e.name || e.id || "").slice(0, 40) || null
    }));
    const buttons = [...new Set(
      [...document.querySelectorAll('button,[role="button"],[role="tab"],[role="combobox"]')]
        .filter(isVisible)
        .map((e) => norm(e.innerText || e.textContent).slice(0, 50))
        .filter(Boolean)
    )].slice(0, 50);
    const fileInputs = [...document.querySelectorAll('input[type="file"]')].filter((e) => !isIgnored(e)).length;
    const images = [...document.querySelectorAll("img")].filter((img) => {
      if (!isVisible(img) || !img.src) return false;
      const r = img.getBoundingClientRect();
      return r.width >= 64 && r.height >= 64;
    }).length;
    return {
      ok: true,
      url: location.href,
      platform: CP.registry?.detectPlatform(location.href)?.name || "Unknown",
      headings,
      fields,
      buttons,
      fileInputs,
      images
    };
  }

  function triggerDownload(blob, filename) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 2000);
  }

  CP.dom = {
    sleep,
    norm,
    clip,
    slugify,
    isIgnored,
    isVisible,
    waitFor,
    fireClick,
    pressEnter,
    setNativeValue,
    addChipItems,
    injectFileInput,
    fetchImageAsBlob,
    guessExtFromMime,
    getInputs,
    getHeading,
    findFieldNearLabel,
    readChipsNearLabel,
    inspectGenericDom,
    triggerDownload
  };
})();
