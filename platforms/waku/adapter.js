// Canon Events Story Porter — Unified WAKU Platform Adapter (playwaku.app, v1.11.1)
// Connects the native WAKU state engine (window.WAKU_ENGINE) to the unified Canon Events
// Side Panel & Floating Pill. Supports both universal Canon JSON/ZIP and native WAKU .md/.zip archives.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const W = window.WAKU_ENGINE;
  if (!CP.registry) return;

  const WAKU_STEPS = [
    { key: "cover", label: "Cover Image", group: "media" },
    { key: "portraits", label: "Portraits", group: "media" },
    { key: "scenes", label: "Scene Images", group: "media" },
    { key: "basic", label: "Basic & Tags", group: "section" },
    { key: "prompt", label: "Prompt & Examples", group: "section" },
    { key: "starts", label: "Opening / Starts", group: "section" },
    { key: "notes", label: "Keyword Notes", group: "section" },
    { key: "characters", label: "Characters", group: "section" },
    { key: "systems", label: "Stats & Commands", group: "section" }
  ];

  const STEP_LABELS = {
    cover: "Cover",
    characters: "Cast",
    prompt: "Story",
    starts: "Prologue",
    systems: "Systems",
    basic: "Publish",
    scenes: "Scene Images",
    story: "Story",
    editor: "WAKU Editor"
  };

  async function syncPkgToWaku(pkg, opts = {}, onProgress = () => {}) {
    if (!W) return { ok: false, error: "WAKU engine unavailable." };
    try {
      if (Array.isArray(opts.rawWakuFiles) && opts.rawWakuFiles.length) {
        onProgress({ step: "sync", pct: 20, message: "Syncing native WAKU archive..." });
        await W.loadFiles(opts.rawWakuFiles);
        return { ok: true };
      }
      // Preserve persisted WAKU IndexedDB data after page reload (F5) instead of overwriting it with the summary card
      if (pkg?.sourceStudio === "WAKU Archive" && W.getData?.()) {
        // The engine keeps only the last archive loaded; never fill one story with the text of another.
        const have = String(W.getData().fields?.title || "").trim(), want = String(pkg.profile?.storyName || "").trim();
        if (have && want && want !== "WAKU Story" && have.slice(0, 30) !== want.slice(0, 30)) {
          return { ok: false, error: `The WAKU engine holds "${have}", not "${want}". Drop the archive of "${want}" again, then retry.` };
        }
        return { ok: true };
      }
      if (pkg && typeof W.fromCanon === "function" && typeof W.setData === "function") {
        onProgress({ step: "sync", pct: 20, message: "Converting package for WAKU..." });
        const d = W.fromCanon(pkg);
        const imgs = (Array.isArray(opts.mediaBlobs) ? opts.mediaBlobs : [])
          .filter((m) => m && m.blob)
          .map((m) => {
            let name = String(m.filename || m.id || "image.webp").split("/").pop();
            // WAKU identifies cover images solely by /^cover/i prefix
            if (m.kind === "cover" && !/^cover/i.test(name)) name = `cover_${name}`;
            return { name, blob: m.blob };
          });
        await W.setData(d, imgs);
        return { ok: true };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function mapEditorStoryToCanon(story) {
    const pkg = CP.schema.makeEmptyPackage({
      sourcePlatform: "waku",
      sourceUrl: location.href,
      sourceStudio: "WAKU Extractor"
    });
    if (!story) return pkg;
    pkg.profile.storyName = String(story.title || "").trim();
    pkg.profile.oneLineIntro = String(story.summary || "").trim();
    pkg.basicSettings.prompt = String(story.privatePlot || "").trim();
    pkg.publish.hashtags = Array.isArray(story.tags)
      ? story.tags
      : String(story.tags || "").split(/[,#\s]+/).filter(Boolean);
    pkg.publish.storyDescription = String(story.introduction || "").trim();
    pkg.publish.targetAudience = String(story.audience || "").trim();
    pkg.publish.genre = String(story.genre || "").trim();

    const firstStart = {
      name: String(story.openingTitle || "Start 1").trim(),
      prologue: String(story.opening || "").trim(),
      openingScene: String(story.startContext || "").trim(),
      playGuide: String(story.playGuide || "").trim(),
      suggestions: Array.isArray(story.suggestedReplies) ? story.suggestedReplies.filter(Boolean) : []
    };
    const extra = Array.isArray(story.extraStarts)
      ? story.extraStarts.map((s, idx) => ({
          name: String(s?.title || `Start ${idx + 2}`).trim(),
          prologue: String(s?.opening || "").trim(),
          openingScene: String(s?.startContext || "").trim(),
          playGuide: String(s?.playGuide || "").trim(),
          suggestions: Array.isArray(s?.suggestedReplies) ? s.suggestedReplies.filter(Boolean) : []
        }))
      : [];
    pkg.intro.scenarios = [firstStart, ...extra];

    if (Array.isArray(story.keywordNotes)) {
      pkg.keywordBook = story.keywordNotes.map((n, i) => ({
        title: String((n?.keywords || [])[0] || `Note ${i + 1}`).trim(),
        body: String(n?.content || n?.body || "").trim(),
        keywords: Array.isArray(n?.keywords) ? n.keywords : [],
        scopeMode: "all",
        scopes: ["ALL"],
        priority: true
      }));
    }
    if (Array.isArray(story.cast)) {
      pkg.characters = story.cast.map((c) => ({
        name: String(c?.name || "").trim(),
        summary: String(c?.summary || c?.role || "").trim(),
        userDescription: String(c?.introduction || "").trim(),
        aiPrompt: String(c?.summary || "").trim(),
        examples: ""
      }));
    }
    if (Array.isArray(story.creatorCommands)) {
      pkg.slashCommands = story.creatorCommands.map((c) => ({
        name: String(c?.name || c?.command || "").replace(/^\/+/, "").trim(),
        description: String(c?.description || "").trim(),
        promptBody: String(c?.prompt || "").trim()
      }));
    }
    return pkg;
  }

  const adapter = {
    id: "waku",
    name: "WAKU",
    steps: WAKU_STEPS,

    isCreatorPage() {
      return !!(W?.onEditorPage?.() || W?.editorReady?.());
    },

    detectStep() {
      const s = W?.detectStep?.();
      return STEP_LABELS[s] || "WAKU Editor";
    },

    stop() {
      // WAKU writes state atomically in one pass.
    },

    openLegacyPanel() {
      W?.openPanel?.();
    },

    async fillStep(stepKey, pkg, opts = {}, onProgress = () => {}) {
      if (!W) return { ok: false, error: "WAKU engine unavailable." };
      const sync = await syncPkgToWaku(pkg, opts, onProgress);
      if (!sync.ok) return sync;

      let target = stepKey;
      if (!target || target === "current") {
        const detected = W.detectStep?.() || "story";
        target = STEP_LABELS[detected] && detected !== "editor" ? detected : "story";
      }
      const upload = async (step, message, run) => {
        onProgress({ step, pct: 60, message });
        const res = (await run()) || { ok: [], skip: ["No answer from the WAKU engine."] };
        res.ok.forEach((m) => onProgress({ step, message: `✓ ${m}` }));
        res.skip.forEach((m) => onProgress({ step, message: `⚠️ ${m}` }));
        if (!res.ok.length) return { ok: false, filled: 0, error: res.skip[0] || "Nothing was uploaded." };
        return { ok: true, filled: res.ok.length, warnings: [] };
      };

      if (target === "cover") {
        return upload("cover", "Uploading Cover image to WAKU...", () => W.uploadCover());
      }
      if (target === "portraits") {
        return upload("portraits", "Uploading Portraits to WAKU...", () => W.uploadPortraits());
      }
      if (target === "scenes") {
        return upload("scenes", "Uploading Scene images to WAKU...", () => W.uploadScenes());
      }
      if (target === "story") {
        return this.fillAll(pkg, opts, onProgress);
      }
      if (typeof W.fillSection === "function") {
        if (!W.editorReady?.()) {
          return { ok: false, error: "Open Craft a Story on WAKU (or Edit on a story), wait for the editor to load, then retry this step." };
        }
        onProgress({ step: target, pct: 55, message: `Filling WAKU section: ${target}...` });
        const res = await W.fillSection(target);
        const warnings = Array.isArray(res?.skip) ? res.skip : [];
        const filled = res?.filled || (Array.isArray(res?.ok) ? res.ok.length : 0);
        warnings.forEach((w) => onProgress({ step: target, message: `⚠️ ${w}` }));
        onProgress({
          step: "done",
          pct: 100,
          message: filled
            ? `✅ WAKU step "${target}" complete (${filled} field group(s)).`
            : `⚠️ WAKU step "${target}" had nothing to fill.`
        });
        return { ok: filled > 0 || !warnings.length, filled, warnings };
      }
      return this.fillAll(pkg, opts, onProgress);
    },

    async fillAll(pkg, opts = {}, onProgress = () => {}) {
      if (!W) return { ok: false, error: "WAKU engine unavailable." };
      const sync = await syncPkgToWaku(pkg, opts, onProgress);
      if (!sync.ok) return sync;
      // Never report a fill as done when the archive gave no story text.
      const wf = W.getData?.()?.fields || {};
      if (!String(wf.title || "").trim() && !String(wf.prompt || "").trim()) {
        return { ok: false, error: "This archive has no Title and no Prompt, so there is nothing to fill. Press Clear, then drop the archive again." };
      }
      if (!W.editorReady?.()) {
        return {
          ok: false,
          error: "Open Craft a Story on WAKU (or Edit on a story), wait for the editor to load, then click Auto-Fill All."
        };
      }
      onProgress({ step: "fill", pct: 55, message: "Filling WAKU story state in one pass..." });
      const filled = await W.fillAll();
      if (!filled?.ok?.length) return { ok: false, error: filled?.skip?.[0] || "Nothing was filled." };

      // Surface WAKU's own filled/skipped report inside the Canon Events Activity Log
      const warnings = [];
      let filledCount = 1;
      try {
        const wState = JSON.parse(localStorage.getItem("__ce_waku_state") || "{}");
        const last = wState?.last;
        if (last) {
          filledCount = Array.isArray(last.ok) ? last.ok.length : 1;
          if (Array.isArray(last.skip) && last.skip.length) {
            last.skip.forEach((s) => {
              const msg = String(s);
              warnings.push(msg);
              onProgress({ step: "fill", message: `⚠️ ${msg}` });
            });
          }
        }
      } catch (_) {}

      onProgress({
        step: "done",
        pct: 100,
        message: `✅ WAKU fill complete (${filledCount} field(s)${warnings.length ? `, ${warnings.length} skipped` : ""}). Upload Cover / Portraits / Scenes as needed, then press Save Story.`
      });
      return { ok: true, filled: filledCount, warnings };
    },

    async extractCurrent(opts = {}) {
      return this.extractAll(opts);
    },

    async extractAll(_opts = {}, onProgress = () => {}) {
      if (!W?.getEditorStory) return { ok: false, error: "WAKU extractor unavailable." };
      onProgress({ step: "extract", pct: 35, message: "Reading WAKU editor story..." });
      const story = await W.getEditorStory();
      if (!story) {
        return { ok: false, error: "Open the story in the WAKU editor first, then extract it." };
      }
      const pkg = mapEditorStoryToCanon(story);
      onProgress({ step: "done", pct: 100, message: `✅ Extracted "${pkg.profile.storyName || "WAKU Story"}" from WAKU.` });
      return { ok: true, pkg, mediaBlobs: [], warnings: [] };
    },

    inspectDom() {
      return {
        ok: true,
        url: location.href,
        platform: "waku",
        editorReady: !!W?.editorReady?.(),
        onEditorPage: !!W?.onEditorPage?.(),
        hasLoadedData: !!W?.getData?.(),
        generic: CP.dom?.inspectGenericDom?.() || null
      };
    }
  };

  CP.registry.registerAdapter("waku", adapter);
})();
