// KAGE Story Importer: DOM helpers (React-safe typing, find by text, toggles, dropdowns).
(function () {
  'use strict';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const PANEL_ID = 'kimp-panel-host';

  const visible = e => {
    if (!e || !e.getBoundingClientRect) return false;
    if (e.closest && e.closest('#' + PANEL_ID)) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  async function waitFor(fn, timeout = 15000, step = 200) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { const v = fn(); if (v) return v; } catch (e) { /* retry */ }
      await sleep(step);
    }
    return null;
  }

  // Visible elements whose own text equals (or starts with) txt; smallest first.
  function byText(txt, { exact = true, within = document, filter = null, docOrder = false } = {}) {
    const want = txt.trim().toLowerCase();
    const els = [...within.querySelectorAll('body *, *')].filter(e => {
      if (!visible(e) || /^(SCRIPT|STYLE|TEXTAREA|INPUT)$/.test(e.tagName)) return false;
      const t = (e.textContent || '').trim().toLowerCase();
      if (!(exact ? t === want : t.startsWith(want))) return false;
      return filter ? filter(e) : true;
    });
    if (docOrder) return els.filter(e => !els.some(o => o !== e && e.contains(o)));
    els.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length);
    return els;
  }

  const clickable = e => e.closest('button,[role=button],[role=tab],[role=option],[role=menuitem],[role=switch],[role=checkbox],a,label,[tabindex]') || e;

  function realClick(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
  }

  function clickText(txt, opts) {
    const e = byText(txt, opts)[0];
    if (!e) return false;
    clickable(e).click();
    return true;
  }

  // React-safe text entry (proven on KAGESEKAI).
  function setText(el, t) {
    el.focus();
    document.execCommand('selectAll');
    if (t) document.execCommand('insertText', false, t);
    else document.execCommand('delete');
    el.blur();
    return el.value === t;
  }

  function controlState(c) {
    if (c.tagName === 'INPUT') return c.checked;
    const inner = c.querySelector && c.querySelector('input[type=checkbox]');
    if (inner) return inner.checked;
    const a = c.getAttribute('aria-checked') || c.getAttribute('aria-pressed');
    if (a) return a === 'true';
    const d = c.getAttribute('data-state');
    if (d) return d === 'checked' || d === 'on';
    return null;
  }

  // Find the switch/checkbox that belongs to a text label ("Secret Mode", "Hidden"...).
  function findToggle(label, within = document) {
    const leaves = byText(label, { exact: false, within }).slice(0, 6);
    for (const leaf of leaves) {
      let n = leaf;
      for (let up = 0; up < 6 && n; up++, n = n.parentElement) {
        const inp = n.querySelector('input[type=checkbox]');
        if (inp) return inp.closest('[role=switch]') || inp;
        const c = n.querySelector('[role=switch],[role=checkbox],button[aria-checked],button[data-state]');
        if (c && visible(c)) return c;
      }
    }
    return null;
  }

  async function setToggle(label, on, within) {
    const c = findToggle(label, within);
    if (!c) return { ok: false, why: 'could not find toggle "' + label + '"' };
    if (controlState(c) !== on) {
      const target = c.tagName === 'INPUT' && !visible(c) ? (c.closest('label') || c.parentElement) : c;
      realClick(target);
      await sleep(500);
    }
    const s = controlState(c);
    return { ok: s === on || s === null, state: s };
  }

  // Open the dropdown that sits next to a label and pick an option by exact text.
  async function pickDropdown(label, option) {
    const leaf = byText(label)[0] || byText(label, { exact: false }).find(e => (e.textContent || '').trim().length < label.length + 4);
    if (!leaf) return { ok: false, why: 'could not find "' + label + '"' };
    const ly = leaf.getBoundingClientRect(), cands = new Set();
    let n = leaf;
    for (let up = 0; up < 5 && n; up++, n = n.parentElement) {
      n.querySelectorAll('button,[role=combobox],[aria-haspopup],select,[tabindex]').forEach(e => {
        if (visible(e) && e !== leaf && !e.contains(leaf) && !/switch|checkbox/.test(e.getAttribute('role') || '') && e.getBoundingClientRect().y >= ly.y - 10) cands.add(e);
      });
      if (cands.size) break;
    }
    const dist = e => { const r = e.getBoundingClientRect(); return Math.abs(r.y - ly.y) * 2 + Math.abs(r.x - ly.x); };
    const dd = [...cands].sort((a, b) => dist(a) - dist(b))[0];
    if (!dd) return { ok: false, why: 'could not find dropdown near "' + label + '"' };
    if (dd.tagName === 'SELECT') {
      const o = [...dd.options].find(o => o.text.trim() === option);
      if (!o) return { ok: false, why: 'opțiunea "' + option + '" lipsește' };
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(dd, o.value); dd.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    }
    if ((dd.textContent || '').trim() === option) return { ok: true, already: true };
    const before = new Set(byText(option));
    realClick(dd);
    const opt = await waitFor(() => {
      const all = byText(option, { filter: e => !dd.contains(e) });
      return all.find(e => e.closest('[role=option],[role=listbox],[role=menu],[role=menuitem]')) || all.find(e => !before.has(e));
    }, 4000);
    if (!opt) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return { ok: false, why: 'opțiunea "' + option + '" nu a apărut' }; }
    clickable(opt).click();
    await sleep(500);
    return { ok: true };
  }

  // Tabs live in the top bar (y < 140).
  async function openTab(name) {
    // After leaving a gallery the editor can take a few seconds to come back.
    const e = await waitFor(() => byText(name, { filter: e => e.getBoundingClientRect().y < 140 })[0], 10000);
    if (!e) return false;
    clickable(e).click();
    await sleep(700);
    return true;
  }

  function visibleTextareas() { return [...document.querySelectorAll('textarea')].filter(visible); }

  window.KIMP_DOM = { sleep, visible, waitFor, byText, clickable, realClick, clickText, setText, findToggle, setToggle, pickDropdown, openTab, visibleTextareas, controlState, PANEL_ID };
})();
