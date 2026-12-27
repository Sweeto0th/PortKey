// Canon Events Story Porter — Reusable Semantic Multi-Platform Adapter Engine
// Powers ISEKAI ZERO, WAKU, EKA fallback, and any future interactive-story platform.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const CD = CP.dom;
  const { sleep, norm, clip, slugify, isVisible, fireClick, setNativeValue, addChipItems, injectFileInput, fetchImageAsBlob, guessExtFromMime, findFieldNearLabel, readChipsNearLabel, getHeading } = CD;

  function findTabButton(labels) {
    const lows = labels.map((l) => l.toLowerCase());
    const btns = [...document.querySelectorAll('[role="tab"],nav button,header button,button,a')].filter((el) => {
      if (!isVisible(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.top > 260) return false;
      const t = norm(el.innerText || el.textContent || "").toLowerCase();
      return t && t.length <= 28 && lows.some((l) => t === l || t.includes(l));
    });
    return btns[0] || null;
  }

  function findAddButton(labels) {
    const lows = labels.map((l) => l.toLowerCase());
    const btns = [...document.querySelectorAll('button,[role="button"]')].filter((el) => {
      if (!isVisible(el)) return false;
      const t = norm(el.innerText || el.textContent || "").toLowerCase();
      return t && t.length <= 40 && lows.some((l) => t.includes(l));
    });
    return btns[0] || null;
  }

  function createSemanticAdapter(config) {
    let cancelFlag = false;
    const fm = config.fieldMap || {};
    const limits = config.limits || {};

    const fillOneField = (spec, value, log) => {
      if (!spec || !value) return false;
      const el = findFieldNearLabel(spec.labels || [], { placeholders: spec.placeholders || [], tag: spec.tag || "input,textarea" });
      if (!el) return false;
      const max = el.maxLength > 0 ? el.maxLength : spec.max;
      setNativeValue(el, clip(value, max));
      log(`✓ ${spec.labels?.[0] || "Field"} (${String(value).length}c)`);
      return true;
    };

    const fillCurrentPage = async (pkg, opts, onProgress) => {
      let filled = 0;
      const warnings = [];
      const log = (msg) => onProgress({ message: msg });
      const scen0 = pkg.intro?.scenarios?.[0] || {};
      const coverBlob = (opts.mediaBlobs || []).find((m) => m?.kind === "cover" && m?.blob);

      if (opts.uploadCover !== false && coverBlob) {
        const fileInp = document.querySelector('input[type="file"][accept*="image"], input[type="file"]');
        if (fileInp && injectFileInput(fileInp, [coverBlob])) {
          filled++;
          log(`✓ Cover image: ${coverBlob.filename}`);
          await sleep(250);
        }
      }

      if (fillOneField(fm.storyName, pkg.profile?.storyName, log)) filled++;
      if (fillOneField(fm.oneLineIntro, pkg.profile?.oneLineIntro, log)) filled++;
      if (fillOneField(fm.storyDescription, pkg.publish?.storyDescription, log)) filled++;
      if (fillOneField(fm.prompt, pkg.basicSettings?.prompt, log)) filled++;
      if (fillOneField(fm.guideline, pkg.basicSettings?.guideline || scen0.playGuide, log)) filled++;
      if (fillOneField(fm.prologue, scen0.prologue, log)) filled++;
      if (fillOneField(fm.openingScene, scen0.openingScene, log)) filled++;

      // Hashtags / Tags chip input
      if (fm.hashtags && Array.isArray(pkg.publish?.hashtags) && pkg.publish.hashtags.length) {
        const tagEl = findFieldNearLabel(fm.hashtags.labels || [], { placeholders: fm.hashtags.placeholders || [], tag: "input" });
        if (tagEl) {
          const cleanTags = pkg.publish.hashtags.map((t) => String(t).replace(/^#+/, "")).slice(0, limits.hashtags || 10);
          const n = await addChipItems(tagEl, cleanTags, limits.hashtags || 10, () => {
            if (cancelFlag) throw new Error("__CANCELLED__");
          });
          if (n > 0) {
            filled += n;
            log(`✓ Tags (${n}/${cleanTags.length})`);
          }
        }
      }

      // Optional Characters / Codex / Lorebook entry creation when button is visible
      const entries = (pkg.characters?.length ? pkg.characters : (pkg.keywordBook || []).map((k) => ({ name: k.title, summary: (k.keywords || []).join(", "), aiPrompt: k.body }))).slice(0, opts.kbMode === "priority" ? 8 : 25);
      if (fm.addEntryLabels?.length && entries.length) {
        const addBtn = findAddButton(fm.addEntryLabels);
        if (addBtn) {
          log(`ℹ️ Detected "${norm(addBtn.innerText)}" button (${entries.length} entries ready).`);
          warnings.push(`Secondary entry creation runs in assisted mode on ${config.name} — check DOM Inspector if needed.`);
        }
      }

      return { ok: filled > 0, filled, warnings };
    };

    const extractCurrentPage = async (pkg, mediaBlobs, opts) => {
      const readField = (spec) => {
        if (!spec) return "";
        const el = findFieldNearLabel(spec.labels || [], { placeholders: spec.placeholders || [], tag: spec.tag || "input,textarea" });
        return el ? String(el.value || "").trim() : "";
      };

      const name = readField(fm.storyName);
      if (name && !pkg.profile.storyName) pkg.profile.storyName = name;
      const intro = readField(fm.oneLineIntro);
      if (intro && !pkg.profile.oneLineIntro) pkg.profile.oneLineIntro = intro;
      const desc = readField(fm.storyDescription);
      if (desc && !pkg.publish.storyDescription) pkg.publish.storyDescription = desc;
      const prompt = readField(fm.prompt);
      if (prompt && !pkg.basicSettings.prompt) pkg.basicSettings.prompt = prompt;
      const guide = readField(fm.guideline);
      if (guide && !pkg.basicSettings.guideline) pkg.basicSettings.guideline = guide;
      const pro = readField(fm.prologue);
      const op = readField(fm.openingScene);
      if (pro || op) {
        if (!pkg.intro.scenarios.length) {
          pkg.intro.scenarios.push({ name: "Default", prologue: pro, openingScene: op, playGuide: guide, suggestions: [] });
        } else {
          if (pro && !pkg.intro.scenarios[0].prologue) pkg.intro.scenarios[0].prologue = pro;
          if (op && !pkg.intro.scenarios[0].openingScene) pkg.intro.scenarios[0].openingScene = op;
        }
      }

      if (fm.hashtags) {
        const tags = readChipsNearLabel(fm.hashtags.labels || []);
        if (tags.length) pkg.publish.hashtags = [...new Set([...pkg.publish.hashtags, ...tags])];
      }

      // Collect visible large images (cover/character/scene) if requested
      if (opts.includeImages !== false) {
        const seenUrls = new Set(mediaBlobs.map((m) => m.url));
        const imgs = [...document.querySelectorAll("img")].filter((im) => {
          if (!isVisible(im) || !im.src || seenUrls.has(im.src)) return false;
          if (/avatar|icon|logo|emoji|badge/i.test(im.alt + " " + im.className)) return false;
          const r = im.getBoundingClientRect();
          return r.width >= 96 && r.height >= 96;
        }).slice(0, 16);

        for (let i = 0; i < imgs.length; i++) {
          const im = imgs[i];
          const blob = await fetchImageAsBlob(im.src);
          if (!blob) continue;
          const ext = guessExtFromMime(blob.type, im.src);
          const kind = mediaBlobs.length === 0 ? "cover" : "illustration";
          const fn = `${slugify(pkg.profile.storyName || config.id)}_${kind}_${i + 1}.${ext}`;
          if (kind === "cover" && !pkg.profile.coverFile) pkg.profile.coverFile = fn;
          mediaBlobs.push({
            id: `${pkg.storyId}/${kind}/${fn}`,
            filename: fn,
            kind,
            group: kind,
            description: norm(im.alt || `${kind} ${i + 1}`),
            mime: blob.type || `image/${ext}`,
            url: im.src,
            blob
          });
          pkg.media.push({ id: `${pkg.storyId}/${kind}/${fn}`, filename: fn, kind, group: kind, description: norm(im.alt || ""), mime: blob.type || `image/${ext}`, url: im.src });
          seenUrls.add(im.src);
        }
      }
    };

    return {
      id: config.id,
      name: config.name,
      steps: [{ key: "current", label: "Page active" }],

      isCreatorPage() {
        return /create|studio|edit|build|story|world|character/i.test(location.pathname);
      },

      detectStep() {
        return "current";
      },

      stop() {
        cancelFlag = true;
      },

      async fillStep(_stepKey, pkg, opts = {}, onProgress = () => {}) {
        cancelFlag = false;
        return fillCurrentPage(pkg, opts, onProgress);
      },

      async fillAll(pkg, opts = {}, onProgress = () => {}) {
        cancelFlag = false;
        let totalFilled = 0;
        const warnings = [];
        const tabs = Array.isArray(config.tabHints) ? config.tabHints : [];

        try {
          if (tabs.length) {
            for (let i = 0; i < tabs.length; i++) {
              if (cancelFlag) throw new Error("__CANCELLED__");
              const tBtn = findTabButton(tabs[i].labels || []);
              if (!tBtn) continue;
              onProgress({ pct: Math.round((i / tabs.length) * 100), message: `=== ${tabs[i].name} ===` });
              fireClick(tBtn);
              await sleep(380);
              const res = await fillCurrentPage(pkg, opts, onProgress);
              totalFilled += res.filled;
              warnings.push(...res.warnings);
            }
          }
          if (totalFilled === 0) {
            const res = await fillCurrentPage(pkg, opts, onProgress);
            totalFilled += res.filled;
            warnings.push(...res.warnings);
          }
          onProgress({ pct: 100, message: `✅ ${config.name} import complete (${totalFilled} fields). Review before saving!` });
          return { ok: totalFilled > 0, filled: totalFilled, warnings };
        } catch (err) {
          if (err?.message === "__CANCELLED__") return { ok: false, cancelled: true, filled: totalFilled, warnings };
          return { ok: false, error: err?.message || String(err), filled: totalFilled, warnings };
        }
      },

      async extractCurrent(opts = {}) {
        const pkg = CP.schema.makeEmptyPackage({ sourcePlatform: config.id, sourceUrl: location.href, sourceStudio: `${config.name} Extractor` });
        const mediaBlobs = [];
        await extractCurrentPage(pkg, mediaBlobs, opts);
        pkg.storyId = slugify(pkg.profile.storyName || config.id);
        return { ok: true, pkg, mediaBlobs };
      },

      async extractAll(opts = {}, onProgress = () => {}) {
        const pkg = CP.schema.makeEmptyPackage({ sourcePlatform: config.id, sourceUrl: location.href, sourceStudio: `${config.name} Extractor` });
        const mediaBlobs = [];
        const tabs = Array.isArray(config.tabHints) ? config.tabHints : [];
        let visited = 0;

        for (let i = 0; i < tabs.length; i++) {
          const tBtn = findTabButton(tabs[i].labels || []);
          if (!tBtn) continue;
          visited++;
          onProgress({ pct: Math.round((i / tabs.length) * 100), message: `📤 Extracting ${tabs[i].name} tab...` });
          fireClick(tBtn);
          await sleep(400);
          await extractCurrentPage(pkg, mediaBlobs, opts);
        }
        if (visited === 0) {
          await extractCurrentPage(pkg, mediaBlobs, opts);
        }
        pkg.storyId = slugify(pkg.profile.storyName || config.id);
        onProgress({ pct: 100, message: `✅ ${config.name} extraction complete (${mediaBlobs.length} img)` });
        return { ok: true, pkg, mediaBlobs, warnings: [] };
      },

      inspectDom() {
        return CD.inspectGenericDom();
      }
    };
  }

  CP.createSemanticAdapter = createSemanticAdapter;
  CP.registry.registerAdapter(
    "generic",
    createSemanticAdapter({
      id: "generic",
      name: "Generic",
      fieldMap: {
        storyName: { labels: ["Title", "Story Name", "Name"], placeholders: ["title", "story name"] },
        oneLineIntro: { labels: ["Summary", "One-line", "Tagline", "Short Description"], placeholders: ["summary", "tagline", "short"] },
        storyDescription: { labels: ["Description", "Synopsis", "Story Description", "Plot"], placeholders: ["description", "synopsis"] },
        prompt: { labels: ["Prompt", "System Prompt", "World Setting", "Instructions"], placeholders: ["prompt", "world", "setting"] },
        prologue: { labels: ["Opening", "First Message", "Greeting", "Prologue"], placeholders: ["opening", "first message", "greeting", "prologue"] },
        hashtags: { labels: ["Tags", "Hashtags", "Keywords"], placeholders: ["tag", "hashtag"] }
      }
    })
  );
})();
