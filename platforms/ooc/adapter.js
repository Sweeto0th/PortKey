// Canon Events Story Porter — OOC.ai Platform Adapter
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const D = window.CanonOocDom || window.SweetoothStoryLoader;
  const EX = window.CanonOocExtractor;
  if (!D || !D.RUNNERS) return;

  const adapter = {
    id: "ooc",
    name: "OOC.ai",
    steps: [
      { key: "state", label: "Fill everything" },
      { key: "cover", label: "Title Image" },
      { key: "scenes", label: "Scene images" }
    ].concat((D.STEP_ORDER || ["profile", "basic", "intro", "kbs", "slash", "publish"]).map((key) => ({
      key,
      label: "Type: " + (D.STEP_LABELS?.[key] || key)
    }))),

    isCreatorPage() {
      return D.isCreatorPage();
    },

    detectStep() {
      return D.detectActiveStep();
    },

    stop() {
      D.runState.cancelled = true;
    },

    async fillStep(stepKey, pkg, opts = {}, onProgress = () => {}) {
      const S = window.CanonOocState;
      const log = (m) => onProgress({ message: m });
      if (S && stepKey === "state") return S.fill(pkg, log, opts);
      if (S && stepKey === "cover") return S.uploadCover(opts.mediaBlobs, log);
      if (S && stepKey === "scenes") return S.uploadScenes(opts.mediaBlobs, log);
      D.runState.cancelled = false;
      const target = stepKey === "current" ? D.detectActiveStep() : stepKey;
      const runner = D.RUNNERS[target];
      if (!runner) return { ok: false, error: `Unknown OOC step: ${target}` };
      if (stepKey !== "current" && D.detectActiveStep() !== target) {
        const nav = await D.navigateToStep(target);
        if (!nav.ok) return { ok: false, error: nav.reason };
      }
      const res = await runner(pkg, opts);
      return Object.assign({ step: target }, res);
    },

    async fillAll(pkg, opts = {}, onProgress = () => {}) {
      // State engine first: the whole story in one pass, checked. Typing runners only as a fallback.
      const S = window.CanonOocState;
      if (S && S.form()) {
        const log = (m) => onProgress({ message: m });
        const res = await S.fill(pkg, log, opts);
        if (opts.uploadCover !== false) await S.uploadCover(opts.mediaBlobs, log);
        const scenes = (opts.mediaBlobs || []).filter((m) => m && m.blob && m.kind !== "cover").length;
        if (scenes) log(`${scenes} scene image(s) in the package: open Scene Images on the start you want and press "Scene images".`);
        return res;
      }
      D.runState.cancelled = false;
      const prevCb = CP.onProgress;
      CP.onProgress = onProgress;
      const selected = Array.isArray(opts.steps) && opts.steps.length
        ? opts.steps
        : (D.STEP_ORDER || ["profile", "basic", "intro", "kbs", "slash", "publish"]);
      const warnings = [];
      let totalFilled = 0;

      try {
        for (let i = 0; i < selected.length; i++) {
          D.checkCancel();
          const stepKey = selected[i];
          const label = D.STEP_LABELS?.[stepKey] || stepKey;
          onProgress({ step: stepKey, pct: Math.round((i / selected.length) * 100), message: `=== ${label} ===` });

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
          const runner = D.RUNNERS[stepKey];
          if (!runner) continue;
          const res = await runner(pkg, opts);
          totalFilled += res?.filled || 0;
          if (Array.isArray(res?.warnings)) warnings.push(...res.warnings);
          await D.sleep(220);
        }
        onProgress({ step: "done", pct: 100, message: `✅ OOC import complete (${totalFilled} fields). Review and click Save / Publish manually!` });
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
      return EX ? EX.extractCurrentStep(opts) : { ok: false, error: "Extractor unavailable." };
    },

    async extractAll(opts = {}, onProgress = () => {}) {
      return EX ? EX.extractAllSteps(opts, onProgress) : { ok: false, error: "Extractor unavailable." };
    },

    inspectDom() {
      return D.inspectDom();
    }
  };

  CP.registry.registerAdapter("ooc", adapter);
})();
