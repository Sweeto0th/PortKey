// Canon Events · WAKU: archive parsing (fields.md, characters.md, images).
(function () {
  'use strict';

  // Markdown → blocks, ignoring "#" lines inside ``` fences.
  function mdSections(md) {
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let cur = { level: 0, heading: '', fences: [], text: [] }, inFence = false, buf = [];
    out.push(cur);
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        if (inFence) { cur.fences.push(buf.join('\n')); buf = []; inFence = false; } else { inFence = true; buf = []; }
        continue;
      }
      if (inFence) { buf.push(line); continue; }
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) { cur = { level: m[1].length, heading: m[2].trim(), fences: [], text: [] }; out.push(cur); } else cur.text.push(line);
    }
    if (inFence) cur.fences.push(buf.join('\n'));
    return out;
  }

  // "Prologue (HTML mode) (1747/10,000)" → "Prologue"; keeps "Example 1: Player Input".
  const clean = h => h.replace(/\s*\((?:[^()]*\d[^()]*|html[^()]*|text[^()]*)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
  const norm = s => clean(s).toLowerCase().replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const val = s => (s.fences.length ? s.fences[0] : null);

  // fields.md: ## sections, ### fields. Groups: Main, Opening (start 1), Start N, Dialogue Examples,
  // Stats, Commands, Keyword Notes, About.
  function parseFields(md) {
    const d = { fields: {}, starts: [{}], examples: [], stats: [], commands: [], notes: [], about: null };
    let sec = '', cmd = null, stat = null, startI = 0;
    for (const s of mdSections(md)) {
      if (s.level === 2) {
        sec = norm(s.heading); cmd = null; stat = null;
        const m = /^start (\d)/.exec(sec);
        startI = m ? +m[1] - 1 : (sec.startsWith('opening') ? 0 : startI);
        if (/^prompt/.test(sec) && val(s)) d.fields.prompt = val(s); // "## Prompt (12,000/12,000)" with the text right under it
        continue;
      }
      if (s.level !== 3) continue;
      const h = norm(s.heading), v = val(s), txt = s.text.join('\n').trim();
      if (sec.startsWith('command')) {
        if (h.startsWith('/')) { cmd = { name: h.slice(1).split(' ')[0] }; d.commands.push(cmd); }
        else if (cmd && v != null) cmd[h.startsWith('desc') ? 'description' : 'prompt'] = v;
      } else if (sec.startsWith('stat')) {
        const cr = /^(.*?)\s*change rule$/.exec(h);
        if (cr) { if (stat && v != null) stat.rule = v; }
        else {
          stat = { name: clean(s.heading) };
          const meta = txt.replace(/\*\*/g, '');
          const g = k => { const m = new RegExp(k + '\\s*:?\\s*(-?\\d+)', 'i').exec(meta); return m ? +m[1] : null; };
          const t = /type\s*:\s*(\w+)/i.exec(meta); if (t) stat.type = t[1];
          stat.min = g('Min'); stat.max = g('Max'); stat.start = g('Start');
          const lv = /(?:levels?|grades?)\s*:\s*([^·\n]*)/i.exec(meta);
          if (lv) stat.grades = lv[1].split(',').map(x => x.trim()).filter(Boolean);
          const sn = /start(?:ing)?(?:\s*(?:grade|value))?\s*:\s*([^·\n]*)/i.exec(meta);
          if (sn) stat.startName = sn[1].trim();
          const u = /unit\s*:\s*([^·\n]*)/i.exec(meta); stat.unit = u && !/blank/i.test(u[1]) ? u[1].trim() : '';
          d.stats.push(stat);
        }
      } else if (sec.startsWith('keyword')) {
        const m = /keywords?\s*:\s*(.*)$/i.exec(clean(s.heading));
        if (m && v != null) d.notes.push({ keywords: m[1].split(',').map(x => x.trim()).filter(Boolean), text: v });
      } else if (/example (\d)/.test(h)) {
        const i = +/example (\d)/.exec(h)[1] - 1;
        d.examples[i] = d.examples[i] || {};
        if (v != null) d.examples[i][/response/.test(h) ? 'response' : 'input'] = v;
      } else if (sec.startsWith('about')) {
        if (v != null) d.about = v;
      } else if (/^start|^opening/.test(sec)) {
        const st = d.starts[startI] = d.starts[startI] || {};
        const key = /suggested repl\w* (\d)/.test(h) ? 'reply' + /(\d)/.exec(h)[1] : h;
        if (v != null) st[key] = v;
      } else if (v != null) d.fields[h] = v;
    }
    return d;
  }

  // characters.md: "## Name", optional "- 1:1 scene requests: X" / "- Portrait: file", ### Role and Summary, ### Introduction.
  function parseCharacters(md) {
    const out = [];
    let c = null;
    for (const s of mdSections(md)) {
      if (s.level === 2) {
        c = { name: clean(s.heading), roleSummary: null, introduction: null, core: null, oneOnOne: null, portrait: null };
        const t = s.text.join('\n');
        const a = /1\s*:\s*1[^:\n]*:\s*\**\s*(never|once|sometimes|often)/i.exec(t); if (a) c.oneOnOne = a[1][0].toUpperCase() + a[1].slice(1).toLowerCase();
        const p = /portrait\s*:\s*`?([^`\n]+)`?/i.exec(t); if (p) c.portrait = p[1].trim();
        out.push(c);
      } else if (c && s.level === 3 && s.fences.length) {
        const h = norm(s.heading);
        if (h.startsWith('role')) c.roleSummary = s.fences[0];
        else if (h.startsWith('character core') || h === 'core') c.core = s.fences[0];
        else if (h.startsWith('intro')) c.introduction = s.fences[0];
      }
    }
    return out.filter(c => c.roleSummary || c.introduction);
  }

  window.CE_WAKU_PARSE = { mdSections, parseFields, parseCharacters, norm, clean };
})();
