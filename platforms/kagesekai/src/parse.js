// KAGE Story Importer: archive parsing (story-fields.md, characters.md, kage.json, images).
(function () {
  'use strict';

  // Split a markdown file into blocks, ignoring "#" lines inside ``` fences.
  // Returns [{level, heading, fences:[text,...]}] in file order.
  function mdSections(md) {
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let cur = { level: 0, heading: '', fences: [], text: [] };
    out.push(cur);
    let inFence = false, buf = [];
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        if (inFence) { cur.fences.push(buf.join('\n')); buf = []; inFence = false; }
        else { inFence = true; buf = []; }
        continue;
      }
      if (inFence) { buf.push(line); continue; }
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) { cur = { level: m[1].length, heading: m[2].trim(), fences: [], text: [] }; out.push(cur); }
      else cur.text.push(line);
    }
    if (inFence) cur.fences.push(buf.join('\n'));
    return out;
  }

  const norm = s => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

  function parseStoryMd(md) {
    const story = { firstMessages: [] };
    for (const s of mdSections(md)) {
      if (s.level !== 2 || !s.fences.length) continue;
      const h = norm(s.heading), val = s.fences[0];
      if (h === 'title') story.title = val.trim();
      else if (h === 'plot summary') story.plotSummary = val;
      else if (h === 'plot') story.plotUser = val; // "Plot (User)"
      else if (h === 'prompt plot') story.promptPlot = val; // "Prompt Plot (AI)"
      else if (h === 'prompt guideline' || h === 'guideline') story.guideline = val;
      else if (h === 'ai reminder' || h === 'reminder') story.reminder = val;
      else if (h === 'ai output reminder' || h === 'output reminder') story.outputReminder = val;
      else if (h.startsWith('first message')) {
        const name = s.heading.split(/\s[—–-]\s/).slice(1).join(' - ').trim();
        story.firstMessages.push([name, val]);
      }
    }
    return story;
  }

  const FIELD = {
    'name': 'name', 'description summary': 'summary', 'summary': 'summary',
    'description': 'user', 'prompt description': 'ai', 'example dialogues': 'examples',
  };

  function parseCharsMd(md) {
    const secs = mdSections(md);
    let order = null;
    const head = secs.slice(0, 3).map(s => s.text.join('\n')).join('\n');
    const om = /in this order[^:]*:\s*([^\n]+)/i.exec(head);
    if (om) order = om[1].split(/\.\s|\.$|\(/)[0].split(',').map(x => x.trim()).filter(Boolean);
    const chars = [];
    let c = null;
    for (const s of secs) {
      if (s.level === 2) {
        const h = s.heading.replace(/^\d+[.)]\s*/, '');
        c = { heading: h, name: h.split(',')[0].replace(/["“”]/g, '').trim() };
        chars.push(c);
      } else if (s.level === 3 && c && s.fences.length) {
        const k = FIELD[norm(s.heading)];
        if (k) c[k] = k === 'name' ? s.fences[0].trim() : s.fences[0];
      }
    }
    return { order, chars: chars.filter(x => x.ai || x.summary) };
  }

  function tokens(s) { return norm(s).split(' ').filter(Boolean); }

  // Reorder characters by a list of short names ("Aurora", "Krane"...).
  function applyOrder(chars, order) {
    if (!order || !order.length) return chars.map(c => ({ ...c, key: tokens(c.name).slice(-1)[0] }));
    const left = chars.slice(), out = [];
    for (const o of order) {
      const t = norm(o);
      const i = left.findIndex(c => tokens(c.name).includes(t) || norm(c.heading).includes(t));
      if (i >= 0) out.push({ ...left.splice(i, 1)[0], key: t });
    }
    for (const c of left) out.push({ ...c, key: tokens(c.name).slice(-1)[0], unordered: true });
    return out;
  }

  // Image path -> {group, kind}. group: char key | 'backgrounds' | 'illustrations' | 'cover'.
  function classifyImage(path, cast) {
    const segs = path.split('/').filter(Boolean);
    const file = segs.pop();
    if (!/\.(webp|png|jpe?g|gif)$/i.test(file)) return null;
    if (segs.some(s => s.startsWith('_') || /^(hold|fail|borderline)$/i.test(s))) return null; // _hold, _work...
    let group = null, kind = 'visible', num = null;
    for (const s of segs) {
      const m = /^(\d+)_(.+)$/.exec(s);
      if (!m) continue;
      const rest = m[2].toLowerCase();
      if (/^(1_)?profile$/.test(s.toLowerCase()) || rest === 'profile') { kind = 'profile'; continue; }
      if (rest === 'visible') { kind = 'visible'; continue; }
      if (rest === 'hidden') { kind = 'hidden'; continue; }
      if (rest.includes('background')) { group = 'backgrounds'; continue; }
      if (rest.includes('illustration')) { group = 'illustrations'; continue; }
      if (rest.includes('cover')) { group = 'cover'; continue; }
      num = parseInt(m[1], 10);
      const t = norm(rest.replace(/_/g, ' '));
      const c = cast.find(c => c.key === t || tokens(c.name).includes(t));
      group = c ? c.key : (cast[num - 1] ? cast[num - 1].key : null);
    }
    if (!group) return null;
    return { group, kind, file, desc: file.replace(/\.[^.]+$/, '') };
  }

  window.KIMP_PARSE = { mdSections, parseStoryMd, parseCharsMd, applyOrder, classifyImage, norm, tokens };
})();
