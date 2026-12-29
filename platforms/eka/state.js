// Canon Events Story Porter — EKA state engine
// Writes the whole story into the EKA builder's own form state (the container's update(v => …))
// in one pass, then reads it back to check. Nothing over a limit is cut: it is left out and listed.
// Starts are filled into the scenarios that exist; Visibility, the 18+ confirmation and Save are never touched.
(() => {
  "use strict";
  const L = {
    name: 50, intro: 50, prompt: 12000, desc: 4000, starts: 10, startName: 25, prologue: 2000, opening: 2000,
    playGuide: 1000, reply: 400, replies: 3, notes: 20, noteBody: 800, noteKeys: 5, noteKey: 20, cmds: 20,
    cmdName: 20, cmdDesc: 60, cmdBody: 800, tags: 15, tag: 20, mediaDesc: 100, images: 1600, imgName: 30,
  };
  const GENRES = ["Romance", "Fantasy", "Sci-Fi", "History", "Horror", "Slice of Life", "Oriental Fantasy", "Others"];
  const len = (s) => [...String(s || "")].length;
  const u16 = (s) => String(s || "").length; // intro fields count UTF-16
  const lower = (s) => String(s || "").trim().toLowerCase();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); }));
  const key6 = () => { const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; for (let i = 0; i < 6; i++) s += a[(Math.random() * a.length) | 0]; return s; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // The visible builder (the create page can hold a hidden second copy).
  function container() {
    const els = [...document.querySelectorAll("input,textarea,button")].filter((e) => e.offsetParent !== null);
    for (const el of els) {
      const k = Object.keys(el).find((x) => x.startsWith("__reactFiber"));
      let f = k && el[k];
      for (let i = 0; f && i < 60; i++, f = f.return) {
        const p = f.memoizedProps;
        if (p && typeof p.update === "function" && p.values && "scenarios" in p.values && "publish" in p.values) return p;
      }
    }
    return null;
  }
  // Fresh state (memoizedProps can lag): read it through update itself.
  async function readState() {
    const c = container(); if (!c) return null;
    let cap = null; c.update((v) => { cap = v; return v; });
    for (let i = 0; i < 20 && !cap; i++) await sleep(25); // React runs the updater on its next render
    return cap || c.values;
  }

  function buildPatch(pkg, v, opts = {}) {
    const done = [], skipped = [], set = {};
    const pro = pkg.profile || {}, bs = pkg.basicSettings || {}, pub = pkg.publish || {};
    const put = (k, label, val, max, count = len) => {
      if (val == null || String(val).trim() === "") return;
      if (max && count(val) > max) { skipped.push(`${label}: ${count(val)}/${max}`); return; }
      set[k] = val; done.push(label);
    };
    put("name", "Story Name", pro.storyName, L.name);
    put("oneLineIntro", "One-line introduction", pro.oneLineIntro, L.intro);
    const prompt = [bs.prompt, bs.guideline, bs.aiReminder].filter((x) => x && String(x).trim()).join("\n\n");
    put("details", "Story Details", prompt, L.prompt);

    const sc = ((pkg.intro && pkg.intro.scenarios) || []);
    if (sc.length) {
      const have = (v.scenarios || []).map((s) => ({ ...s }));
      sc.forEach((s, i) => {
        const n = i + 1;
        if (!have[i]) { skipped.push(`Start ${n}: the builder has no scenario ${n}; press "Add" in Intro, then Fill again`); return; }
        const t = have[i], bad = [];
        const chk = (label, val, max) => { if (val && u16(val) > max) { bad.push(`${label} ${u16(val)}/${max}`); return false; } return !!val; };
        if (chk("name", s.name, L.startName)) t.name = s.name;
        if (chk("prologue", s.prologue, L.prologue)) t.prologue = s.prologue;
        if (chk("opening prompt", s.openingScene, L.opening)) t.openingScene = s.openingScene;
        const rs = (s.suggestions || []).filter(Boolean);
        if (rs.length) { const okR = rs.slice(0, L.replies).filter((r) => u16(r) <= L.reply); if (okR.length < Math.min(rs.length, L.replies)) bad.push("a suggestion over 400"); t.suggestions = okR; }
        have[i] = t;
        done.push(`Start ${n}` + (bad.length ? " (left out: " + bad.join(", ") + ")" : ""));
        if (bad.length) skipped.push(`Start ${n}: ` + bad.join(", "));
      });
      set.scenarios = have;
      // The Play Guide is shared by all scenarios on EKA: the first one that has a guide is used.
      const g = (sc.find((s) => s.playGuide) || {}).playGuide;
      if (g) { if (u16(g) > L.playGuide) skipped.push(`Play Guide: ${u16(g)}/${L.playGuide}`); else { set.creatorNote = g; done.push("Play Guide (shared by all starts)"); } }
    }

    const kb = (pkg.keywordBook || []).filter((k) => opts.kbMode !== "priority" || k.priority !== false);
    if (kb.length) {
      const out = (v.keywordNotes || []).slice();
      let added = 0, updated = 0;
      kb.forEach((k) => {
        const keys = (k.keywords && k.keywords.length ? k.keywords : [k.title]).map((x) => String(x || "").trim()).filter(Boolean);
        const body = k.body || "";
        const label = keys[0] || k.title || "?";
        if (!keys.length || !body) return;
        const bad = [];
        if (len(body) > L.noteBody) bad.push(`text ${len(body)}/${L.noteBody}`);
        if (keys.length > L.noteKeys) bad.push(`${keys.length} keywords (max 5)`);
        const longK = keys.filter((x) => len(x) > L.noteKey);
        if (longK.length) bad.push(`keyword over 20: ${longK.join(", ")}`);
        if (bad.length) { skipped.push(`Note "${label}": ` + bad.join(", ")); return; }
        // Match an existing note by its first keyword.
        const at = out.findIndex((p) => lower((p.keywords || [])[0]) === lower(keys[0]));
        if (at >= 0) { out[at] = { ...out[at], info: body, keywords: keys }; updated++; }
        else { if (out.length >= L.notes) { skipped.push(`Note "${label}": the Keyword Book is full (20)`); return; } out.push({ key: key6(), name: "", info: body, keywords: keys, favorite: false, enabled: true, isPublic: true }); added++; }
      });
      set.keywordNotes = out; done.push(`Keyword Book: ${added} new, ${updated} updated`);
    }

    const cm = pkg.slashCommands || [];
    if (cm.length) {
      const out = (v.commands || []).slice();
      let added = 0, updated = 0;
      cm.forEach((c) => {
        const name = String(c.name || "").replace(/^[/!]/, "").trim();
        const body = c.promptBody || c.prompt || "";
        if (!name || !body) return;
        const bad = [];
        if (len(name) > L.cmdName) bad.push(`name ${len(name)}/${L.cmdName}`);
        if (len(c.description) > L.cmdDesc) bad.push(`description ${len(c.description)}/${L.cmdDesc}`);
        if (len(body) > L.cmdBody) bad.push(`body ${len(body)}/${L.cmdBody}`);
        if (bad.length) { skipped.push(`Command ${name}: ` + bad.join(", ")); return; }
        const at = out.findIndex((p) => lower(p.name) === lower(name));
        if (at >= 0) { out[at] = { ...out[at], description: c.description || "", prompt: body }; updated++; }
        else { if (out.length >= L.cmds) { skipped.push(`Command ${name}: 20 commands already`); return; } out.push({ key: uuid(), name, description: c.description || "", prompt: body, favorite: false }); added++; }
      });
      set.commands = out; done.push(`Slash commands: ${added} new, ${updated} updated`);
    }

    const p = { ...(v.publish || {}) }; let pubTouched = false;
    if (pub.storyDescription) {
      if (u16(pub.storyDescription) > L.desc) skipped.push(`Story Description: ${u16(pub.storyDescription)}/${L.desc}`);
      else { p.description = pub.storyDescription; pubTouched = true; done.push("Story Description"); }
    }
    const genre = GENRES.find((g) => lower(g) === lower(pub.genre));
    if (genre) { p.genre = genre; pubTouched = true; done.push("Genre: " + genre); }
    else if (pub.genre) skipped.push(`Genre "${pub.genre}" is not an EKA genre; pick it yourself`);
    if (pub.ageRestriction) { p.rating = /18|minor|adult|nsfw/i.test(pub.ageRestriction) && !/all ages/i.test(pub.ageRestriction) ? "nsfw" : "sfw"; pubTouched = true; done.push("Rating: " + p.rating.toUpperCase()); }
    const aud = lower(pub.targetAudience);
    const a = /female|women|otome/.test(aud) ? "female" : /male|men/.test(aud) ? "male" : /all/.test(aud) ? "all" : "";
    if (a) { p.audience = a; pubTouched = true; done.push("Target Audience: " + a); }
    const tags = (pub.hashtags || []).map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean);
    if (tags.length) {
      const g = lower(p.genre);
      const okT = [], bad = [];
      for (const t of tags) { if (len(t) > L.tag) bad.push(t + " (over 20)"); else if (lower(t) === g) bad.push(t + " (same as the genre)"); else if (!okT.some((x) => lower(x) === lower(t))) okT.push(t); }
      p.tags = okT.slice(0, L.tags); pubTouched = true; done.push("Tags: " + p.tags.length);
      if (okT.length > L.tags) bad.push(...okT.slice(L.tags).map((t) => t + " (past 15)"));
      if (bad.length) skipped.push("Tags left out: " + bad.join(", "));
    }
    if (pubTouched) set.publish = p;
    return { set, done, skipped };
  }

  // Adds scenarios with the builder's own "Add" button (Intro tab) until it has as many as the package.
  async function ensureStarts(n, log) {
    const v = await readState(); if (!v || (v.scenarios || []).length >= n) return;
    const t = tabBtn("Intro"); if (t && t.getAttribute("aria-selected") !== "true") { t.click(); realClick(t); await sleep(900); }
    for (let i = 0; i < 10; i++) {
      const s = await readState(); if (!s || s.scenarios.length >= n) break;
      const add = [...document.querySelectorAll("button")].find((b) => b.offsetParent !== null && (b.innerText || "").trim() === "Add");
      if (!add) break;
      add.click(); await sleep(700);
    }
    const s = await readState();
    log(`Scenarios in the builder: ${(s && s.scenarios.length) || "?"}.`);
  }

  async function fill(pkg, log = () => {}, opts = {}) {
    if (!container()) return { ok: false, error: "Open the EKA story builder (Create, or Edit on a story) and wait for it to load." };
    await ensureStarts(((pkg.intro && pkg.intro.scenarios) || []).length, log);
    const c = container();
    if (!c) return { ok: false, error: "Open the EKA story builder (Create, or Edit on a story) and wait for it to load." };
    const v0 = await readState();
    const { set, done, skipped } = buildPatch(pkg, v0, opts);
    c.update((v) => ({ ...v, ...set, publish: set.publish ? { ...v.publish, ...set.publish, visibility: v.publish.visibility, ageConfirmed: v.publish.ageConfirmed } : v.publish }));
    await sleep(500);
    const v = (await readState()) || {};
    const miss = Object.keys(set).filter((k) => k !== "publish" && JSON.stringify(v[k]) !== JSON.stringify(set[k]));
    if (set.publish) for (const k of ["description", "genre", "rating", "audience", "tags"]) if (k in set.publish && JSON.stringify((v.publish || {})[k]) !== JSON.stringify(set.publish[k])) miss.push("publish." + k);
    done.forEach((d) => log("✓ " + d));
    if (skipped.length) log("⚠ Left out (over the limit or needs you): " + skipped.join(" · "), "warn");
    if (miss.length) log("⚠ Did not stick: " + miss.join(", ") + ". Press Fill again.", "warn");
    log("Visibility and the 18+ box are yours. Check each tab, then Save draft.");
    return { ok: !miss.length, filled: done.length, warnings: skipped.concat(miss.map((m) => "Did not stick: " + m)) };
  }

  // Images ---------------------------------------------------------------
  const asFile = (m) => (m instanceof File ? m : new File([m.blob], m.filename || "image.webp", { type: m.mime || m.blob.type || "image/webp" }));
  function feed(input, files) {
    const dt = new DataTransfer(); files.forEach((x) => dt.items.add(x));
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const tabBtn = (name) => [...document.querySelectorAll('[role=tab]')].find((t) => t.offsetParent !== null && new RegExp("^\\d*\\s*" + name + "\\b", "i").test((t.innerText || "").trim()));
  function realClick(el) {
    const r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 1, isPrimary: true };
    el.dispatchEvent(new PointerEvent("pointerdown", o)); el.dispatchEvent(new MouseEvent("mousedown", o));
    el.dispatchEvent(new PointerEvent("pointerup", o)); el.dispatchEvent(new MouseEvent("mouseup", o)); el.dispatchEvent(new MouseEvent("click", o));
  }

  // Image Board: Character_mood.webp is split at the LAST underscore; no underscore → Unsorted (never shown in chat).
  async function uploadMedia(mediaBlobs, log = () => {}) {
    const rows = (mediaBlobs || []).filter((m) => m && m.blob && m.kind !== "cover");
    if (!rows.length) { log("No gallery images in the package."); return { ok: true }; }
    const base = (m) => String(m.filename || "").replace(/\.\w+$/, "");
    const unsorted = rows.filter((m) => !/_/.test(base(m)));
    const long = rows.filter((m) => len(base(m)) > L.imgName || /[\/{}]/.test(base(m)));
    if (unsorted.length) log(`⚠ ${unsorted.length} file(s) without Character_mood in the name go to Unsorted, and chat never shows Unsorted images: ${unsorted.slice(0, 8).map(base).join(", ")}${unsorted.length > 8 ? "…" : ""}`, "warn");
    if (long.length) log(`⚠ Names over 30 characters or with / { }: ${long.slice(0, 8).map(base).join(", ")}`, "warn");
    const cats = new Set(), moods = new Set();
    rows.forEach((m) => { const b = base(m), i = b.lastIndexOf("_"); if (i > 0) { cats.add(b.slice(0, i)); moods.add(b.slice(i + 1)); } });
    if (cats.size + moods.size > 80) log(`⚠ ${cats.size} characters + ${moods.size} moods = ${cats.size + moods.size}; EKA allows 80.`, "warn");
    const have = (((await readState()) || {}).media || []).length;
    if (have + rows.length > L.images) return { ok: false, error: `${have} images already + ${rows.length} new is over EKA's 1,600.` };
    const t = tabBtn("Media"); if (t && t.getAttribute("aria-selected") !== "true") { realClick(t); await sleep(1200); }
    const input = document.querySelector('input[type=file][multiple]');
    if (!input) return { ok: false, error: "Open the Media tab, then press Media images again." };
    feed(input, rows.map(asFile));
    log(`Sent ${rows.length} image(s) to the Image Board. Waiting for EKA to finish uploading…`);
    const want = have + rows.length;
    for (let i = 0; i < 120; i++) { await sleep(1500); const n = (((await readState()) || {}).media || []).filter((m) => m.url && !/^blob:/.test(m.url)).length; if (n >= want) break; }
    // Descriptions from a master archive go on the images just placed, matched by character + mood. Existing descriptions stay.
    const desc = {};
    rows.forEach((m) => { const b = base(m), i = b.lastIndexOf("_"); if (m.fromMaster && m.description && i > 0 && len(m.description) <= 100) desc[(b.slice(0, i) + "\u0000" + b.slice(i + 1)).toLowerCase()] = m.description; });
    if (Object.keys(desc).length && container()) {
      let n = 0;
      container().update((v) => ({ ...v, media: (v.media || []).map((x) => { const d = desc[(String(x.category || "") + "\u0000" + String(x.situation || "")).toLowerCase()]; if (d && !x.description) { n++; return { ...x, description: d }; } return x; }) }));
      await sleep(300);
      log(`✓ Descriptions set on ${n} image(s).`);
    }
    const media = ((await readState()) || {}).media || [];
    log(`✓ Images on the board now: ${media.length}.`);
    return { ok: true };
  }

  // The Title Image opens EKA's own screens (Profile image → Image settings); each is confirmed with Next.
  async function uploadCover(mediaBlobs, log = () => {}) {
    const c = (mediaBlobs || []).find((m) => m && m.blob && m.kind === "cover");
    if (!c) { log("No cover in the package (name it cover.* or mark it as cover)."); return { ok: true }; }
    if (((await readState()) || {}).coverUrl) { log("The story already has a Title Image; left as it is."); return { ok: true }; }
    const t = tabBtn("Profile"); if (t && t.getAttribute("aria-selected") !== "true") { t.click(); realClick(t); await sleep(1000); }
    const input = [...document.querySelectorAll('input[type=file]')].find((i) => !i.multiple);
    if (!input) return { ok: false, error: "Open the Profile tab, then press Title Image again." };
    feed(input, [asFile(c)]);
    await sleep(1500);
    for (let i = 0; i < 4 && !container(); i++) {
      const nb = [...document.querySelectorAll("button")].find((b) => b.offsetParent !== null && /^Next$/.test((b.innerText || "").trim()));
      if (!nb) { await sleep(800); continue; }
      nb.click(); await sleep(2500);
    }
    const v = container() ? await readState() : null;
    if (v && v.coverUrl) { log("✓ Title Image: " + (c.filename || "cover")); return { ok: true }; }
    log("⚠ Title Image sent but not confirmed; finish EKA's Profile image / Image settings screens with Next.", "warn");
    return { ok: false, error: "Title Image not confirmed" };
  }

  window.CanonEkaState = { container, readState, buildPatch, fill, uploadMedia, uploadCover, LIMITS: L };
})();
