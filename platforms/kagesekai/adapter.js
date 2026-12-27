// Canon Events Story Porter — KAGESEKAI Platform Adapter (Bidirectional)
// Import: delegates to battle-tested KIMP_ENGINE (converts any canon/OOC JSON/ZIP to KAGE ZIP automatically!).
// Extract: reads KAGESEKAI storyline fields, characters, publish tags & visible images into canon_story_package_v2.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const CD = CP.dom;
  const K = window.KIMP_ENGINE;
  const KD = window.KIMP_DOM;

  const { sleep, norm, slugify, fetchImageAsBlob, guessExtFromMime, readChipsNearLabel } = CD;

  function readTextareaAfterLabel(labels) {
    const el = CD.findFieldNearLabel(labels, { tag: "textarea,input" });
    return el ? String(el.value || "") : "";
  }

  async function extractFromKageEditor(opts = {}, onProgress = () => {}) {
    const pkg = CP.schema.makeEmptyPackage({
      sourcePlatform: "kagesekai",
      sourceUrl: location.href,
      sourceStudio: "KAGESEKAI Extractor"
    });
    const mediaBlobs = [];
    const includeImages = opts.includeImages !== false;

    const readStoryTab = async () => {
      pkg.profile.storyName = norm(readTextareaAfterLabel(["Title", "Story Title"]));
      pkg.profile.oneLineIntro = readTextareaAfterLabel(["Plot Summary", "Summary"]).trim();
      pkg.publish.storyDescription = readTextareaAfterLabel(["Plot (User)", "Plot"]);
      pkg.basicSettings.prompt = readTextareaAfterLabel(["Prompt Plot (AI)", "Prompt Plot"]);
      pkg.basicSettings.guideline = readTextareaAfterLabel(["Prompt Guideline", "Guideline"]);
      pkg.basicSettings.aiReminder = readTextareaAfterLabel(["AI Reminder", "Reminder"]);
      pkg.basicSettings.outputReminder = readTextareaAfterLabel(["AI Output Reminder", "Output Reminder"]);

      const firstMsg = readTextareaAfterLabel(["First Message", "Opening Message"]);
      if (firstMsg) {
        pkg.intro.scenarios = [{ name: "Opening scene", prologue: firstMsg, openingScene: "", playGuide: "", suggestions: [] }];
      }
      if (includeImages) {
        const imgs = [...document.querySelectorAll("img")].filter((im) => {
          if (!CD.isVisible(im) || !im.src) return false;
          const r = im.getBoundingClientRect();
          return r.width >= 90 && r.height >= 90;
        });
        const coverImg = imgs[0];
        if (coverImg) {
          const blob = await fetchImageAsBlob(coverImg.src);
          if (blob) {
            const ext = guessExtFromMime(blob.type, coverImg.src);
            const fn = `${slugify(pkg.profile.storyName || "kage")}_cover.${ext}`;
            pkg.profile.coverFile = fn;
            mediaBlobs.push({ id: `kage/cover/${fn}`, filename: fn, kind: "cover", group: "cover", description: "Cover", mime: blob.type || `image/${ext}`, url: coverImg.src, blob });
            pkg.media.push({ id: `kage/cover/${fn}`, filename: fn, kind: "cover", group: "cover", description: "Cover", mime: blob.type || `image/${ext}`, url: coverImg.src });
          }
        }
      }
    };

    const readPublishTab = async () => {
      const tags = readChipsNearLabel(["Tags", "Hashtags"]);
      if (tags.length) pkg.publish.hashtags = tags;
    };

    const readCastsTab = async () => {
      const cards = [...document.querySelectorAll("article,[class*='card'],div")].filter((el) => {
        if (!CD.isVisible(el)) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 140 && r.width <= 420 && r.height >= 60 && r.height <= 320 && !!el.querySelector("img");
      });
      const seen = new Set();
      for (const card of cards.slice(0, 30)) {
        const name = norm((card.innerText || "").split(/\n+/)[0] || "");
        if (!name || name.length > 48 || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        const summary = norm((card.innerText || "").split(/\n+/).slice(1).join(" ")).slice(0, 240);
        pkg.characters.push({ name, summary, userDescription: summary, aiPrompt: summary, examples: "" });
        if (includeImages) {
          const im = card.querySelector("img");
          if (im?.src) {
            const blob = await fetchImageAsBlob(im.src);
            if (blob) {
              const ext = guessExtFromMime(blob.type, im.src);
              const fn = `${slugify(name)}_profile.${ext}`;
              mediaBlobs.push({ id: `kage/profile/${fn}`, filename: fn, kind: "profile", group: slugify(name), description: name, mime: blob.type || `image/${ext}`, url: im.src, blob });
              pkg.media.push({ id: `kage/profile/${fn}`, filename: fn, kind: "profile", group: slugify(name), description: name, mime: blob.type || `image/${ext}`, url: im.src });
            }
          }
        }
      }
    };

    if (KD?.openTab && opts.allTabs) {
      onProgress({ step: "story", pct: 20, message: "📤 Reading Story tab..." });
      await KD.openTab("Story");
      await sleep(300);
      await readStoryTab();

      onProgress({ step: "casts", pct: 55, message: "📤 Reading Casts tab..." });
      if (await KD.openTab("Casts")) {
        await sleep(350);
        await readCastsTab();
      }

      onProgress({ step: "publish", pct: 85, message: "📤 Reading Publish tab..." });
      if (await KD.openTab("Publish")) {
        await sleep(300);
        await readPublishTab();
      }
    } else {
      await readStoryTab();
      await readPublishTab();
    }

    pkg.storyId = slugify(pkg.profile.storyName || "kage_story");
    // Synthesize KBs from characters for cross-platform compatibility
    if (!pkg.keywordBook.length && pkg.characters.length) {
      pkg.characters.forEach((c) => {
        const parts = c.name.split(/\s+/).filter(Boolean);
        pkg.keywordBook.push({
          title: c.name.slice(0, 40),
          body: (c.aiPrompt || c.summary || c.name).slice(0, 800),
          keywords: [...new Set([c.name, parts[0]].filter(Boolean))].slice(0, 5),
          scopeMode: "all",
          scopes: ["ALL"],
          priority: true,
          tier: "city"
        });
      });
    }
    onProgress({ step: "done", pct: 100, message: `✅ KAGESEKAI extraction complete (${pkg.characters.length} cast, ${mediaBlobs.length} img)` });
    return { ok: true, pkg, mediaBlobs, warnings: [] };
  }

  const adapter = {
    id: "kagesekai",
    name: "KAGESEKAI",
    steps: [
      { key: "story", label: "Story Text" },
      { key: "chars", label: "Casts & Images" },
      { key: "media", label: "Story Media" },
      { key: "picker", label: "Media Picker" },
      { key: "publish", label: "Publish Settings" }
    ],

    isCreatorPage() {
      return !!(K?.onStoryEdit?.() || K?.onCharEdit?.() || /\/storylines\/(new|[^/]+\/edit)/.test(location.pathname));
    },

    detectStep() {
      return K?.detectActiveTab?.() || K?.getState?.()?.step || "story";
    },

    stop() {
      K?.pauseImport?.();
    },

    openLegacyPanel() {
      K?.mountLegacyPanel?.();
    },

    async fillStep(stepKey, pkg, opts = {}, onProgress = () => {}) {
      if (!K) return { ok: false, error: "KAGESEKAI engine not loaded." };
      try {
        let kageFile = null;
        if (opts.rawKageZip?.blob) {
          kageFile = new File([opts.rawKageZip.blob], opts.rawKageZip.name || "story_kage.zip", { type: "application/zip" });
          onProgress({ step: "load", pct: 20, message: `📦 Loading native KAGE ZIP (${kageFile.name})...` });
        } else {
          onProgress({ step: "load", pct: 20, message: "🔄 Converting universal package for step import..." });
          kageFile = await CP.schema.toKageZipFile(pkg, opts.mediaBlobs || []);
        }
        await K.loadFiles([kageFile]);
        const target = stepKey || "current";
        onProgress({ step: target, pct: 50, message: `▶ Starting single-step import (${target})...` });
        const res = typeof K.startStep === "function" ? K.startStep(target) : K.startImport();
        if (!res?.ok) {
          return { ok: false, error: res?.error || "Open a /storylines/.../edit editor first." };
        }
        onProgress({ step: res.step || target, pct: 80, message: `✅ Step "${res.step || target}" started! Use Stop or Resume as needed.` });
        return { ok: true, filled: 1, step: res.step || target, warnings: [] };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },

    async fillAll(pkg, opts = {}, onProgress = () => {}) {
      if (!K) return { ok: false, error: "KAGESEKAI engine not loaded." };
      try {
        // Use original KAGE zip if user loaded one; otherwise convert ANY universal JSON/ZIP to KAGE ZIP!
        let kageFile = null;
        if (opts.rawKageZip?.blob) {
          kageFile = new File([opts.rawKageZip.blob], opts.rawKageZip.name || "story_kage.zip", { type: "application/zip" });
          onProgress({ step: "load", pct: 15, message: `📦 Loading native KAGE ZIP (${kageFile.name})...` });
        } else {
          onProgress({ step: "load", pct: 15, message: "🔄 Converting universal package to KAGESEKAI ZIP format..." });
          kageFile = await CP.schema.toKageZipFile(pkg, opts.mediaBlobs || []);
        }
        await K.loadFiles([kageFile]);
        onProgress({ step: "start", pct: 40, message: "▶ Starting resumable KAGESEKAI import..." });
        const res = K.startImport();
        if (!res?.ok) {
          return { ok: false, error: res?.error || "Could not start KAGE import. Open a /storylines/.../edit editor first." };
        }
        onProgress({ step: "running", pct: 60, message: "✅ Resumable import started! Track progress here or use Resume if paused." });
        return { ok: true, filled: 1, warnings: [] };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },

    resume() {
      return K?.resumeImport?.();
    },

    async extractCurrent(opts = {}) {
      return extractFromKageEditor({ ...opts, allTabs: false });
    },

    async extractAll(opts = {}, onProgress = () => {}) {
      return extractFromKageEditor({ ...opts, allTabs: true }, onProgress);
    },

    inspectDom() {
      return CD.inspectGenericDom();
    }
  };

  CP.registry.registerAdapter("kagesekai", adapter);
  // ISEKAI ZERO: same storyline editor and engine.
  CP.registry.registerAdapter("isekaizero", Object.assign({}, adapter, { id: "isekaizero", name: "ISEKAI ZERO" }));
})();
