// KAGE Story Importer: panel, storage and the resumable fill sequence.
// Never touches Visibility and never presses Publish / Submit.
(function () {
  'use strict';
  if (window.__KIMP_LOADED) return;
  window.__KIMP_LOADED = true;

  const P = window.KIMP_PARSE, D = window.KIMP_DOM;
  const { sleep, waitFor, byText, clickable, realClick, setText, setToggle, pickDropdown, openTab, visibleTextareas, visible } = D;
  const STATE_KEY = '__kimp_state';
  // ISEKAI ZERO runs the same editor, without Secret Mode and with its own ratings (SFW, M17, and +18 where the account has it).
  const IZ = /(^|\.)(isekaizero\.(ai|com)|isekai\.world)$/i.test(location.hostname);
  const IZ_RATINGS = ['SFW', 'M17', '+18', 'SFW ONLY'];
  function izOpts(o, kage) {
    o.secretMode = false; o.characterSecretMode = false;
    const pick = (v) => (IZ_RATINGS.find((r) => r.toLowerCase() === String(v || '').trim().toLowerCase()) || '');
    // kage.json may carry izRating / izCharacterRating; a KAGE-only 18+ is left for the user.
    o.rating = pick(kage.izRating) || pick(o.rating);
    o.characterRating = pick(kage.izCharacterRating) || pick(kage.izRating) || pick(o.characterRating);
    return o;
  }
  const DEFAULTS = { category: '', rating: '18+', secretMode: true, tags: [], characterRating: '18+', characterSecretMode: true, saveEvery: 3, firstMessage: 0 };

  // ---------- storage ----------
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open('kage-importer', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('img', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function tx(store, mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  }
  const kvGet = k => tx('kv', 'readonly', s => s.get(k));
  const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
  const imgClear = () => tx('img', 'readwrite', s => s.clear());
  const imgPut = list => tx('img', 'readwrite', s => list.forEach(x => s.put(x)));
  const imgAll = () => tx('img', 'readonly', s => s.getAll());

  // Only the tab that pressed Start/Resume runs the import (two KAGE tabs share this state).
  const TAB_ID = sessionStorage.getItem('__kimp_tab') || (() => { const v = Math.random().toString(36).slice(2); sessionStorage.setItem('__kimp_tab', v); return v; })();
  const getState = () => { try { return JSON.parse(localStorage.getItem(STATE_KEY)) || {}; } catch (e) { return {}; } };
  const setState = patch => { const s = Object.assign(getState(), patch); localStorage.setItem(STATE_KEY, JSON.stringify(s)); render(); return s; };

  function log(msg, kind = '') {
    const s = getState();
    const line = new Date().toLocaleTimeString() + '  ' + msg;
    s.log = (s.log || []).concat([{ line, kind }]).slice(-300);
    localStorage.setItem(STATE_KEY, JSON.stringify(s));
    console.log('[KAGE importer]', msg);
    render();
  }
  function pause(msg, action) { setState({ running: false, action: { msg, link: action || null } }); log('⏸ ' + msg, 'warn'); }

  // ---------- pages ----------
  const onStoryEdit = () => /^\/storylines\/[^/]+\/edit/.test(location.pathname);
  const onCharEdit = () => /^\/characters\/[^/]+\/edit/.test(location.pathname);
  const storyIdFromUrl = () => { const m = /^\/storylines\/([^/]+)\/edit/.exec(location.pathname); return m && m[1] !== 'new' ? m[1] : null; };

  // ---------- loading the archive ----------
  async function loadFiles(fileList) {
    const texts = {}, imgs = [];
    const take = (path, getText, getBlob) => {
      const base = path.split('/').pop().toLowerCase();
      if (['story-fields.md', 'story.json', 'characters.md', 'characters.json', 'kage.json', 'plot-user.html'].includes(base)) {
        const depth = path.split('/').length; // the shallowest copy wins
        if (!texts[base] || depth < texts[base].depth) texts[base] = Object.assign(getText, { depth });
      }
      else if (/\.(webp|png|jpe?g|gif)$/i.test(base)) imgs.push({ path, getBlob });
    };
    for (const f of fileList) {
      const rel = f.webkitRelativePath || f.name;
      if (/\.zip$/i.test(f.name)) {
        log('Reading ' + f.name + ' …');
        const zip = await window.JSZip.loadAsync(f);
        zip.forEach((p, e) => { if (!e.dir && !/__MACOSX/.test(p)) take(p, () => e.async('string'), () => e.async('blob')); });
      } else take(rel, () => f.text(), async () => f);
    }
    const kage = texts['kage.json'] ? JSON.parse(await texts['kage.json']()) : {};
    let story = null, chars = null, order = kage.order || null;
    if (texts['story-fields.md']) story = P.parseStoryMd(await texts['story-fields.md']());
    else if (texts['story.json']) story = fromStoryJson(JSON.parse(await texts['story.json']()));
    if (story && (kage.plotUserHtml !== false) && texts['plot-user.html']) {
      story.plotUser = (await texts['plot-user.html']()).trim();
      log('Plot (User): using plot-user.html (' + story.plotUser.length + ' characters).');
      if (/https?:\/\/(?!s3\.alterworld\.ai)/i.test(story.plotUser)) log('⚠ plot-user.html has external links: KAGE will refuse to save it.', 'warn');
    }
    if (texts['characters.md']) { const r = P.parseCharsMd(await texts['characters.md']()); chars = r.chars; order = order || r.order; }
    else if (texts['characters.json']) chars = JSON.parse(await texts['characters.json']()).map(fromCharJson);

    const prev = (await kvGet('data')) || {};
    const data = {
      story: story || prev.story || null,
      cast: chars ? P.applyOrder(chars, order) : (prev.cast || []),
      opts: Object.assign({}, DEFAULTS, prev.opts || {}, kage),
    };
    if (IZ) izOpts(data.opts, kage);
    if (kage.names) data.cast.forEach(c => { if (kage.names[c.key]) c.name = kage.names[c.key]; });
    await kvSet('data', data);

    const inUpload = imgs.filter(im => /(^|\/)UPLOAD\//i.test(im.path));
    const pool = inUpload.length ? inUpload : imgs; // a whole story folder: only UPLOAD counts
    if (pool.length) {
      const rows = [];
      for (const im of pool) {
        const c = P.classifyImage(im.path, data.cast);
        if (!c) continue;
        const blob = await im.getBlob();
        rows.push({ id: c.group + '/' + c.kind + '/' + c.file, ...c, blob, type: blob.type || mime(c.file) });
      }
      await imgClear(); await imgPut(rows);
      log('Images: ' + rows.length + ' of ' + pool.length + ' files recognised (the rest are in _ folders or an unknown folder).');
    }
    report(data);
    render();
  }
  const mime = f => /\.webp$/i.test(f) ? 'image/webp' : /\.png$/i.test(f) ? 'image/png' : /\.gif$/i.test(f) ? 'image/gif' : 'image/jpeg';

  function fromStoryJson(j) {
    return {
      title: j.title, plotSummary: j.plot_summary || j.plotSummary, plotUser: j.plot_user || j.plotUser,
      promptPlot: j.prompt_plot || j.promptPlot, guideline: j.guideline, reminder: j.reminder,
      outputReminder: j.output_reminder || j.outputReminder,
      firstMessages: (j.first_messages || j.firstMessages || []).map(x => Array.isArray(x) ? x : ['', x]),
    };
  }
  function fromCharJson(c) {
    return { name: c.name, heading: c.name, summary: c.summary, user: c.user || c.desc || c.description || c.user_desc || '', ai: c.ai || c.prompt || '', examples: c.examples || c.dialogues || '' };
  }

  function report(d) {
    const s = d.story || {};
    const problems = [];
    const all = JSON.stringify(d.story || {}) + JSON.stringify(d.cast || []);
    const bad = all.match(/\{\{(?!user\}\})[^}]*\}\}/g);
    if (bad) problems.push('Unsupported variables: ' + [...new Set(bad)].join(' ') + ' (only {{user}} works)');
    if (s.outputReminder && s.outputReminder.length / 4 > 95) problems.push('Output Reminder ≈ ' + Math.round(s.outputReminder.length / 4) + ' tokens (max 100)');
    (d.cast || []).forEach(c => {
      const w = (c.summary || '').trim().split(/\s+/).length;
      if (w > 30) problems.push(c.name + ': Summary has ' + w + ' words (max 30)');
      ['summary', 'user', 'ai', 'examples'].forEach(k => { if (!c[k]) problems.push(c.name + ': missing ' + ({ summary: 'Description Summary', user: 'Description (User)', ai: 'Prompt Description (AI)', examples: 'Example Dialogues' })[k]); });
    });
    log('Story: ' + (s.title || '(no title)') + ' · ' + (s.firstMessages || []).length + ' first message(s) · ' + (d.cast || []).length + ' characters: ' + (d.cast || []).map(c => c.name).join(', '));
    problems.forEach(p => log('⚠ ' + p, 'warn'));
    d.problems = problems;
  }

  // ---------- the fill sequence ----------
  let busy = false;
  async function tick() {
    const st = getState();
    if (!st.running || busy) return;
    if (st.tab && st.tab !== TAB_ID) return render();
    busy = true;
    try { await step(st); } catch (e) { pause('Error: ' + (e && e.message || e)); }
    finally { busy = false; }
    if (getState().running) setTimeout(tick, 600);
  }

  async function step(st) {
    const data = await kvGet('data');
    if (!data) return pause('Load a story archive first.');
    const o = data.opts;

    // Returning from a storyline save (it jumps to /creation).
    if (st.step === 'save' && !onStoryEdit()) {
      log('✓ Storyline saved.');
      setState({ step: st.after, unsaved: 0, saveT: null });
      if (!st.editUrl) return pause('The new storyline is saved. Open it from My Storylines (click it, then Edit) and press Resume.', { label: 'Open My Storylines', href: '/creation/my-storylines?type=storyline&sortType=createdAt&sortOrder=desc&nsfw=true' });
      await sleep(800); location.href = st.editUrl; return;
    }
    if (onStoryEdit() && storyIdFromUrl() && !st.editUrl) setState({ editUrl: location.origin + location.pathname });

    switch (st.step) {
      case 'update': return doUpdate(data, st);
      case 'story': return doStory(data);
      case 'chars': return doChars(data, st);
      case 'media': return doStoryMedia(data);
      case 'picker': return doPicker(data, st);
      case 'publish': return doPublish(data);
      case 'save': return doSave(data, st);
      case 'done': setState({ running: false, action: null, finished: Date.now() }); return log('✅ Import finished. The storyline is still Private and unpublished.', 'ok');
      default: return pause('Unknown step: ' + st.step);
    }
  }

  function next(st) { // what follows a finished section, given the chosen sections
    const order = ['update', 'story', 'chars', 'media', 'picker', 'publish'];
    for (let i = order.indexOf(st) + 1; i < order.length; i++) if (getState().do[order[i]]) return order[i];
    return 'done';
  }


  // Rewrites characters that already exist (kage.json: update [keys] + characterIds {key: id}).
  async function doUpdate(data, st) {
    const o = data.opts, list = (o.update || []).filter(k => o.characterIds && o.characterIds[k]);
    const ui = st.ui || 0;
    if (st.sub === 'savingUpd') {
      if (onCharEdit()) { if (Date.now() - st.subT > 300000) return pause('The character did not save within 5 minutes. Check the page for an error, press Save Character yourself, then Resume.'); return; }
      setState({ sub: null }); log('✓ Saved.');
    }
    if (ui >= list.length) {
      setState({ step: next('update'), sub: null });
      log('Characters updated. If saving the storyline says "outdated", press Update on a red card in Casts.');
      if (st.editUrl && !onStoryEdit()) location.href = st.editUrl;
      return;
    }
    const key = list[ui], id = o.characterIds[key], c = data.cast.find(x => x.key === key);
    if (!c) { log('⚠ ' + key + ' is not in characters.md, skipped.', 'warn'); return setState({ ui: ui + 1 }); }
    if (!location.pathname.startsWith('/characters/' + id + '/edit')) {
      if (onStoryEdit() && !st.editUrl && storyIdFromUrl()) setState({ editUrl: location.origin + location.pathname });
      location.href = location.origin + '/characters/' + id + '/edit?type=story-character';
      return;
    }
    const err = await fillCharacter(c, o, !!st.do.images);
    if (err) return pause(err);
    const save = charSaveBtn();
    if (!save) return pause('Cannot find the Save Character button.');
    setState({ ui: ui + 1, sub: 'savingUpd', subT: Date.now() });
    log('✓ ' + c.name + ' updated (' + (ui + 1) + '/' + list.length + '), saving…');
    clickable(save).click();
  }

  async function doStory(data) {
    if (!onStoryEdit()) return pause('Open the storyline editor, then press Resume.');
    const s = data.story, o = data.opts;
    if (!s) return pause('The archive has no story-fields.md (or story.json).');
    if (!(await openTab('Story'))) return pause('Cannot find the Story tab. Wait for the editor to load, then Resume.');
    if (visibleTextareas().length < 7) {
      const r = await setToggle('Advanced Mode', true);
      log(r.ok ? 'Advanced Mode on.' : '⚠ ' + r.why, r.ok ? '' : 'warn');
      await waitFor(() => visibleTextareas().length >= 7, 6000);
    }
    const tas = visibleTextareas();
    if (tas.length < 7) return pause('Found only ' + tas.length + ' text fields (7 expected with Advanced Mode on). Turn Advanced Mode on, then Resume.');
    const title = document.querySelector('input[placeholder="The Return of the King"]');
    if (title && s.title) setText(title, s.title);
    if (o.category) { const r = await pickDropdown('Category', o.category); log(r.ok ? 'Category: ' + o.category : '⚠ Category: ' + r.why, r.ok ? '' : 'warn'); }
    const fm = (s.firstMessages[o.firstMessage] || s.firstMessages[0] || [])[1];
    const vals = [s.plotSummary, s.plotUser, s.promptPlot, s.guideline, s.reminder, s.outputReminder, fm];
    const names = ['Plot Summary', 'Plot (User)', 'Prompt Plot (AI)', 'Guideline', 'Reminder', 'Output Reminder', 'First Message'];
    const fresh = visibleTextareas();
    for (let k = 0; k < 7; k++) {
      if (vals[k] == null) { log('– ' + names[k] + ': not in the archive, left as it was.'); continue; }
      setText(fresh[k], vals[k]); await sleep(150);
      const ok = fresh[k].value === vals[k];
      log((ok ? '✓ ' : '⚠ ') + names[k] + ': ' + fresh[k].value.length + '/' + vals[k].length + ' characters', ok ? '' : 'warn');
    }
    if (s.firstMessages.length > 1) log('ℹ ' + (s.firstMessages.length - 1) + ' more first message(s) in the archive: add them by hand (Tools → Copy).', 'warn');
    setState({ step: 'save', after: next('story') });
  }

  function castHas(c) {
    const txt = document.body.innerText;
    const re = new RegExp('\\b' + c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    const key = c.key ? c.key[0].toUpperCase() + c.key.slice(1) : null;
    return re.test(txt) || (key && new RegExp('(^|\\n)\\s*' + key + '\\b').test(txt));
  }

  // Every character already handled in this run must still be in Casts. The editor can come back from a save with
  // an incomplete cast; saving in that state unlinks the missing characters for good. Returns true when all are there.
  async function castIntact(data, st) {
    if (!st.do.chars || !st.ci) return true;
    if (!(await openTab('Casts'))) return false;
    const missing = () => data.cast.slice(0, st.ci).filter(c => !castHas(c));
    if (await waitFor(() => !missing().length, 20000, 500)) { if (st.castRetry) setState({ castRetry: 0 }); return true; }
    const names = missing().map(c => c.name).join(', ');
    if (st.step === 'chars' && !st.unsaved && (st.castRetry || 0) < 2) { // nothing on the page to lose
      log('⚠ Casts loaded without ' + names + '. Reloading the editor, nothing was saved.', 'warn');
      setState({ castRetry: (st.castRetry || 0) + 1, sub: null });
      location.reload();
      return false;
    }
    setState({ castRetry: 0 });
    pause('STOP: missing from Casts: ' + names + '. Nothing was saved. Do NOT press the save icon: reload this page, check Casts, and press Resume only if they are back.');
    return false;
  }

  async function clickAddCast() {
    // Casts tab: the add icon is an empty clickable above the cards (right side).
    const cards = ['18+', '+18', 'M17', 'SFW'].flatMap(r => byText(r)).map(e => e.getBoundingClientRect().y).filter(y => y > 100);
    const firstCardY = cards.length ? Math.min(...cards) : 400;
    const c = [...document.querySelectorAll('[tabindex],button,[role=button]')].filter(e => visible(e) && [...(e.innerText || '').trim()].length <= 2 && e.getBoundingClientRect().top > 100 && e.getBoundingClientRect().top < firstCardY);
    c.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
    const el = byText('Add')[0] || c[0];
    if (!el) return null;
    clickable(el).click(); // RN-web: a full pointer sequence opens and closes the menu again
    const m = await waitFor(() => byText('Create Story Character')[0], 4000);
    if (m) return m;
    realClick(clickable(el));
    return waitFor(() => byText('Create Story Character')[0], 4000);
  }



  // Fills the open character editor (Advanced ON, name, 4 fields, Publish: Secret + rating). Returns an error or null.
  async function fillCharacter(c, o, withMedia = false) {
      let nameIn = await waitFor(() => document.querySelector('input[placeholder^="Eg. Yunari"]'), 15000);
      if (!nameIn) return ('Cannot find the character Name field.');
      if (visibleTextareas().length < 4) {
        const r = await setToggle('Advanced', true);
        if (!r.ok) { const cb = document.querySelector('input[type=checkbox]'); if (cb && !cb.checked) cb.click(); }
        await waitFor(() => visibleTextareas().length >= 4, 5000);
      }
      const tas = visibleTextareas();
      if (tas.length < 4) return ('The character has only ' + tas.length + ' text fields (4 expected with Advanced on).');
      nameIn = document.querySelector('input[placeholder^="Eg. Yunari"]'); // re-read: the form may re-render
      setText(nameIn, c.name);
      const vals = [c.summary, c.user, c.ai, c.examples];
      for (let k = 0; k < 4; k++) { setText(tas[k], (vals[k] || '').trim()); await sleep(120); }
      const lens = tas.slice(0, 4).map((t, k) => t.value === (vals[k] || '').trim());
      if (nameIn.value !== c.name || lens.includes(false)) return (c.name + ': a field did not fill completely (' + lens.join(',') + '). Check it, then Resume.');
      if (withMedia) { const e = await charMedia(c); if (e) return e; }
      if (!(await openTab('Publish'))) return c.name + ': cannot find the character Publish tab.';
      await waitFor(() => byText('Content Rating', { exact: false })[0], 8000);
      if (o.characterSecretMode) { const r = await setToggle('Secret Mode', true); if (!r.ok) log('⚠ ' + c.name + ' Secret Mode: ' + r.why, 'warn'); }
      if (!o.characterRating && IZ) log('ISEKAI ZERO: ' + c.name + ' Content Rating left as it is.');
      if (o.characterRating) { const r = await pickDropdown('Content Rating', o.characterRating); if (!r.ok) return (c.name + ' Content Rating: ' + r.why + '. Pick ' + o.characterRating + ' yourself, then Resume.'); }
      return null;
  }

  // ---------- galleries ----------
  // Gallery pages list sections in a fixed order, each ending with a "+ Photo / Video" tile:
  // character: Foreground, Background, Illustration · storyline: Cover Art, Background, Illustration.
  const SECTION_INDEX = { Foreground: 0, 'Cover Art': 0, Background: 1, Illustration: 2 };
  const captionEl = desc => byText(desc).find(e => !e.closest('textarea'));

  async function openGallery(section) {
    await openTab('Media');
    const leaf = await waitFor(() => byText(section)[0], 6000);
    if (!leaf) return false;
    clickable(leaf).click();
    return !!(await waitFor(() => byText('Photo / Video', { docOrder: true }).length >= 3, 10000));
  }

  async function leaveGallery() {
    const back = [...document.querySelectorAll('img')].find(i => /back-icon/.test(i.src) && visible(i));
    if (back) clickable(back).click(); else history.back();
    await waitFor(() => !byText('Photo / Video').length, 8000);
    await sleep(800);
  }

  // Upload the rows that are not in the gallery yet; Hidden ON for kind "hidden".
  async function galleryUpload(section, rows, label) {
    const todo = rows.filter(r => !captionEl(r.desc));
    if (rows.length && !todo.length) { log('↷ ' + label + ': all ' + rows.length + ' images are already in the gallery.'); return null; }
    if (!todo.length) return null;
    const tiles = byText('Photo / Video', { docOrder: true });
    const tile = tiles[SECTION_INDEX[section]];
    if (!tile) return 'Cannot find "+ Photo / Video" for ' + section + '.';
    clickable(tile).click();
    const up = await waitFor(() => byText('Upload from Device')[0], 6000);
    if (!up) return 'The Add Media menu did not open (' + section + ').';
    const where = document.body.innerText.match(/Adding to\s*\n\s*([^\n]+)/);
    if (where && where[1].trim() !== section) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 'The menu adds to ' + where[1].trim() + ', not ' + section + '.'; }
    armed = { files: todo.map(r => new File([r.blob], r.file, { type: r.type })), label };
    clickable(up).click();
    const fed = await waitFor(() => !armed, 6000);
    if (!fed) { armed = null; return 'Could not hand the files to "Upload from Device" (' + label + ').'; }
    const shown = await waitFor(() => todo.every(r => captionEl(r.desc)), 60000, 500);
    if (!shown) log('⚠ ' + label + ': not all images show in the gallery yet; continuing.', 'warn');
    const hidden = todo.filter(r => r.kind === 'hidden');
    for (const r of hidden) {
      const e = await setHidden(r.desc);
      if (e) return e;
    }
    log('✓ ' + label + ': ' + todo.length + ' images' + (hidden.length ? ', ' + hidden.length + ' set to Hidden' : '') + '.');
    return null;
  }

  async function setHidden(desc) {
    const cap = captionEl(desc);
    if (!cap) return 'Cannot find the image "' + desc + '" to set Hidden.';
    clickable(cap).click();
    const ok = await waitFor(() => [...document.querySelectorAll('textarea')].some(t => visible(t) && t.value.trim() === desc), 6000);
    if (!ok) return 'The image panel did not open for "' + desc + '".';
    const r = await setToggle('Hidden', true);
    const close = document.querySelector('[aria-label="Close"]');
    if (!r.ok || r.state !== true) { return 'Could not turn Hidden on for "' + desc + '". Turn it on yourself, close the panel, then Resume.'; }
    if (close) { clickable(close).click(); await sleep(500); }
    return null;
  }

  async function imagesFor(group) {
    const rank = { profile: 0, visible: 1, hidden: 2 };
    return (await imgAll()).filter(r => r.group === group).sort((a, b) => rank[a.kind] - rank[b.kind] || a.file.localeCompare(b.file));
  }

  async function charMedia(c) {
    const rows = await imagesFor(c.key);
    if (!rows.length) { log('– ' + c.name + ': no images in UPLOAD.'); return null; }
    if (!(await openGallery('Foreground'))) return c.name + ': cannot open the Foreground gallery.';
    const e = await galleryUpload('Foreground', rows, c.name);
    await leaveGallery();
    if (!(await waitFor(() => document.querySelector('input[placeholder^="Eg. Yunari"]') || charSaveBtn(), 8000))) return c.name + ': did not get back to the editor from the gallery.';
    return e;
  }

  async function doChars(data, st) {
    const cast = data.cast, o = data.opts;
    let ci = st.ci || 0;

    if (onCharEdit()) {
      const c = cast[ci];
      if (st.sub === 'savingChar') {
        if (Date.now() - st.subT > 300000) return pause('The character did not save within 5 minutes. Check the page for an error, press Save Character yourself, then Resume.');
        return; // waiting for the editor to go back to the storyline
      }
      if (!location.search.includes('storyOnly=1')) return pause('A public "Create Character" page opened instead of a story character. Press Cancel on the page, confirm, then Resume.');
      if (!c) return pause('No characters left to create.');
      const err = await fillCharacter(c, o, !!st.do.images);
      if (err) return pause(err);
      const save = charSaveBtn();
      if (!save) return pause('Cannot find the Save Character button.');
      setState({ ci: ci + 1, unsaved: (st.unsaved || 0) + 1, sub: 'savingChar', subT: Date.now() });
      log('✓ ' + c.name + ' filled (' + (ci + 1) + '/' + cast.length + '), saving the character…');
      clickable(save).click();
      return;
    }

    if (!onStoryEdit()) { // in transit, or stranded on another page
      if (!st.sub && st.editUrl) { await sleep(3000); if (!onStoryEdit() && !onCharEdit()) location.href = st.editUrl; }
      return;
    }
    if (st.sub === 'savingChar') setState({ sub: null });
    if (st.sub === 'creating' && Date.now() - st.subT < 30000) return; // waiting for the character editor
    if ((st.unsaved || 0) >= o.saveEvery || (ci >= cast.length && st.unsaved)) {
      return setState({ step: 'save', after: ci >= cast.length ? next('chars') : 'chars', sub: null });
    }
    if (ci >= cast.length) return setState({ step: next('chars'), sub: null });

    if (!(await castIntact(data, st))) return;
    await openTab('Casts');
    await sleep(500);
    const c = cast[ci];
    if (st.do.skipExisting && castHas(c)) { log('↷ ' + c.name + ' is already in Casts, skipped.'); return setState({ ci: ci + 1 }); }
    const create = await clickAddCast();
    if (!create) return pause('Cannot open "Create Story Character". Click the + icon in the Casts tab yourself, then Resume.');
    setState({ sub: 'creating', subT: Date.now() });
    clickable(create).click();
  }


  async function doStoryMedia(data) {
    if (!onStoryEdit()) return pause('Open the storyline editor, then press Resume.');
    const o = data.opts;
    const bg = await imagesFor('backgrounds');
    let cover = await imagesFor('cover');
    if (o.cover) { const m = cover.filter(r => r.file === o.cover || r.desc === o.cover); if (m.length) cover = m; else log('⚠ Cover ' + o.cover + ' is not in the archive; using the first one.', 'warn'); }
    cover.sort((a, b) => (/\.webp$/i.test(b.file) - /\.webp$/i.test(a.file)) || a.file.localeCompare(b.file));
    cover = cover.slice(0, 1);
    const ill = await imagesFor('illustrations');
    for (const [section, rows, label] of [['Background', bg, 'Backgrounds'], ['Cover Art', cover, 'Cover'], ['Illustration', ill, 'Illustrations']]) {
      if (!rows.length) continue;
      if (!(await openGallery(section))) return pause('Cannot open the storyline ' + section + ' gallery.');
      const e = await galleryUpload(section, rows, label);
      await leaveGallery();
      if (e) return pause(e);
    }
    setState({ step: next('media') });
  }

  async function doPicker(data, st) {
    const mp = data.opts.mediaPicker;
    if (!mp || !mp.text) { log('– No Media Picker block in kage.json.'); return setState({ step: next('picker') }); }
    if (onStoryEdit()) {
      await openTab('Advanced');
      const head = await waitFor(() => byText('Media Picker AI')[0], 6000);
      if (!head) return pause('Cannot find Media Picker AI in the Advanced tab (Advanced Mode must be on).');
      const y = head.getBoundingClientRect().y;
      const row = [...document.querySelectorAll('[tabindex]')].filter(e => visible(e) && e.getBoundingClientRect().y >= y - 5).sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y)[0];
      if (!row) return pause('Cannot find the Media Picker AI button.');
      clickable(row).click();
      await waitFor(() => /media-picker-prompt/.test(location.pathname), 8000);
      return;
    }
    if (!/media-picker-prompt/.test(location.pathname)) return;
    const ta = await waitFor(() => visibleTextareas()[0], 8000);
    if (!ta) return pause('Cannot find Selection instructions.');
    const first = mp.text.split('\n')[0];
    if (ta.value.includes(first)) log('↷ The Media Picker block is already there.');
    else {
      const i = ta.value.indexOf(mp.insertAfter);
      if (i < 0) return pause('Cannot find the line "' + mp.insertAfter + '" in Selection instructions.');
      let cut = ta.value.indexOf('\n', i + mp.insertAfter.length); if (cut < 0) cut = ta.value.length;
      const v = ta.value.slice(0, cut) + '\n\n' + mp.text.trim() + '\n' + ta.value.slice(cut);
      setText(ta, v);
      if (ta.value !== v) return pause('The Media Picker block did not fill completely.');
      log('✓ Media Picker block added.');
    }
    const apply = byText('Apply')[0];
    if (!apply) return pause('Cannot find Apply.');
    setState({ step: next('picker') });
    clickable(apply).click();
    await waitFor(() => onStoryEdit(), 8000);
  }

  async function doPublish(data) {
    if (!onStoryEdit()) return pause('Open the storyline editor, then press Resume.');
    const o = data.opts;
    // The editor can still be loading after Apply / a save: wait for the Publish tab content.
    if (!(await openTab('Publish'))) return pause('Cannot find the Publish tab. Wait for the editor to load, then Resume.');
    if (!(await waitFor(() => byText('Content Rating', { exact: false })[0], 15000))) return pause('The Publish tab did not load (no Content Rating). Open it yourself, then Resume.');
    await sleep(600);
    const failed = [];
    if (o.secretMode) { const r = await setToggle('Secret Mode', true); log(r.ok ? 'Secret Mode ON.' : '⚠ Secret Mode: ' + r.why, r.ok ? '' : 'warn'); if (!r.ok) failed.push('Secret Mode'); }
    if (!o.rating && IZ) log('ISEKAI ZERO: Content Rating left as it is (set izRating: SFW / M17 / +18 in kage.json, or pick it yourself).');
    if (o.rating) { const r = await pickDropdown('Content Rating', o.rating); log(r.ok ? 'Content Rating ' + o.rating + '.' : '⚠ Content Rating: ' + r.why, r.ok ? '' : 'warn'); if (!r.ok) failed.push('Content Rating ' + o.rating); }
    for (const t of o.tags || []) { const ok = await addTag(t); log(ok ? '✓ tag ' + t : '⚠ tag ' + t + ' does not exist or could not be picked', ok ? '' : 'warn'); if (!ok) failed.push('tag ' + t); }
    const ts = byText('Token Summary', { exact: false })[0];
    if (ts) { let n = ts; for (let i = 0; i < 4 && n.parentElement; i++) n = n.parentElement; log('Token Summary: ' + n.innerText.replace(/\s+/g, ' ').slice(0, 600)); }
    log('Visibility not touched (a new storyline stays Private).');
    setState({ step: 'save', after: 'done' });
    if (failed.length) return pause('Not set: ' + failed.join(', ') + '. Set them yourself in the Publish tab, then press Resume (it saves the storyline).');
  }

  async function addTag(tag) {
    const input = [...document.querySelectorAll('input')].find(i => visible(i) && /tag/i.test((i.placeholder || '') + (i.getAttribute('aria-label') || '') + (i.name || '')));
    if (!input) return false;
    setText(input, tag); input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const opt = await waitFor(() => byText(tag, { filter: e => !e.closest('input') && e.getBoundingClientRect().y > input.getBoundingClientRect().y - 300 }).find(e => e !== input), 3000);
    if (!opt) { setText(input, ''); return false; }
    clickable(opt).click();
    await sleep(400);
    if (input.value) setText(input, '');
    return true;
  }

  const charSaveBtn = () => document.querySelector('[aria-label="Save Character"]') || byText('Save Character')[0];

  // The storyline save icon: the rightmost clickable in the top bar (RN-web divs, no aria-label).
  function findSaveIcon() {
    const c = [...document.querySelectorAll('button,[role=button],[tabindex]')].filter(e => visible(e) && e.getBoundingClientRect().top < 60 && e.getBoundingClientRect().height < 60 && !/cancel|back/i.test((e.innerText || '') + (e.getAttribute('aria-label') || '')));
    const named = c.find(e => /save/i.test((e.getAttribute('aria-label') || '') + (e.title || '')));
    if (named) return named;
    c.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
    return c[0];
  }

  async function doSave(data, st) {
    if (!onStoryEdit()) return;
    if (st.saveT && Date.now() - st.saveT < 300000) {
      const dlg = byText('outdated', { exact: false })[0] || byText('unsaved changes', { exact: false })[0];
      if (dlg) return pause('A dialog appeared ("' + dlg.textContent.trim().slice(0, 80) + '"). Answer it yourself (usually Cancel), then Resume.');
      return; // waiting for the jump to /creation
    }
    if (st.saveT) { setState({ saveT: null }); return pause('The save was not confirmed within 5 minutes. Click the save icon (top right) yourself; the import continues after the page changes.'); }
    if (!(await castIntact(data, st))) return;
    const b = findSaveIcon();
    if (!b) return pause('Cannot find the save icon. Click it yourself (top right).');
    log('Saving the storyline…');
    setState({ saveT: Date.now(), running: true });
    realClick(b);
  }

  // ---------- image upload (you click "Upload from Device", the extension feeds the files) ----------
  let armed = null; // {files:[File], label}
  function feed(input) {
    const dt = new DataTransfer();
    armed.files.forEach(f => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    log('📤 ' + armed.files.length + ' images handed to the uploader (' + armed.label + ').', 'ok');
    armed = null; render();
  }
  const origClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file' && armed) return feed(this); return origClick.apply(this, arguments); };
  if (HTMLInputElement.prototype.showPicker) {
    const origPicker = HTMLInputElement.prototype.showPicker;
    HTMLInputElement.prototype.showPicker = function () { if (this.type === 'file' && armed) return feed(this); return origPicker.apply(this, arguments); };
  }
  document.addEventListener('click', e => {
    const i = e.target && e.target.closest && (e.target.closest('input[type=file]') || (e.target.closest('label') && e.target.closest('label').control));
    if (armed && i && i.type === 'file' && !e.composedPath().some(n => n.id === D.PANEL_ID)) { e.preventDefault(); feed(i); }
  }, true);

  async function arm(group, kinds) {
    const all = await imgAll();
    const rank = { profile: 0, visible: 1, hidden: 2 };
    const rows = all.filter(r => r.group === group && kinds.includes(r.kind)).sort((a, b) => rank[a.kind] - rank[b.kind] || a.file.localeCompare(b.file));
    if (!rows.length) return log('⚠ No images for ' + group + ' (' + kinds.join('+') + ').', 'warn');
    armed = { files: rows.map(r => new File([r.blob], r.file, { type: r.type })), label: group + ' · ' + kinds.join('+') };
    log('Ready: ' + rows.length + ' images for ' + armed.label + '. Now click "Upload from Device" in the gallery.' + (kinds.includes('hidden') ? ' Turn Hidden on for them afterwards.' : ''), 'ok');
    render();
  }

  async function guessGroup() {
    const data = await kvGet('data');
    if (!data) return '';
    if (onCharEdit()) {
      const n = (document.querySelector('input[placeholder^="Eg. Yunari"]') || {}).value || '';
      const c = data.cast.find(c => c.name === n) || data.cast.find(c => P.tokens(n).includes(c.key));
      return c ? c.key : '';
    }
    return onStoryEdit() ? 'backgrounds' : '';
  }

  // Lists the toggles and images on screen, to finish automating the gallery.
  function diagnose() {
    const tog = [...document.querySelectorAll('input[type=checkbox],[role=switch],[role=checkbox],button[aria-checked]')].filter(e => visible(e) || e.tagName === 'INPUT')
      .map(e => { let n = e, t = ''; for (let i = 0; i < 4 && n && !t.trim(); i++, n = n.parentElement) t = n.innerText || ''; return { tag: e.tagName, role: e.getAttribute('role'), state: D.controlState(e), label: t.trim().slice(0, 60) }; });
    const imgs = [...document.querySelectorAll('img')].filter(visible).slice(0, 40).map(i => ({ alt: i.alt, src: (i.src || '').slice(-60), parentText: (i.parentElement && i.parentElement.innerText || '').slice(0, 60) }));
    const btns = [...document.querySelectorAll('button,[role=button]')].filter(visible).map(b => (b.getAttribute('aria-label') || b.title || b.innerText || '').trim().slice(0, 40)).filter(Boolean);
    const out = JSON.stringify({ url: location.pathname + location.search, w: innerWidth, toggles: tog, images: imgs, buttons: btns }, null, 1);
    navigator.clipboard.writeText(out).then(() => log('Page report copied to the clipboard.', 'ok'), () => { console.log(out); log('Page report is in the console (F12).', 'warn'); });
  }

  // ---------- panel ----------
  const DEFAULT_DO = { update: false, story: true, chars: true, images: true, media: true, picker: true, publish: true, skipExisting: true };
  const STEPS = [['story', 'Story text'], ['chars', 'Characters'], ['media', 'Story images'], ['picker', 'Media Picker'], ['publish', 'Publish settings']];
  const MY_STORYLINES = '/creation/my-storylines?type=storyline&sortType=createdAt&sortOrder=desc&nsfw=true';
  let host, root, confirmRestart = 0, dragging = null;

  function clampPos() {
    if (!host) return;
    const pos = getState().pos;
    if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') {
      host.style.left = '16px';
      host.style.bottom = '16px';
      host.style.top = 'auto';
      host.style.right = 'auto';
      return;
    }
    const box = root ? root.querySelector('.p, .pill') : null;
    const r = box ? box.getBoundingClientRect() : { width: 360, height: 420 };
    const w = Math.min(Math.max(r.width || 0, 260), Math.max(260, window.innerWidth - 24));
    const h = Math.min(Math.max(r.height || 0, 48), Math.max(48, window.innerHeight - 24));
    const maxX = Math.max(12, window.innerWidth - w - 12);
    const maxY = Math.max(12, window.innerHeight - h - 12);
    host.style.left = Math.max(12, Math.min(maxX, pos.x)) + 'px';
    host.style.top = Math.max(12, Math.min(maxY, pos.y)) + 'px';
    host.style.right = 'auto';
    host.style.bottom = 'auto';
  }

  function mount() {
    host = document.createElement('div'); host.id = D.PANEL_ID;
    const pos = getState().pos;
    host.style.cssText = 'display:block;position:fixed;z-index:2147483647;' + (pos ? 'left:' + pos.x + 'px;top:' + pos.y + 'px;' : 'left:16px;bottom:16px;');
    root = host.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(host);
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('dragover', e => { if (e.target.closest && e.target.closest('.drop')) { e.preventDefault(); e.target.closest('.drop').classList.add('over'); } });
    root.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('.drop'); if (z) z.classList.remove('over'); });
    root.addEventListener('drop', async e => { if (!(e.target.closest && e.target.closest('.drop'))) return; e.preventDefault(); await loadAndRefresh([...e.dataTransfer.files]); });
    root.addEventListener('mousedown', e => {
      if (!e.target.closest || !e.target.closest('.h') || e.target.closest('button')) return;
      const r = host.getBoundingClientRect();
      dragging = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      if (!dragging) return;
      const box = root.querySelector('.p, .pill');
      const r = box ? box.getBoundingClientRect() : { width: 360, height: 48 };
      const maxX = Math.max(12, window.innerWidth - Math.max(r.width, 160) - 12);
      const maxY = Math.max(12, window.innerHeight - Math.max(r.height, 48) - 12);
      const x = Math.max(12, Math.min(maxX, e.clientX - dragging.dx)), y = Math.max(12, Math.min(maxY, e.clientY - dragging.dy));
      host.style.left = x + 'px'; host.style.top = y + 'px'; host.style.right = 'auto'; host.style.bottom = 'auto';
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = null;
      const r = host.getBoundingClientRect();
      setState({ pos: { x: Math.round(r.left), y: Math.round(r.top) } });
    });
    window.addEventListener('resize', clampPos);
    window.visualViewport?.addEventListener('resize', clampPos);
    render();
  }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let cache = null;
  async function refreshCache() {
    const d = await kvGet('data'); const im = await imgAll();
    const by = (f) => im.reduce((m, r) => (m[f(r)] = (m[f(r)] || 0) + 1, m), {});
    cache = { d, counts: by(r => r.group), byKind: by(r => r.group + '/' + r.kind), total: im.length };
    render();
  }
  async function loadAndRefresh(files) {
    if (!files.length) return;
    try { await loadFiles(files); setState({ loadedAt: Date.now() }); }
    catch (err) { log('⚠ Could not read the archive: ' + err.message, 'warn'); }
    await refreshCache();
  }

  function imageSummary() {
    if (!cache || !cache.d) return '';
    const c = cache.counts, k = cache.byKind, cast = cache.d.cast.map(x => x.key);
    const charImgs = cast.reduce((n, g) => n + (c[g] || 0), 0);
    const hidden = cast.reduce((n, g) => n + (k[g + '/hidden'] || 0), 0);
    const withImgs = cast.filter(g => c[g]).length;
    const parts = [];
    parts.push(charImgs + ' character images (' + withImgs + '/' + cast.length + ' characters' + (hidden ? ', ' + hidden + ' hidden' : '') + ')');
    parts.push((c.backgrounds || 0) + ' backgrounds');
    parts.push(c.cover ? 'cover ✓' : 'no cover');
    if (c.illustrations) parts.push(c.illustrations + ' illustrations');
    return parts.join(' · ');
  }

  function stepState(st, key) {
    const order = ['update', 'story', 'chars', 'media', 'picker', 'publish'];
    const dsel = st.do || DEFAULT_DO;
    if (!dsel[key]) return 'skip';
    if (!st.step) return 'todo';
    if (st.step === 'done') return 'done';
    const cur = st.step === 'save' ? (st.after === 'done' ? 'publish' : st.after === 'chars' ? 'chars' : order[order.indexOf(st.after) - 1] || st.after) : st.step;
    const i = order.indexOf(key), j = order.indexOf(cur);
    return i < j ? 'done' : i === j ? 'now' : 'todo';
  }

  function render() {
    if (!root) return;
    const st = getState();
    const d = cache && cache.d;
    const dsel = Object.assign({}, DEFAULT_DO, st.do || {});
    const inRun = !!(st.step && st.step !== 'done');
    const elsewhere = st.running && st.tab && st.tab !== TAB_ID;
    const status = elsewhere ? 'Running in another tab' : st.running ? 'Running' : inRun ? 'Paused' : st.step === 'done' ? 'Done' : d ? 'Ready' : 'No story loaded';
    const statusCls = st.running ? 'run' : inRun ? 'pause' : st.step === 'done' ? 'ok' : '';
    const n = d ? d.cast.length : 0, ci = Math.min(st.ci || 0, n);
    const pct = n ? Math.round(ci / n * 100) : 0;
    const where = onStoryEdit() ? (storyIdFromUrl() ? 'storyline' : 'new') : onCharEdit() ? 'character' : 'other';
    const problems = (d && d.problems) || [];
    const logs = (st.log || []).slice(-80).reverse();

    if (st.min) {
      root.innerHTML = STYLE + `<div class="pill h" title="Drag to move">
        <span class="dot ${statusCls}"></span><b>Portkey · KAGE</b>
        <span class="muted">${esc(status)}${inRun && st.step === 'chars' ? ' · ' + ci + '/' + n : ''}</span>
        <button class="icon" data-a="min" title="Expand">▢</button></div>`;
      clampPos();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(clampPos);
      return;
    }

    const stepsHtml = STEPS.map(([k, label]) => {
      const s = stepState(st, k);
      const icon = s === 'done' ? '✓' : s === 'now' ? (st.running ? '●' : '⏸') : s === 'skip' ? '–' : '○';
      const extra = k === 'chars' && s !== 'skip' && n ? ' <span class="muted">' + ci + '/' + n + '</span>' : '';
      return `<div class="st s-${s}"><span class="si">${icon}</span>${label}${extra}</div>`;
    }).join('');

    const opt = (k, title, sub) => `<label class="opt"><input type="checkbox" data-o="${k}" ${dsel[k] ? 'checked' : ''} ${inRun ? 'disabled' : ''}><span><b>${title}</b><br><span class="muted">${sub}</span></span></label>`;

    let runHtml;
    if (!d) runHtml = `<div class="hint">Load a story first (step 1).</div>`;
    else if (where === 'other' && !inRun) runHtml = `<div class="hint">Open the storyline you want to fill:<br>• a new one: <a href="/storylines/new/edit" data-nav>Create a new storyline</a><br>• an existing one: <a href="${MY_STORYLINES}" data-nav>My Storylines</a> → Edit</div>`;
    else runHtml = `
      ${inRun || st.step === 'done' ? `<div class="steps">${stepsHtml}</div>${n && dsel.chars ? `<div class="bar"><div style="width:${pct}%"></div></div>` : ''}` : ''}
      ${st.action && !st.running ? `<div class="action"><b>Action needed</b><div>${esc(st.action.msg)}</div>${st.action.link ? `<a class="btn" href="${esc(st.action.link.href)}" data-nav>${esc(st.action.link.label)}</a>` : ''}<div class="muted">Then press Resume.</div></div>` : ''}
      ${st.step === 'done' && !st.running ? `<div class="done"><b>Import finished.</b> The storyline is Private and unpublished. Before publishing: check the Publish tab, open a test chat, and paste-check any long field.</div>` : ''}
      <div class="row">
        ${elsewhere ? `<div class="hint">The import is running in another KAGE tab. Watch it there, or press Resume here to move it to this tab.</div><button class="sec" data-a="resume">Run it in this tab instead</button>`
          : st.running ? `<button class="sec" data-a="stop">Pause</button>`
          : inRun ? `<button class="pri big" data-a="resume">Resume</button>`
          : `<button class="pri big" data-a="start" ${where === 'other' ? 'disabled' : ''}>Start import</button>`}
      </div>
      ${inRun && !st.running ? `<div class="row"><button class="link" data-a="restart">${confirmRestart > Date.now() ? 'Click again to start over (new storyline!)' : 'Start over'}</button></div>` : ''}
      ${!inRun && where === 'new' ? `<div class="muted small">New storyline: after the first save the importer stops once and asks you to open it from My Storylines.</div>` : ''}
      ${where === 'character' && !inRun ? `<div class="muted small">You are on a character page. Go back to the storyline editor to start.</div>` : ''}`;

    const runSection = `<section>
      <div class="sh"><span class="num">3</span>Import</div>
      ${runHtml}
      <div class="muted small">The importer never publishes and never changes Visibility. Keep this tab open while it works.</div>
    </section>`;
    root.innerHTML = STYLE + `
<div class="p">
  <div class="h" title="Drag to move">
    <span class="dot ${statusCls}"></span><b>Portkey</b><span class="muted small">KAGE importer</span><span class="chip ${statusCls}">${esc(status)}</span>
    <button class="icon" data-a="min" title="Minimise">–</button>
  </div>
  <div class="b">
    ${inRun || st.step === 'done' ? runSection : ''}
    <details class="sec1" ${d ? '' : 'open'}>
      <summary class="sh"><span class="num">${d ? '✓' : '1'}</span>Load your story${d ? '<span class="muted sumx">' + esc(d.story && d.story.title || '') + '</span>' : ''}</summary>
      <label class="drop">
        <input type="file" id="f" multiple accept=".zip,.md,.json,.html,image/*" hidden>
        <div><b>${d ? 'Load a different archive' : 'Choose your story .zip'}</b><br><span class="muted">or drop it here</span></div>
      </label>
      <div class="row small">
        <label class="link">Choose a folder instead<input type="file" id="dir" webkitdirectory hidden></label>
        <span class="muted">·</span>
        <button class="link" data-a="template">Download a template archive</button>
      </div>
      ${d ? `<div class="card">
        <div class="title">${esc(d.story && d.story.title || '(no story-fields.md)')}</div>
        <div class="muted">${esc(d.opts.category || 'no category')} · ${esc(d.opts.rating || '')} · ${(d.story && d.story.firstMessages || []).length} first message(s)</div>
        <div>${n} characters</div>
        <div class="muted">${esc(imageSummary())}</div>
        ${(d.opts.tags || []).length ? `<div class="tags">${d.opts.tags.map(t => '<span>' + esc(t) + '</span>').join('')}</div>` : ''}
        ${problems.length ? `<details class="warnbox"><summary>⚠ ${problems.length} thing(s) to check</summary>${problems.map(p => '<div>' + esc(p) + '</div>').join('')}</details>` : '<div class="okline">✓ No problems found</div>'}
      </div>` : ''}
    </details>

    <details class="sec1" ${d && !inRun && st.step !== 'done' ? 'open' : ''}>
      <summary class="sh"><span class="num">2</span>Choose what to import</summary>
      ${opt('story', 'Story text', 'Title, category and the 7 Advanced fields')}
      ${opt('chars', 'Characters', 'Created as Story Characters, Secret Mode on, ' + esc(d ? d.opts.characterRating : '18+'))}
      ${opt('images', 'Character images', 'Profile, expressions, and hidden images with Hidden on')}
      ${opt('media', 'Story images', 'Backgrounds, cover and illustrations')}
      ${opt('picker', 'Media Picker block', 'Adds your kage.json instructions to Media Picker AI')}
      ${opt('publish', 'Publish settings', 'Secret Mode, content rating and tags. Visibility is never changed')}
      <details class="adv"><summary>More options</summary>
        ${opt('skipExisting', 'Skip characters already in Casts', 'Safe for re-runs')}
        ${opt('update', 'Update existing characters', 'Only with "update" and "characterIds" in kage.json')}
      </details>
    </details>
    ${inRun || st.step === 'done' ? '' : runSection}

    <details class="tools"><summary>Tools</summary>
      <div class="muted small">Manual upload: open a gallery on KAGE, pick a group, press a button, then click "Upload from Device" on the page.</div>
      <div class="row">
        <select id="g"><option value="">Choose a group…</option>${d ? d.cast.map(c => c.key).concat(['backgrounds', 'illustrations', 'cover']).map(g => '<option value="' + esc(g) + '" ' + (g === st.imgGroup ? 'selected' : '') + '>' + esc(g) + ' (' + ((cache && cache.counts[g]) || 0) + ')</option>').join('') : ''}</select>
        <button class="sec" data-a="guess">Detect</button>
      </div>
      <div class="row">
        <button class="sec" data-a="arm-main" ${st.imgGroup ? '' : 'disabled'}>Profile + visible</button>
        <button class="sec" data-a="arm-hidden" ${st.imgGroup ? '' : 'disabled'}>Hidden</button>
        ${armed ? '<span class="okline">Ready: ' + armed.files.length + ' files <button class="link" data-a="disarm">cancel</button></span>' : ''}
      </div>
      ${d && d.story && d.story.firstMessages.length ? `<div class="row">${d.story.firstMessages.map((f, i) => '<button class="sec" data-a="copy-fm" data-i="' + i + '">Copy first message ' + (i + 1) + '</button>').join('')}</div>` : ''}
      <div class="row"><button class="sec" data-a="diag">Copy page report</button><button class="sec" data-a="reset">Reset importer</button></div>
    </details>

    <details class="log" ${st.running ? '' : ''}><summary>Activity log (${(st.log || []).length})</summary>
      <div class="logs">${logs.map(l => '<div class="l ' + l.kind + '">' + esc(l.line) + '</div>').join('') || '<div class="muted">Nothing yet.</div>'}</div>
      <button class="link" data-a="clearlog">Clear log</button>
    </details>
    ${logs[0] ? `<div class="last ${logs[0].kind}">${esc(logs[0].line)}</div>` : ''}
  </div>
</div>`;
    clampPos();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(clampPos);
  }

  const STYLE = `<style>
:host{all:initial;display:block}
*{box-sizing:border-box}
::-webkit-scrollbar{width:6px;height:6px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(168,85,247,0.3);border-radius:999px}
.p,.pill{font:12.5px/1.42 "Inter","Segoe UI",system-ui,-apple-system,sans-serif;color:#f8f6ff;background:#0b0914;border:1px solid rgba(168,85,247,0.35);border-radius:14px;box-shadow:0 16px 42px rgba(0,0,0,0.7)}
.p{width:360px;max-width:calc(100vw - 24px);max-height:84vh;display:flex;flex-direction:column;overflow:hidden}
.pill{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:999px;cursor:move}
.h{display:flex;align-items:center;gap:8px;padding:10px 12px;background:linear-gradient(90deg,#150f29,#221542);border-bottom:1px solid rgba(168,85,247,0.22);cursor:move;user-select:none}
.h b{flex:1}
.b{padding:6px 12px 12px;overflow:auto}
section{padding:10px 0;border-bottom:1px solid rgba(168,85,247,0.14)}
.sec1{border-bottom:1px solid rgba(168,85,247,0.14);padding:10px 0}.sec1>summary{cursor:pointer;list-style:none;margin-bottom:0}.sec1[open]>summary{margin-bottom:8px}.sec1>summary::-webkit-details-marker{display:none}.sumx{font-weight:400;font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.sh{display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:8px;color:#f8f6ff}
.num{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:linear-gradient(95deg,#7c3aed,#a855f7);font-size:11px;font-weight:800}
.drop{display:block;border:1.5px dashed rgba(168,85,247,0.5);border-radius:12px;padding:14px;text-align:center;cursor:pointer;background:rgba(139,92,246,0.08)}
.drop:hover,.drop.over{border-color:#c084fc;background:rgba(139,92,246,0.15)}
.card{margin-top:8px;padding:10px;border-radius:11px;background:#131021;border:1px solid rgba(168,85,247,0.2)}
.card .title{font-weight:800;font-size:13.5px;margin-bottom:2px;color:#fff}
.tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}.tags span{background:rgba(139,92,246,0.16);border:1px solid rgba(168,85,247,0.3);border-radius:999px;padding:1px 8px;font-size:10.5px;color:#efe8ff}
.warnbox{margin-top:8px;color:#fcd34d}.warnbox summary{cursor:pointer}.warnbox div{font-size:11.5px;padding:2px 0 2px 12px}
.okline{color:#6ee7b7;font-size:11.5px;margin-top:6px}
.opt{display:flex;gap:8px;align-items:flex-start;padding:5px 0;cursor:pointer}.opt input{margin-top:3px;accent-color:#9333ea}
.adv summary,.tools summary,.log summary{cursor:pointer;color:#b9aed9;padding:6px 0;font-weight:600}
.tools,.log{padding-top:4px}
.row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0}
button,.btn{font:inherit;border:0;border-radius:8px;padding:7px 10px;cursor:pointer;color:#fff;text-decoration:none;display:inline-block;font-weight:700}
.pri{background:linear-gradient(95deg,#7c3aed,#a855f7);box-shadow:0 4px 14px rgba(139,92,246,0.32)}.pri:hover{filter:brightness(1.08)}.big{width:100%;padding:9px;font-weight:700;font-size:13px}
.sec{background:#1b1630;border:1px solid rgba(168,85,247,0.24);color:#ece6fb}.sec:hover{background:#261f42;border-color:rgba(168,85,247,0.45)}
button:disabled{opacity:.38;cursor:default}
.icon{background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);border-radius:7px;padding:2px 7px;font-size:13px}.icon:hover{background:rgba(139,92,246,0.25)}
.link{background:none;padding:0;color:#c084fc;text-decoration:underline;cursor:pointer;font-size:11.5px}
a{color:#c084fc}
.btn{background:linear-gradient(95deg,#7c3aed,#a855f7);margin-top:6px}
.chip{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(139,92,246,0.18);border:1px solid rgba(168,85,247,0.32);color:#e9d5ff}
.chip.run{background:rgba(16,185,129,0.2);border-color:rgba(52,211,153,0.45);color:#6ee7b7}.chip.pause{background:rgba(251,191,36,0.16);border-color:rgba(251,191,36,0.4);color:#fde68a}.chip.ok{background:rgba(16,185,129,0.2);border-color:rgba(52,211,153,0.45);color:#6ee7b7}
.dot{width:8px;height:8px;border-radius:50%;background:#64748b}.dot.run{background:#34d399;box-shadow:0 0 8px rgba(52,211,153,0.7)}.dot.pause{background:#fbbf24}.dot.ok{background:#34d399}
.steps{display:grid;gap:3px;margin-bottom:8px}
.st{display:flex;gap:8px;align-items:center}.si{width:16px;text-align:center}
.s-done{color:#6ee7b7}.s-now{color:#fff;font-weight:700}.s-todo{color:#9f95bf}.s-skip{color:#5b5373;text-decoration:line-through}
.bar{height:5px;background:#1c172e;border-radius:999px;overflow:hidden;margin-bottom:8px}.bar div{height:100%;background:linear-gradient(90deg,#7c3aed,#c084fc)}
.action{background:rgba(251,191,36,0.1);border:1px solid rgba(251,191,36,0.38);border-radius:10px;padding:10px;margin:8px 0;color:#fde68a}
.action b{display:block;margin-bottom:4px;color:#fbbf24}
.done{background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.4);border-radius:10px;padding:10px;margin:8px 0;color:#d1fae5}
.hint{background:#131021;border:1px solid rgba(168,85,247,0.18);border-radius:10px;padding:10px;line-height:1.55}
.muted{color:#9f95bf}.small{font-size:11px}
select{font:inherit;background:#161227;color:#f8f6ff;border:1px solid rgba(168,85,247,0.28);border-radius:8px;padding:5px;max-width:200px}
.logs{max-height:200px;overflow:auto;background:#07060d;border:1px solid rgba(168,85,247,0.16);padding:6px;border-radius:8px;font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.l{white-space:pre-wrap;border-bottom:1px solid rgba(255,255,255,0.04);padding:2px 0;color:#d6cfeb}.warn{color:#fcd34d}.ok{color:#6ee7b7}
.last{margin-top:8px;font-size:11px;color:#c5bce2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style>`;

  async function onChange(e) {
    const t = e.target;
    if (t.id === 'f' || t.id === 'dir') await loadAndRefresh([...t.files]);
    else if (t.id === 'g') setState({ imgGroup: t.value });
    else if (t.dataset.o) { const s = getState(); setState({ do: Object.assign({}, DEFAULT_DO, s.do || {}, { [t.dataset.o]: t.checked }) }); }
  }

  async function onClick(e) {
    const nav = e.target.closest('a[data-nav]');
    if (nav) { e.preventDefault(); location.href = nav.getAttribute('href'); return; }
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.a, st = getState();
    if (a === 'min') setState({ min: !st.min });
    else if (a === 'start' || (a === 'restart' && confirmRestart > Date.now())) {
      confirmRestart = 0;
      const dsel = Object.assign({}, DEFAULT_DO, st.do || {});
      const first = ['update', 'story', 'chars', 'media', 'picker', 'publish'].find(k => dsel[k]);
      if (!first) return log('Nothing is selected in step 2.', 'warn');
      if (!onStoryEdit()) return log('⚠ Open a storyline editor first.', 'warn');
      setState({ tab: TAB_ID, running: true, step: first, ci: 0, ui: 0, unsaved: 0, castRetry: 0, sub: null, saveT: null, action: null, do: dsel, editUrl: storyIdFromUrl() ? location.origin + location.pathname : null });
      log('▶ Import started (' + Object.keys(dsel).filter(k => dsel[k]).join(', ') + ').');
      tick();
    } else if (a === 'restart') { confirmRestart = Date.now() + 5000; render(); setTimeout(render, 5100); }
    else if (a === 'resume') {
      if (onStoryEdit() && storyIdFromUrl()) setState({ editUrl: location.origin + location.pathname });
      setState({ tab: TAB_ID, running: true, saveT: null, sub: null, action: null }); log('▶ Resumed in this tab.'); tick();
    } else if (a === 'stop') pause('Paused by you.');
    else if (a === 'guess') setState({ imgGroup: await guessGroup() });
    else if (a === 'arm-main') arm(st.imgGroup, ['profile', 'visible']);
    else if (a === 'arm-hidden') arm(st.imgGroup, ['hidden']);
    else if (a === 'disarm') { armed = null; render(); }
    else if (a === 'diag') diagnose();
    else if (a === 'template') downloadTemplate();
    else if (a === 'copy-fm') { const f = cache.d.story.firstMessages[+b.dataset.i]; await navigator.clipboard.writeText(f[1]); log('First message ' + (+b.dataset.i + 1) + ' copied.', 'ok'); }
    else if (a === 'clearlog') setState({ log: [] });
    else if (a === 'reset') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to reset'; return; }
      localStorage.removeItem(STATE_KEY); await kvSet('data', null); await imgClear(); await refreshCache(); render();
    }
  }

  // ---------- template archive ----------
  async function downloadTemplate() {
    const z = new window.JSZip();
    const f = (t) => '```\n' + t + '\n```\n';
    z.file('story/story-fields.md', '# My Story — story fields\n\n## Title\n' + f('My Story Title') + '\n## Plot Summary\n' + f('One short hook, under 20 words.') +
      '\n## Plot (User)\n' + f('What players read on the story page. Markdown works. Optional: put HTML in plot-user.html instead.') +
      '\n## Prompt Plot (AI)\n' + f('The world, places, cast, secrets and pressures the AI must know. Use {{user}} for the player.') +
      '\n## Prompt Guideline\n' + f('How the story plays: player rules, tracker, places with backgrounds, content limits.') +
      '\n## AI Reminder\n' + f('3-5 short rules with the highest priority.') +
      '\n## AI Output Reminder\n' + f('Max 100 tokens, added after every player message.') +
      '\n## First Message — Opening scene\n' + f('The first scene the player sees.'));
    z.file('story/characters.md', '# My Story — characters\n\nCreate in this order: Alice, Bob.\n\n---\n\n## 1. Alice Example\n\n### Description Summary\n' + f('Max 30 words, shown on the card.') +
      '\n### Description (User)\n' + f('What players see.') + '\n### Prompt Description (AI)\n' + f('What the AI is told: look, voice, wants, secrets, relations.') +
      '\n### Example Dialogues\n' + f('Alice: "Hello there."') + '\n---\n\n## 2. Bob Example\n\n### Description Summary\n' + f('...') +
      '\n### Description (User)\n' + f('...') + '\n### Prompt Description (AI)\n' + f('...') + '\n### Example Dialogues\n' + f('Bob: "Hi."'));
    z.file('story/kage.json', JSON.stringify({
      category: 'Romance', rating: '18+', secretMode: true, characterRating: '18+', characterSecretMode: true,
      tags: ['Romance', 'Modern'], saveEvery: 3, cover: 'Cover.webp',
      mediaPicker: { insertAfter: 'match tone, not just valence.', text: 'Optional extra instructions for Media Picker AI.' },
    }, null, 2));
    z.file('story/UPLOAD/00_story_cover/README.txt', 'Put the 3:4 cover here (e.g. Cover.webp, 1080x1440).');
    z.file('story/UPLOAD/01_alice/1_profile/README.txt', 'One profile image. The file name becomes the Short Description, e.g. "Profile - Alice smiling.webp".');
    z.file('story/UPLOAD/01_alice/2_visible/README.txt', 'Expressions: "Happy - Alice laughing.webp", "Angry - Alice glaring.webp"...');
    z.file('story/UPLOAD/01_alice/3_hidden/README.txt', 'Images uploaded with Hidden ON (private moments).');
    z.file('story/UPLOAD/02_bob/1_profile/README.txt', 'Same layout for every character, numbered in Casts order.');
    z.file('story/UPLOAD/03_backgrounds/README.txt', 'Backgrounds, 1080x1920: "Cafe, night - small cafe, warm lights.webp".');
    z.file('story/UPLOAD/04_illustrations/README.txt', 'Optional illustrations.');
    z.file('story/README.txt', 'Zip this folder and load the .zip in Portkey (KAGE importer).\nFolders starting with _ are ignored (e.g. _hold).\nCharacter folders match by name (01_alice = Alice) or by number in Casts order.\n');
    const blob = await z.generateAsync({ type: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'kage-importer-template.zip';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    log('Template archive downloaded.', 'ok');
  }


  // SPA navigation: resume on every URL change.
  let lastUrl = location.href;
  setInterval(() => { if (location.href !== lastUrl) { lastUrl = location.href; setTimeout(tick, 1200); } }, 500);

  function detectActiveTab() {
    if (onCharEdit()) return 'chars';
    const tabs = [...document.querySelectorAll('[role="tab"], button, a')].filter(visible);
    for (const el of tabs) {
      const selected = el.getAttribute('aria-selected') === 'true' || el.getAttribute('data-state') === 'active';
      if (!selected) continue;
      const t = (el.textContent || '').trim().toLowerCase();
      if (/^story\b/.test(t)) return 'story';
      if (/^casts?\b|^characters?\b/.test(t)) return 'chars';
      if (/^media\b/.test(t)) return 'media';
      if (/^publish\b/.test(t)) return 'publish';
    }
    return getState().step || 'story';
  }

  window.KIMP_ENGINE = {
    loadFiles: loadAndRefresh,
    detectActiveTab,
    startImport: () => {
      const st = getState();
      const dsel = Object.assign({}, DEFAULT_DO, st.do || {});
      const first = ['update', 'story', 'chars', 'media', 'picker', 'publish'].find(k => dsel[k]);
      if (!first) return { ok: false, error: 'Nothing selected.' };
      if (!onStoryEdit()) return { ok: false, error: 'Open a KAGESEKAI storyline editor (/storylines/.../edit) first.' };
      setState({ tab: TAB_ID, running: true, step: first, ci: 0, ui: 0, unsaved: 0, castRetry: 0, sub: null, saveT: null, action: null, do: dsel, editUrl: storyIdFromUrl() ? location.origin + location.pathname : null });
      log('▶ Import started (' + Object.keys(dsel).filter(k => dsel[k]).join(', ') + ').');
      tick();
      return { ok: true, step: first };
    },
    startStep: (stepKey) => {
      const valid = ['story', 'chars', 'media', 'picker', 'publish'];
      let target = String(stepKey || 'current').toLowerCase();
      if (target === 'current') target = detectActiveTab();
      if (target === 'casts') target = 'chars';
      if (!valid.includes(target)) target = 'story';
      if (!onStoryEdit() && !(target === 'chars' && onCharEdit())) {
        return { ok: false, error: 'Open a storyline editor (/storylines/.../edit) first.' };
      }
      const dsel = {
        update: false,
        story: target === 'story',
        chars: target === 'chars',
        images: target === 'chars',
        media: target === 'media',
        picker: target === 'picker',
        publish: target === 'publish',
        skipExisting: true
      };
      setState({ tab: TAB_ID, running: true, step: target, ci: 0, ui: 0, unsaved: 0, sub: null, saveT: null, action: null, do: dsel, editUrl: storyIdFromUrl() ? location.origin + location.pathname : null });
      log('▶ Step import started: ' + target + '.');
      tick();
      return { ok: true, step: target };
    },
    resumeImport: () => {
      if (onStoryEdit() && storyIdFromUrl()) setState({ editUrl: location.origin + location.pathname });
      setState({ tab: TAB_ID, running: true, saveT: null, sub: null, action: null });
      log('▶ Resumed in this tab.');
      tick();
      return { ok: true };
    },
    pauseImport: () => { pause('Paused by user.'); return { ok: true }; },
    getState,
    getCache: () => cache,
    onStoryEdit,
    onCharEdit,
    mountLegacyPanel: () => { if (!host) { mount(); refreshCache(); } else { host.style.display = host.style.display === 'none' ? '' : 'none'; if (host.style.display !== 'none') clampPos(); } },
    downloadTemplate,
    diagnose
  };

  window.addEventListener('storage', e => { if (e.key === STATE_KEY) render(); });
  if (!window.CanonPorter) mount();
  refreshCache();
  setTimeout(tick, 2000);
})();
