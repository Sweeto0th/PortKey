// Canon Events Story Porter — EKA Adapter (eka.chat, v1.4.2)
// Uses dedicated CanonEkaRunners (Story Details, Retrievable Info, direct Slash Commands,
// clickable Rating/Visibility/Target Audience pills, 15×20c Tags) with semantic fallback.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const D = window.CanonOocDom || window.SweetoothStoryLoader;
  const ER = window.CanonEkaRunners;
  const EX = window.CanonOocExtractor;

  const STATE_STEPS = [
    { key: "state", label: "Fill everything" },
    { key: "cover", label: "Title Image" },
    { key: "gallery", label: "Media images" }
  ];
  const EKA_STEPS = [
    { key: "profile", label: "Profile" },
    { key: "basic", label: "Story Details" },
    { key: "intro", label: "Intro" },
    { key: "media", label: "Media" },
    { key: "kbs", label: "Keyword Book" },
    { key: "slash", label: "Slash Command" },
    { key: "publish", label: "Publish" }
  ];

  const semanticFallback = CP.createSemanticAdapter
    ? CP.createSemanticAdapter({
        id: "eka",
        name: "EKA",
        limits: { hashtags: 15 },
        tabHints: [
          { name: "Profile", labels: ["profile", "basic", "info", "overview"] },
          { name: "Basic Settings", labels: ["basic settings", "story details", "prompt"] },
          { name: "Intro", labels: ["intro", "scenario", "opening", "first message"] },
          { name: "Keyword Book", labels: ["keyword book", "lorebook", "keyword", "codex"] },
          { name: "Slash Command", labels: ["slash command", "slash", "command"] },
          { name: "Publish", labels: ["publish", "tags", "settings"] }
        ],
        fieldMap: {
          storyName: { labels: ["Story Name", "Title", "Character Name", "Name"], placeholders: ["enter the story name", "story name", "title"], max: 50 },
          oneLineIntro: { labels: ["One-line introduction", "Summary", "Short Description"], placeholders: ["short description", "one-line", "summary"], max: 100 },
          storyDescription: { labels: ["Story Description", "Description", "Plot"], placeholders: ["background", "detailed description", "synopsis"], max: 2000 },
          prompt: { labels: ["Story Details", "Prompt", "World Setting"], placeholders: ["what's the world like", "prompt"], max: 12000 },
          prologue: { labels: ["Prologue", "First Message", "Opening Scene"], placeholders: ["prologue", "first message", "opening"], max: 2000 },
          hashtags: { labels: ["Tags", "Hashtags"], placeholders: ["type and press enter", "tag"] },
          addEntryLabels: ["add keyword note", "add keyword", "add entry"]
        }
      })
    : null;

  function isWizardMode() {
    if (!D || !ER) return false;
    const t = (document.body?.innerText || "").slice(0, 3500);
    const hits = ["Image settings", "Card 3:4", "Profile", "Basic Settings", "Story Details", "Intro", "Keyword Book", "Retrievable Info", "Slash Command", "Publish", "Target Audience", "Rating"].filter((k) => t.includes(k)).length;
    return hits >= 3 || (typeof D.detectActiveStep === "function" && D.detectActiveStep() !== "unknown");
  }

  const adapter = {
    id: "eka",
    name: "EKA",
    steps: STATE_STEPS.concat(EKA_STEPS.map((s) => ({ key: s.key, label: "Type: " + s.label }))),

    isCreatorPage() {
      return isWizardMode() || /create|maker|build|wizard|new-story|write|compose|draft|my-stor|creator|studio|edit/i.test(location.pathname);
    },

    detectStep() {
      return isWizardMode() ? D.detectActiveStep() : "current";
    },

    stop() {
      if (D?.runState) D.runState.cancelled = true;
      semanticFallback?.stop?.();
    },

    async fillStep(stepKey, pkg, opts = {}, onProgress = () => {}) {
      const S = window.CanonEkaState;
      const log = (m) => onProgress({ message: m });
      if (S && stepKey === "state") return S.fill(pkg, log, opts);
      if (S && stepKey === "cover") return S.uploadCover(opts.mediaBlobs, log);
      if (S && stepKey === "gallery") return S.uploadMedia(opts.mediaBlobs, log);
      const ekaOpts = { ...opts, preserveHashtags: true };
      if (!isWizardMode()) {
        return semanticFallback ? semanticFallback.fillStep(stepKey, pkg, ekaOpts, onProgress) : { ok: false, error: "EKA adapter unavailable." };
      }
      const prevCb = CP.onProgress;
      CP.onProgress = onProgress;
      D.runState.cancelled = false;
      try {
        const target = stepKey === "current" ? D.detectActiveStep() : stepKey;
        const runner = ER[target];
        if (!runner) return { ok: false, error: `Unknown EKA step: ${target}` };
        if (stepKey !== "current" && D.detectActiveStep() !== target) {
          const nav = await D.navigateToStep(target);
          if (!nav.ok) return { ok: false, error: nav.reason };
        }
        const res = await runner(pkg, ekaOpts);
        return Object.assign({ step: target }, res);
      } finally {
        CP.onProgress = prevCb;
      }
    },

    async fillAll(pkg, opts = {}, onProgress = () => {}) {
      // State engine first: the whole story in one pass, checked. Typing runners only as a fallback.
      const S = window.CanonEkaState;
      if (S && S.container()) {
        const log = (m) => onProgress({ message: m });
        const res = await S.fill(pkg, log, opts);
        if (opts.uploadCover !== false) await S.uploadCover(opts.mediaBlobs, log);
        const gal = (opts.mediaBlobs || []).filter((m) => m && m.blob && m.kind !== "cover").length;
        if (gal) log(`${gal} gallery image(s) in the package: press "Media images" to upload them to the Image Board.`);
        return res;
      }
      const ekaOpts = { ...opts, preserveHashtags: true };
      if (!isWizardMode()) {
        return semanticFallback ? semanticFallback.fillAll(pkg, ekaOpts, onProgress) : { ok: false, error: "EKA adapter unavailable." };
      }
      D.runState.cancelled = false;
      const prevCb = CP.onProgress;
      CP.onProgress = onProgress;
      const order = EKA_STEPS.map((s) => s.key);
      const warnings = [];
      let totalFilled = 0;

      try {
        for (let i = 0; i < order.length; i++) {
          D.checkCancel();
          const stepKey = order[i];
          const label = EKA_STEPS[i].label;
          if (stepKey === "media") {
            const hasGallery = (Array.isArray(opts.mediaBlobs) ? opts.mediaBlobs : []).some((m) => m?.blob && m.kind !== "cover");
            if (!hasGallery) {
              onProgress({ step: "media", pct: Math.round((i / order.length) * 100), message: "ℹ️ No gallery images in package — skipping Media." });
              continue;
            }
          }
          onProgress({ step: stepKey, pct: Math.round((i / order.length) * 100), message: `=== EKA · ${label} ===` });

          if (D.detectActiveStep() !== stepKey) {
            const nav = await D.navigateToStep(stepKey);
            if (!nav.ok) {
              warnings.push(`${label}: ${nav.reason}`);
              if (nav.blocked) {
                onProgress({ step: stepKey, message: `⏸ ${nav.reason}` });
                return { ok: false, stoppedAt: stepKey, filled: totalFilled, warnings, error: nav.reason };
              }
              continue;
            }
          }
          const runner = ER[stepKey];
          if (!runner) continue;
          const res = await runner(pkg, ekaOpts);
          totalFilled += res?.filled || 0;
          if (Array.isArray(res?.warnings)) warnings.push(...res.warnings);
          await D.sleep(220);
        }
        onProgress({ step: "done", pct: 100, message: `✅ EKA import complete (${totalFilled} fields). Review and click Save / Publish manually!` });
        return { ok: true, filled: totalFilled, warnings };
      } catch (err) {
        if (err?.isCancelled || err?.message === "CANCELLED") {
          onProgress({ step: "stop", message: "⏹ Stopped by user." });
          return { ok: false, cancelled: true, filled: totalFilled, warnings };
        }
        return { ok: false, error: err?.message || String(err), filled: totalFilled, warnings };
      } finally {
        CP.onProgress = prevCb;
      }
    },

    async extractCurrent(opts = {}) {
      if (isWizardMode() && EX) {
        const res = await EX.extractCurrentStep(opts);
        if (res?.pkg) { res.pkg.sourcePlatform = "eka"; res.pkg.sourceStudio = "EKA Extractor"; }
        return res;
      }
      return semanticFallback ? semanticFallback.extractCurrent(opts) : { ok: false, error: "Extractor unavailable." };
    },

    async extractAll(opts = {}, onProgress = () => {}) {
      if (isWizardMode() && EX) {
        const res = await EX.extractAllSteps(opts, onProgress);
        if (res?.pkg) { res.pkg.sourcePlatform = "eka"; res.pkg.sourceStudio = "EKA Extractor"; }
        return res;
      }
      return semanticFallback ? semanticFallback.extractAll(opts, onProgress) : { ok: false, error: "Extractor unavailable." };
    },

    inspectDom() {
      return isWizardMode() && D?.inspectDom ? D.inspectDom() : CP.dom.inspectGenericDom();
    }
  };

  CP.registry.registerAdapter("eka", adapter);
})();
