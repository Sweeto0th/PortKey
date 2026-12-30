// Canon Events · WAKU engine: fills the WAKU story editor (web.playwaku.app) from a story archive.
// It writes straight into the editor's own story data (the same path the editor's fields use),
// so every field lands at once, then uploads portraits, scene images and cover images through
// the editor's own upload inputs. Never saves, never publishes, never changes Public/Private.
(function () {
  'use strict';
  if (window.__CE_WAKU) return;
  window.__CE_WAKU = true;
  const P = window.CE_WAKU_PARSE;
  const PANEL_ID = 'ce-waku-panel';
  const STATE_KEY = '__ce_waku_state';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const len = s => (s || '').length; // WAKU counts like JavaScript: an emoji is 2
  const uuid = () => crypto.randomUUID();

  // Limits read from the WAKU editor code (30 Dec 2026).
  const L = {
    title: 50, titleKo: 30, summary: 100, prompt: 12000, direction: 6000, examples: 3, example: 500,
    notes: 20, keywords: 5, keyword: 30, noteBody: 1000,
    charName: 40, charSummary: 500, charCore: 500, introText: 1000, introHtml: 10000,
    startName: 60, playerName: 40, playerRole: 500, openingText: 2000, openingHtml: 10000,
    startContext: 1000, playGuide: 1000, replies: 3, reply: 200, starts: 3,
    hashtags: 10, hashtag: 20, stats: 7, statName: 20, statUnit: 6, statRule: 1000, statRange: 99999,
    commands: 20, cmdDesc: 120, cmdPrompt: 2000,
  };
  const GENRES = ['romance', 'fantasy', 'sci-fi', 'boys-love', 'girls-love', 'history', 'horror', 'slice-of-life', 'oriental-fantasy', 'fan-fiction', 'utility', 'others'];
  const AUDIENCES = ['male', 'female', 'all'];

  // ---------- storage ----------
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open('ce-waku', 2);
    r.onupgradeneeded = () => { for (const n of ['kv', 'img']) if (r.result.objectStoreNames.contains(n)) r.result.deleteObjectStore(n); r.result.createObjectStore('kv'); r.result.createObjectStore('img', { keyPath: 'name' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function tx(store, mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction(store, mode), out = fn(t.objectStore(store)); t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error); });
  }
  const kvGet = k => tx('kv', 'readonly', s => s.get(k));
  const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
  const imgClear = () => tx('img', 'readwrite', s => s.clear());
  const imgPut = list => tx('img', 'readwrite', s => list.forEach(x => s.put(x)));
  const imgAll = () => tx('img', 'readonly', s => s.getAll());
  const getState = () => { try { return JSON.parse(localStorage.getItem(STATE_KEY)) || {}; } catch (e) { return {}; } };
  const setState = p => { const s = Object.assign(getState(), p); localStorage.setItem(STATE_KEY, JSON.stringify(s)); render(); return s; };
  function log(msg, kind = '') {
    const s = getState();
    s.log = (s.log || []).concat([{ line: new Date().toLocaleTimeString() + '  ' + msg, kind }]).slice(-300);
    localStorage.setItem(STATE_KEY, JSON.stringify(s));
    console.log('[Canon Events · WAKU]', msg);
    render();
  }

  // ---------- archive ----------
  let data = null, images = [];
  async function loadFiles(list) {
    const md = [], imgs = [], js = [];
    const isImg = p => /\.(webp|png|jpe?g)$/i.test(p);
    for (const f of list) {
      if (/\.zip$/i.test(f.name)) {
        const zip = await window.JSZip.loadAsync(f);
        zip.forEach((p, e) => {
          if (e.dir || /__MACOSX|(^|\/)_/.test(p)) return;
          if (/\.md$/i.test(p)) md.push({ name: p, text: () => e.async('string') });
          else if (/\.json$/i.test(p)) js.push({ name: p, text: () => e.async('string') });
          else if (isImg(p)) imgs.push({ path: p, blob: () => e.async('blob') });
        });
      } else {
        const p = f.webkitRelativePath || f.name;
        if (/(^|\/)_/.test(p)) continue;
        if (/\.md$/i.test(p)) md.push({ name: p, text: () => f.text() });
        else if (/\.json$/i.test(p)) js.push({ name: p, text: () => f.text() });
        else if (isImg(p)) imgs.push({ path: p, blob: async () => f });
      }
    }
    md.sort((a, b) => (/update/i.test(a.name) - /update/i.test(b.name)) || a.name.localeCompare(b.name));
    let d = { fields: {}, starts: [], examples: [], stats: [], commands: [], notes: [], about: null, characters: [] };
    let coverFile = '';
    // A Canon Events Story Porter package (story.json) is read too; .md files in the same archive win.
    if (!md.some(m => /fields|characters/i.test(m.name.split('/').pop()))) {
      for (const j of js) {
        let raw = null; try { raw = JSON.parse(await j.text()); } catch (e) { continue; }
        if (raw && (raw.profile || raw.basicSettings || raw.characters)) { d = fromCanon(raw); coverFile = (raw.profile && raw.profile.coverFile) || ''; log('Read Story Porter package ' + j.name.split('/').pop() + '.'); break; }
      }
    }
    const charPatches = [];
    for (const m of md) {
      const base = m.name.split('/').pop().toLowerCase();
      if (/readme/.test(base)) continue;
      const t = await m.text();
      if (/^characters/.test(base)) { const c = P.parseCharacters(t); if (c.length) d.characters = c; continue; }
      const f = P.parseFields(t);
      for (const [k, v] of Object.entries(f.fields)) { const m2 = /^(.*) role and summary$/.exec(k); if (m2) charPatches.push([m2[1], v]); else d.fields[k] = v; }
      f.starts.forEach((s, i) => { if (s && Object.keys(s).length) d.starts[i] = Object.assign(d.starts[i] || {}, s); });
      for (const k of ['examples', 'stats', 'commands', 'notes']) if (f[k].length) d[k] = f[k];
      if (f.about) d.about = f.about;
    }
    for (const [who, v] of charPatches) { const c = d.characters.find(c => P.norm(c.name) === who || P.norm(c.name).split(' ')[0] === who); if (c) c.roleSummary = v; }
    const inImages = imgs.filter(i => /(^|\/)images?\//i.test(i.path));
    const pool = inImages.length ? inImages : imgs;
    const rows = [];
    for (const i of pool) {
      const b = await i.blob(); let name = i.path.split('/').pop();
      if (coverFile && name === coverFile.split('/').pop() && !/^cover/i.test(name)) name = 'cover_' + name;
      rows.push({ name, blob: b, type: b.type || mime(i.path) });
    }
    await setData(d, rows);
  }
  // canon_story_package_v2 / ooc_story_package_v1 → this engine's data
  function fromCanon(p) {
    const sc = (p.intro && p.intro.scenarios) || [];
    const starts = sc.slice(0, 3).map(s => {
      const o = { 'opening title': s.name || '', prologue: s.prologue || '' };
      if (s.openingScene) o['starting context'] = s.openingScene;
      if (s.playGuide) o['play guide'] = s.playGuide;
      (s.suggestions || []).slice(0, 3).forEach((r, i) => { o['reply' + (i + 1)] = r; });
      return o;
    });
    const pub = p.publish || {}, pro = p.profile || {}, bs = p.basicSettings || {};
    const prompt = [bs.prompt, bs.guideline, bs.aiReminder].filter(x => x && x.trim()).join('\n\n');
    return {
      fields: {
        title: pro.storyName || '', summary: pro.oneLineIntro || '', prompt,
        hashtags: (pub.hashtags || []).join(', '),
        'content rating': /18|nsfw|mature|minors/i.test(pub.ageRestriction || '') ? 'Mature' : '',
      },
      starts, examples: [], stats: [],
      commands: (p.slashCommands || []).map(c => ({ name: String(c.name || '').replace(/^[/!]/, ''), description: c.description || '', prompt: c.promptBody || c.prompt || '' })),
      notes: (p.keywordBook || []).map(k => ({ keywords: (k.keywords && k.keywords.length ? k.keywords : [k.title]).filter(Boolean), text: k.body || '' })),
      about: pub.storyDescription || null,
      characters: (p.characters || []).filter(c => c && c.name).map(c => ({
        name: c.name,
        roleSummary: (c.aiPrompt && [...c.aiPrompt].length <= 500) ? c.aiPrompt : (c.summary || c.aiPrompt || ''),
        introduction: c.userDescription || null, oneOnOne: null, portrait: null,
      })),
    };
  }
  async function setData(d, rows) {
    await kvSet('data', d); await imgClear(); if (rows.length) await imgPut(rows);
    data = d; images = rows;
    setState({ last: null });
    log('Loaded: ' + summary());
    problems().forEach(p => log('⚠ ' + p, 'warn'));
  }
  const mime = f => /\.webp$/i.test(f) ? 'image/webp' : /\.png$/i.test(f) ? 'image/png' : 'image/jpeg';
  const isCover = r => /^cover/i.test(r.name);
  const sceneImages = () => images.filter(r => !isCover(r));
  const coverImages = () => images.filter(isCover).sort((a, b) => a.name.localeCompare(b.name));
  function pickPortrait(c) {
    const base = n => n.replace(/\.\w+$/, '').toLowerCase();
    if (c.portrait) { const m = images.find(r => base(r.name) === base(c.portrait)); if (m) return m; }
    const pre = c.name.toLowerCase() + '_';
    const mine = images.filter(r => r.name.toLowerCase().startsWith(pre) || r.name.replace(/^\d+_/, '').toLowerCase().startsWith(pre));
    // The portrait is public, so a private image is never picked for it; without a safe one the character is reported.
    const safe = mine.filter(r => !/private|hidden|nsfw|nude|naked|topless|lingerie|undress|sex/i.test(r.name.slice(r.name.indexOf('_') + 1)));
    return mine.find(r => /_(portrait|profile)\b/i.test(r.name)) || safe.find(r => /_(calm|default|neutral)\b/i.test(r.name)) || safe[0] || null;
  }
  const isHtml = v => /<\/?[a-z][^>]*>/i.test(v || '');
  const lower = s => (s || '').toLowerCase().trim();

  // ---------- what goes where ----------
  // Turns the archive into a patch for the WAKU story object. Fields over the limit are left out and reported.
  function buildPatch(story) {
    const f = data.fields, ok = [], skip = [], patch = {};
    const put = (key, v, max, name) => { if (v == null || !String(v).trim()) return; /* a missing field never blanks what the story already has */ if (max && len(v) > max) return skip.push(name + ': ' + len(v) + '/' + max + ', not filled'); patch[key] = v; ok.push(name); };
    put('title', f.title && f.title.trim(), story.language === 'ko' ? L.titleKo : L.title, 'Title');
    put('summary', f.summary, L.summary, 'Short Summary');
    put('privatePlot', f.prompt, L.prompt, 'Prompt');
    if (f.direction != null) { if (len(f.direction) > L.direction) skip.push('Direction: ' + len(f.direction) + '/' + L.direction + ', not filled'); else if (f.direction.trim()) { patch.direction = { style: f.direction }; ok.push('Direction'); } }
    if (data.about != null) { patch.introduction = data.about; ok.push('Story Introduction HTML'); }
    // Introduction step: rating, audience, genre, hashtags.
    const rating = lower(f['content rating'] || f.rating);
    if (rating) {
      if (/mature|nsfw|m17|18/.test(rating)) { patch.rating = 'M17'; ok.push('Content Rating: Mature'); }
      else if (/all|everyone|sfw/.test(rating)) { patch.rating = 'SFW'; ok.push('Content Rating: All ages'); }
    }
    const aud = lower(f.audience); if (aud) { const a = AUDIENCES.find(x => aud.startsWith(x === 'all' ? 'all' : x)) || (/every|neutral|both/.test(aud) ? 'all' : null); if (a) { patch.audience = a; ok.push('Audience: ' + a); } else skip.push('Audience "' + f.audience + '": use male, female or all'); }
    // WAKU retired the NSFW genre: a Mature story keeps its real genre, and Publish refuses the old one.
    const gen = lower(f.genre).replace(/\s+/g, '-');
    if (gen && gen !== 'nsfw') {
      if (GENRES.includes(gen)) {
        patch.genre = gen; ok.push('Genre: ' + gen);
        if (gen === 'fan-fiction') skip.push('Genre fan-fiction: fill Original work and tick its consent box yourself on the Publish step');
      } else skip.push('Genre "' + f.genre + '": not a WAKU genre (' + GENRES.join(', ') + ')');
    } else if (gen === 'nsfw' || (story.genre === 'nsfw')) skip.push('Genre: WAKU no longer accepts NSFW as a genre; pick one on the Publish step');
    const tagSrc = f.hashtags || (data.starts[0] && data.starts[0].tags) || f.tags;
    if (tagSrc) {
      const seen = new Set(), tags = [];
      for (const t of tagSrc.split(',').map(x => x.trim().replace(/^#+/, '').trim()).filter(Boolean)) { const k = t.normalize('NFKC').toLowerCase(); if (!seen.has(k)) { seen.add(k); tags.push(t); } }
      const long = tags.filter(t => [...t].length > L.hashtag), good = tags.filter(t => [...t].length <= L.hashtag);
      patch.tags = good.slice(0, L.hashtags).join(', ');
      ok.push('Hashtags: ' + Math.min(good.length, L.hashtags));
      if (good.length > L.hashtags) skip.push('Hashtags: only the first ' + L.hashtags + ' fit; left out ' + good.slice(L.hashtags).join(', '));
      if (long.length) skip.push('Hashtags over ' + L.hashtag + ' characters, left out: ' + long.join(', '));
    }
    // Dialogue examples.
    if (data.examples.length) {
      const ex = data.examples.filter(Boolean).slice(0, L.examples).filter((e, i) => { const bad = len(e.input) > L.example || len(e.response) > L.example; if (bad) skip.push('Example ' + (i + 1) + ': over 500, not filled'); return !bad; });
      patch.examples = ex.map(e => ({ input: e.input || '', output: e.response || '' })); ok.push(ex.length + ' dialogue examples');
      if (data.examples.length > L.examples) skip.push('Only ' + L.examples + ' dialogue examples fit');
    }
    // Keyword notes.
    if (data.notes.length) {
      const notes = [];
      data.notes.slice(0, L.notes).forEach((n, i) => {
        const kw = n.keywords.map(k => k.trim()).filter(Boolean);
        const badKw = kw.filter(k => [...k].length > L.keyword);
        if (len(n.text) > L.noteBody) return skip.push('Keyword note ' + (i + 1) + ': ' + len(n.text) + '/1000, not filled');
        if (badKw.length) skip.push('Note ' + (i + 1) + ': keywords over 30 characters left out: ' + badKw.join(', '));
        if (kw.length > L.keywords) skip.push('Note ' + (i + 1) + ': only 5 keywords fit');
        notes.push({ id: uuid(), keywords: kw.filter(k => [...k].length <= L.keyword).slice(0, L.keywords), body: n.text });
      });
      patch.keywordNotes = notes; ok.push(notes.length + ' keyword notes');
      if (data.notes.length > L.notes) skip.push('Only 20 keyword notes fit');
    }
    // Opening: start 1 lives on the story itself, starts 2 and 3 in extraStarts.
    const startFields = (s, n) => {
      const out = {};
      if (s['opening title'] != null) { if (len(s['opening title']) > L.startName) skip.push(n + ' Opening Title over 60'); else out.startName = s['opening title']; }
      if (s.prologue != null) {
        const html = isHtml(s.prologue) || len(s.prologue) > L.openingText;
        if (len(s.prologue) > (html ? L.openingHtml : L.openingText)) skip.push(n + ' Prologue: ' + len(s.prologue) + ' is too long');
        else { out.opening = s.prologue; out.openingFormat = html ? 'html' : 'text'; }
      }
      if (s['starting context'] != null) { if (len(s['starting context']) > L.startContext) skip.push(n + ' Starting Context over 1000'); else out.startContext = s['starting context']; }
      const reps = [1, 2, 3].map(i => s['reply' + i]).filter(v => v != null);
      const badR = reps.filter(r => len(r) > L.reply);
      if (badR.length) skip.push(n + ': ' + badR.length + ' suggested repl(ies) over 200, left out');
      if (reps.length) out.suggestedReplies = reps.filter(r => len(r) <= L.reply).slice(0, L.replies);
      return out;
    };
    if (data.starts[0]) {
      const s = data.starts[0], o = startFields(s, 'Start 1');
      Object.assign(patch, o);
      const pn = s['player character name'];
      if (pn != null && !/^leave blank/i.test(pn.trim())) { if (len(pn) > L.playerName) skip.push('Player Character Name over 40'); else patch.playerName = pn.trim(); }
      if (s['player role'] != null) { if (len(s['player role']) > L.playerRole) skip.push('Player Role over 500'); else patch.playerRole = s['player role']; }
      if (s['play guide'] != null) { if (len(s['play guide']) > L.playGuide) skip.push('Play Guide over 1000'); else patch.playGuide = s['play guide']; }
      ok.push('Start 1');
    }
    const extra = data.starts.slice(1, L.starts).filter(Boolean);
    if (extra.length) {
      const prev = story.extraStarts || [];
      patch.extraStarts = extra.map((s, i) => Object.assign({ id: (prev[i] && prev[i].id) || uuid(), startName: '', startContext: '', opening: '', openingFormat: 'text', suggestedReplies: [] }, startFields(s, 'Start ' + (i + 2))));
      ok.push(extra.length + ' extra start(s)');
      extra.forEach((s, i) => { if (s['player role'] || s['play guide']) skip.push('Start ' + (i + 2) + ': Player Role and Play Guide are shared by all starts on WAKU; only Start 1 values are used'); });
    }
    // Stats.
    if (data.stats.length) {
      const prev = story.stats || [];
      const stats = [];
      data.stats.slice(0, L.stats).forEach(s => {
        const name = s.name.trim();
        if ([...name].length > L.statName) return skip.push('Stat "' + name + '": name over 20');
        if (len(s.rule) > L.statRule) return skip.push('Stat ' + name + ': change rule over 1000');
        const old = prev.find(p => lower(p.name) === lower(name));
        const id = old ? old.id : uuid();
        if (s.type && /grade/i.test(s.type)) {
          const g = s.grades || [];
          if (g.length < 2 || g.length > 12) return skip.push('Stat ' + name + ': a Grade stat needs 2 to 12 levels (has ' + g.length + ')');
          if (g.some(x => [...x].length > 20)) return skip.push('Stat ' + name + ': a level name is over 20 characters');
          if (new Set(g.map(x => x.normalize('NFKC').toLowerCase())).size !== g.length) return skip.push('Stat ' + name + ': two levels have the same name');
          let initial = 0;
          if (s.startName) { initial = g.findIndex(x => lower(x) === lower(s.startName)); if (initial < 0) return skip.push('Stat ' + name + ': Start "' + s.startName + '" is not one of its levels'); }
          stats.push({ id, name, type: 'grade', grades: g, initial, rule: s.rule || '' });
          return;
        }
        const min = s.min ?? 0, max = s.max ?? 100, initial = s.start ?? min;
        if (!(min < max) || initial < min || initial > max || Math.abs(min) > L.statRange || Math.abs(max) > L.statRange) return skip.push('Stat ' + name + ': range is not valid');
        stats.push({ id, name, type: 'score', min, max, initial, unit: (s.unit || '').slice(0, L.statUnit), rule: s.rule || '' });
      });
      patch.stats = stats.concat(prev.filter(p => !stats.some(s => s.id === p.id))).slice(0, L.stats); ok.push(stats.length + ' stats');
    }
    // Commands.
    if (data.commands.length) {
      const prev = story.creatorCommands || [];
      const cmds = [];
      data.commands.slice(0, L.commands).forEach(c => {
        if (!/^[\p{L}\p{N}_-]{1,24}$/u.test(c.name)) return skip.push('/' + c.name + ': name must be up to 24 letters, numbers, _ or -');
        if (len(c.description) > L.cmdDesc || len(c.prompt) > L.cmdPrompt) return skip.push('/' + c.name + ': description over 120 or prompt over 2000');
        if (!c.prompt) return skip.push('/' + c.name + ': no prompt');
        const old = prev.find(p => p.name === c.name);
        cmds.push({ id: old ? old.id : 'creator_' + uuid().replaceAll('-', ''), name: c.name, description: c.description || '', prompt: c.prompt });
      });
      patch.creatorCommands = cmds.concat(prev.filter(p => !cmds.some(c => c.id === p.id))).slice(0, L.commands); ok.push(cmds.length + ' commands');
    }
    // Characters: matched by name, so ids, portraits and loaded characters are kept.
    if (data.characters.length) {
      const cast = (story.cast || []).map(c => Object.assign({}, c));
      let added = 0, updated = 0;
      for (const c of data.characters) {
        if (len(c.name) > L.charName) { skip.push(c.name + ': name over 40'); continue; }
        if (len(c.roleSummary) > L.charSummary) { skip.push(c.name + ': Role and Summary ' + len(c.roleSummary) + '/500, not filled'); continue; }
        if (len(c.core) > L.charCore) skip.push(c.name + ': Character Core ' + len(c.core) + '/' + L.charCore + ', not filled');
        const html = isHtml(c.introduction) || len(c.introduction) > L.introText;
        if (len(c.introduction) > (html ? L.introHtml : L.introText)) { skip.push(c.name + ': Introduction too long'); continue; }
        const fields = { name: c.name, summary: c.roleSummary || '' };
        if (c.core && len(c.core) <= L.charCore) fields.core = c.core; // the hidden field: the AI knows it, players never see it
        if (c.introduction != null) { fields.introduction = c.introduction; fields.introductionFormat = html ? 'html' : 'text'; }
        if (c.oneOnOne) fields.chatInvite = { never: 'off', once: 'once', sometimes: 'sometimes', often: 'often' }[lower(c.oneOnOne)] || 'once';
        const old = cast.find(x => lower(x.name) === lower(c.name));
        if (old && old.connectedFrom) { skip.push(c.name + ': loaded from another story, read-only'); continue; }
        if (old) { Object.assign(old, fields); updated++; } else { cast.push(Object.assign({ id: uuid(), portrait: null }, fields)); added++; }
      }
      patch.cast = cast.filter(c => c.name || c.portrait || c.summary); // drops the empty placeholder of a new story
      ok.push(data.characters.length + ' characters (' + added + ' new, ' + updated + ' updated)');
      if (!data.characters.some(c => c.core)) ok.push('Role and Summary goes to Profile & personality, which players can read; keep secrets in Character Core');
    }
    return { patch, ok, skip };
  }

  // ---------- reaching the editor's story data ----------
  const fiberOf = el => { const k = el && Object.keys(el).find(k => k.startsWith('__reactFiber$')); return k ? el[k] : null; };
  const STORY = s => !!(s && typeof s.privatePlot === 'string' && Array.isArray(s.cast));
  // The nearest ancestor component of an element whose props pass the test.
  function propsAbove(el, test) {
    for (let f = currentFiber(fiberOf(el)), i = 0; f && i < 40; i++, f = f.return) { const p = currentFiber(f).memoizedProps; if (p && test(p)) return p; }
    return null;
  }
  // React keeps two copies of its tree, and an element may point to the outdated one. This walks down from the root
  // through the live copy, so the values read are the ones on screen.
  function currentFiber(f) {
    if (!f || !f.alternate) return f;
    const path = [];
    let top = f;
    for (; top.return; top = top.return) path.push(top);
    let cur = top.stateNode && top.stateNode.current;
    if (!cur) return f;
    for (const want of path.reverse()) {
      let c = cur.child;
      while (c && c !== want && c !== want.alternate) c = c.sibling;
      if (!c) return f;
      cur = c;
    }
    return cur;
  }
  // The editor's six steps (since 30 Dec 2026). A narrow window mounts one step at a time, a wide one mounts all of them.
  // Buttons are found by position, because their labels follow the site language.
  const STEPS = ['cover', 'cast', 'story', 'prologue', 'systems', 'publish'];
  const STEP_NAMES = { cover: 'Cover', cast: 'Cast', story: 'Story', prologue: 'Prologue', systems: 'Systems', publish: 'Publish' };
  const stepEl = k => document.querySelector('.editor-form [data-step="' + k + '"]');
  const tabs = () => { const t = [...document.querySelectorAll('nav.editor-tabs > button')]; return t.length === STEPS.length ? t : []; };
  const activeStep = () => { const i = tabs().findIndex(b => b.getAttribute('aria-current') === 'step'); return i < 0 ? null : STEPS[i]; };
  async function goStep(k) {
    if (stepEl(k)) return true;
    const b = tabs()[STEPS.indexOf(k)];
    if (!b) return false;
    if (b.disabled && !await waitFor(() => !b.disabled, 60000)) return false; // the editor locks its steps while a file uploads
    b.click();
    return !!await waitFor(() => stepEl(k), 5000, 100);
  }
  // While a translation is shown the editor is locked, and a change would land in the translation.
  const locked = () => !!document.querySelector('.editor-fields.locked');
  const LOCKED = 'The editor is showing a translation. Switch it back to the original language, then try again.';
  // The player-character section (Prologue step) receives a general "change the story" callback.
  // The old editor had it in fieldset.base-player-profile, on Story Settings.
  function editor() {
    const anchor = document.querySelector('.player-character-list') || document.querySelector('fieldset.base-player-profile');
    const p = propsAbove(anchor, p => typeof p.onChange === 'function' && STORY(p.story) && typeof p.onBusy === 'function');
    return p ? { story: p.story, change: p.onChange } : null;
  }
  const editorReady = () => !!editor() || tabs().length > 0;
  const NO_EDITOR = 'The WAKU editor was not found. Open Craft a Story (or Edit on a story), wait for it to load, then try again.';
  // Runs fn with the story editor, opening the Prologue step for it if needed, then returns to the step the user was on.
  async function withEditor(fn) {
    const from = activeStep();
    if (!editor()) { await goStep('prologue'); await waitFor(editor, 4000, 100); }
    const ed = editor();
    try { return await fn(ed); } finally { if (from && from !== activeStep()) await goStep(from); }
  }
  // Reads the editor's current story through its own state updater (a no-op change).
  async function readStory(ed) {
    let cap = null;
    ed.change(prev => { cap = prev; return {}; });
    for (let i = 0; i < 20 && !cap; i++) await sleep(50);
    return cap || ed.story;
  }
  const onEditorPage = () => /\/stories\/[^/]+\/edit/.test(location.pathname) || /\/stories\/new/.test(location.pathname);

  const SECTION_KEYS = {
    basic: ['title', 'summary', 'introduction', 'rating', 'audience', 'genre', 'tags'],
    prompt: ['privatePlot', 'direction', 'examples'],
    starts: ['startName', 'opening', 'openingFormat', 'startContext', 'suggestedReplies', 'playerName', 'playerRole', 'playGuide', 'extraStarts'],
    notes: ['keywordNotes'],
    characters: ['cast'],
    systems: ['stats', 'creatorCommands']
  };
  const SECTION_LABELS = {
    basic: 'Basic & Tags',
    prompt: 'Prompt & Examples',
    starts: 'Opening / Starts',
    notes: 'Keyword Notes',
    characters: 'Characters',
    systems: 'Stats & Commands',
    story: 'the whole story'
  };

  function detectEditorStep() {
    const step = activeStep();
    if (step) return { cover: 'cover', cast: 'characters', story: 'prompt', prologue: 'starts', systems: 'systems', publish: 'basic' }[step];
    if (document.querySelector('section.scene-image-editor')) return 'scenes';
    if (document.querySelector('section.key-visual-editor')) return 'cover';
    if (editor()) return 'story';
    return onEditorPage() ? 'editor' : 'unknown';
  }

  let busy = null;
  async function applyPatchToEditor(patch, ok, skip) {
    const ed = editor();
    if (!ed) return { ok: [], skip: [NO_EDITOR] };
    if (locked()) return { ok: [], skip: [LOCKED] };
    const keys = Object.keys(patch);
    if (!keys.length) return { ok, skip };
    ed.change(prev => { const p = Object.assign({}, patch); if (p.cast) { const ids = new Set(p.cast.map(c => c.id)); p.cast = p.cast.concat((prev.cast || []).filter(c => !ids.has(c.id) && (c.name || c.portrait))); } return p; });
    await sleep(600);
    const ed2 = editor();
    const now = ed2 ? await readStory(ed2) : null;
    const bad = [];
    if (now) for (const [k, v] of Object.entries(patch)) {
      const got = now[k];
      const same = typeof v === 'string' ? got === v : JSON.stringify(k === 'cast' ? (got || []).map(c => c.name) : got) === JSON.stringify(k === 'cast' ? v.map(c => c.name) : v);
      if (!same && k !== 'cast') bad.push(k);
      if (k === 'cast' && !v.every(c => (got || []).some(g => g.name === c.name))) bad.push('cast');
    }
    if (bad.length) skip.push('Did not stick: ' + bad.join(', ') + '. Reload the editor without saving and try again.');
    return { ok, skip };
  }

  async function fillAll() {
    if (!data) return result({ ok: [], skip: ['Load a story archive first.'] });
    busy = 'Filling the editor'; render();
    let res;
    try {
      res = await withEditor(async ed => {
        if (!ed) return { ok: [], skip: [NO_EDITOR] };
        if (locked()) return { ok: [], skip: [LOCKED] };
        const { patch, ok, skip } = buildPatch(await readStory(ed));
        return applyPatchToEditor(patch, ok, skip);
      });
    } finally { busy = null; }
    result({ ok: res.ok, skip: res.skip, saveHint: true });
    return res;
  }

  async function fillSection(sectionKey) {
    if (!data) return result({ ok: [], skip: ['Load a story archive first.'] });
    const key = String(sectionKey || 'story').toLowerCase();
    if (key === 'all' || key === 'story') return fillAll();
    const allowed = SECTION_KEYS[key];
    if (!allowed) return result({ ok: [], skip: ['Unknown WAKU step: ' + key] });
    const label = SECTION_LABELS[key] || key;
    busy = 'Filling ' + label; render();
    try { return await withEditor(ed => fillSectionWith(ed, key, allowed, label)); } finally { busy = null; render(); }
  }

  async function fillSectionWith(ed, key, allowed, label) {
    if (!ed || locked()) { const r = { ok: [], skip: [ed ? LOCKED : NO_EDITOR] }; result(r); return r; }
    const full = buildPatch(await readStory(ed));
    const filtered = {};
    for (const k of allowed) {
      if (Object.prototype.hasOwnProperty.call(full.patch, k)) filtered[k] = full.patch[k];
    }
    const filledKeys = Object.keys(filtered);
    if (!filledKeys.length) {
      busy = null;
      const r = { ok: [], skip: [label + ': no data in this package (or over WAKU limits).'] };
      result(r);
      return r;
    }
    const ok = [label + ' (' + filledKeys.join(', ') + ')'];
    const res = await applyPatchToEditor(filtered, ok, []);
    busy = null;
    result({ ok: res.ok, skip: res.skip, saveHint: true });
    return { ...res, filled: filledKeys.length };
  }

  // ---------- uploads through the editor's own inputs ----------
  function feedInput(input, files) {
    const dt = new DataTransfer(); files.forEach(f => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const toFile = r => new File([r.blob], r.name, { type: r.type });
  const waitFor = async (fn, ms = 15000, step = 250) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = fn(); if (v) return v; } catch (e) { /* retry */ } await sleep(step); } return null; };

  const report = r => { busy = null; result(r); return r; };

  async function uploadPortraits() {
    if (!data) return report({ ok: [], skip: ['Load a story archive first.'] });
    if (!document.querySelector('.story-characters')) await goStep('cast');
    if (!await waitFor(() => document.querySelector('.story-characters'), 4000, 100)) return report({ ok: [], skip: [NO_EDITOR] });
    if (locked()) return report({ ok: [], skip: [LOCKED] });
    busy = 'Uploading portraits'; render();
    const ok = [], skip = [], noImg = [];
    const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    // The Cast section gets the whole story, so the cast is read from it, fresh each time.
    const cast = () => { const p = propsAbove(document.querySelector('.story-characters'), p => STORY(p.story) || Array.isArray(p.characters)); return (p && (p.story ? p.story.cast : p.characters)) || []; };
    const chipOf = id => [...document.querySelectorAll('.story-characters .character-chip[data-character]')].find(b => b.getAttribute('data-character') === String(id));
    const cardOf = name => [...document.querySelectorAll('article.story-character-edit')].find(a => { const s = a.querySelector('.story-character-toggle strong'); return s && s.firstChild && same(s.firstChild.textContent, name); });
    for (const c of data.characters) {
      const img = pickPortrait(c);
      if (!img) { noImg.push(c.name); continue; }
      const row = cast().find(x => same(x.name, c.name));
      if (row && row.portrait) { ok.push(c.name + ': already has a portrait'); continue; }
      // One character is shown at a time, picked from a row of chips. The older editor had one card per character.
      const chips = document.querySelector('.story-characters .character-chip[data-character]');
      let art;
      if (chips) {
        const chip = row && await waitFor(() => { const b = chipOf(row.id); return b && !b.disabled ? b : null; }, row ? 20000 : 0);
        if (chip) {
          chip.click();
          const shown = await waitFor(() => { const b = chipOf(row.id); return b && (b.getAttribute('aria-pressed') === 'true' || b.classList.contains('active')); }, 5000, 100);
          if (shown) { await sleep(150); art = () => document.querySelector('article.story-character-edit'); }
        }
      } else if (cardOf(c.name)) {
        art = () => cardOf(c.name);
        if (!art().classList.contains('expanded')) { art().querySelector('.story-character-toggle').click(); await sleep(400); }
      }
      if (!art) { skip.push(c.name + ': not in Cast yet (press Auto-Fill first)'); continue; }
      const q = sel => { const a = art(); return a && a.querySelector(sel); };
      if (!chips && q('.story-character-avatar img')) { ok.push(c.name + ': already has a portrait'); continue; }
      const input = await waitFor(() => { const i = q('.story-character-profile input[type=file]'); return i && !i.disabled ? i : null; }, 4000);
      if (!input) { skip.push(c.name + ': portrait box not found'); continue; }
      busy = 'Uploading portrait: ' + c.name; render();
      feedInput(input, [toFile(img)]);
      await sleep(300); // lets an error from an earlier try clear first
      const placed = () => chips ? !!(cast().find(x => x.id === row.id) || {}).portrait : !!q('.story-character-avatar img');
      const done = await waitFor(() => placed() || q('.story-character-profile .error-text'), 90000, 300);
      const err = q('.story-character-profile .error-text');
      if (placed()) ok.push(c.name + ' ← ' + img.name);
      else if (err) skip.push(c.name + ': ' + err.textContent.trim());
      else if (!done) skip.push(c.name + ': upload did not finish in 90 seconds');
    }
    if (noImg.length) skip.push('No portrait image in the archive for: ' + noImg.join(', '));
    return report({ ok, skip, saveHint: true });
  }

  async function uploadScenes() {
    const rows = sceneImages();
    if (!rows.length) return report({ ok: [], skip: ['No images in the archive.'] });
    const SEL = 'section.scene-image-editor';
    if (!document.querySelector(SEL)) await goStep('systems');
    const input = await waitFor(() => document.querySelector(SEL + ' input[type=file][multiple]:not([webkitdirectory])'), 4000, 100);
    if (!input) return report({ ok: [], skip: [NO_EDITOR] });
    if (locked()) return report({ ok: [], skip: [LOCKED] });
    const count = () => { const p = propsAbove(document.querySelector(SEL), p => Array.isArray(p.images) && typeof p.onChange === 'function'); return p ? p.images.length : null; };
    const before = count();
    busy = 'Uploading ' + rows.length + ' scene images'; render();
    feedInput(input, rows.map(toFile));
    await sleep(500);
    await waitFor(() => !document.querySelector(SEL + '[aria-busy=true]'), 15 * 60000, 1000);
    await sleep(300);
    const after = count(), err = document.querySelector(SEL + ' .error-text');
    const skip = err ? ['WAKU says: ' + err.textContent.trim()] : [];
    const hint = 'WAKU sorts them by file name (Name_Situation, bg_Place). Check the table for anything Unassigned.';
    if (before == null || after == null) return report({ ok: [rows.length + ' scene images sent. ' + hint], skip, saveHint: true });
    const n = after - before;
    if (n < rows.length) skip.push((rows.length - n) + ' of ' + rows.length + ' scene images did not go in');
    return report({ ok: n > 0 ? [n + ' of ' + rows.length + ' scene images added, ' + after + ' in the story. ' + hint] : [], skip, saveHint: n > 0 });
  }

  async function uploadCover() {
    const rows = coverImages();
    if (!rows.length) return report({ ok: [], skip: ['No cover images in the archive (files named cover….webp).'] });
    const SEL = '.editor-form section.key-visual-editor';
    const find = () => document.querySelector(SEL + ' input[type=file][multiple]') || document.querySelector('section.key-visual-editor input[type=file][multiple]');
    if (!find()) await goStep('cover');
    const input = await waitFor(find, 4000, 100);
    if (!input) return report({ ok: [], skip: [NO_EDITOR] });
    if (locked()) return report({ ok: [], skip: [LOCKED] });
    const sec = input.closest('section.key-visual-editor');
    busy = 'Uploading cover images'; render();
    feedInput(input, rows.slice(0, 13).map(toFile));
    await sleep(1500);
    await waitFor(() => !input.disabled, 5 * 60000, 1000);
    await sleep(300);
    const err = sec.querySelector('.error-text'), skip = rows.length > 13 ? ['Only 13 cover images fit'] : [];
    if (err) skip.push('WAKU says: ' + err.textContent.trim());
    return report({ ok: err ? [] : [Math.min(rows.length, 13) + ' cover image(s) sent; the first is the main cover.'], skip, saveHint: !err });
  }

  function result(r) {
    r.ok.forEach(m => log('✓ ' + m)); r.skip.forEach(m => log('⚠ ' + m, 'warn'));
    setState({ last: { ok: r.ok, skip: r.skip, save: !!r.saveHint, t: Date.now() } });
  }

  // ---------- checks before filling ----------
  function problems() {
    if (!data) return [];
    const out = [], f = data.fields;
    if (!f.title) out.push('No Title'); else if (len(f.title) > L.title) out.push('Title ' + len(f.title) + '/50');
    if (f.summary && len(f.summary) > L.summary) out.push('Summary ' + len(f.summary) + '/' + L.summary);
    if (f.prompt && len(f.prompt) > L.prompt) out.push('Prompt ' + len(f.prompt) + '/12000');
    if (f.direction && len(f.direction) > L.direction) out.push('Direction ' + len(f.direction) + '/' + L.direction);
    data.starts.forEach((s, i) => { if (s && s.prologue && len(s.prologue) > L.openingHtml) out.push('Start ' + (i + 1) + ' prologue over 10000'); });
    data.characters.forEach(c => { if (len(c.roleSummary) > 500) out.push(c.name + ': Role and Summary ' + len(c.roleSummary) + '/500'); });
    const noP = data.characters.filter(c => !pickPortrait(c)).map(c => c.name);
    if (noP.length) out.push(noP.length + ' character(s) without a portrait image: ' + noP.join(', '));
    const tagSrc = f.hashtags || (data.starts[0] && data.starts[0].tags) || f.tags;
    if (tagSrc) { const n = tagSrc.split(',').filter(x => x.trim()).length; if (n > L.hashtags) out.push(n + ' hashtags: WAKU takes 10 (20 characters each)'); }
    if (data.stats.length > L.stats) out.push(data.stats.length + ' stats (max 7)');
    return out;
  }
  function summary() {
    if (!data) return '';
    return [data.fields.title ? '"' + data.fields.title + '"' : 'no title', data.characters.length + ' characters', data.starts.filter(Boolean).length + ' start(s)',
      data.examples.length + ' examples', data.notes.length + ' notes', data.stats.length + ' stats', data.commands.length + ' commands',
      sceneImages().length + ' scene images', coverImages().length + ' cover'].join(' · ');
  }

  // ---------- panel ----------
  let host, root;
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
    host.style.bottom = 'auto';
    host.style.right = 'auto';
  }
  function mount() {
    if (host) { host.style.display = host.style.display === 'none' ? '' : 'none'; if (host.style.display !== 'none') clampPos(); return; }
    host = document.createElement('div'); host.id = PANEL_ID;
    const pos = getState().pos;
    host.style.cssText = 'display:block;position:fixed;z-index:2147483646;' + (pos ? 'left:' + pos.x + 'px;top:' + pos.y + 'px;' : 'left:16px;bottom:16px;');
    root = host.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(host);
    root.addEventListener('click', onClick);
    root.addEventListener('change', async e => { if (e.target.id === 'f' || e.target.id === 'dir') { try { await loadFiles([...e.target.files]); } catch (err) { log('⚠ Could not read the archive: ' + err.message, 'warn'); } } });
    root.addEventListener('dragover', e => { if (e.target.closest && e.target.closest('.drop')) e.preventDefault(); });
    root.addEventListener('drop', async e => { if (!(e.target.closest && e.target.closest('.drop'))) return; e.preventDefault(); try { await loadFiles([...e.dataTransfer.files]); } catch (err) { log('⚠ ' + err.message, 'warn'); } });
    let drag = null;
    root.addEventListener('mousedown', e => { if (!e.target.closest || !e.target.closest('.h') || e.target.closest('button')) return; const r = host.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; e.preventDefault(); });
    window.addEventListener('mousemove', e => {
      if (!drag) return;
      const box = root.querySelector('.p, .pill');
      const r = box ? box.getBoundingClientRect() : { width: 360, height: 48 };
      const maxX = Math.max(12, window.innerWidth - Math.max(r.width, 160) - 12);
      const maxY = Math.max(12, window.innerHeight - Math.max(r.height, 48) - 12);
      host.style.left = Math.max(12, Math.min(maxX, e.clientX - drag.dx)) + 'px';
      host.style.top = Math.max(12, Math.min(maxY, e.clientY - drag.dy)) + 'px';
      host.style.bottom = 'auto';
    });
    window.addEventListener('mouseup', () => { if (!drag) return; drag = null; const r = host.getBoundingClientRect(); setState({ pos: { x: Math.round(r.left), y: Math.round(r.top) } }); });
    window.addEventListener('resize', clampPos);
    window.visualViewport?.addEventListener('resize', clampPos);
    setInterval(() => { const r = editorReady(); if (r !== lastReady) { lastReady = r; render(); } }, 1000);
    render();
  }
  let lastReady = null;

  function render() {
    if (!root) return;
    const st = getState(), d = data;
    const logs = (st.log || []).slice(-80).reverse();
    if (st.min) { root.innerHTML = STYLE + `<div class="pill h"><b>Portkey · WAKU</b><span class="muted">${d ? esc(d.fields.title || '') : 'no story'}</span><button class="icon" data-a="min">▢</button></div>`; clampPos(); requestAnimationFrame(clampPos); return; }
    const ready = editorReady();
    const probs = problems();
    const dis = !d || busy ? 'disabled' : '';
    root.innerHTML = STYLE + `
<div class="p">
  <div class="h"><b>Portkey</b><span class="muted small">WAKU</span><button class="icon" data-a="min" title="Minimise">–</button></div>
  <div class="b">
    <details class="sec1" ${d ? '' : 'open'}>
      <summary class="sh"><span class="num">${d ? '✓' : '1'}</span>Load your story${d ? '<span class="muted sumx">' + esc(d.fields.title || '') + '</span>' : ''}</summary>
      <label class="drop"><input type="file" id="f" multiple accept=".zip,.md,.json,image/*" hidden><b>${d ? 'Load a different archive' : 'Choose your WAKU .zip'}</b><br><span class="muted">or drop it here</span></label>
      <div class="row small"><label class="link">Choose a folder instead<input type="file" id="dir" webkitdirectory hidden></label><span class="muted">·</span><button class="link" data-a="template">Download a template archive</button></div>
      ${d ? `<div class="card"><div class="muted">${esc(summary())}</div>${probs.length ? `<details class="warnbox"><summary>⚠ ${probs.length} thing(s) to check</summary>${probs.map(p => '<div>' + esc(p) + '</div>').join('')}</details>` : '<div class="okline">✓ Everything fits WAKU\'s limits</div>'}</div>` : ''}
    </details>
    <section>
      <div class="sh"><span class="num">2</span>Fill the editor</div>
      ${!onEditorPage() ? `<div class="hint">Open your story's editor on WAKU (or create a new story).</div>` :
        ready ? `<div class="okline">✓ Editor ready</div>` : `<div class="hint">Open <b>Craft a Story</b> (or Edit on a story) and wait for the editor to load.</div>`}
      <button class="pri big" data-a="fill" ${dis || (!ready ? 'disabled' : '')}>Fill everything</button>
      <div class="muted small">Title, summary, rating, hashtags, introduction, prompt, examples, keyword notes, characters, starts, stats and commands, in one go. Fields over WAKU's limits are left out and listed.</div>
    </section>
    <section>
      <div class="sh"><span class="num">3</span>Upload images</div>
      <div class="grid">
        <button class="part" data-a="portraits" ${dis}><b>Portraits</b><span class="muted">Cast step</span></button>
        <button class="part" data-a="scenes" ${dis}><b>Scene images</b><span class="muted">Systems → Scene Images · ${d ? sceneImages().length : 0}</span></button>
        <button class="part" data-a="cover" ${dis}><b>Cover</b><span class="muted">Cover step · ${d ? coverImages().length : 0}</span></button>
      </div>
      <div class="muted small">Open the step on WAKU first. After portraits, set 1:1 scenes if needed (the archive's values are already set).</div>
    </section>
    ${busy ? `<div class="hint">⏳ ${esc(busy)}… keep this tab open.</div>` : ''}
    ${st.last ? `<div class="${st.last.skip.length ? 'action' : 'done'}"><b>${st.last.ok.length} done${st.last.skip.length ? ', ' + st.last.skip.length + ' to check' : ''}</b>${st.last.skip.map(b => '<div class="small">• ' + esc(b) + '</div>').join('')}${st.last.save ? '<div class="small" style="margin-top:6px">Check the fields, then press <u>Save Story</u> on WAKU.</div>' : ''}</div>` : ''}
    <div class="muted small">Nothing is saved or published for you. The story stays Private until you change it.</div>
    <details class="tools"><summary>Tools</summary>
      <div class="row"><button class="sec" data-a="scan">Copy editor report</button><button class="sec" data-a="reset">Reset</button></div>
    </details>
    <details class="log"><summary>Activity log (${(st.log || []).length})</summary>
      <div class="logs">${logs.map(l => '<div class="l ' + l.kind + '">' + esc(l.line) + '</div>').join('') || '<div class="muted">Nothing yet.</div>'}</div>
      <button class="link" data-a="clearlog">Clear log</button>
    </details>
  </div>
</div>`;
    clampPos();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(clampPos);
  }

  async function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.a, st = getState();
    if (busy && a !== 'min') return;
    if (a === 'min') setState({ min: !st.min });
    else if (a === 'fill') fillAll();
    else if (a === 'portraits') uploadPortraits();
    else if (a === 'scenes') uploadScenes();
    else if (a === 'cover') uploadCover();
    else if (a === 'template') downloadTemplate();
    else if (a === 'scan') scan();
    else if (a === 'clearlog') setState({ log: [], last: null });
    else if (a === 'reset') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to reset'; return; }
      localStorage.removeItem(STATE_KEY); await kvSet('data', null); await imgClear(); data = null; images = []; render();
    }
  }

  function scan() {
    const ed = editor();
    const s = ed ? ed.story : null;
    const out = { url: location.pathname, editorReady: !!ed, keys: s ? Object.keys(s) : [], counts: s ? { cast: s.cast.length, examples: (s.examples || []).length, notes: (s.keywordNotes || []).length, stats: (s.stats || []).length, commands: (s.creatorCommands || []).length, extraStarts: (s.extraStarts || []).length, sceneImages: (s.sceneImages || []).length } : null,
      lengths: s ? Object.fromEntries(['title', 'summary', 'privatePlot', 'opening', 'startContext', 'playGuide', 'playerRole', 'introduction', 'tags'].map(k => [k, len(s[k])])) : null };
    const txt = JSON.stringify(out, null, 1);
    navigator.clipboard.writeText(txt).then(() => log('Editor report copied.', 'ok'), () => { console.log(txt); log('Editor report is in the console (F12).', 'warn'); });
  }

  async function downloadTemplate() {
    const z = new window.JSZip(), F = t => '```\n' + t + '\n```\n';
    z.file('story/fields.md', '# My Story for WAKU\n\nEach field is a "### Heading" with its text in a ``` block. Numbers in brackets are ignored.\n\n## Main\n\n### Title (≤50)\n' + F('My Story') +
      '\n### Summary (≤50)\n' + F('One line that sells the story.') + '\n### Content Rating\n' + F('All ages') + '\n### Audience\n' + F('all') + '\n### Genre\n' + F('fantasy') +
      '\n### Hashtags (≤10, 20 characters each)\n' + F('Academy, Romance, Magic') + '\n### Prompt (≤12,000)\n' + F('# HOW TO RUN THIS STORY\nThe world, the cast, the rules. The player is {{user}}.') +
      '\n## Dialogue Examples\n\n### Example 1: Player Input (≤500)\n' + F('What a player writes.') + '\n### Example 1: Response (≤500)\n' + F('How the story answers.') +
      '\n## Opening\n\n### Opening Title (≤60)\n' + F('Day 1 · The Gate') + '\n### Player Character Name\nLeave blank to use the nickname.\n\n### Player Role (≤500)\n' + F('Who the player is.') +
      '\n### Prologue (≤2,000 text, ≤10,000 HTML)\n' + F('<p>The first scene.</p>') + '\n### Starting Context (≤1,000)\n' + F('Hidden facts for the opening.') + '\n### Play Guide (≤1,000)\n' + F('How to play.') +
      '\n### Suggested Reply 1 (≤200)\n' + F('Look around.') + '\n### Suggested Reply 2 (≤200)\n' + F('Talk to the guard.') + '\n### Suggested Reply 3 (≤200)\n' + F('Run.') +
      '\n## Start 2: Another opening (optional, delete if not needed)\n\n### Opening Title\n' + F('Day 1 · Another way in') + '\n### Prologue\n' + F('<p>A second first scene.</p>') +
      '\n## Stats\n\n### Rank\nType: Score · Min 1 · Max 100 · Start 100 · Unit: (blank)\n\n### Rank: Change Rule (≤1,000)\n' + F('When and how the number changes.') +
      '\n## Commands\n\n### /status\n\n### Description (≤120)\n' + F('Shows where the player stands.') + '\n### Prompt (≤2,000)\n' + F('Pause the story and show...') +
      '\n## Keyword Notes\n\n### 1. Keywords: castle, king\n' + F('Read when a keyword comes up (≤1,000).') +
      '\n## About (HTML)\n\n### About\n' + F('<div>Public story page.</div>'));
    z.file('story/characters.md', '# My Story for WAKU: characters\n\n## Alice\n- 1:1 scene requests: Sometimes\n- Portrait: Alice_Calm.webp\n\n### Role and Summary (≤500, the AI reads this)\n' + F('Look, personality, wants, relations.') + '\n### Introduction (≤1,000 text or ≤10,000 HTML, players only)\n' + F('What players read on her page.'));
    z.file('story/images/README.txt', 'Scene images: Name_Situation.webp (Alice_Calm.webp, Alice_Angry.webp) and bg_Place.webp. WAKU sorts them by file name.\nPortraits: the file named in characters.md (- Portrait:), else Name_Calm / Name_Portrait / the first Name_ image.\nCover images: files starting with "cover" (cover_1.webp is the main one).\nFolders and files starting with _ are ignored.');
    const blob = await z.generateAsync({ type: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'waku-template.zip'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    log('Template downloaded.', 'ok');
  }

  const STYLE = `<style>
:host{all:initial;display:block}*{box-sizing:border-box}
::-webkit-scrollbar{width:6px;height:6px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(168,85,247,0.3);border-radius:999px}
.p,.pill{font:12.5px/1.42 "Inter","Segoe UI",system-ui,-apple-system,sans-serif;color:#f8f6ff;background:#0b0914;border:1px solid rgba(168,85,247,0.35);border-radius:14px;box-shadow:0 16px 42px rgba(0,0,0,0.7)}
.p{width:360px;max-width:calc(100vw - 24px);max-height:84vh;display:flex;flex-direction:column;overflow:hidden}
.pill{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:999px;cursor:move}
.h{display:flex;align-items:center;gap:8px;padding:10px 12px;background:linear-gradient(90deg,#150f29,#221542);border-bottom:1px solid rgba(168,85,247,0.22);cursor:move;user-select:none}.h b{white-space:nowrap}.h .small{flex:1}
.b{padding:6px 12px 12px;overflow:auto}
section,.sec1{padding:10px 0;border-bottom:1px solid rgba(168,85,247,0.14)}
.sec1>summary{cursor:pointer;list-style:none}.sec1[open]>summary{margin-bottom:8px}.sec1>summary::-webkit-details-marker{display:none}
.sumx{font-weight:400;font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.sh{display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:6px;color:#f8f6ff}
.num{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:linear-gradient(95deg,#7c3aed,#a855f7);font-size:11px;font-weight:800}
.drop{display:block;border:1.5px dashed rgba(168,85,247,0.5);border-radius:12px;padding:14px;text-align:center;cursor:pointer;background:rgba(139,92,246,0.08)}.drop:hover{border-color:#c084fc;background:rgba(139,92,246,0.14)}
.card{margin-top:8px;padding:10px;border-radius:11px;background:#131021;border:1px solid rgba(168,85,247,0.2)}
.warnbox{margin-top:6px;color:#fcd34d}.warnbox summary{cursor:pointer}.warnbox div{font-size:11.5px;padding:2px 0 2px 12px}
.okline{color:#6ee7b7;font-size:11.5px;margin:4px 0}
.grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin:8px 0}
.part{display:flex;flex-direction:column;align-items:flex-start;text-align:left;gap:2px;background:#1b1630;border:1px solid rgba(168,85,247,0.24);padding:8px;border-radius:9px}.part:hover{background:#261f42;border-color:rgba(168,85,247,0.45)}.part .muted{font-size:10.5px}
.row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0}
button{font:inherit;border:0;border-radius:8px;padding:7px 10px;cursor:pointer;color:#fff;font-weight:700}
.pri{background:linear-gradient(95deg,#7c3aed,#a855f7);box-shadow:0 4px 14px rgba(139,92,246,0.32)}.pri:hover{filter:brightness(1.08)}.big{width:100%;padding:9px;font-weight:700;font-size:13px;margin:6px 0}
.sec{background:#1b1630;border:1px solid rgba(168,85,247,0.24);color:#ece6fb}.sec:hover{background:#261f42;border-color:rgba(168,85,247,0.45)}button:disabled{opacity:.38;cursor:default}
.icon{background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);border-radius:7px;padding:2px 7px;font-size:13px;margin-left:auto}.icon:hover{background:rgba(139,92,246,0.25)}
.link{background:none;padding:0;color:#c084fc;text-decoration:underline;cursor:pointer;font-size:11.5px}
.action{background:rgba(251,191,36,0.1);border:1px solid rgba(251,191,36,0.38);border-radius:10px;padding:8px 10px;margin:8px 0;color:#fde68a}.action b{color:#fbbf24;display:block}
.done{background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.4);border-radius:10px;padding:8px 10px;margin:8px 0;color:#d1fae5}
.hint{background:#131021;border:1px solid rgba(168,85,247,0.18);border-radius:10px;padding:8px 10px;margin:6px 0}
.muted{color:#9f95bf}.small{font-size:11px}
.tools summary,.log summary{cursor:pointer;color:#b9aed9;padding:6px 0;font-weight:600}
.logs{max-height:200px;overflow:auto;background:#07060d;border:1px solid rgba(168,85,247,0.16);padding:6px;border-radius:8px;font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.l{white-space:pre-wrap;border-bottom:1px solid rgba(255,255,255,0.04);padding:2px 0;color:#d6cfeb}.warn{color:#fcd34d}.ok{color:#6ee7b7}
</style>`;

  // Hook for Canon Events Story Porter (its side panel / floating panel).
  window.WAKU_ENGINE = {
    loadFiles, setData, fillAll, fillSection, detectStep: detectEditorStep, uploadPortraits, uploadScenes, uploadCover, editorReady,
    getData: () => data, imageCount: () => images.length, openPanel: mount, onEditorPage, fromCanon, downloadTemplate, scan,
    getEditorStory: () => withEditor(async ed => ed ? (locked() ? ed.story : readStory(ed)) : null),
  };

  (async () => {
    try { data = await kvGet('data'); images = data ? await imgAll() : []; } catch (e) { /* first run */ }
    // When running inside the unified Canon Events Side Panel / Floating Pill, stay hidden by default;
    // the user can still open the standalone panel on demand via "Legacy WAKU Panel".
    const unified = !!(window.CanonPorter && window.CanonPorter.registry);
    if (!unified) mount();
    window.addEventListener('message', ev => {
      const m = ev.data;
      if (ev.source !== window || !m || !m.__canonBridge) return;
      if (!unified && /TOGGLE_PANEL|SHOW_TAB/.test(m.type)) {
        if (m.type === 'SHOW_TAB' && host) host.style.display = '';
        else mount();
      }
    });
  })();
})();
