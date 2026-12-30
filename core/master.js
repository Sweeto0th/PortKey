// Canon Events Story Porter — master archive reader (canon_master_v1)
// One story, one archive, five platforms. For the platform of the page it is loaded on, every field is
// taken from platforms/<platform>/ first and from core/ second. Nothing is ever cut: a text over the
// platform's limit is reported with its length, and the platform engine leaves it out.
//
//   master.json            platforms, publish settings per platform, image rules
//   core/*.md              story.md, starts.md, characters.md, notes.md, commands.md, stats.md
//   platforms/<id>/*.md    same headings; only what differs (isekaizero falls back to kagesekai, then core)
//   images/                cover/, characters/<Folder>/{profile,<mood>}.webp, characters/<Folder>/hidden/, backgrounds/, scenes/
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const FORMAT = "canon_master_v1";
  const PLATFORMS = ["ooc", "eka", "kagesekai", "isekaizero", "waku"];
  const LAYERS = { ooc: ["ooc"], eka: ["eka"], kagesekai: ["kagesekai"], isekaizero: ["isekaizero", "kagesekai"], waku: ["waku"] };
  const NAMES = { ooc: "OOC", eka: "EKA", kagesekai: "KAGESEKAI", isekaizero: "ISEKAI ZERO", waku: "WAKU" };

  const cp = (s) => [...String(s || "")].length; // characters as the editors count them
  const u16 = (s) => String(s || "").length;
  const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;
  const lower = (s) => String(s || "").trim().toLowerCase();
  const slug = (s) => lower(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "story";
  const norm = (s) => lower(s).replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

  // ---------- markdown ----------
  // "## Heading" sections; a fence closes only on a fence at least as long as the one that opened it,
  // so a body can hold ``` blocks when it is wrapped in ````.
  function mdSections(md) {
    const lines = String(md || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let cur = { level: 0, heading: "", fences: [], text: [] };
    out.push(cur);
    let open = 0, buf = [], inComment = false;
    for (const line of lines) {
      const f = /^\s*(`{3,})(.*)$/.exec(line);
      if (open) {
        if (f && f[1].length >= open && !f[2].trim()) { cur.fences.push(buf.join("\n")); buf = []; open = 0; }
        else buf.push(line);
        continue;
      }
      if (inComment) { if (line.includes("-->")) inComment = false; continue; }
      if (/^\s*<!--/.test(line)) { if (!line.includes("-->")) inComment = true; continue; }
      if (f) { open = f[1].length; buf = []; continue; }
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) { cur = { level: m[1].length, heading: m[2].trim(), fences: [], text: [] }; out.push(cur); }
      else cur.text.push(line);
    }
    if (open) cur.fences.push(buf.join("\n"));
    return out;
  }
  const body = (s) => (s.fences.length ? s.fences[0] : null);
  const meta = (s, key) => { const m = new RegExp("^\\s*[-*]?\\s*" + key + "\\s*:\\s*(.+)$", "im").exec(s.text.join("\n")); return m ? m[1].trim() : null; };
  const bullets = (s) => s.text.map((l) => /^\s*[-*]\s+(.*)$/.exec(l)).filter(Boolean).map((m) => m[1].trim()).filter(Boolean);
  const list = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);

  const SCALARS = {
    "title": "title", "story name": "title",
    "one line hook": "hook", "hook": "hook", "one line introduction": "hook", "short summary": "hook", "plot summary": "hook", "summary": "hook",
    "description": "description", "story description": "description", "plot": "description", "story introduction": "description",
    "prompt": "prompt", "prompt plot": "prompt", "story details": "prompt",
    "prompt guideline": "guideline", "guideline": "guideline",
    "ai reminder": "reminder", "reminder": "reminder",
    "ai output reminder": "outputReminder", "output reminder": "outputReminder",
    "direction": "direction", "player name": "playerName", "player role": "playerRole",
  };
  const START_FIELDS = { "prologue": "prologue", "first message": "prologue", "opening context": "context", "opening scene": "context", "opening prompt": "context", "starting context": "context", "play guide": "guide", "replies": "replies", "suggested replies": "replies", "response suggestions": "replies" };
  const CHAR_FIELDS = { "card summary": "card", "description summary": "card", "public description": "public", "description": "public", "introduction": "public", "ai description": "ai", "prompt description": "ai", "short ai description": "short", "character core": "core", "core": "core", "role and summary": "short", "example dialogues": "examples", "examples": "examples" };

  // One layer (core, or one platforms/<id> folder) → { scalars, starts, chars, notes, commands, stats, examples }
  function parseLayer(files, where) {
    const L = { where, scalars: {}, starts: {}, chars: [], notes: null, commands: null, stats: null, examples: null };
    for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
      const stem = lower(f.name.split("/").pop().replace(/\.md$/i, ""));
      if (/^readme/.test(stem)) continue;
      const secs = mdSections(f.text);
      const kind = /^start/.test(stem) ? "starts" : /^(character|cast)/.test(stem) ? "chars" : /^(note|keyword)/.test(stem) ? "notes" : /^command/.test(stem) ? "commands" : /^stat/.test(stem) ? "stats" : "story";
      let cur = null, group = "";
      for (const s of secs) {
        const h = norm(s.heading);
        if (s.level === 1) continue;
        if (kind === "story") {
          if (s.level === 2) {
            group = h;
            const k = SCALARS[h];
            if (k && body(s) != null) L.scalars[k] = body(s);
            else if (/^dialogue example|^examples?$/.test(h)) { L.examples = L.examples || []; }
          } else if (s.level === 3 && /^(dialogue )?example/.test(group) && body(s) != null) {
            (L.examples = L.examples || []).push({ input: meta(s, "input") || "", response: body(s) });
          }
        } else if (kind === "starts") {
          if (s.level === 2) {
            const m = /^start\s*(\d+)/i.exec(s.heading);
            const i = m ? +m[1] : Object.keys(L.starts).length + 1;
            cur = L.starts[i] = L.starts[i] || {};
            const nm = s.heading.split(/\s[—–-]\s|:\s/).slice(1).join(" - ").trim();
            if (nm) cur.name = nm;
          } else if (s.level === 3 && cur) {
            const k = START_FIELDS[h];
            if (k === "replies") { const b = bullets(s); if (b.length) cur.replies = b; else if (body(s) != null) cur.replies = body(s).split("\n").map((x) => x.trim()).filter(Boolean); }
            else if (k && body(s) != null) cur[k] = body(s);
          }
        } else if (kind === "chars") {
          if (s.level === 2) {
            cur = { name: s.heading.replace(/^\d+[.)]\s*/, "").trim(), f: {} };
            const kw = meta(s, "keywords"); if (kw) cur.keywords = list(kw);
            const fo = meta(s, "folder"); if (fo) cur.folder = fo;
            const one = meta(s, "1\\s*:\\s*1[^:\\n]*"); if (one) cur.oneOnOne = one.replace(/\*/g, "").trim();
            L.chars.push(cur);
          } else if (s.level === 3 && cur) { const k = CHAR_FIELDS[h]; if (k && body(s) != null) cur.f[k] = body(s); }
        } else if (kind === "notes") {
          if (s.level === 2 && body(s) != null) {
            const kw = meta(s, "keywords");
            (L.notes = L.notes || []).push({ title: s.heading.replace(/^\d+[.)]\s*/, "").trim(), keywords: kw ? list(kw) : [], starts: meta(s, "starts") || "all", text: body(s) });
          } else if (s.level === 2) L.notes = L.notes || [];
        } else if (kind === "commands") {
          if (s.level === 2 && body(s) != null) (L.commands = L.commands || []).push({ name: s.heading.replace(/^[/!]+/, "").trim(), description: meta(s, "description") || "", prompt: body(s) });
        } else if (kind === "stats") {
          if (s.level === 2) {
            const t = s.text.join("\n").replace(/\*\*/g, "");
            const g = (k) => { const m = new RegExp(k + "\\s*:\\s*(-?\\d+)", "i").exec(t); return m ? +m[1] : null; };
            const st = { name: s.heading.trim(), rule: body(s) || "", type: (/type\s*:\s*(\w+)/i.exec(t) || [])[1] || "Score", min: g("Min"), max: g("Max"), start: g("Start"), unit: "" };
            const lv = /(?:levels?|grades?)\s*:\s*([^·\n]*)/i.exec(t); if (lv) st.grades = list(lv[1]);
            const sn = /start\s*:\s*([^·\n]*)/i.exec(t); if (sn) st.startName = sn[1].trim();
            const u = /unit\s*:\s*([^·\n]*)/i.exec(t); if (u && !/blank/i.test(u[1])) st.unit = u[1].trim();
            (L.stats = L.stats || []).push(st);
          }
        }
      }
    }
    return L;
  }

  // ---------- resolve for one platform ----------
  function resolve(M, platform) {
    const order = (LAYERS[platform] || [platform]).map((p) => M.layers[p]).filter(Boolean).concat([M.layers.core]);
    const src = {};
    const R = { platform, src, starts: [], chars: [] };
    for (const k of new Set(Object.values(SCALARS))) {
      const L = order.find((l) => l.scalars[k] != null);
      if (L) { R[k] = L.scalars[k]; src[k] = L.where; }
    }
    const idx = [...new Set(order.flatMap((l) => Object.keys(l.starts).map(Number)))].sort((a, b) => a - b);
    for (const i of idx) {
      const st = { n: i, src: {} };
      for (const k of ["name", "prologue", "context", "guide", "replies"]) {
        const L = order.find((l) => l.starts[i] && l.starts[i][k] != null);
        if (L) { st[k] = L.starts[i][k]; st.src[k] = L.where; }
      }
      R.starts.push(st);
    }
    const key = (n) => norm(n);
    const names = [];
    for (const L of order.slice().reverse()) for (const c of L.chars) if (!names.some((n) => key(n) === key(c.name))) names.push(c.name);
    // core order first, then characters that exist only in an override layer
    for (const name of names) {
      const c = { name, src: {} };
      for (const k of ["card", "public", "ai", "short", "core", "examples"]) {
        const L = order.find((l) => l.chars.some((x) => key(x.name) === key(name) && x.f[k] != null));
        if (L) { c[k] = L.chars.find((x) => key(x.name) === key(name)).f[k]; c.src[k] = L.where; }
      }
      for (const k of ["keywords", "folder", "oneOnOne"]) {
        const L = order.find((l) => l.chars.some((x) => key(x.name) === key(name) && x[k] != null));
        if (L) c[k] = L.chars.find((x) => key(x.name) === key(name))[k];
      }
      c.folder = c.folder || name.split(/\s+/)[0];
      R.chars.push(c);
    }
    for (const k of ["notes", "commands", "stats", "examples"]) {
      const L = order.find((l) => l[k] && l[k].length);
      R[k] = L ? L[k] : []; if (L) src[k] = L.where;
    }
    const pub = M.meta.publish || {};
    const own = Object.assign({}, pub[platform] || {});
    R.publish = Object.assign({ audience: pub.audience || "", tags: pub.tags || [] }, own);
    R.characterNotes = !(M.meta.characterNotes && M.meta.characterNotes[platform] === false);
    return R;
  }

  // ---------- images ----------
  const glob = (g) => new RegExp("^" + String(g).split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "$", "i");
  const matches = (rules, rel) => (rules || []).some((g) => glob(g).test(rel));
  function classify(rel) {
    const p = rel.split("/"), file = p[p.length - 1], base = file.replace(/\.[^.]+$/, ""), ext = (/\.[^.]+$/.exec(file) || [".webp"])[0];
    if (/^cover$/i.test(p[0])) return { type: "cover", base, ext };
    if (/^characters?$/i.test(p[0]) && p.length >= 3) {
      if (p.length >= 4 && /^hidden$/i.test(p[2])) return { type: "hidden", folder: p[1], mood: base, ext };
      return { type: /^profile$/i.test(base) ? "profile" : "mood", folder: p[1], mood: base, ext };
    }
    if (/^backgrounds?$/i.test(p[0])) return { type: "background", base, ext };
    if (/^(scenes?|illustrations?)$/i.test(p[0])) return { type: "scene", base, ext };
    return null;
  }
  const clean = (s) => String(s || "").replace(/_/g, " ").replace(/[\\/{}:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();

  // Returns the images this platform gets, each with the name that platform needs.
  function planImages(M, R) {
    const p = R.platform, im = M.meta.images || {};
    const hiddenOn = im.hiddenOn || ["kagesekai"];
    const skip = (im.skip || {})[p] || [], rename = (im.rename || {})[p] || {};
    const desc = im.descriptions || {};
    const plan = [], notes = [];
    const moodsOf = {};
    for (const f of M.images) { const c = classify(f.rel); if (c && c.type === "mood") (moodsOf[lower(c.folder)] = moodsOf[lower(c.folder)] || []).push(lower(c.mood)); }
    let skipped = 0, hiddenOut = 0, longDesc = 0;
    for (const f of M.images) {
      const c = classify(f.rel);
      if (!c) { notes.push("Image outside the known folders, not used: " + f.rel); continue; }
      if (matches(skip, f.rel)) { skipped++; continue; }
      if (c.type === "hidden" && !hiddenOn.includes(p)) { hiddenOut++; continue; }
      const rn = Object.keys(rename).find((g) => glob(g).test(f.rel));
      if (rn && c.mood != null) c.mood = rename[rn]; else if (rn) c.base = rename[rn];
      let d = desc[f.rel] || "";
      if (p === "eka" && cp(d) > 100) { d = ""; longDesc++; }
      const row = { rel: f.rel, entry: f, description: d };
      const who = c.folder ? clean(c.folder) : "";
      if (p === "kagesekai" || p === "isekaizero") {
        row.kage = c; // placed in UPLOAD/ by buildKageZip
      } else if (c.type === "cover") {
        row.kind = "cover"; row.filename = (/^cover/i.test(c.base) ? c.base : "cover_" + c.base) + c.ext;
      } else if (p === "waku") {
        row.kind = c.type === "background" ? "background" : "gallery";
        row.filename = (c.type === "background" ? "bg_" + clean(c.base) : c.type === "scene" ? clean(c.base) : who + "_" + clean(c.mood)) + c.ext;
        if (c.type === "profile") row.portraitOf = c.folder;
      } else { // ooc, eka: <Category>_<situation>
        row.kind = "gallery";
        if (c.type === "profile") {
          if ((moodsOf[lower(c.folder)] || []).includes("default") || Object.keys(rename).some((g) => rename[g] === "default" && glob(g).test("characters/" + c.folder + "/x.webp".replace("x", "calm")))) { skipped++; continue; }
          row.filename = who + "_default" + c.ext;
        } else if (c.type === "background") row.filename = "Place_" + clean(c.base) + c.ext;
        else if (c.type === "scene") row.filename = "Scene_" + clean(c.base) + c.ext;
        else row.filename = who + "_" + clean(c.mood) + c.ext;
      }
      plan.push(row);
    }
    if (hiddenOut) notes.push(hiddenOut + " hidden image(s) stay off " + NAMES[p] + " (add it to images.hiddenOn in master.json to send them).");
    if (longDesc) notes.push(longDesc + " image description(s) over 100 characters are not sent to EKA; the images still go in, placed by file name.");
    if (skipped) notes.push(skipped + " image(s) left out by master.json rules or because a default image already exists.");
    return { plan, notes };
  }

  // ---------- the check ----------
  const LIM = {
    ooc: { title: 50, hook: 50, description: 2000, prompt: 12000, starts: 3, startName: 25, prologue: 2000, context: 2000, guide: 1000, replies: 3, reply: 400, notes: 20, note: 800, keys: 5, commands: 20, cmdName: 20, cmdDesc: 60, cmdBody: 800, tags: 10, imgMB: 2, grid: 80, images: 1600 },
    eka: { title: 50, hook: 50, description: 4000, prompt: 12000, starts: 10, startName: 25, prologue: 2000, context: 2000, guide: 1000, replies: 3, reply: 400, notes: 20, note: 800, keys: 5, key: 20, commands: 20, cmdName: 20, cmdDesc: 60, cmdBody: 800, tags: 15, tag: 20, grid: 80, images: 1600, imgName: 30, imgDesc: 100 },
    waku: { title: 50, hook: 100, description: null, direction: 6000, charCore: 500, prompt: 12000, starts: 3, startName: 60, prologue: 2000, prologueHtml: 10000, context: 1000, guide: 1000, replies: 3, reply: 200, notes: 20, note: 1000, keys: 5, key: 30, commands: 20, cmdName: 24, cmdDesc: 120, cmdBody: 2000, tags: 10, tag: 20, charName: 40, charShort: 500, charIntro: 1000, charIntroHtml: 10000, stats: 7, statName: 20, statRule: 1000, examples: 3, example: 500, covers: 13 },
    kagesekai: { hookWords: 20, cardWords: 30, outputReminderChars: 400 },
  };
  LIM.isekaizero = LIM.kagesekai;
  const isHtml = (v) => /<\/?[a-z][^>]*>/i.test(v || "");

  function check(M, R, images) {
    const p = R.platform, L = LIM[p], rows = [];
    const add = (field, value, limit, opt = {}) => {
      const n = opt.count ? opt.count(value) : cp(value);
      const row = { field, len: value == null ? 0 : n, limit: limit || null, unit: opt.unit || "chars", source: opt.source || "", status: "ok", note: opt.note || "" };
      if (value == null || value === "") row.status = opt.required ? "missing" : "empty";
      else if (limit && n > limit) row.status = "over";
      rows.push(row); return row;
    };
    const info = (field, status, note) => rows.push({ field, len: 0, limit: null, unit: "", source: "", status, note });
    const S = R.src;
    const kage = p === "kagesekai" || p === "isekaizero";

    add("Title", R.title, L.title, { source: S.title, required: true });
    if (p === "ooc" && R.title && /[^\p{L}\p{N} ]/u.test(R.title)) info("Title", "over", "OOC accepts letters and numbers only: " + R.title.replace(/[\p{L}\p{N} ]/gu, "").slice(0, 10));
    if (kage) add("Plot Summary (hook)", R.hook, L.hookWords, { source: S.hook, count: words, unit: "words", required: true });
    else add("One-line hook", R.hook, L.hook, { source: S.hook, required: true });
    add(kage ? "Plot (User)" : "Description", R.description, L.description, { source: S.description, count: p === "eka" ? u16 : cp });
    if (kage && /https?:\/\/(?!s3\.alterworld\.ai)/i.test(R.description || "")) info("Plot (User)", "over", "has external links; the site refuses to save them");
    add(kage ? "Prompt Plot (AI)" : "Prompt", R.prompt, L.prompt, { source: S.prompt, required: true, count: p === "eka" || p === "ooc" ? u16 : cp });
    if (kage) {
      add("Prompt Guideline", R.guideline, null, { source: S.guideline });
      add("AI Reminder", R.reminder, null, { source: S.reminder });
      const r = add("AI Output Reminder", R.outputReminder, L.outputReminderChars, { source: S.outputReminder });
      if (r.status !== "empty") r.note = "limit is 100 tokens; " + L.outputReminderChars + " characters is an estimate, check the live counter";
      const bad = [R.prompt, R.guideline, R.reminder, R.outputReminder, R.description].concat(R.starts.map((s) => s.prologue)).join("\n").match(/\{\{(?!user\}\})[^}]*\}\}/g);
      if (bad) info("Template variables", "over", "only lowercase {{user}} works: " + [...new Set(bad)].slice(0, 5).join(" "));
    } else for (const k of ["guideline", "reminder", "outputReminder"]) if (R[k]) info({ guideline: "Prompt Guideline", reminder: "AI Reminder", outputReminder: "AI Output Reminder" }[k], "unused", "KAGESEKAI / ISEKAI ZERO field; not used on " + NAMES[p]);

    if (!kage && R.starts.length > L.starts) info("Starts", "over", R.starts.length + " starts, " + NAMES[p] + " takes " + L.starts);
    R.starts.forEach((s, i) => {
      const t = "Start " + s.n + ": ";
      if (kage) { add(t + "First Message", s.prologue, null, { source: s.src.prologue, required: true }); if (s.context || s.guide || (s.replies || []).length) info(t + "opening context, play guide, replies", "unused", "no such fields on " + NAMES[p]); return; }
      if (i >= L.starts) return;
      const c16 = p === "eka" ? u16 : cp;
      add(t + "name", s.name, L.startName, { source: s.src.name, count: c16 });
      add(t + "prologue", s.prologue, p === "waku" && isHtml(s.prologue) ? L.prologueHtml : L.prologue, { source: s.src.prologue, count: c16, required: true });
      add(t + "opening context", s.context, L.context, { source: s.src.context, count: c16 });
      if (s.guide != null) { if (i > 0 && p !== "ooc") info(t + "play guide", "unused", "shared by all starts on " + NAMES[p] + "; Start 1's is used"); else add(t + "play guide", s.guide, L.guide, { source: s.src.guide, count: c16 }); }
      (s.replies || []).forEach((r, j) => { if (j >= L.replies) info(t + "reply " + (j + 1), "over", "only " + L.replies + " replies fit"); else add(t + "reply " + (j + 1), r, L.reply, { source: s.src.replies, count: c16 }); });
    });

    // characters
    if (kage) R.chars.forEach((c) => {
      add(c.name + ": card summary", c.card, L.cardWords, { source: c.src.card, count: words, unit: "words", required: true });
      add(c.name + ": AI description", c.ai, null, { source: c.src.ai, required: true });
      if (!c.public) info(c.name + ": public description", "empty", "");
    });
    else if (p === "waku") R.chars.forEach((c) => {
      add(c.name + ": name", c.name, L.charName);
      add(c.name + ": short AI description", c.short, L.charShort, { source: c.src.short, required: true, note: "WAKU Profile & personality, which players can read" });
      if (c.core) add(c.name + ": character core", c.core, L.charCore, { source: c.src.core, note: "hidden from players" });
      add(c.name + ": introduction", c.public, isHtml(c.public) ? L.charIntroHtml : L.charIntro, { source: c.src.public });
    });
    const notes = noteList(R);
    if (!kage) {
      if (notes.length > L.notes) info("Keyword notes", "over", notes.length + " notes (" + R.notes.length + " written" + (notes.length > R.notes.length ? " + " + (notes.length - R.notes.length) + " from characters" : "") + "), " + NAMES[p] + " takes " + L.notes);
      notes.forEach((n) => {
        const r = add("Note " + n.title, n.text, L.note, { source: n.source, required: true });
        if (!n.keywords.length) { r.status = "missing"; r.note = "no keywords"; }
        else if (n.keywords.length > L.keys) { r.status = "over"; r.note = n.keywords.length + " keywords, max " + L.keys; }
        else if (L.key && n.keywords.some((k) => cp(k) > L.key)) { r.status = "over"; r.note = "a keyword is over " + L.key; }
      });
      if (R.commands.length > L.commands) info("Commands", "over", R.commands.length + ", max " + L.commands);
      R.commands.forEach((c) => {
        add("/" + c.name + ": name", c.name, L.cmdName, { source: S.commands });
        if (p === "waku" && !/^[\p{L}\p{N}_-]{1,24}$/u.test(c.name)) info("/" + c.name, "over", "WAKU names: letters, numbers, _ and - only");
        add("/" + c.name + ": description", c.description, L.cmdDesc, { source: S.commands });
        add("/" + c.name + ": body", c.prompt, L.cmdBody, { source: S.commands, required: true });
      });
    } else {
      if (R.notes.length) info("Keyword notes", "manual", R.notes.length + " notes: add them to the Codex by hand");
      if (R.commands.length) info("Commands", "unused", "no commands on " + NAMES[p]);
    }
    if (p === "waku") {
      if (R.stats.length > L.stats) info("Stats", "over", R.stats.length + ", max " + L.stats);
      R.stats.forEach((s) => { add("Stat " + s.name + ": name", s.name, L.statName, { source: S.stats }); add("Stat " + s.name + ": rule", s.rule, L.statRule, { source: S.stats, required: true }); });
      R.examples.forEach((e, i) => { add("Example " + (i + 1) + ": input", e.input, L.example); add("Example " + (i + 1) + ": response", e.response, L.example); });
    } else if (R.stats.length) info("Stats", p === "ooc" ? "manual" : "unused", p === "ooc" ? R.stats.length + " stats: add them on the Stat step by hand" : "no stat fields on " + NAMES[p] + "; keep the STATUS line in the prompt");

    // publish
    const P = R.publish, tags = P.tags || [];
    if (L.tags && tags.length > L.tags) info("Tags", "over", tags.length + " tags, max " + L.tags + "; the rest are left out");
    if (L.tag) tags.filter((t) => cp(t) > L.tag).forEach((t) => info("Tag " + t, "over", "over " + L.tag + " characters"));
    if (p === "eka" && P.genre && tags.some((t) => lower(t) === lower(P.genre))) info("Tags", "over", "a tag equal to the genre (" + P.genre + ") is refused by EKA");
    if (p === "waku") {
      if (!P.genre || lower(P.genre) === "nsfw") info("Genre", "manual", P.genre ? "WAKU no longer accepts NSFW as a genre; put the real one in publish.waku.genre or pick it on the Publish step" : "pick one on the Publish step");
      if (lower(P.genre) === "fan-fiction") info("Original work", "manual", "fan fiction needs the original work and its consent box, on the Publish step");
      if (R.direction) add("Direction", R.direction, L.direction, { source: S.direction });
    }
    if (p === "ooc") info("Genre", "manual", "pick " + (P.genre || "the genre") + " on the Publish step");
    info("Visibility", "manual", "never set by the extension");

    // images
    const plan = images.plan;
    if (p === "ooc" || p === "eka") {
      const g = plan.filter((r) => r.kind === "gallery");
      const cats = new Set(), sits = new Set();
      g.forEach((r) => { const b = r.filename.replace(/\.[^.]+$/, ""); const i = p === "ooc" ? b.indexOf("_") : b.lastIndexOf("_"); cats.add(lower(b.slice(0, i))); sits.add(lower(b.slice(i + 1))); });
      const row = { field: "Image grid (characters + moods)", len: cats.size + sits.size, limit: L.grid, unit: "names", source: "", status: cats.size + sits.size > L.grid ? "over" : "ok", note: cats.size + " + " + sits.size };
      rows.push(row);
      if (g.length > L.images) info("Images", "over", g.length + ", max " + L.images);
      const seen = {}; g.forEach((r) => { const k = lower(r.filename.replace(/\.[^.]+$/, "")); (seen[k] = seen[k] || []).push(r.rel); });
      Object.values(seen).filter((v) => v.length > 1).slice(0, 10).forEach((v) => info("Image slot", "over", "two files land on the same slot: " + v.join(" + ")));
      if (L.imgName) g.filter((r) => { const b = r.filename.replace(/\.[^.]+$/, ""); const i = b.lastIndexOf("_"); return cp(b.slice(0, i)) > L.imgName || cp(b.slice(i + 1)) > L.imgName; }).slice(0, 10).forEach((r) => info("Image " + r.filename, "over", "a name over " + L.imgName));
      if (L.imgMB) g.filter((r) => r.size > L.imgMB * 1048576).slice(0, 20).forEach((r) => info("Image " + r.filename, "over", "over " + L.imgMB + " MB"));
    }
    if (p === "waku") { const cv = plan.filter((r) => r.kind === "cover").length; if (cv > L.covers) info("Covers", "over", cv + ", max " + L.covers); R.chars.filter((c) => !plan.some((r) => r.portraitOf && lower(r.portraitOf) === lower(c.folder))).forEach((c) => info(c.name + ": portrait", "empty", "no images/characters/" + c.folder + "/profile.*")); }
    if (!plan.some((r) => (r.kind === "cover") || (r.kage && r.kage.type === "cover"))) info("Cover", "missing", "no file in images/cover/");
    images.notes.forEach((n) => info("Images", "note", n));
    return rows;
  }

  // notes for OOC / EKA / WAKU: the written notes, plus one per character from its Short AI description (unless turned off; never on WAKU, which has a real cast)
  function noteList(R) {
    const out = R.notes.map((n) => ({ title: n.title, keywords: n.keywords.length ? n.keywords : [n.title], starts: n.starts, text: n.text, source: R.src.notes }));
    if (R.characterNotes && (R.platform === "ooc" || R.platform === "eka")) for (const c of R.chars) {
      if (!c.short) continue;
      if (out.some((n) => lower(n.title) === lower(c.name))) continue;
      out.push({ title: c.name, keywords: c.keywords && c.keywords.length ? c.keywords : [c.name.split(/\s+/)[0]], starts: "all", text: c.short, source: c.src.short, fromCharacter: true });
    }
    return out;
  }

  // ---------- per-platform output ----------
  function toCanon(M, R) {
    const p = R.platform, P = R.publish;
    const adult = p === "ooc" ? !!P.adult : /nsfw|18|mature|m17/i.test(P.rating || "");
    const pkg = {
      schema: "canon_story_package_v2", exportedAt: new Date().toISOString(), sourcePlatform: "master", sourceUrl: "", sourceStudio: "Master archive → " + NAMES[p],
      storyId: (M.meta.id || slug(R.title)) + "--" + p,
      profile: { storyName: R.title || "", oneLineIntro: R.hook || "", coverFile: "" },
      basicSettings: { promptTemplate: "Custom Prompt", prompt: R.prompt || "", guideline: "", aiReminder: "", outputReminder: "" },
      intro: { scenarios: R.starts.map((s) => ({ name: s.name || "", prologue: s.prologue || "", openingScene: s.context || "", playGuide: s.guide || "", suggestions: (s.replies || []).slice() })) },
      characters: [],
      keywordBook: noteList(R).map((n) => {
        const all = /^all$/i.test(n.starts || "all");
        const idx = all ? [] : list(n.starts).map((x) => parseInt(x, 10) - 1).filter((x) => x >= 0);
        return { title: n.title, body: n.text, keywords: n.keywords, scopeMode: all ? "all" : "custom", scopes: all ? ["ALL"] : idx.map((i) => "S" + (i + 1)), scopeIndices: all ? undefined : idx, priority: true, tier: "city" };
      }),
      slashCommands: R.commands.map((c) => ({ name: c.name, description: c.description || "", promptBody: c.prompt })),
      media: [],
      publish: { storyDescription: R.description || "", genre: P.genre || "", targetAudience: P.audience || "", recommendedMode: "Superb", hashtags: (P.tags || []).slice(), ageRestriction: adult ? "Not suitable for minors under 18" : "All ages", visibility: "Private" },
    };
    return pkg;
  }

  async function buildKageZip(M, R, images) {
    const p = R.platform, P = R.publish, z = new window.JSZip();
    z.file("story/story.json", JSON.stringify({
      title: R.title || "", plot_summary: R.hook || "", plot_user: R.description || "", prompt_plot: R.prompt || "",
      guideline: R.guideline || "", reminder: R.reminder || "", output_reminder: R.outputReminder || "",
      first_messages: R.starts.map((s) => [s.name || "", s.prologue || ""]),
    }, null, 1));
    z.file("story/characters.json", JSON.stringify(R.chars.filter((c) => c.ai || c.card).map((c) => ({ name: c.name, summary: c.card || "", user: c.public || "", ai: c.ai || "", examples: c.examples || "" })), null, 1));
    const kage = { tags: (P.tags || []).slice(), saveEvery: 3, order: R.chars.map((c) => c.name.split(/\s+/)[0]) };
    if (P.category) kage.category = P.category;
    if (P.mediaPicker) kage.mediaPicker = P.mediaPicker;
    if (p === "isekaizero") { kage.izRating = P.rating || ""; kage.izCharacterRating = P.characterRating || P.rating || ""; }
    else { if (P.rating) kage.rating = P.rating; if (P.characterRating) kage.characterRating = P.characterRating; if (P.secretMode != null) kage.secretMode = !!P.secretMode; if (P.characterSecretMode != null) kage.characterSecretMode = !!P.characterSecretMode; }
    const used = new Set();
    const uniq = (path) => { let q = path, i = 2; while (used.has(lower(q))) q = path.replace(/(\.[^.]+)$/, " " + i++ + "$1"); used.add(lower(q)); return q; };
    for (const r of images.plan) {
      const c = r.kage; if (!c) continue;
      const blob = await r.entry.blob();
      let dir, name;
      if (c.type === "cover") { dir = "00_story_cover"; name = clean(c.base) + c.ext; if (!kage.cover) kage.cover = name; }
      else if (c.type === "background") { dir = "90_backgrounds"; name = clean(r.description || c.base) + c.ext; }
      else if (c.type === "scene") { dir = "91_illustrations"; name = clean(r.description || c.base) + c.ext; }
      else {
        const i = R.chars.findIndex((x) => lower(x.folder) === lower(c.folder) || lower(x.name) === lower(c.folder));
        if (i < 0) continue;
        dir = String(i + 1).padStart(2, "0") + "_" + slug(R.chars[i].name.split(/\s+/)[0]) + "/" + (c.type === "profile" ? "1_profile" : c.type === "hidden" ? "3_hidden" : "2_visible");
        // the file name becomes the Short Description on KAGESEKAI / ISEKAI ZERO
        name = clean(r.description || (c.type === "profile" ? "Profile - " + R.chars[i].name : c.mood + " - " + R.chars[i].name)) + c.ext;
      }
      z.file(uniq("story/UPLOAD/" + dir + "/" + name), blob);
    }
    z.file("story/kage.json", JSON.stringify(kage, null, 1));
    const blob = await z.generateAsync({ type: "blob" });
    return { name: (M.meta.id || slug(R.title)) + "_" + p + ".zip", blob };
  }

  async function toWaku(M, R, images) {
    const P = R.publish;
    const d = {
      fields: { title: R.title || "", summary: R.hook || "", prompt: R.prompt || "", hashtags: (P.tags || []).join(", "), "content rating": P.rating || "", audience: P.audience || "", genre: P.genre || "" },
      starts: R.starts.slice(0, 3).map((s) => { const o = {}; if (s.name) o["opening title"] = s.name; if (s.prologue) o.prologue = s.prologue; if (s.context) o["starting context"] = s.context; if (s.guide) o["play guide"] = s.guide; (s.replies || []).slice(0, 3).forEach((r, i) => { o["reply" + (i + 1)] = r; }); return o; }),
      examples: R.examples.slice(), stats: R.stats.slice(),
      commands: R.commands.map((c) => ({ name: c.name, description: c.description || "", prompt: c.prompt })),
      notes: R.notes.map((n) => ({ keywords: n.keywords.length ? n.keywords : [n.title], text: n.text })),
      about: R.description || null,
      characters: R.chars.filter((c) => c.short || c.public).map((c) => {
        const pr = images.plan.find((r) => r.portraitOf && lower(r.portraitOf) === lower(c.folder));
        return { name: c.name, roleSummary: c.short || null, introduction: c.public || null, core: c.core || null, oneOnOne: c.oneOnOne || null, portrait: pr ? pr.filename : null };
      }),
    };
    if (R.direction) d.fields.direction = R.direction;
    if (R.starts[0]) { if (R.playerName) d.starts[0]["player character name"] = R.playerName; if (R.playerRole) d.starts[0]["player role"] = R.playerRole; }
    const rows = [];
    for (const r of images.plan) { const b = await r.entry.blob(); rows.push({ name: r.filename, blob: b, type: b.type || (/\.png$/i.test(r.filename) ? "image/png" : /\.jpe?g$/i.test(r.filename) ? "image/jpeg" : "image/webp") }); }
    return { d, rows };
  }

  // ---------- loading ----------
  function findRoot(zip) {
    let root = null;
    zip.forEach((path, e) => { if (!e.dir && /(^|\/)master\.json$/i.test(path) && !/__MACOSX/.test(path)) { const r = path.replace(/master\.json$/i, ""); if (root == null || r.length < root.length) root = r; } });
    return root;
  }
  async function read(zip) {
    const root = findRoot(zip);
    if (root == null) return null;
    let meta;
    try { meta = JSON.parse((await zip.file(root + "master.json").async("string")).replace(/^\uFEFF/, "")); } catch (e) { throw new Error("master.json is not valid JSON: " + e.message); }
    if (meta.format !== FORMAT) return null;
    const files = { core: [] }, images = [];
    const jobs = [];
    zip.forEach((path, e) => {
      if (e.dir || !path.startsWith(root) || /__MACOSX/.test(path)) return;
      const rel = path.slice(root.length), seg = rel.split("/");
      if (seg.some((s) => s.startsWith("_"))) return;
      if (/\.md$/i.test(rel) && /^core$/i.test(seg[0])) jobs.push(e.async("string").then((t) => files.core.push({ name: rel, text: t })));
      else if (/\.md$/i.test(rel) && /^platforms$/i.test(seg[0]) && seg.length >= 3) { const p = lower(seg[1]); files[p] = files[p] || []; jobs.push(e.async("string").then((t) => files[p].push({ name: rel, text: t }))); }
      else if (/^images$/i.test(seg[0]) && /\.(webp|png|jpe?g|gif|avif)$/i.test(rel)) images.push({ rel: seg.slice(1).join("/"), size: (e._data && e._data.uncompressedSize) || 0, blob: () => e.async("blob") });
    });
    await Promise.all(jobs);
    const layers = {};
    for (const k of Object.keys(files)) layers[k] = parseLayer(files[k], k === "core" ? "core" : "platforms/" + k);
    images.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
    return { meta, layers, images };
  }

  function summarize(rows, platform) {
    const n = (s) => rows.filter((r) => r.status === s).length;
    const log = [];
    const over = rows.filter((r) => r.status === "over"), missing = rows.filter((r) => r.status === "missing"), manual = rows.filter((r) => r.status === "manual" && r.field !== "Visibility");
    log.push({ msg: `Master check for ${NAMES[platform]}: ${n("ok")} fields fit, ${over.length} over the limit, ${missing.length} missing, ${manual.length} to set by hand.`, kind: over.length || missing.length ? "warn" : "ok" });
    over.forEach((r) => log.push({ msg: `⚠ Over: ${r.field}` + (r.limit ? ` ${r.len}/${r.limit} ${r.unit}` : "") + (r.source ? ` (from ${r.source})` : "") + (r.note ? ` — ${r.note}` : "") + (r.limit ? ". It will be left out, not cut: write a shorter one in platforms/" + platform + "/." : ""), kind: "warn" }));
    missing.forEach((r) => log.push({ msg: `⚠ Missing: ${r.field}` + (r.note ? ` — ${r.note}` : ""), kind: "warn" }));
    manual.forEach((r) => log.push({ msg: `By hand: ${r.field} — ${r.note}`, kind: "" }));
    rows.filter((r) => r.status === "note").forEach((r) => log.push({ msg: r.note, kind: "" }));
    const un = rows.filter((r) => r.status === "unused"); if (un.length) log.push({ msg: "Not used on " + NAMES[platform] + ": " + un.map((r) => r.field).join(", "), kind: "" });
    return log;
  }

  // Loads a master zip for the platform of this page. Returns what schema.loadFiles needs.
  async function load(zip, file, platformId) {
    const M = await read(zip);
    if (!M) return null;
    let platform = platformId || (CP.registry && CP.registry.detectPlatform && (CP.registry.detectPlatform() || {}).id) || "";
    if (!PLATFORMS.includes(platform)) throw new Error("This master archive is for " + PLATFORMS.map((p) => NAMES[p]).join(", ") + ". Open one of those editors and load it there.");
    const log = [];
    if (Array.isArray(M.meta.platforms) && !M.meta.platforms.includes(platform)) log.push({ msg: "⚠ master.json does not list " + NAMES[platform] + " in \"platforms\"; loading it anyway from core/.", kind: "warn" });
    const R = resolve(M, platform);
    const images = planImages(M, R);
    images.plan.forEach((r) => { r.size = r.entry.size; });
    const rows = check(M, R, images);
    log.push(...summarize(rows, platform));
    const pkg = toCanon(M, R);
    pkg.master = { format: FORMAT, platform, id: M.meta.id || "", report: rows.filter((r) => r.status !== "ok" || r.limit).map((r) => [r.field, r.len, r.limit, r.unit, r.source, r.status, r.note]) };
    const out = { pkg, mediaItems: [], rawKageZip: null, log, report: rows, resolved: R };
    if (platform === "kagesekai" || platform === "isekaizero") {
      // the KAGESEKAI engine gets its own archive, built from the resolved fields, so nothing passes through a converter
      pkg.characters = R.chars.map((c) => ({ name: c.name, summary: c.card || "", userDescription: c.public || "", aiPrompt: c.ai || "", examples: c.examples || "" }));
      pkg.basicSettings.guideline = R.guideline || ""; pkg.basicSettings.aiReminder = R.reminder || ""; pkg.basicSettings.outputReminder = R.outputReminder || "";
      pkg.keywordBook = [];
      out.rawKageZip = await buildKageZip(M, R, images);
      const cov = images.plan.find((r) => r.kage && r.kage.type === "cover");
      if (cov) { const b = await cov.entry.blob(); const fn = "cover" + cov.kage.ext; out.mediaItems.push({ id: pkg.storyId + "/cover/" + fn, storyKey: pkg.storyId, filename: fn, kind: "cover", group: "cover", description: "", mime: b.type || "image/webp", blob: b }); pkg.profile.coverFile = fn; }
    } else if (platform === "waku") {
      pkg.characters = R.chars.map((c) => ({ name: c.name, summary: c.short || "", userDescription: c.public || "", aiPrompt: c.short || "", examples: "" }));
      const w = await toWaku(M, R, images);
      out.waku = w;
      if (window.WAKU_ENGINE && window.WAKU_ENGINE.setData) { await window.WAKU_ENGINE.setData(w.d, w.rows); pkg.sourceStudio = "WAKU Archive"; }
      const cov = w.rows.find((r) => /^cover/i.test(r.name));
      if (cov) { out.mediaItems.push({ id: pkg.storyId + "/cover/" + cov.name, storyKey: pkg.storyId, filename: cov.name, kind: "cover", group: "cover", description: "", mime: cov.type, blob: cov.blob }); pkg.profile.coverFile = cov.name; }
    } else {
      for (const r of images.plan) {
        const b = await r.entry.blob();
        const kind = r.kind === "cover" ? "cover" : "visible";
        out.mediaItems.push({ id: pkg.storyId + "/" + kind + "/" + r.filename, storyKey: pkg.storyId, filename: r.filename, kind, group: kind, description: r.description || "", mime: b.type || "image/webp", blob: b, path: "images/" + r.rel, fromMaster: true });
        if (kind === "cover" && !pkg.profile.coverFile) pkg.profile.coverFile = r.filename;
      }
    }
    pkg.media = out.mediaItems.map((m) => ({ id: m.id, filename: m.filename, kind: m.kind, group: m.group, description: m.description, mime: m.mime }));
    return out;
  }

  const isMasterZip = (zip) => findRoot(zip) != null;

  CP.master = { FORMAT, PLATFORMS, mdSections, parseLayer, read, resolve, planImages, check, summarize, toCanon, buildKageZip, toWaku, load, isMasterZip, LIMITS: LIM };
})();
