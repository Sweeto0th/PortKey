// Canon Events Story Porter — OOC.ai state engine
// Writes the whole story into the OOC builder's own form state (TanStack Form: form.setFieldValue)
// in one pass, then reads it back to check. Nothing over a limit is cut: it is left out and listed.
// Starts are filled into the starts that exist in the builder; Visibility, Genre and Save are never touched.
(() => {
  "use strict";
  const L = {
    name: 50, intro: 50, prompt: 12000, desc: 2000, starts: 3, startName: 25, prologue: 2000, opening: 2000,
    playGuide: 1000, reply: 400, replies: 3, notes: 20, noteBody: 800, noteKeys: 5, cmds: 20, cmdName: 20,
    cmdDesc: 60, cmdBody: 800, tags: 10, imgMB: 2,
  };
  const len = (s) => [...String(s || "")].length;
  const lower = (s) => String(s || "").trim().toLowerCase();
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); }));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function form() {
    const els = [...document.querySelectorAll("input,textarea")].filter((e) => e.offsetParent !== null);
    for (const el of els) {
      const k = Object.keys(el).find((x) => x.startsWith("__reactFiber"));
      let f = k && el[k];
      for (let i = 0; f && i < 60; i++, f = f.return) {
        const fm = f.memoizedProps && f.memoizedProps.form;
        if (fm && typeof fm.setFieldValue === "function" && fm.state && fm.state.values && "startingSets" in fm.state.values) return fm;
      }
    }
    return null;
  }
  const values = () => { const f = form(); return f ? f.state.values : null; };

  // canon_story_package_v2 → { patch, done, skipped }
  function buildPatch(pkg, v, opts = {}) {
    const done = [], skipped = [], patch = {};
    const pro = pkg.profile || {}, bs = pkg.basicSettings || {}, pub = pkg.publish || {};
    const put = (key, label, val, max) => {
      if (val == null || String(val).trim() === "") return;
      if (max && len(val) > max) { skipped.push(`${label}: ${len(val)}/${max}`); return; }
      patch[key] = val; done.push(label);
    };
    put("name", "Story Name", pro.storyName, L.name);
    put("simpleDescription", "One-line introduction", pro.oneLineIntro, L.intro);
    const prompt = [bs.prompt, bs.guideline, bs.aiReminder].filter((x) => x && String(x).trim()).join("\n\n");
    if (prompt) {
      if (len(prompt) > L.prompt) skipped.push(`Prompt: ${len(prompt)}/${L.prompt}`);
      else { patch.promptTemplate = "custom"; patch.customPrompt = prompt; done.push("Prompt (Custom)"); }
    }
    if (pub.storyDescription) {
      if (len(pub.storyDescription) > L.desc) skipped.push(`Story Description: ${len(pub.storyDescription)}/${L.desc}`);
      else { patch.description = pub.storyDescription; patch.detailDescription = pub.storyDescription; done.push("Story Description"); }
    }
    const tags = (pub.hashtags || []).map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean);
    if (tags.length) { patch.tags = tags.slice(0, L.tags); done.push("Hashtags: " + patch.tags.length); if (tags.length > L.tags) skipped.push("Hashtags past 10: " + tags.slice(L.tags).join(", ")); }
    const aud = lower(pub.targetAudience);
    if (/female|women|otome/.test(aud)) patch.target = "female"; else if (/male|men/.test(aud)) patch.target = "male";
    if (patch.target) done.push("Target: " + patch.target);
    if (pub.ageRestriction) { patch.isAdult = /18|minor|adult|nsfw/i.test(pub.ageRestriction) && !/all ages/i.test(pub.ageRestriction); done.push("Not suitable for minors: " + (patch.isAdult ? "on" : "off")); }

    // Starts: fill the ones the builder has; ask for the rest.
    const sc = ((pkg.intro && pkg.intro.scenarios) || []).slice(0, L.starts);
    const sets = (v.startingSets || []).map((s) => ({ ...s }));
    sc.forEach((s, i) => {
      const n = i + 1;
      if (!sets[i]) { skipped.push(`Start ${n}: the builder has no Start ${n}; press "Add" in Intro, then Fill again`); return; }
      const t = sets[i], bad = [];
      const chk = (label, val, max) => { if (val && len(val) > max) { bad.push(`${label} ${len(val)}/${max}`); return false; } return !!val; };
      if (chk("name", s.name, L.startName)) t.name = s.name;
      if (chk("prologue", s.prologue, L.prologue)) t.initialMessages = [s.prologue];
      if (chk("opening scene", s.openingScene, L.opening)) t.situationPrompt = s.openingScene;
      if (chk("play guide", s.playGuide, L.playGuide)) t.playGuide = s.playGuide;
      const rs = (s.suggestions || []).filter(Boolean);
      if (rs.length) { const okR = rs.slice(0, L.replies).filter((r) => len(r) <= L.reply); if (okR.length < Math.min(rs.length, L.replies)) bad.push("a reply over 400"); t.replySuggestions = okR; }
      sets[i] = t;
      done.push(`Start ${n}` + (bad.length ? " (left out: " + bad.join(", ") + ")" : ""));
      if (bad.length) skipped.push(`Start ${n}: ` + bad.join(", "));
    });
    if (sc.length) patch.startingSets = sets;

    // Keyword Book: merged by name; every note applies to all starts.
    const kb = (pkg.keywordBook || []).filter((k) => opts.kbMode !== "priority" || k.priority !== false);
    if (kb.length) {
      const allIds = sets.map((s) => s.id).filter(Boolean);
      const prev = (v._keywordBook || []).slice();
      const out = prev.slice();
      let added = 0, updated = 0;
      kb.forEach((k) => {
        const name = String(k.title || (k.keywords || [])[0] || "").trim();
        const keys = (k.keywords || []).map((x) => String(x).trim()).filter(Boolean);
        if (!name || !k.body) return;
        if (len(k.body) > L.noteBody) { skipped.push(`Note "${name}": ${len(k.body)}/${L.noteBody}`); return; }
        if (keys.length > L.noteKeys) { skipped.push(`Note "${name}": ${keys.length} keywords (max 5)`); return; }
        // Scope: the panel's Scope option, else the note's own scopes (ALL / S1 / S2 / S3).
        let ids = allIds;
        const sc2 = (k.scopes || []).map((x) => String(x).toUpperCase());
        if (opts.kbScope === "current_only") ids = allIds.slice(0, 1);
        else if (opts.kbScope !== "all") {
          if (Array.isArray(k.scopeIndices) && k.scopeIndices.length && k.scopeMode !== "all") ids = k.scopeIndices.map((i) => allIds[i]).filter(Boolean);
          else if (sc2.length && !sc2.includes("ALL")) ids = sc2.map((x) => allIds[parseInt(x.replace(/\D/g, ""), 10) - 1]).filter(Boolean);
        }
        if (!ids.length) ids = allIds;
        const at = out.findIndex((p) => lower(p.name) === lower(name));
        if (at >= 0) { out[at] = { ...out[at], keywords: keys, prompt: k.body, startingSetId: ids }; updated++; }
        else { if (out.length >= L.notes) { skipped.push(`Note "${name}": the Keyword Book is full (20)`); return; } out.push({ __id: uuid(), collapsed: true, keywords: keys, name, prompt: k.body, startingSetId: ids }); added++; }
      });
      patch._keywordBook = out; done.push(`Keyword Book: ${added} new, ${updated} updated`);
    }

    // Slash commands: merged by name.
    const cm = pkg.slashCommands || [];
    if (cm.length) {
      const out = (v.shortcutCommands || []).slice();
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
        else { if (out.length >= L.cmds) { skipped.push(`Command ${name}: 20 commands already`); return; } out.push({ __id: uuid(), collapsed: true, name, description: c.description || "", prompt: body }); added++; }
      });
      patch.shortcutCommands = out; done.push(`Slash commands: ${added} new, ${updated} updated`);
    }
    return { patch, done, skipped };
  }

  const stepBtn = (name) => [...document.querySelectorAll("button")].find((b) => b.offsetParent !== null && new RegExp("^" + name + "\\*?$", "i").test((b.innerText || "").trim()));
  async function openStep(name) { const b = stepBtn(name); if (b) { b.click(); await sleep(900); } return !!b; }
  // Adds starts with the builder's own "Add" button (Intro step) until it has as many as the package (max 3).
  async function ensureStarts(n, log) {
    let f = form(); if (!f) return;
    const want = Math.min(n, L.starts);
    if ((f.state.values.startingSets || []).length >= want) return;
    await openStep("Intro");
    for (let i = 0; i < 3; i++) {
      f = form(); if (!f || (f.state.values.startingSets || []).length >= want) break;
      const add = [...document.querySelectorAll("button")].find((b) => b.offsetParent !== null && (b.innerText || "").trim() === "Add");
      if (!add) break;
      add.click(); await sleep(700);
    }
    f = form();
    log(`Starts in the builder: ${(f && f.state.values.startingSets.length) || "?"}.`);
  }

  async function fill(pkg, log = () => {}, opts = {}) {
    if (!form()) return { ok: false, error: "Open the OOC story builder (Create Title → Story, or Edit) and wait for it to load." };
    await ensureStarts(((pkg.intro && pkg.intro.scenarios) || []).length, log);
    const f = form();
    if (!f) return { ok: false, error: "Open the OOC story builder (Create Title → Story, or Edit) and wait for it to load." };
    const { patch, done, skipped } = buildPatch(pkg, f.state.values, opts);
    for (const [k, val] of Object.entries(patch)) f.setFieldValue(k, val);
    await sleep(400);
    const v = values() || {};
    const miss = Object.keys(patch).filter((k) => JSON.stringify(v[k]) !== JSON.stringify(patch[k]));
    done.forEach((d) => log("✓ " + d));
    if (skipped.length) log("⚠ Left out (over the limit or needs you): " + skipped.join(" · "), "warn");
    if (miss.length) log("⚠ Did not stick: " + miss.join(", ") + ". Press Fill again.", "warn");
    log("Genre and Visibility are yours to set. Check the builder, then Save.");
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
  const byText = (re) => [...document.querySelectorAll("button,[role=button]")].find((b) => b.offsetParent !== null && re.test((b.innerText || "").trim()));

  // OOC wires its file input only when "Upload" is pressed, and that press also opens the system file
  // picker. The input's click() is stubbed for that moment, so no picker opens; then OOC's Crop dialog is confirmed.
  async function armAndGet(btnRe, pickInput) {
    const before = pickInput();
    const stubs = [...document.querySelectorAll("input[type=file]")].map((i) => { i.click = () => {}; return i; });
    const b = byText(btnRe); if (b) b.click();
    await sleep(600);
    stubs.forEach((i) => { delete i.click; });
    return pickInput() || before;
  }
  async function uploadCover(mediaBlobs, log = () => {}) {
    const c = (mediaBlobs || []).find((m) => m && m.blob && m.kind === "cover");
    if (!c) { log("No cover in the package (name it cover.* or mark it as cover)."); return { ok: true }; }
    if ((values() || {}).profileImageUrl) { log("The story already has a Title Image; left as it is."); return { ok: true }; }
    await openStep("Profile");
    const input = await armAndGet(/^Upload$/, () => [...document.querySelectorAll("input[type=file]")].find((i) => i.id !== "situation-image-upload-input"));
    if (!input) return { ok: false, error: "Open the Profile step (Title Image) and press Title Image again." };
    feed(input, [asFile(c)]);
    let crop = null;
    for (let i = 0; i < 20 && !crop; i++) { await sleep(300); const d = document.querySelector("[role=dialog]"); crop = d && [...d.querySelectorAll("button")].find((b) => (b.innerText || "").trim() === "Crop"); }
    if (crop) { crop.click(); for (let i = 0; i < 30 && !(values() || {}).profileImageUrl; i++) await sleep(300); }
    if ((values() || {}).profileImageUrl) { log("✓ Title Image: " + (c.filename || "cover")); return { ok: true }; }
    log("⚠ Title Image sent but not confirmed; finish the Crop dialog if it is open.", "warn");
    return { ok: false, error: "Title Image not confirmed" };
  }

  // Scene images go through OOC's own bulk upload, into the start that is selected.
  // Name files Category_Situation.webp (e.g. Alice_Happy.webp); before the first underscore = category.
  async function uploadScenes(mediaBlobs, log = () => {}) {
    const rows = (mediaBlobs || []).filter((m) => m && m.blob && m.kind !== "cover");
    if (!rows.length) { log("No scene images in the package."); return { ok: true }; }
    const big = rows.filter((m) => m.blob.size > L.imgMB * 1024 * 1024);
    const noCat = rows.filter((m) => !/_/.test(m.filename || ""));
    const ok = rows.filter((m) => !big.includes(m));
    if (big.length) log(`⚠ Over 2 MB, left out: ${big.map((m) => m.filename).join(", ")}`, "warn");
    if (noCat.length) log(`⚠ ${noCat.length} file(s) without Category_Situation in the name; OOC files them under a default category.`, "warn");
    if (!byText(/bulk upload/i)) await openStep("Media");
    const pick = () => document.getElementById("situation-image-upload-input");
    let input = await armAndGet(/bulk upload/i, pick);
    if (!input) return { ok: false, error: "Open the Scene Images step of the start you want, then press Scene images again." };
    for (let i = 0; i < ok.length; i += 100) {
      feed(input, ok.slice(i, i + 100).map(asFile));
      log(`Sent ${Math.min(i + 100, ok.length)}/${ok.length} scene images…`);
      await sleep(ok.length > 100 ? 13000 : 3000);
      if (i + 100 < ok.length) input = await armAndGet(/bulk upload/i, pick);
    }
    const n = ((values() || {})._situationImages || []).length;
    log(`✓ Scene images in this story now: ${n}. They go to the selected start only; switch start and press again for the others.`);
    return { ok: true };
  }

  window.CanonOocState = { form, values, buildPatch, fill, uploadCover, uploadScenes, LIMITS: L };
})();
