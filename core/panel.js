// Canon Events Story Porter — Premium Floating Shadow DOM Panel (v1.11.1, English)
// Obsidian Arcane Glass UI, larger legible pill, no-brainer UX, full Side Panel RPC sync.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  if (window.__CANON_PANEL_MOUNTED) return;
  window.__CANON_PANEL_MOUNTED = true;

  const { registry, storage, dom, schema } = CP;
  const plat = registry.detectPlatform(location.href);
  const adapter = registry.getActiveAdapter();

  let host = null;
  let root = null;
  let queue = [];
  let selectedIndex = 0;
  let extracted = null; // { pkg, mediaBlobs }
  let rawKageZip = null;
  const fileChunks = {}; // large files arrive from the Side Panel in parts
  let rawWakuFiles = null;
  let busy = false;
  let progressPct = 0;
  let lastInspect = "";
  let pasteOpen = false;
  let showDropDrawer = false;
  let lastFillSuccess = false;
  let optCache = { key: "", res: null };
  let panelRO = null;
  let mediaCountByStory = {};
  let coverDataUrlByStory = {};
  let extractedCoverDataUrl = null;
  let assets = { logo: "", heroBg: "", portalDrop: "", extractCodex: "", toolsCrest: "", sidebarBg: "", dropBanner: "", aiSpark: "" };
  let ui = storage.getUI();

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      try {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      } catch (_) {
        resolve("");
      }
    });
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function currentPkg() {
    if (!queue.length) return null;
    selectedIndex = Math.max(0, Math.min(queue.length - 1, selectedIndex));
    return queue[selectedIndex];
  }

  function getScenarioNames(pkg) {
    const raw = Array.isArray(pkg?.intro?.scenarios) ? pkg.intro.scenarios : [];
    if (!raw.length) return ["Scenario 1"];
    return raw.map((sc, idx) => {
      let nm = String(sc?.name || "").trim();
      if (idx === 0 && (!nm || nm.toLowerCase() === "default") && raw.length > 1) {
        const s2 = String(raw[1]?.name || "").trim();
        const m = s2.match(/^Play\s+AS\s+(.+)$/i);
        if (m && m[1]) nm = `Play WITH ${m[1].trim()}`;
      }
      return nm || `Scenario ${idx + 1}`;
    });
  }

  function getKbActiveIndices(kb, scenNames) {
    const mode = String(kb?.scopeMode || "").toLowerCase();
    const scopes = Array.isArray(kb?.scopes) ? kb.scopes.map((s) => String(s || "").trim()).filter(Boolean) : [];
    const rawIdx = Array.isArray(kb?.scopeIndices)
      ? kb.scopeIndices.map((n) => parseInt(n, 10)).filter((n) => !Number.isNaN(n) && n >= 0 && n < scenNames.length)
      : [];
    if (mode === "all" || scopes.some((s) => s.toLowerCase() === "all")) return scenNames.map((_, i) => i);
    const set = new Set(rawIdx);
    const lows = scenNames.map((n) => n.toLowerCase());
    for (const s of scopes) {
      const tok = s.toLowerCase();
      if (tok === "default") { set.add(0); continue; }
      const mIdx = tok.match(/^index:(\d+)$/);
      if (mIdx) { const idx = parseInt(mIdx[1], 10); if (idx >= 0 && idx < scenNames.length) set.add(idx); continue; }
      const mS = tok.match(/^s(\d+)$/);
      if (mS) { const idx = parseInt(mS[1], 10) - 1; if (idx >= 0 && idx < scenNames.length) set.add(idx); continue; }
      lows.forEach((ln, idx) => { if (ln === tok || ln.includes(tok) || tok.includes(ln)) set.add(idx); });
    }
    if (!set.size) set.add(0);
    return [...set].sort((a, b) => a - b);
  }

  function getOptPreview(pkg) {
    if (!pkg || !CP.optimizer?.optimizeForPlatform) return null;
    const key = `${plat.id}:${pkg.storyId || ""}:${(pkg.profile?.storyName || "").length}:${(pkg.basicSettings?.prompt || "").length}:${(pkg.keywordBook || []).length}`;
    if (optCache.key === key && optCache.res) return optCache.res;
    const res = CP.optimizer.optimizeForPlatform(pkg, plat.id);
    optCache = { key, res };
    return res;
  }

  function buildSnapshot() {
    const pkg = currentPkg();
    const scenNames = pkg ? getScenarioNames(pkg) : [];
    const kbScopes = pkg && plat.id === "ooc"
      ? (pkg.keywordBook || []).map((kb, idx) => ({
          idx,
          title: kb?.title || `KB #${idx + 1}`,
          priority: !!kb?.priority,
          activeIdx: getKbActiveIndices(kb, scenNames)
        }))
      : [];
    const optPreview = getOptPreview(pkg);

    const ep = extracted?.pkg || null;
    return {
      ok: true,
      version: CP.VERSION || "1.11.1",
      platform: { id: plat.id, name: plat.name, badge: plat.badge, color: plat.color },
      url: location.href,
      activeStep: adapter?.detectStep ? adapter.detectStep() : "unknown",
      isCreatorPage: !!(adapter?.isCreatorPage ? adapter.isCreatorPage() : true),
      steps: adapter?.steps || [],
      busy,
      lastFillSuccess,
      progressPct,
      ui,
      queueSummary: queue.map((p, i) => ({
        idx: i,
        storyId: p.storyId,
        name: p.profile?.storyName || p.storyId || `Story ${i + 1}`,
        source: p.sourcePlatform || "manual"
      })),
      selectedIndex,
      currentPkg: pkg ? {
        storyId: pkg.storyId,
        storyName: pkg.profile?.storyName || pkg.storyId || "Untitled",
        sourcePlatform: pkg.sourcePlatform || "manual",
        sourceStudio: pkg.sourceStudio || "",
        introLen: (pkg.profile?.oneLineIntro || "").length,
        promptLen: (pkg.basicSettings?.prompt || "").length,
        scenariosCount: (pkg.intro?.scenarios || []).length,
        scenarioNames: scenNames,
        kbsTotal: (pkg.keywordBook || []).length,
        kbsPriority: (pkg.keywordBook || []).filter((k) => k?.priority).length,
        kbScopes,
        charactersCount: (pkg.characters || []).length,
        slashCount: (pkg.slashCommands || []).length,
        tagsCount: (pkg.publish?.hashtags || []).length,
        imagesCount: (plat.id === "waku" && pkg.sourceStudio === "WAKU Archive" && window.WAKU_ENGINE?.imageCount?.()) || mediaCountByStory[pkg.storyId] || pkg.media?.length || 0,
        coverUrl: coverDataUrlByStory[pkg.storyId] || "",
        master: pkg.master ? { platform: pkg.master.platform, report: pkg.master.report || [] } : null,
        optimization: optPreview ? { notes: optPreview.notes || [], warnings: optPreview.warnings || [] } : null
      } : null,
      extracted: ep ? {
        storyName: ep.profile?.storyName || "Untitled",
        sourcePlatform: ep.sourcePlatform || plat.id,
        introLen: (ep.profile?.oneLineIntro || "").length,
        promptLen: (ep.basicSettings?.prompt || "").length,
        scenariosCount: (ep.intro?.scenarios || []).length,
        kbsCount: (ep.keywordBook || []).length,
        charactersCount: (ep.characters || []).length,
        slashCount: (ep.slashCommands || []).length,
        tagsCount: (ep.publish?.hashtags || []).length,
        imagesCount: extracted?.mediaBlobs?.length || 0,
        coverUrl: extractedCoverDataUrl || ""
      } : null,
      lastInspect
    };
  }

  function pushSnapshot() {
    try {
      window.postMessage({ __canonBridge: true, type: "SP_STATE_PUSH", payload: buildSnapshot() }, "*");
    } catch (_) {}
  }

  function log(msg, kind = "") {
    const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    ui = storage.setUI({ log: [...ui.log, { line: `[${t}] ${msg}`, kind }] });
    render();
    pushSnapshot();
  }

  function setBusy(flag) {
    busy = flag;
    render();
    pushSnapshot();
  }

  function onProgress(ev) {
    if (!ev) return;
    if (ev.pct !== undefined) progressPct = Math.max(0, Math.min(100, Number(ev.pct) || 0));
    if (ev.message) {
      const kind = /❌/.test(ev.message) ? "err" : /⚠️|⏸/.test(ev.message) ? "warn" : /✅|✓/.test(ev.message) ? "ok" : "";
      log(ev.message, kind);
    } else {
      render();
      pushSnapshot();
    }
  }

  async function saveQueueState() {
    await storage.kvSet("queue", queue);
    await storage.kvSet("selectedIndex", selectedIndex);
    if (rawKageZip) await storage.kvSet("rawKageZip", rawKageZip);
  }

  async function refreshMediaMeta() {
    const all = await storage.mediaAll();
    const counts = {};
    const covers = {};
    for (const m of all || []) {
      const k = m.storyKey || "default";
      counts[k] = (counts[k] || 0) + 1;
      if (m.kind === "cover" && m.blob && !covers[k]) {
        covers[k] = await blobToDataUrl(m.blob);
      }
    }
    mediaCountByStory = counts;
    coverDataUrlByStory = covers;
  }

  async function refreshExtractedCover() {
    const cov = (extracted?.mediaBlobs || []).find((m) => m?.kind === "cover" && m?.blob) || (extracted?.mediaBlobs || []).find((m) => m?.blob);
    extractedCoverDataUrl = cov?.blob ? await blobToDataUrl(cov.blob) : null;
  }

  async function restoreState() {
    try {
      const q = await storage.kvGet("queue");
      const si = await storage.kvGet("selectedIndex");
      const ex = await storage.kvGet("extracted");
      const rkz = await storage.kvGet("rawKageZip");
      if (Array.isArray(q)) queue = q.map((x) => schema.normalizePackage(x)).filter(Boolean);
      if (typeof si === "number") selectedIndex = si;
      if (ex?.pkg) {
        extracted = ex;
        await refreshExtractedCover();
      }
      if (rkz?.blob) rawKageZip = rkz;
      await refreshMediaMeta();
    } catch (_) {}
    render();
    pushSnapshot();
  }

  async function handleFiles(input) {
    // Copied at once: a FileList is live, and the file box is emptied right after this call, before the first read ends.
    const fileList = Array.from(input || []);
    if (!fileList || !fileList.length) return { ok: false, error: "No files provided." };
    try {
      log(`Reading ${fileList.length} file(s)...`);
      const res = await schema.loadFiles(fileList);
      if (!res.packages.length && plat.id === "waku" && window.WAKU_ENGINE?.loadFiles) {
        await window.WAKU_ENGINE.loadFiles(fileList);
        const wd = window.WAKU_ENGINE.getData?.();
        if (wd && wd.fields) {
          rawWakuFiles = Array.from(fileList);
          const wPkg = schema.makeEmptyPackage({
            sourcePlatform: "waku",
            sourceUrl: location.href,
            sourceStudio: "WAKU Archive"
          });
          wPkg.profile.storyName = wd.fields.title || "WAKU Story";
          wPkg.profile.oneLineIntro = wd.fields.summary || "";
          wPkg.basicSettings.prompt = wd.fields.prompt || "";
          wPkg.intro.scenarios = (wd.starts || []).map((st, idx) => ({
            name: st.title || `Start ${idx + 1}`,
            prologue: st.prologue || st.opening || "",
            openingScene: st["starting context"] || st.context || "",
            playGuide: st["play guide"] || st.playGuide || "",
            suggestions: [st.reply1, st.reply2, st.reply3].filter(Boolean).length
              ? [st.reply1, st.reply2, st.reply3].filter(Boolean)
              : (Array.isArray(st.replies) ? st.replies : [])
          }));
          wPkg.keywordBook = (wd.notes || []).map((n, idx) => ({
            title: (n.keywords || [])[0] || `Note ${idx + 1}`,
            body: n.text || n.body || "",
            keywords: n.keywords || [],
            priority: true
          }));
          wPkg.characters = (wd.characters || []).map((c) => ({
            name: c.name || "Character",
            summary: c.roleSummary || c.summary || ""
          }));
          wPkg.slashCommands = (wd.commands || []).map((c) => ({
            name: c.name || "",
            description: c.description || c.desc || "",
            promptBody: c.prompt || ""
          }));
          wPkg.publish.hashtags = Array.isArray(wd.fields.hashtags)
            ? wd.fields.hashtags
            : String(wd.fields.hashtags || "")
                .split(",")
                .map((x) => x.trim().replace(/^#+/, ""))
                .filter(Boolean);
          wPkg.storyId = dom.slugify(wPkg.profile.storyName || "waku_story");
          queue = [wPkg];
          selectedIndex = 0;
          await saveQueueState();
          progressPct = 0;
          log(`Loaded native WAKU archive: "${wPkg.profile.storyName}"`, "ok");
          render();
          pushSnapshot();
          return { ok: true, count: 1 };
        }
      }
      if (!res.packages.length) {
        log("No valid story package found (.json, .zip, or .md).", "warn");
        return { ok: false, error: "No valid story package found." };
      }
      if (res.rawKageZip) rawKageZip = res.rawKageZip;
      // Loading a standard Canon/OOC/KAGE package replaces any previously cached native WAKU archive
      rawWakuFiles = null;
      const replace = fileList.length > 1 || queue.length === 0;
      if (replace) {
        queue = res.packages;
        selectedIndex = 0;
      } else {
        selectedIndex = queue.length;
        queue.push(...res.packages);
      }
      // a master archive replaces the images of its story, so files renamed or dropped in the archive do not linger
      for (const key of res.masterStories || []) await storage.mediaReplaceStory(key, []);
      if (res.mediaItems?.length) await storage.mediaPutAll(res.mediaItems);
      await refreshMediaMeta();
      await saveQueueState();
      progressPct = 0;
      lastFillSuccess = false;
      showDropDrawer = false;
      log(`Loaded ${res.packages.length} story(ies) + ${(res.mediaItems || []).length} image(s).`, "ok");
      (res.masterLog || []).forEach((l) => log(l.msg, l.kind));
      render();
      pushSnapshot();
      return { ok: true, count: res.packages.length };
    } catch (err) {
      const msg = err?.message || String(err);
      log(`Load error: ${msg}`, "err");
      return { ok: false, error: msg };
    }
  }

  async function applyKbPillToggle(ki, si, setAll) {
    const pkg = currentPkg();
    if (!pkg) return;
    const kb = pkg.keywordBook?.[ki];
    if (!kb) return;
    const scenNames = getScenarioNames(pkg);
    if (setAll) {
      kb.scopeMode = "all";
      kb.scopes = ["ALL"];
      delete kb.scopeIndices;
    } else {
      const cur = new Set(getKbActiveIndices(kb, scenNames));
      if (cur.has(si)) {
        if (cur.size <= 1) return;
        cur.delete(si);
      } else {
        cur.add(si);
      }
      const next = [...cur].sort((x, y) => x - y);
      if (next.length === scenNames.length) {
        kb.scopeMode = "all";
        kb.scopes = ["ALL"];
        delete kb.scopeIndices;
      } else {
        kb.scopeMode = "scenario";
        kb.scopes = next.map((i) => scenNames[i]);
        kb.scopeIndices = next;
      }
    }
    ui = storage.setUI({ opts: { kbScope: "auto" } });
    await saveQueueState();
    render();
    pushSnapshot();
  }

  async function runAction(cmd, payload = {}) {
    if (cmd === "getSnapshot") return buildSnapshot();
    if (cmd === "clearLog") { ui = storage.setUI({ log: [] }); render(); pushSnapshot(); return { ok: true }; }
    if (cmd === "toggleFloating") { ui = storage.setUI({ open: !ui.open, min: false }); render(); pushSnapshot(); return { ok: true }; }
    if (cmd === "setOption") {
      ui = storage.setUI({ opts: { [payload.key]: payload.value } });
      render(); pushSnapshot();
      return { ok: true };
    }
    if (cmd === "selectStory") {
      selectedIndex = Math.max(0, Math.min(queue.length - 1, Number(payload.index) || 0));
      lastFillSuccess = false;
      await saveQueueState();
      render(); pushSnapshot();
      return { ok: true };
    }
    if (cmd === "clearQueue") {
      queue = []; selectedIndex = 0; rawKageZip = null; rawWakuFiles = null;
      lastFillSuccess = false;
      showDropDrawer = false;
      await storage.kvDel("rawKageZip");
      await saveQueueState();
      progressPct = 0;
      log("Queue cleared.");
      render(); pushSnapshot();
      return { ok: true };
    }
    if (cmd === "toggleKbScope") {
      await applyKbPillToggle(Number(payload.ki), Number(payload.si), !!payload.setAll);
      return { ok: true };
    }
    if (cmd === "pasteJson") {
      try {
        let raw = String(payload.text || "").trim();
        // Smart Paste: unwrap Markdown ```json ... ``` fences or surrounding AI prose
        const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fence && fence[1]) raw = fence[1].trim();
        else {
          const firstObj = raw.indexOf("{");
          const firstArr = raw.indexOf("[");
          const start = firstObj === -1 ? firstArr : firstArr === -1 ? firstObj : Math.min(firstObj, firstArr);
          const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
          if (start >= 0 && end > start) raw = raw.slice(start, end + 1);
        }
        const parsed = JSON.parse(raw);
        const arr = (Array.isArray(parsed) ? parsed : [parsed]).map((x) => schema.normalizePackage(x)).filter(Boolean);
        if (!arr.length) throw new Error("Unrecognized JSON schema");
        queue.push(...arr);
        selectedIndex = queue.length - arr.length;
        showDropDrawer = false;
        lastFillSuccess = false;
        await saveQueueState();
        log(`Pasted ${arr.length} story(ies) into queue.`, "ok");
        render(); pushSnapshot();
        return { ok: true, count: arr.length };
      } catch (err) {
        log(`Invalid JSON: ${err?.message || err}`, "err");
        return { ok: false, error: err?.message || String(err) };
      }
    }
    if (cmd === "fileChunk") {
      const slot = (fileChunks[payload.id] = fileChunks[payload.id] || []);
      slot[payload.index] = base64ToUint8(payload.base64 || "");
      return { ok: true };
    }
    if (cmd === "loadFilesChunked") {
      const files = (payload.files || []).map((f) => {
        const parts = fileChunks[f.id] || [];
        delete fileChunks[f.id];
        if (parts.length !== f.parts || parts.some((x) => !x)) return null;
        return new File(parts, f.name, { type: f.mime || "application/octet-stream" });
      });
      if (files.some((f) => !f)) { log("Part of a file did not arrive from the Side Panel. Drop it again.", "err"); return { ok: false, error: "File transfer incomplete." }; }
      return handleFiles(files);
    }
    if (cmd === "loadFilesBase64") {
      const files = (payload.files || []).map((f) => new File([base64ToUint8(f.base64)], f.name, { type: f.mime || "application/octet-stream" }));
      return handleFiles(files);
    }
    if (cmd === "stop") {
      adapter?.stop?.();
      log("Stop requested...", "warn");
      return { ok: true };
    }
    if (cmd === "kageResume") {
      adapter?.resume?.();
      log("KAGESEKAI resume triggered.");
      return { ok: true };
    }
    if (cmd === "kageLegacy") {
      adapter?.openLegacyPanel?.();
      return { ok: true };
    }
    if (cmd === "wakuLegacy") {
      adapter?.openLegacyPanel?.();
      return { ok: true };
    }
    if (cmd === "fillAll" || cmd === "fillStep") {
      const pkg = currentPkg();
      if (!pkg || !adapter) return { ok: false, error: "No story loaded." };
      const mediaBlobs = await storage.mediaForStory(pkg.storyId);
      const opt = CP.optimizer?.optimizeForPlatform
        ? CP.optimizer.optimizeForPlatform(pkg, plat.id, mediaBlobs)
        : { pkg, notes: [], warnings: [] };
      if (opt.notes?.length) log(`⚡ ${opt.notes[opt.notes.length - 1]}`);
      if (opt.warnings?.length) opt.warnings.forEach((w) => log(`⚠️ ${w}`, "warn"));
      const opts = { ...ui.opts, mediaBlobs, rawKageZip, rawWakuFiles };
      setBusy(true);
      try {
        const res = cmd === "fillAll"
          ? await adapter.fillAll(opt.pkg, opts, onProgress)
          : await adapter.fillStep(payload.step || "current", opt.pkg, opts, onProgress);
        if (res?.ok) {
          if (cmd === "fillAll") lastFillSuccess = true;
          log(`Done (${res.filled || 0} field(s) updated).`, "ok");
        } else if (res?.error) log(`Warning: ${res.error}`, "warn");
        if (Array.isArray(res?.warnings)) res.warnings.forEach((w) => log(`Note: ${w}`, "warn"));
        return res;
      } finally {
        setBusy(false);
      }
    }
    if (cmd === "extractAll" || cmd === "extractCurrent") {
      if (!adapter) return { ok: false, error: "No active adapter." };
      setBusy(true);
      try {
        const opts = { includeImages: !!ui.opts.includeImages };
        const res = cmd === "extractAll" ? await adapter.extractAll(opts, onProgress) : await adapter.extractCurrent(opts);
        if (res?.ok && res.pkg) {
          extracted = { pkg: res.pkg, mediaBlobs: res.mediaBlobs || [] };
          await refreshExtractedCover();
          await storage.kvSet("extracted", extracted);
          log(`Extracted "${res.pkg.profile?.storyName || "Untitled"}" (${extracted.mediaBlobs.length} img).`, "ok");
          if (Array.isArray(res.warnings)) res.warnings.forEach((w) => log(`Note: ${w}`, "warn"));
        } else {
          log(res?.error || "Nothing could be extracted.", "warn");
        }
        return buildSnapshot();
      } finally {
        setBusy(false);
      }
    }
    if (cmd === "exportJson" && extracted?.pkg) {
      const fn = schema.exportAsJson(extracted.pkg);
      log(`Exported ${fn}`, "ok");
      return { ok: true, filename: fn };
    }
    if (cmd === "exportZip" && extracted?.pkg) {
      const fn = await schema.exportAsZip(extracted.pkg, extracted.mediaBlobs || [], { includeKageBundle: true });
      log(`Exported ${fn} (JSON + Images + KAGE)`, "ok");
      return { ok: true, filename: fn };
    }
    if (cmd === "copyExtractedJson" && extracted?.pkg) {
      const txt = JSON.stringify(extracted.pkg, null, 2);
      try { await navigator.clipboard.writeText(txt); } catch (_) {}
      log("Copied story JSON to clipboard.", "ok");
      return { ok: true, text: txt };
    }
    if (cmd === "sendExtractedToImport" && extracted?.pkg) {
      const pkg = schema.normalizePackage(extracted.pkg);
      if (pkg) {
        queue.push(pkg);
        selectedIndex = queue.length - 1;
        if (extracted.mediaBlobs?.length) await storage.mediaReplaceStory(pkg.storyId, extracted.mediaBlobs);
        await refreshMediaMeta();
        await saveQueueState();
        ui = storage.setUI({ tab: "import" });
        log(`Sent "${pkg.profile?.storyName || "Story"}" to Import Queue.`, "ok");
        render(); pushSnapshot();
      }
      return { ok: true };
    }
    if (cmd === "inspectDom") {
      const rep = adapter?.inspectDom ? adapter.inspectDom() : dom.inspectGenericDom();
      lastInspect = JSON.stringify(rep, null, 2);
      log("DOM snapshot captured.", "ok");
      render(); pushSnapshot();
      return { ok: true, report: lastInspect };
    }
    if (cmd === "downloadTemplate") {
      const fn = await schema.downloadUniversalTemplate();
      log(`Downloaded template: ${fn}`, "ok");
      return { ok: true, filename: fn };
    }
    if (cmd === "downloadAiConverter") {
      const fn = schema.downloadAiConverterMd();
      log(`Downloaded AI Converter spec: ${fn}`, "ok");
      return { ok: true, filename: fn };
    }
    if (cmd === "getAiConverterMd") {
      return { ok: true, markdown: schema.buildAiConverterMarkdown() };
    }
    if (cmd === "resetAll") {
      await storage.resetAll();
      queue = []; selectedIndex = 0; extracted = null; rawKageZip = null; rawWakuFiles = null;
      mediaCountByStory = {}; coverDataUrlByStory = {}; extractedCoverDataUrl = null; progressPct = 0;
      ui = storage.getUI();
      log("Cache & IndexedDB cleared.");
      pushSnapshot();
      return { ok: true };
    }
    return { ok: false, error: `Unknown command: ${cmd}` };
  }

  function buildKbScopeEditorHtml(pkg) {
    if (!pkg || plat.id !== "ooc") return "";
    const kbMode = ui.opts.kbMode || "priority";
    const gScope = ui.opts.kbScope || "auto";
    const scenNames = getScenarioNames(pkg);
    const kbs = (pkg.keywordBook || [])
      .map((kb, idx) => ({ kb, idx }))
      .filter((x) => x.kb && (kbMode !== "priority" || x.kb.priority));
    if (!kbs.length) return "";

    const counts = { all: 0, byKey: {} };
    const rowsHtml = kbs.map(({ kb, idx }) => {
      let activeIdx = getKbActiveIndices(kb, scenNames);
      if (gScope === "all") activeIdx = scenNames.map((_, i) => i);
      else if (gScope === "current_only") activeIdx = [0];
      const isAll = activeIdx.length === scenNames.length;
      if (isAll) counts.all++;
      else {
        const key = activeIdx.map((i) => `S${i + 1}`).join("+");
        counts.byKey[key] = (counts.byKey[key] || 0) + 1;
      }
      const lbl = `${kb.priority ? "★ " : ""}${kb.title || `KB #${idx + 1}`}`;
      const pills = [
        `<button type="button" class="kp ${isAll ? "on all" : ""}" data-a="kb-all" data-ki="${idx}" title="Apply to all scenarios">ALL</button>`,
        ...scenNames.map((sn, si) => `<button type="button" class="kp ${activeIdx.includes(si) ? "on" : ""}" data-a="kb-s" data-ki="${idx}" data-si="${si}" title="${esc(sn)}">S${si + 1}</button>`)
      ].join("");
      return `<div class="krow ${gScope !== "auto" ? "dim" : ""}"><span class="kt" title="${esc(lbl)}">${esc(lbl)}</span><span class="kps">${pills}</span></div>`;
    }).join("");

    const parts = [];
    if (counts.all) parts.push(`${counts.all} ALL`);
    Object.keys(counts.byKey).sort().forEach((k) => parts.push(`${counts.byKey[k]} ${k}`));
    const forced = gScope === "all" ? " · forced ALL" : gScope === "current_only" ? " · forced S1" : "";
    return `<details class="kbox"><summary>Per-KB Scopes (${parts.join(" · ")}${forced})</summary><div class="klist">${rowsHtml}</div></details>`;
  }

  function renderImportTab(pkg) {
    const storyName = pkg?.profile?.storyName || pkg?.storyId || "No story loaded";
    const imgCount = pkg ? (mediaCountByStory[pkg.storyId] || pkg.media?.length || 0) : 0;
    const coverUrl = pkg ? coverDataUrlByStory[pkg.storyId] || "" : "";
    const scens = pkg?.intro?.scenarios || [];
    const kbs = pkg?.keywordBook || [];
    const prioKbs = kbs.filter((k) => k?.priority).length;
    const chars = pkg?.characters || [];
    const slashes = pkg?.slashCommands || [];
    const tags = pkg?.publish?.hashtags || [];

    const optPrev = getOptPreview(pkg);
    const summary = pkg
      ? `<div class="card story-card">
          ${coverUrl ? `<img class="cov" src="${coverUrl}" alt="Cover">` : ""}
          <div class="sinfo">
            <div class="ctitle">${esc(storyName)}</div>
            <div class="cmeta">Source: <b>${esc(pkg.sourcePlatform || "manual")}</b>${pkg.sourceStudio ? ` · ${esc(pkg.sourceStudio)}` : ""}</div>
            <div class="chips">
              <span>Intro ${(pkg.profile?.oneLineIntro || "").length}c</span>
              <span>Prompt ${(pkg.basicSettings?.prompt || "").length}c</span>
              <span>${scens.length} Scen</span>
              <span>${prioKbs}/${kbs.length} KB</span>
              ${chars.length ? `<span>${chars.length} Cast</span>` : ""}
              ${slashes.length ? `<span>${slashes.length} /cmd</span>` : ""}
              <span>${tags.length} Tags</span>
              <span>${imgCount} Img</span>
              ${optPrev?.notes?.length ? `<span style="border-color:rgba(52,211,153,0.45);color:#a7f3d0;background:rgba(16,185,129,0.12);" title="${esc([...(optPrev.notes || []), ...(optPrev.warnings || [])].join(' · '))}">⚡ Optimized</span>` : ""}
            </div>
          </div>
        </div>`
      : "";

    const dropBgStyle = assets.dropBanner
      ? `background:linear-gradient(180deg,rgba(11,9,20,0.34) 0%,rgba(19,14,34,0.68) 100%),url('${assets.dropBanner}') center/cover no-repeat,#130f22;`
      : "";
    // STATE 1: No story loaded — 100% pure Drop Focus (zero visual noise)
    if (!pkg) {
      return `
        <label class="drop hero-empty" id="cp-drop" style="${dropBgStyle}">
          ${assets.portalDrop ? `<img class="drop-img" src="${assets.portalDrop}" alt="">` : ""}
          <div class="drop-t">Drop <b>.json</b>, <b>.zip</b> or <b>.md</b> story files</div>
          <div class="drop-s">Supports Canon v2, OOC v1, KAGESEKAI &amp; WAKU</div>
          <input type="file" id="cp-file" accept=".json,.zip,.md" multiple hidden>
        </label>
        <button class="sec sm" style="width:100%;" data-a="paste-open">Paste JSON</button>
      `;
    }

    // STATE 2: Story loaded — Full Cockpit + Next Story / Drop Another toggle
    const hasRun2 = scens.length >= 2;
    const run2Toggle = hasRun2
      ? `<label class="chk"><input type="checkbox" data-opt="includeRun2" ${ui.opts.includeRun2 ? "checked" : ""}> Include Run 2 (+ Add Scenario)</label>`
      : `<label class="chk dim" title="Only 1 scenario in selected story"><input type="checkbox" data-opt="includeRun2" disabled> Include Run 2 <span class="muted">(1 scenario only)</span></label>`;

    const nextIdx = queue.length > 1 ? (selectedIndex + 1) % queue.length : 0;
    const queueBar = queue.length > 1
      ? `<div class="row qrow">
          <button class="sec sm" data-a="q-prev" title="Previous story">◀</button>
          <select id="cp-qsel">${queue.map((p, i) => `<option value="${i}" ${i === selectedIndex ? "selected" : ""}>${i + 1}. ${esc(p.profile?.storyName || p.storyId || "Story")}</option>`).join("")}</select>
          <button class="sec sm ${lastFillSuccess ? "next-hi" : ""}" data-a="q-next" title="Load next story">Next (${nextIdx + 1}/${queue.length}) →</button>
        </div>`
      : "";

    let platControls = "";
    if (plat.id === "ooc" || plat.id === "eka") {
      const steps = adapter?.steps || [];
      const quickSteps = steps.filter((s) => s.key === "cover" || s.key === "gallery" || s.key === "scenes");
      const manualSteps = steps
        .filter((s) => s.key !== "state" && s.key !== "cover" && s.key !== "gallery" && s.key !== "scenes")
        .map((s) => ({ key: s.key, label: String(s.label || s.key).replace(/^Type:\s*/i, "") }));
      platControls = `
        ${quickSteps.length ? `<div class="sgrid2">
          ${quickSteps.map((s) => `<button class="sec sm" data-a="step" data-step="${esc(s.key)}" ${busy ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
        </div>` : ""}
        <details class="kbox">
          <summary>Options &bull; ${ui.opts.kbMode === "all" ? "All KBs" : "Priority KBs"}${hasRun2 && ui.opts.includeRun2 ? " &bull; Run 2" : ""}${ui.opts.uploadCover ? " &bull; Cover" : ""}</summary>
          <div style="margin-top:6px;">
            <div class="row">
              <label class="lbl">KBs</label>
              <select data-opt="kbMode">
                <option value="priority" ${ui.opts.kbMode === "priority" ? "selected" : ""}>Priority only</option>
                <option value="all" ${ui.opts.kbMode === "all" ? "selected" : ""}>All KBs</option>
              </select>
            </div>
            ${plat.id === "ooc" ? `<div class="row">
              <label class="lbl">Scope</label>
              <select data-opt="kbScope">
                <option value="auto" ${ui.opts.kbScope === "auto" ? "selected" : ""}>Auto (per-KB)</option>
                <option value="all" ${ui.opts.kbScope === "all" ? "selected" : ""}>Force ALL scenarios</option>
                <option value="current_only" ${ui.opts.kbScope === "current_only" ? "selected" : ""}>Force S1 only</option>
              </select>
            </div>
            ${buildKbScopeEditorHtml(pkg)}` : ""}
            ${run2Toggle}
            <label class="chk"><input type="checkbox" data-opt="uploadCover" ${ui.opts.uploadCover ? "checked" : ""}> Auto-upload Cover from ZIP</label>
            <label class="chk"><input type="checkbox" data-opt="prefixSlash" ${ui.opts.prefixSlash ? "checked" : ""}> Prefix "/" on Slash Commands</label>
          </div>
        </details>
        ${manualSteps.length ? `<details class="kbox"><summary>Manual Step-by-Step (Fallback)</summary>
          <div class="sgrid2" style="margin-top:6px;">
            ${manualSteps.map((s) => `<button class="sec sm" data-a="step" data-step="${esc(s.key)}" ${busy ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
          </div>
        </details>` : ""}
      `;
    } else if (plat.id === "waku") {
      const steps = adapter?.steps || [];
      const mediaSteps = steps.filter((s) => s.group === "media" || ["cover", "portraits", "scenes"].includes(s.key));
      const sectionSteps = steps.filter((s) => s.group === "section" || !["cover", "portraits", "scenes"].includes(s.key));
      platControls = `
        <div class="sgrid">
          ${mediaSteps.map((s) => `<button class="sec sm" data-a="step" data-step="${esc(s.key)}" ${busy ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
        </div>
        ${sectionSteps.length ? `<details class="kbox"><summary>Manual Step-by-Step</summary>
          <div class="sgrid2" style="margin-top:6px;">
            ${sectionSteps.map((s) => `<button class="sec sm" data-a="step" data-step="${esc(s.key)}" ${busy ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
          </div>
          <button class="sec sm" style="width:100%;margin-top:6px;" data-a="waku-legacy">Legacy WAKU Panel</button>
        </details>` : ""}
      `;
    } else if (plat.id === "kagesekai" || plat.id === "isekaizero") {
      const steps = adapter?.steps || [];
      platControls = `
        <div class="sgrid2">
          <button class="sec sm" data-a="kage-resume" ${busy ? "disabled" : ""}>Resume</button>
          <button class="sec sm" data-a="kage-legacy">Full KAGE Panel</button>
        </div>
        ${steps.length ? `<details class="kbox"><summary>Manual Step-by-Step</summary>
          <div class="sgrid2" style="margin-top:6px;">
            ${steps.map((s) => `<button class="sec sm" data-a="step" data-step="${esc(s.key)}" ${busy ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
          </div>
        </details>` : ""}
      `;
    } else {
      platControls = `
        <label class="chk"><input type="checkbox" data-opt="uploadCover" ${ui.opts.uploadCover ? "checked" : ""}> Auto-upload Cover from ZIP</label>
        <div class="muted small" style="margin:4px 0;">Semantic mapper active for <b>${esc(plat.name)}</b>. Use Tools &rarr; Inspect Page DOM if a field needs tuning.</div>
      `;
    }

    const compactDropBgStyle = assets.dropBanner
      ? `background:linear-gradient(90deg,rgba(19,14,34,0.72) 0%,rgba(19,14,34,0.5) 100%),url('${assets.dropBanner}') center/cover no-repeat,#130f22;`
      : "";
    const dropDrawerHtml = showDropDrawer
      ? `<div style="margin-top:6px;">
          <label class="drop compact" id="cp-drop" style="${compactDropBgStyle}">
            ${assets.portalDrop ? `<img class="drop-img-sm" src="${assets.portalDrop}" alt="">` : ""}
            <span class="drop-t">＋ Drop or click to add <b>.json / .zip / .md</b></span>
            <input type="file" id="cp-file" accept=".json,.zip,.md" multiple hidden>
          </label>
          <button class="sec sm" style="width:100%;" data-a="paste-open">Paste JSON</button>
        </div>`
      : "";

    return `
      ${summary}
      ${platControls}
      ${queueBar}
      <div class="row" style="margin-top:4px;">
        <button class="sec sm" data-a="toggle-drop">${showDropDrawer ? "Hide Drop" : "＋ Drop Another"}</button>
        <button class="sec sm" data-a="q-clear">Clear Queue</button>
        <span class="badge">${selectedIndex + 1} / ${queue.length}</span>
      </div>
      ${dropDrawerHtml}
    `;
  }

  function renderExtractTab() {
    const ep = extracted?.pkg;
    const eImgs = extracted?.mediaBlobs?.length || 0;
    const activeStep = adapter?.detectStep ? adapter.detectStep() : "unknown";
    const stepText = activeStep && activeStep !== "unknown" ? activeStep : "Auto-detect";
    const preview = ep
      ? `<div class="card story-card">
          ${extractedCoverDataUrl ? `<img class="cov" src="${extractedCoverDataUrl}" alt="Cover">` : ""}
          <div class="sinfo">
            <div class="ctitle">${esc(ep.profile?.storyName || "Untitled")}</div>
            <div class="cmeta">Extracted from <b>${esc(ep.sourcePlatform || plat.id)}</b></div>
            <div class="chips">
              <span>Intro ${(ep.profile?.oneLineIntro || "").length}c</span>
              <span>Prompt ${(ep.basicSettings?.prompt || "").length}c</span>
              <span>${(ep.intro?.scenarios || []).length} Scen</span>
              <span>${(ep.keywordBook || []).length} KB</span>
              <span>${(ep.characters || []).length} Cast</span>
              <span>${(ep.slashCommands || []).length} /cmd</span>
              <span>${(ep.publish?.hashtags || []).length} Tags</span>
              <span>${eImgs} Img</span>
            </div>
            <div class="row" style="margin-top:8px;">
              <button class="pri sm" data-a="exp-zip">Download .ZIP (${eImgs} img)</button>
              <button class="sec sm" data-a="exp-json">.JSON</button>
            </div>
            <div class="sgrid2" style="margin-top:6px;">
              <button class="sec sm" data-a="exp-copy">Copy JSON</button>
              <button class="sec sm" data-a="exp-to-import">Send to Import</button>
            </div>
          </div>
        </div>`
      : `<div class="empty-codex">
          ${assets.extractCodex ? `<img src="${assets.extractCodex}" alt="Canon Codex">` : ""}
          <b>Extract ${esc(plat.name)} Story</b>
          <span class="step-pill">Detected step: ${esc(stepText)}</span>
          <div class="cmeta">Pulls your open story into a universal <b>Canon v2 .json</b> or complete <b>.zip</b> archive with all images &amp; KAGESEKAI bundle.</div>
          <div class="chips" style="justify-content:center;">
            <span>Profile</span><span>Prompt</span><span>Scenarios</span><span>Media</span><span>KBs</span><span>Slash</span><span>Tags</span>
          </div>
        </div>`;

    return `
      <label class="chk"><input type="checkbox" data-opt="includeImages" ${ui.opts.includeImages ? "checked" : ""}> Include images (cover / cast / scenes &rarr; ZIP)</label>
      <div class="row act">
        <button class="pri" data-a="ext-all" ${busy ? "disabled" : ""}>Extract Full Story</button>
        <button class="sec" data-a="ext-cur" ${busy ? "disabled" : ""}>Step Only</button>
      </div>
      ${preview}
    `;
  }

  function renderToolsTab() {
    const platLinks = [
      { id: "ooc", name: "OOC.ai", url: "https://ooc.ai" },
      { id: "kagesekai", name: "KAGESEKAI", url: "https://www.kagesekai.ai" },
      { id: "isekaizero", name: "ISEKAI ZERO", url: "https://www.isekaizero.ai" },
      { id: "waku", name: "WAKU", url: "https://web.playwaku.app" },
      { id: "eka", name: "EKA (eka.chat)", url: "https://eka.chat", span: true }
    ];
    const linksHtml = platLinks
      .map((pl) => {
        const isHere = pl.id === plat.id;
        return `<a href="${pl.url}" target="_blank" class="${isHere ? "active" : ""}" ${pl.span ? 'style="grid-column:span 2;"' : ""}><span>${esc(pl.name)}</span><span class="${isHere ? "apill" : ""}">${isHere ? "ACTIVE" : "↗"}</span></a>`;
      })
      .join("");
    const crestStyle = assets.toolsCrest
      ? `background:linear-gradient(90deg,rgba(11,9,20,0.85) 0%,rgba(19,14,34,0.38) 50%,rgba(11,9,20,0.85) 100%),url('${assets.toolsCrest}') center/cover no-repeat,#130f22;`
      : "";
    return `
      <div class="tools-crest" style="${crestStyle}">
        <b>Portkey</b>
        <span>Unified Multi-Platform Engine &bull; v${esc(CP.VERSION || "1.11.1")}</span>
      </div>
      <div class="card">
        <div class="ai-hdr">
          ${assets.aiSpark ? `<img class="ai-icon" src="${assets.aiSpark}" alt="AI Converter">` : ""}
          <div>
            <div class="cmeta" style="text-transform:uppercase;letter-spacing:.06em;font-weight:700;color:#efe9ff;margin-bottom:2px;">Template for AI</div>
            <div class="cmeta">Give your AI the exact <b>canon_story_package_v2</b> structure to convert any story for import.</div>
          </div>
        </div>
        <div class="sgrid2" style="margin-top:8px;">
          <button class="pri sm" data-a="ai-converter">Option 1: Spec (.md)</button>
          <button class="sec sm" data-a="template">Option 2: Full Kit (.zip)</button>
        </div>
      </div>
      <div class="card">
        <div class="cmeta" style="text-transform:uppercase;letter-spacing:.06em;font-weight:700;margin-bottom:7px;">Supported Platforms</div>
        <div class="links">${linksHtml}</div>
        <button class="sec sm" style="width:100%;margin-top:8px;" data-a="open-sp">Open Side Panel</button>
      </div>
      <details class="kbox" ${lastInspect ? "open" : ""}>
        <summary>Diagnostics &amp; Maintenance</summary>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:7px;">
          <div class="url">${esc(location.href)}</div>
          <div class="sgrid2">
            <button class="sec sm" data-a="inspect">Inspect Page DOM</button>
            <button class="sec sm" data-a="inspect-copy" ${lastInspect ? "" : "disabled"}>Copy Report</button>
          </div>
          ${lastInspect ? `<pre class="insp">${esc(lastInspect.slice(0, 2200))}</pre>` : ""}
          <button class="sec sm danger" style="width:100%;" data-a="reset">Reset Cache</button>
        </div>
      </details>
    `;
  }

  function getGuidedHint() {
    if (ui.tab !== "import") return "";
    const recent = (ui.log || []).slice(-6).map((l) => l.line || "").reverse();
    const hit = recent.find((ln) => /press "Add" in Intro|press "Media images"|press "Scene images"|Upload Title Image|Upload Cover/i.test(ln));
    return hit ? hit.replace(/^\[\d{2}:\d{2}:\d{2}\]\s*/, "Next action: ") : "";
  }

  function render() {
    if (!root) return;
    const pkg = currentPkg();
    const lastLog = ui.log[ui.log.length - 1];
    const heroStyle = assets.heroBg
      ? `background:linear-gradient(90deg,rgba(11,9,20,0.93) 0%,rgba(19,14,34,0.72) 60%,rgba(19,14,34,0.45) 100%),url('${assets.heroBg}') center/cover no-repeat,#140f24;`
      : "";
    const logoImg = assets.logo ? `<img class="logo" src="${assets.logo}" alt="CE">` : `<span class="pdot" style="background:${plat.color}"></span>`;

    if (!ui.open) {
      root.innerHTML = `${buildStyle()}<button class="fab" data-a="open-panel" title="Open Portkey">${logoImg}<span>${esc(plat.badge)}</span></button>`;
      applyPos();
      return;
    }

    if (ui.min) {
      root.innerHTML = `${buildStyle()}<div class="pill" data-drag="1">${logoImg}<b>Portkey</b><span class="pbadge" style="border-color:${plat.color}">${esc(plat.badge)}</span><button class="icon" data-a="open-sp" title="Open Side Panel">◧</button><button class="icon" data-a="min" title="Expand">▢</button></div>`;
      applyPos();
      return;
    }

    const bodyHtml = ui.tab === "extract" ? renderExtractTab() : ui.tab === "tools" ? renderToolsTab() : renderImportTab(pkg);
    const guidedHint = getGuidedHint();
    const stickyBarHtml = ui.tab === "import"
      ? `<div class="sticky-bar">
          ${guidedHint ? `<div class="guided-hint">${esc(guidedHint)}</div>` : ""}
          <div class="row" style="margin:0;flex-wrap:nowrap;">
            <button class="pri" data-a="fill-all" ${busy || !pkg ? "disabled" : ""}>Auto-Fill All</button>
            <button class="sec" data-a="fill-cur" ${busy || !pkg ? "disabled" : ""}>Fill Step</button>
            ${busy ? `<button class="stop" data-a="stop">Stop</button>` : ""}
          </div>
        </div>`
      : "";
    const modalHtml = pasteOpen
      ? `<div class="modal"><div class="mcard"><b>Paste Story JSON (Canon v2 or OOC v1)</b><textarea id="cp-paste-ta" rows="7" placeholder='{"schema":"ooc_story_package_v1",...}'></textarea><div class="row"><button class="pri sm" data-a="paste-ok">Load Story</button><button class="sec sm" data-a="paste-close">Cancel</button></div></div></div>`
      : "";

    const bodyBgStyle = assets.sidebarBg
      ? `background:linear-gradient(180deg,rgba(11,9,20,0.28) 0%,rgba(11,9,20,0.56) 100%),url('${assets.sidebarBg}') center/cover no-repeat,#0b0914;`
      : "";
    root.innerHTML = `${buildStyle()}
      <div class="panel">
        <div class="hdr" data-drag="1" style="${heroStyle}">
          ${logoImg}
          <div class="htxt"><div class="htitle"><b>Portkey</b><span class="ver">v${esc(CP.VERSION || "1.11.1")}</span></div><span>Story Porter &bull; ${esc(plat.name)}</span></div>
          <span class="pbadge" style="border-color:${plat.color}">${esc(plat.badge)}</span>
          <button class="icon" data-a="open-sp" title="Dock in Side Panel">◧</button>
          <button class="icon" data-a="min" title="Minimize">–</button>
          <button class="icon" data-a="hide" title="Hide">×</button>
        </div>
        <div class="tabs">
          <button class="tab ${ui.tab === "import" ? "on" : ""}" data-a="tab" data-tab="import">Import</button>
          <button class="tab ${ui.tab === "extract" ? "on" : ""}" data-a="tab" data-tab="extract">Extract</button>
          <button class="tab ${ui.tab === "tools" ? "on" : ""}" data-a="tab" data-tab="tools">Tools</button>
        </div>
        <div class="body" style="${bodyBgStyle}">
          ${bodyHtml}
        </div>
        ${stickyBarHtml}
        <div class="footer">
          <div class="bar"><div style="width:${progressPct}%"></div></div>
          <div class="loghdr">
            <details class="logbox">
              <summary>Activity Log (${ui.log.length})</summary>
              <div class="logs">${ui.log.slice(-80).map((l) => `<div class="l ${l.kind}">${esc(l.line)}</div>`).join("") || '<div class="muted">No activity yet.</div>'}</div>
            </details>
            <button class="link" data-a="log-clear" title="Clear activity log">Clear</button>
          </div>
          <div class="last ${lastLog?.kind || ""}">${esc(lastLog ? lastLog.line : "Ready.")}</div>
        </div>
        <div class="drag-overlay" id="cp-drag-ov"><div class="drag-box">${assets.portalDrop ? `<img class="drop-img" src="${assets.portalDrop}" alt="" style="margin:0 auto 8px;display:block;">` : ""}✦ Drop .json, .zip or .md anywhere to load</div></div>
        ${modalHtml}
      </div>`;
    applyPos();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => applyPos());
    setTimeout(() => applyPos(), 120);
    if (typeof ResizeObserver === "function") {
      try {
        if (panelRO) panelRO.disconnect();
        const box = root.querySelector(".panel, .pill, .fab");
        if (box) {
          panelRO = new ResizeObserver(() => applyPos());
          panelRO.observe(box);
        }
      } catch (_) {}
    }
  }

  function getHostBounds() {
    const box = root ? root.querySelector(".panel, .pill, .fab") : null;
    const rect = box ? box.getBoundingClientRect() : (host ? host.getBoundingClientRect() : { width: 0, height: 0 });
    const rawW = rect.width || host?.offsetWidth || 0;
    const rawH = rect.height || host?.offsetHeight || 0;
    const minW = ui.open && !ui.min ? 368 : ui.min ? 230 : 120;
    const minH = ui.open && !ui.min ? 420 : 48;
    const w = Math.min(Math.max(rawW, minW), Math.max(120, window.innerWidth - 24));
    const h = Math.min(Math.max(rawH, minH), Math.max(48, window.innerHeight - 24));
    return { w, h };
  }

  function applyPos() {
    if (!host) return;
    host.style.transition = dragging ? "none" : "left .18s ease, top .18s ease, right .18s ease, bottom .18s ease";
    if (ui.pos && typeof ui.pos.x === "number" && typeof ui.pos.y === "number") {
      const { w, h } = getHostBounds();
      const maxX = Math.max(12, window.innerWidth - w - 16);
      const maxY = Math.max(12, window.innerHeight - h - 16);
      host.style.left = `${Math.max(12, Math.min(maxX, ui.pos.x))}px`;
      host.style.top = `${Math.max(12, Math.min(maxY, ui.pos.y))}px`;
      host.style.right = "auto";
      host.style.bottom = "auto";
      return;
    }

    // Always anchor Canon Events Story Porter at bottom-right (multi-site primary dock).
    // Automatically glides left with window.innerWidth when the Chrome Side Panel opens.
    host.style.right = "18px";
    host.style.bottom = "18px";
    host.style.left = "auto";
    host.style.top = "auto";
  }

  async function onClick(ev) {
    const btn = ev.target.closest("[data-a]");
    if (!btn) return;
    const a = btn.dataset.a;

    if (a === "open-sp") { window.postMessage({ __canonBridge: true, type: "OPEN_SIDEPANEL" }, "*"); return; }
    if (a === "open-panel") { ui = storage.setUI({ open: true, min: false }); render(); pushSnapshot(); return; }
    if (a === "hide") { ui = storage.setUI({ open: false }); render(); pushSnapshot(); return; }
    if (a === "min") { ui = storage.setUI({ min: !ui.min }); render(); pushSnapshot(); return; }
    if (a === "tab") { ui = storage.setUI({ tab: btn.dataset.tab }); render(); pushSnapshot(); return; }
    if (a === "log-clear") { await runAction("clearLog"); return; }
    if (a === "paste-open") { pasteOpen = true; render(); root.getElementById("cp-paste-ta")?.focus(); return; }
    if (a === "paste-close") { pasteOpen = false; render(); return; }
    if (a === "paste-ok") {
      const txt = (root.getElementById("cp-paste-ta")?.value || "").trim();
      if (!txt) return;
      const r = await runAction("pasteJson", { text: txt });
      if (r.ok) pasteOpen = false;
      render();
      return;
    }
    if (a === "toggle-drop") { showDropDrawer = !showDropDrawer; render(); return; }
    if (a === "q-clear") { await runAction("clearQueue"); return; }
    if (a === "q-prev" && queue.length) { await runAction("selectStory", { index: (selectedIndex - 1 + queue.length) % queue.length }); return; }
    if (a === "q-next" && queue.length) { await runAction("selectStory", { index: (selectedIndex + 1) % queue.length }); return; }
    if (a === "kb-all") { await applyKbPillToggle(Number(btn.dataset.ki), 0, true); return; }
    if (a === "kb-s") { await applyKbPillToggle(Number(btn.dataset.ki), Number(btn.dataset.si), false); return; }
    if (a === "stop") { await runAction("stop"); return; }
    if (a === "kage-resume") { await runAction("kageResume"); return; }
    if (a === "kage-legacy") { await runAction("kageLegacy"); return; }
    if (a === "waku-legacy") { await runAction("wakuLegacy"); return; }
    if (a === "fill-all") { await runAction("fillAll"); return; }
    if (a === "fill-cur") { await runAction("fillStep", { step: "current" }); return; }
    if (a === "step") { await runAction("fillStep", { step: btn.dataset.step }); return; }
    if (a === "ext-all") { await runAction("extractAll"); return; }
    if (a === "ext-cur") { await runAction("extractCurrent"); return; }
    if (a === "exp-json") { await runAction("exportJson"); return; }
    if (a === "exp-zip") { await runAction("exportZip"); return; }
    if (a === "exp-copy") { await runAction("copyExtractedJson"); return; }
    if (a === "exp-to-import") { await runAction("sendExtractedToImport"); return; }
    if (a === "inspect") { await runAction("inspectDom"); return; }
    if (a === "inspect-copy" && lastInspect) {
      try { await navigator.clipboard.writeText(lastInspect); } catch (_) {}
      log("Copied DOM report to clipboard.", "ok");
      return;
    }
    if (a === "template") { await runAction("downloadTemplate"); return; }
    if (a === "ai-converter") { await runAction("downloadAiConverter"); return; }
    if (a === "reset") {
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.classList.add("armed");
        btn.textContent = "Confirm Reset";
        setTimeout(() => {
          if (btn.dataset.armed === "1") {
            btn.dataset.armed = "";
            btn.classList.remove("armed");
            btn.textContent = "Reset Cache";
          }
        }, 5000);
        return;
      }
      await runAction("resetAll");
    }
  }

  function onChange(ev) {
    const t = ev.target;
    if (t.id === "cp-file" && t.files?.length) { handleFiles(t.files); t.value = ""; return; }
    if (t.id === "cp-qsel") { runAction("selectStory", { index: parseInt(t.value, 10) || 0 }); return; }
    const optKey = t.dataset?.opt;
    if (optKey) {
      const val = t.type === "checkbox" ? t.checked : t.value;
      runAction("setOption", { key: optKey, value: val });
    }
  }

  let dragging = null;
  function onPointerDown(ev) {
    const handle = ev.target.closest("[data-drag]");
    if (!handle || ev.target.closest("button")) return;
    const r = host.getBoundingClientRect();
    dragging = { ox: ev.clientX - r.left, oy: ev.clientY - r.top };
  }
  function onPointerMove(ev) {
    if (!dragging || !host) return;
    const { w, h } = getHostBounds();
    const maxX = Math.max(12, window.innerWidth - w - 16);
    const maxY = Math.max(12, window.innerHeight - h - 16);
    ui.pos = {
      x: Math.max(12, Math.min(maxX, ev.clientX - dragging.ox)),
      y: Math.max(12, Math.min(maxY, ev.clientY - dragging.oy))
    };
    applyPos();
  }
  function onPointerUp() {
    if (!dragging) return;
    dragging = null;
    storage.setUI({ pos: ui.pos });
  }

  function buildStyle() {
    return `<style>
      :host{all:initial;display:block;position:fixed;z-index:2147483635;font:12.5px/1.42 "Inter","Segoe UI",system-ui,-apple-system,sans-serif;color:#f8f6ff}
      *{box-sizing:border-box}
      ::-webkit-scrollbar{width:6px;height:6px}
      ::-webkit-scrollbar-track{background:transparent}
      ::-webkit-scrollbar-thumb{background:rgba(168,85,247,0.3);border-radius:999px}
      ::-webkit-scrollbar-thumb:hover{background:rgba(168,85,247,0.55)}
      .panel,.pill,.fab{background:#0b0914;border:1px solid rgba(168,85,247,0.3);box-shadow:0 16px 42px rgba(0,0,0,0.68),0 0 0 1px rgba(139,92,246,0.08) inset}
      .panel{width:368px;max-width:calc(100vw - 24px);max-height:80vh;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;position:relative}
      .pill{display:flex;align-items:center;gap:9px;padding:9px 14px;border-radius:999px;cursor:move;backdrop-filter:blur(12px);font-size:13px;border:1.5px solid rgba(168,85,247,0.48)}
      .fab{display:inline-flex;align-items:center;gap:9px;border-radius:999px;padding:9px 16px 9px 10px;font-weight:800;font-size:13.5px;letter-spacing:0.02em;cursor:pointer;color:#f8f6ff;border:1.5px solid rgba(168,85,247,0.55);background:linear-gradient(105deg,#191233,#3e1c78);box-shadow:0 12px 32px rgba(0,0,0,0.72),0 0 18px rgba(139,92,246,0.32);transition:transform .15s,box-shadow .15s}
      .fab:hover{transform:translateY(-1px);box-shadow:0 14px 36px rgba(0,0,0,0.78),0 0 24px rgba(168,85,247,0.48)}
      .fab .logo{width:30px;height:30px;border-radius:9px}
      .hdr{display:flex;align-items:center;gap:9px;padding:10px 12px;border-bottom:1px solid rgba(168,85,247,0.22);cursor:move;user-select:none;background:#140f24}
      .logo{width:26px;height:26px;border-radius:8px;border:1px solid rgba(168,85,247,0.5);box-shadow:0 0 12px rgba(139,92,246,0.35);object-fit:cover;flex-shrink:0}
      .htxt{display:flex;flex-direction:column;line-height:1.15;flex:1;min-width:0}
      .htitle{display:flex;align-items:center;gap:5px}
      .htxt b{font-size:13.5px;font-weight:800;letter-spacing:-0.01em;color:#f8f6ff}
      .ver{font-size:9px;font-weight:800;color:#e9d5ff;background:rgba(139,92,246,0.22);border:1px solid rgba(168,85,247,0.38);padding:1px 5px;border-radius:999px;letter-spacing:0.02em}
      .htxt span{font-size:10px;color:#b9add8;font-weight:600}
      .pdot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
      .pbadge{font-size:9.5px;font-weight:800;padding:2px 7px;border-radius:999px;border:1px solid #8b5cf6;background:rgba(139,92,246,0.18);color:#f3e8ff;letter-spacing:0.03em}
      .icon{background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);border-radius:7px;color:#dcd4f5;font-size:12.5px;cursor:pointer;padding:2px 6px;line-height:1.2}
      .icon:hover{background:rgba(139,92,246,0.24);color:#fff}
      .tabs{display:grid;grid-template-columns:1fr 1fr 1fr;background:#0f0c1b;border-bottom:1px solid rgba(168,85,247,0.18)}
      .tab{background:transparent;border:0;color:#9f95bf;padding:8px 6px;font:inherit;font-weight:700;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;transition:color .15s,background .15s}
      .tab:hover{color:#e6dff8}
      .tab.on{color:#fff;border-bottom-color:#a855f7;background:rgba(139,92,246,0.12)}
      .body{padding:11px 12px;overflow-y:auto;flex:1;min-height:0}
      .sticky-bar{display:flex;flex-direction:column;gap:6px;border-top:1px solid rgba(168,85,247,0.16);background:rgba(15,12,27,0.96);padding:8px 12px;flex-shrink:0}
      .guided-hint{font-size:10.5px;line-height:1.35;color:#fde68a;background:rgba(251,191,36,0.1);border:1px solid rgba(251,191,36,0.35);border-radius:8px;padding:6px 9px}
      .footer{border-top:1px solid rgba(168,85,247,0.16);background:#0f0c1b;padding:7px 12px 9px;flex-shrink:0}
      .empty-codex{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:16px 12px;background:radial-gradient(circle at 50% 0%,rgba(139,92,246,0.16),rgba(19,16,33,0.96));border:1px solid rgba(168,85,247,0.24);border-radius:13px;margin:6px 0}
      .empty-codex img{width:96px;height:96px;border-radius:14px;border:1px solid rgba(168,85,247,0.35);box-shadow:0 8px 24px rgba(139,92,246,0.25);object-fit:cover}
      .empty-codex b{font-size:13px;color:#fff}
      .step-pill{font-size:10px;font-weight:700;color:#ddd6fe;background:rgba(139,92,246,0.16);border:1px solid rgba(168,85,247,0.32);border-radius:999px;padding:2px 9px}
      .tools-crest{height:64px;border-radius:11px;border:1px solid rgba(168,85,247,0.24);display:flex;align-items:center;justify-content:center;flex-direction:column;text-align:center;gap:2px;margin-bottom:7px;background:#130f22}
      .tools-crest b{font-size:12px;letter-spacing:0.04em;text-transform:uppercase;color:#f5f3ff}
      .tools-crest span{font-size:10px;color:#c4b5fd}
      .links{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      .links a{text-decoration:none;color:#d6cfeb;background:rgba(255,255,255,0.03);border:1px solid rgba(168,85,247,0.14);border-radius:8px;padding:6px 8px;font-size:11px;font-weight:600;display:flex;justify-content:space-between;align-items:center;gap:5px}
      .links a:hover{border-color:#a855f7;color:#fff;background:rgba(139,92,246,0.12)}
      .links a.active{border-color:rgba(52,211,153,0.55);background:rgba(16,185,129,0.1);color:#ecfdf5}
      .apill{font-size:8.5px;font-weight:800;color:#6ee7b7;background:rgba(16,185,129,0.18);border:1px solid rgba(52,211,153,0.45);padding:1px 5px;border-radius:999px;letter-spacing:0.04em}
      .danger:hover:not(:disabled){border-color:rgba(248,113,113,0.65);color:#fecaca;background:rgba(220,38,38,0.14)}
      .danger.armed{background:#dc2626!important;border-color:#f87171!important;color:#fff!important}
      @keyframes portalFloat{0%,100%{transform:translateY(0px);box-shadow:0 8px 24px rgba(139,92,246,0.38)}50%{transform:translateY(-3px);box-shadow:0 12px 30px rgba(168,85,247,0.58)}}
      .drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:2px dashed rgba(168,85,247,0.55);border-radius:14px;padding:22px 14px;min-height:158px;text-align:center;cursor:pointer;background:radial-gradient(circle at 50% 0%,rgba(139,92,246,0.18),rgba(19,16,33,0.94));color:#f2ecff;margin-bottom:8px;box-shadow:0 8px 24px rgba(0,0,0,0.42),0 0 20px rgba(139,92,246,0.16) inset;transition:border-color .18s,transform .15s,box-shadow .18s}
      .drop.compact{flex-direction:row;justify-content:flex-start;text-align:left;padding:9px 11px;min-height:50px;border-radius:11px;margin-bottom:6px;gap:9px}
      .drop:hover,.drop.over{border-color:#d8b4fe;transform:translateY(-1px);box-shadow:0 10px 28px rgba(0,0,0,0.5),0 0 28px rgba(168,85,247,0.34) inset}
      .drop-img{width:66px;height:66px;border-radius:14px;border:1.5px solid rgba(192,132,252,0.52);box-shadow:0 8px 24px rgba(139,92,246,0.4);margin-bottom:2px;object-fit:cover;animation:portalFloat 3.4s ease-in-out infinite}
      .drop-img-sm{width:32px;height:32px;border-radius:8px;border:1px solid rgba(192,132,252,0.52);box-shadow:0 0 12px rgba(168,85,247,0.45);object-fit:cover;flex-shrink:0}
      .drop-t{font-size:13px;font-weight:700;text-shadow:0 1px 8px rgba(0,0,0,0.85)}
      .drop-s{font-size:10.5px;color:#d6cfeb;text-shadow:0 1px 6px rgba(0,0,0,0.85)}
      .ai-hdr{display:flex;align-items:center;gap:9px}
      .ai-icon{width:40px;height:40px;border-radius:10px;border:1px solid rgba(168,85,247,0.48);box-shadow:0 0 14px rgba(139,92,246,0.35);object-fit:cover;flex-shrink:0}
      .row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:6px 0}
      .row.act{margin-top:9px}
      .row.qrow select{flex:1;min-width:0}
      .lbl{font-size:11px;font-weight:700;color:#b2a7d1;min-width:44px}
      select,textarea{font:inherit;background:#161227;color:#f8f6ff;border:1px solid rgba(168,85,247,0.26);border-radius:8px;padding:5px 7px;font-size:11.5px;flex:1;outline:none}
      select:focus,textarea:focus{border-color:#a855f7}
      textarea{width:100%;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
      button{font:inherit;border:0;border-radius:8px;padding:7px 11px;cursor:pointer;color:#fff;font-weight:700;font-size:12px;transition:filter .12s,background .12s}
      button:disabled{opacity:.38;cursor:default}
      .pri{background:linear-gradient(95deg,#7c3aed,#a855f7);box-shadow:0 4px 14px rgba(139,92,246,0.32);flex:1}
      .pri:hover:not(:disabled){filter:brightness(1.08)}
      .sec{background:#1b1630;border:1px solid rgba(168,85,247,0.24);color:#ece6fb}
      .sec:hover:not(:disabled){background:#261f42;border-color:rgba(168,85,247,0.45)}
      .stop{background:#dc2626;padding:7px 11px}
      .sm{padding:5px 8px;font-size:11px}
      .badge{margin-left:auto;font-size:10.5px;font-weight:700;color:#e9d5ff;background:rgba(139,92,246,0.18);border:1px solid rgba(168,85,247,0.28);padding:2px 8px;border-radius:999px}
      .card{background:rgba(19,16,33,0.86);backdrop-filter:blur(8px);border:1px solid rgba(168,85,247,0.2);border-radius:11px;padding:10px;margin:7px 0}
      .story-card{display:flex;gap:10px;align-items:flex-start}
      .cov{width:54px;height:78px;border-radius:8px;object-fit:cover;border:1px solid rgba(168,85,247,0.35);flex-shrink:0;background:#0b0914}
      .sinfo{flex:1;min-width:0}
      .ctitle{font-weight:800;font-size:13px;color:#fff;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .cmeta{font-size:10.5px;color:#a59bc4}
      .chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
      .chips span{background:rgba(139,92,246,0.12);border:1px solid rgba(168,85,247,0.24);border-radius:999px;padding:2px 7px;font-size:10px;color:#ece5ff;font-weight:600}
      .ptag{font-size:10px;font-weight:800;padding:2px 8px;border-radius:999px;border:1px solid;background:#100d1c;color:#bfb6d9}
      .ptag.here{background:rgba(139,92,246,0.22);color:#fff}
      .chk{display:flex;align-items:center;gap:7px;font-size:11.5px;color:#dfd8f3;margin:5px 0;cursor:pointer;user-select:none}
      .chk.dim{opacity:.42;cursor:not-allowed}
      .chk input{accent-color:#9333ea;margin:0}
      .sgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin:7px 0}
      .sgrid2{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin:6px 0}
      .kbox{border:1px solid rgba(168,85,247,0.24);border-radius:9px;background:#110e1d;padding:6px 8px;margin:6px 0}
      .kbox summary{cursor:pointer;font-size:11px;font-weight:700;color:#efe9ff}
      .klist{max-height:155px;overflow-y:auto;margin-top:6px;display:flex;flex-direction:column;gap:4px}
      .krow{display:flex;align-items:center;justify-content:space-between;gap:5px;background:#1a152c;border:1px solid rgba(168,85,247,0.12);border-radius:6px;padding:4px 6px;font-size:10.5px}
      .krow.dim{opacity:.55}
      .kt{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#eae4fa}
      .kps{display:flex;gap:3px;flex-shrink:0}
      .kp{padding:2px 5px;font-size:9.5px;border-radius:5px;border:1px solid rgba(168,85,247,0.3);background:#0f0c1a;color:#b4a9d4;font-weight:700}
      .kp.on{background:#8b5cf6;border-color:#a855f7;color:#fff}
      .kp.on.all{background:#0d9488;border-color:#14b8a6}
      .bar{height:5px;background:#1c172e;border-radius:999px;overflow:hidden;margin:9px 0 6px}
      .bar div{height:100%;background:linear-gradient(90deg,#7c3aed,#c084fc);transition:width .25s ease}
      .loghdr{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .logbox{flex:1;min-width:0}
      .logbox summary{cursor:pointer;font-size:11px;color:#a59bc4;font-weight:600;padding:2px 0}
      .drop.hero-empty{min-height:200px;padding:26px 16px}
      .drop.hero-empty .drop-img{width:76px;height:76px;border-radius:16px}
      .next-hi{border-color:rgba(52,211,153,0.75)!important;background:rgba(16,185,129,0.2)!important;color:#ecfdf5!important;box-shadow:0 0 14px rgba(16,185,129,0.35)}
      .drag-overlay{position:absolute;inset:0;background:rgba(19,12,38,0.88);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:18px;z-index:40;pointer-events:none}
      .drag-overlay.show{display:flex}
      .drag-box{border:2px dashed #c084fc;border-radius:16px;padding:28px 20px;text-align:center;color:#f5f3ff;font-weight:800;font-size:14px;box-shadow:0 0 30px rgba(168,85,247,0.35) inset}
      .logs{max-height:135px;overflow:auto;background:#07060d;border:1px solid rgba(168,85,247,0.16);border-radius:8px;padding:6px 7px;font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin-top:4px}
      .l{white-space:pre-wrap;padding:2px 0;border-bottom:1px solid rgba(255,255,255,0.04);color:#d6cfeb}
      .l.ok,.last.ok{color:#6ee7b7}.l.warn,.last.warn{color:#fcd34d}.l.err,.last.err{color:#fca5a5}
      .last{margin-top:5px;font-size:10.5px;color:#c5bce2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .link{background:none;border:0;color:#c084fc;font-size:10.5px;text-decoration:underline;padding:3px 0;cursor:pointer}
      .muted{color:#9f95bf}.small{font-size:11px;line-height:1.45}
      .url{font-size:10.5px;color:#ddd6fe;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
      .insp{max-height:175px;overflow:auto;background:#07060d;border:1px solid rgba(168,85,247,0.2);border-radius:8px;padding:7px;font-size:10px;color:#e2d9fa;white-space:pre-wrap;margin-top:6px}
      .modal{position:absolute;inset:0;background:rgba(6,4,12,.88);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:14px}
      .mcard{background:#151126;border:1px solid rgba(168,85,247,0.45);border-radius:12px;padding:12px;width:100%;display:flex;flex-direction:column;gap:8px;box-shadow:0 20px 50px rgba(0,0,0,.7)}
    </style>`;
  }

  function mount() {
    if (document.getElementById(CP.PANEL_ID)) return;
    if (adapter?.isCreatorPage && !adapter.isCreatorPage() && ui.open) {
      ui.min = true;
    }

    host = document.createElement("div");
    host.id = CP.PANEL_ID;
    root = host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(host);

    root.addEventListener("click", onClick);
    root.addEventListener("change", onChange);
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types && [...e.dataTransfer.types].includes("Files")) {
        e.preventDefault();
        root.getElementById("cp-drag-ov")?.classList.add("show");
      }
      if (e.target.closest("#cp-drop")) { e.preventDefault(); root.getElementById("cp-drop")?.classList.add("over"); }
    });
    root.addEventListener("dragleave", (e) => {
      if (e.target.closest("#cp-drop")) root.getElementById("cp-drop")?.classList.remove("over");
      if (!e.relatedTarget || !root.contains(e.relatedTarget)) {
        root.getElementById("cp-drag-ov")?.classList.remove("show");
      }
    });
    root.addEventListener("drop", (e) => {
      root.getElementById("cp-drag-ov")?.classList.remove("show");
      root.getElementById("cp-drop")?.classList.remove("over");
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        handleFiles(e.dataTransfer.files);
      }
    });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("resize", applyPos);
    window.visualViewport?.addEventListener("resize", applyPos);

    // Bridge messages (assets, popup, Side Panel RPC)
    window.addEventListener("message", async (ev) => {
      if (ev.source !== window || !ev.data || ev.data.__canonBridge !== true) return;
      const d = ev.data;
      if (d.type === "ASSETS_READY" && d.assets) {
        assets = { ...assets, ...d.assets };
        render();
      } else if (d.type === "TOGGLE_PANEL") {
        ui = storage.setUI({ open: !ui.open, min: false });
        render();
        pushSnapshot();
      } else if (d.type === "SHOW_TAB") {
        ui = storage.setUI({ open: true, min: false, tab: d.tab || "import" });
        render();
        pushSnapshot();
      } else if (d.type === "PING_REQ") {
        window.postMessage({
          __canonBridge: true,
          type: "PING_RES",
          id: d.id,
          payload: { ok: true, panelReady: true, platformId: plat.id, platformName: plat.name, url: location.href }
        }, "*");
      } else if (d.type === "SP_RPC_REQ") {
        const result = await runAction(d.cmd, d.payload || {});
        window.postMessage({ __canonBridge: true, type: "SP_RPC_RES", id: d.id, result }, "*");
      }
    });

    window.postMessage({ __canonBridge: true, type: "ASSETS_REQ" }, "*");

    // Keep safe distance above UXR Radar HUD as page/SPA changes
    let lastHref = location.href;
    setInterval(() => {
      applyPos();
      if (location.href !== lastHref) {
        lastHref = location.href;
        if (adapter?.isCreatorPage?.() && ui.open && ui.min) {
          ui = storage.setUI({ min: false });
        }
        render();
        pushSnapshot();
      }
    }, 1000);

    restoreState();
    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
