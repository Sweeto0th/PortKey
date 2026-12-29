// Canon Events Story Porter — Platform-Optimized Projection Engine
// Keeps the master canon_story_package_v2 lossless & untouched, while projecting
// each platform's exact limits, formats, field merges, and safety rules at import/export time.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const { norm, clip } = CP.dom;

  const OOC_GENRES = [
    "Romance", "Fantasy", "Sci-Fi", "Boys Love", "Girls Love",
    "History", "Horror", "Slice of Life", "Oriental Fantasy",
    "Fan Fiction", "Utility", "Others"
  ];

  const PLATFORM_RULES = {
    ooc: {
      label: "OOC.ai",
      storyNameMax: 50,
      introMax: 50,
      promptMax: 12000,
      scenarioNameMax: 25,
      prologueMax: 2000,
      openingMax: 2000,
      playGuideMax: 1000,
      suggestionMax: 400,
      suggestionsCount: 3,
      kbBodyMax: 800,
      kbKeywordsMax: 5,
      slashNameMax: 20,
      slashDescMax: 60,
      slashBodyMax: 800,
      descMax: 2000,
      hashtagsMax: 10
    },
    eka: {
      label: "EKA",
      storyNameMax: 50,
      introMax: 100,
      promptMax: 12000,
      scenarioNameMax: 25,
      prologueMax: 2000,
      openingMax: 2000,
      playGuideMax: 1000,
      suggestionMax: 400,
      suggestionsCount: 3,
      kbBodyMax: 800,
      kbKeywordsMax: 5,
      slashNameMax: 20,
      slashDescMax: 60,
      slashBodyMax: 800,
      descMax: 2000,
      hashtagsMax: 15,
      tagMaxLen: 20
    },
    kagesekai: {
      label: "KAGESEKAI",
      summaryWordsMax: 30,
      outputReminderMax: 360,
      hashtagsMax: 10
    },
    isekaizero: {
      label: "ISEKAI ZERO",
      promptMax: 12000,
      descMax: 2000,
      hashtagsMax: 10
    },
    waku: {
      label: "WAKU",
      promptMax: 12000,
      descMax: 2000,
      hashtagsMax: 10
    }
  };

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj || {}));
  }

  function mapGenre(raw, allowed) {
    const g = norm(raw);
    if (!g) return allowed[0];
    const exact = allowed.find((a) => a.toLowerCase() === g.toLowerCase());
    if (exact) return exact;
    const low = g.toLowerCase();
    if (/sci[\s-]?fi|cyber|space|mecha/.test(low)) return allowed.includes("Sci-Fi") ? "Sci-Fi" : "Others";
    if (/isekai|magic|rpg|dragon|myth/.test(low)) return allowed.includes("Fantasy") ? "Fantasy" : "Others";
    if (/slice|modern|comedy|drama|school|office/.test(low)) return allowed.includes("Slice of Life") ? "Slice of Life" : "Romance";
    if (/horror|dark|thriller|mystery|noir/.test(low)) return allowed.includes("Horror") ? "Horror" : "Others";
    if (/bl|yaoi|boys/.test(low)) return allowed.includes("Boys Love") ? "Boys Love" : "Romance";
    if (/gl|yuri|girls/.test(low)) return allowed.includes("Girls Love") ? "Girls Love" : "Romance";
    if (/hist|medieval|regency|victorian/.test(low)) return allowed.includes("History") ? "History" : "Others";
    if (/fan|parody|crossover/.test(low)) return allowed.includes("Fan Fiction") ? "Fan Fiction" : "Others";
    return allowed.includes("Others") ? "Others" : allowed[0];
  }

  function cleanTags(rawList, maxCount = 10, { skip = [], pinEnd = null } = {}) {
    const skipSet = new Set(skip.map((x) => x.toLowerCase()));
    if (pinEnd) skipSet.add(pinEnd.toLowerCase());
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(rawList) ? rawList : []) {
      const clean = norm(raw).replace(/^#+/, "");
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (skipSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    if (pinEnd) {
      const finalList = out.slice(0, Math.max(0, maxCount - 1));
      finalList.push(pinEnd);
      return finalList.slice(0, maxCount);
    }
    return out.slice(0, maxCount);
  }

  function mergePromptSections(bs, extra = []) {
    const parts = [bs.prompt || ""];
    for (const [heading, text] of extra) {
      const t = String(text || "").trim();
      if (!t) continue;
      if (parts[0] && parts[0].includes(t.slice(0, Math.min(48, t.length)))) continue;
      parts.push(`\n\n[${heading}]\n${t}`);
    }
    return parts.join("").trim();
  }

  function synthesizeKbsFromChars(chars, maxBody = 800, maxKws = 5) {
    return (chars || []).map((c) => {
      const name = norm(c.name || "Character");
      const parts = name.split(/\s+/).filter(Boolean);
      const kws = [...new Set([name, parts[0], parts.slice(-1)[0]].filter(Boolean))].slice(0, maxKws);
      const body = [c.summary, c.aiPrompt || c.userDescription, c.examples].filter(Boolean).join("\n").trim();
      return {
        title: clip(name, 40),
        body: clip(body, maxBody),
        keywords: kws,
        scopeMode: "all",
        scopes: ["ALL"],
        priority: true,
        tier: "special"
      };
    }).filter((k) => k.body);
  }

  function synthesizeCharsFromKbs(kbs, maxSummaryWords = 30) {
    return (kbs || []).map((kb) => {
      const name = norm(String(kb.title || "Entry").replace(/\[.*?\]/g, "")) || "Entry";
      const kwSummary = (kb.keywords || []).join(", ");
      const rawSum = kwSummary || String(kb.body || name).split(/[.!?\n]/)[0];
      const summary = rawSum.split(/\s+/).filter(Boolean).slice(0, maxSummaryWords).join(" ");
      return {
        name,
        summary,
        userDescription: String(kb.body || summary),
        aiPrompt: String(kb.body || summary),
        examples: ""
      };
    });
  }

  function clampWords(text, maxWords) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    return words.length > maxWords ? words.slice(0, maxWords).join(" ") : words.join(" ");
  }

  function getPlatformRules(platformId) {
    return PLATFORM_RULES[platformId] || null;
  }

  function dedupeScenarios(scens) {
    const seen = new Set();
    const out = [];
    for (const sc of Array.isArray(scens) ? scens : []) {
      const sig = `${String(sc?.name || "").trim().toLowerCase()}::${String(sc?.prologue || "").slice(0, 120)}::${String(sc?.openingScene || "").slice(0, 120)}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(sc);
    }
    return out;
  }

  function optimizeForPlatform(sourcePkg, targetPlatform = "ooc", _mediaBlobs = []) {
    // ISEKAI ZERO runs the same storyline editor as KAGESEKAI, so it gets the same rules.
    if (targetPlatform === "isekaizero") targetPlatform = "kagesekai";
    if (!sourcePkg || typeof sourcePkg !== "object") {
      return { pkg: sourcePkg, notes: [], warnings: [], targetPlatform };
    }

    // A master archive is written per platform and already checked; it is never clipped or reshaped here.
    if (sourcePkg.master) {
      return { pkg: sourcePkg, notes: [], warnings: [], targetPlatform };
    }

    const pkg = deepClone(CP.schema?.normalizePackage ? CP.schema.normalizePackage(sourcePkg) : sourcePkg);
    const notes = [];
    const warnings = [];

    // Apply optional per-platform overrides stored in master JSON without mutating master
    const ov = pkg.platformOverrides?.[targetPlatform];
    if (ov && typeof ov === "object") {
      if (ov.profile) pkg.profile = { ...pkg.profile, ...ov.profile };
      if (ov.basicSettings) pkg.basicSettings = { ...pkg.basicSettings, ...ov.basicSettings };
      if (ov.publish) pkg.publish = { ...pkg.publish, ...ov.publish };
      notes.push(`Applied custom ${targetPlatform} overrides`);
    }

    // --- OOC.ai ---
    if (targetPlatform === "ooc") {
      const r = PLATFORM_RULES.ooc;
      let nm = String(pkg.profile.storyName || "").replace(/[^a-zA-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
      if (/\bgoon\b/i.test(nm)) {
        nm = nm.replace(/\bgoon\b/gi, "").replace(/\s+/g, " ").trim();
        warnings.push("Removed blocked word 'Goon' from Story Name for OOC moderation.");
      }
      if (nm !== pkg.profile.storyName) notes.push("Sanitized Story Name for OOC rules");
      pkg.profile.storyName = clip(nm || "Untitled Story", r.storyNameMax);
      if ((pkg.profile.oneLineIntro || "").length > r.introMax) {
        notes.push(`Clamped intro ${pkg.profile.oneLineIntro.length} → ${r.introMax}c`);
      }
      pkg.profile.oneLineIntro = clip(pkg.profile.oneLineIntro, r.introMax);

      const merged = mergePromptSections(pkg.basicSettings, [
        ["GUIDELINE", pkg.basicSettings.guideline],
        ["AI REMINDER", pkg.basicSettings.aiReminder],
        ["OUTPUT REMINDER", pkg.basicSettings.outputReminder]
      ]);
      if (merged.length > (pkg.basicSettings.prompt || "").length) {
        notes.push("Merged guideline/reminders into Core Prompt");
      }
      if (merged.length > r.promptMax) warnings.push(`Prompt trimmed ${merged.length} → ${r.promptMax}c.`);
      pkg.basicSettings.prompt = clip(merged, r.promptMax);

      // Scenarios (auto-dedupe identical scenarios)
      const scens = dedupeScenarios(pkg.intro?.scenarios);
      if (scens.length < (pkg.intro?.scenarios || []).length) notes.push("Removed duplicate identical scenario(s)");
      pkg.intro.scenarios = scens.map((sc, i) => {
        let sName = String(sc.name || "").trim();
        if (i === 0 && (!sName || sName.toLowerCase() === "default") && scens.length > 1) {
          const m = String(scens[1]?.name || "").trim().match(/^Play\s+AS\s+(.+)$/i);
          if (m && m[1]) sName = `Play WITH ${m[1].trim()}`;
        }
        return {
          name: clip(sName || (i === 0 ? "Default" : `Scenario ${i + 1}`), r.scenarioNameMax),
          prologue: clip(sc.prologue || "", r.prologueMax),
          openingScene: clip(sc.openingScene || "", r.openingMax),
          playGuide: clip(sc.playGuide || "", r.playGuideMax),
          suggestions: (Array.isArray(sc.suggestions) ? sc.suggestions : [])
            .filter(Boolean)
            .slice(0, r.suggestionsCount)
            .map((x) => clip(x, r.suggestionMax))
        };
      });

      // Keyword Book (synthesize from characters[] if empty!)
      if (!pkg.keywordBook?.length && pkg.characters?.length) {
        pkg.keywordBook = synthesizeKbsFromChars(pkg.characters, r.kbBodyMax, r.kbKeywordsMax);
        notes.push(`Synthesized ${pkg.keywordBook.length} KB entries from cast characters`);
      } else {
        pkg.keywordBook = (pkg.keywordBook || []).map((k) => ({
          ...k,
          title: clip(k.title || "Note", 40),
          body: clip(k.body || "", r.kbBodyMax),
          keywords: (k.keywords || []).map((w) => norm(w)).filter(Boolean).slice(0, r.kbKeywordsMax)
        }));
      }

      // Slash Commands
      pkg.slashCommands = (pkg.slashCommands || []).map((s) => ({
        name: clip(String(s.name || "").replace(/^\/+/, "").trim(), r.slashNameMax),
        description: clip(s.description || "", r.slashDescMax),
        promptBody: clip(s.promptBody || "", r.slashBodyMax)
      }));

      // Publish
      pkg.publish.storyDescription = clip(pkg.publish.storyDescription || "", r.descMax);
      pkg.publish.genre = mapGenre(pkg.publish.genre, OOC_GENRES);
      const rawTags = pkg.publish.hashtags || [];
      const hasSweetoothOrGN = rawTags.some((t) => /^#?sweetooth$/i.test(String(t).trim()));
      pkg.publish.hashtags = cleanTags(rawTags, r.hashtagsMax, {
        skip: [],
        pinEnd: hasSweetoothOrGN ? "Sweetooth" : null
      });
      notes.push("Optimized for OOC.ai limits & rules");
      return { pkg, notes, warnings, targetPlatform };
    }

    // --- EKA (OOC-style 6-step wizard, preserves non-OOC branding/tags) ---
    if (targetPlatform === "eka") {
      const r = PLATFORM_RULES.eka;
      pkg.profile.storyName = clip(norm(pkg.profile.storyName || "Untitled Story"), r.storyNameMax);
      pkg.profile.oneLineIntro = clip(pkg.profile.oneLineIntro || "", r.introMax);
      const merged = mergePromptSections(pkg.basicSettings, [
        ["GUIDELINE", pkg.basicSettings.guideline],
        ["AI REMINDER", pkg.basicSettings.aiReminder],
        ["OUTPUT REMINDER", pkg.basicSettings.outputReminder]
      ]);
      if (merged.length > (pkg.basicSettings.prompt || "").length) {
        notes.push("Merged guideline/reminders into Prompt");
      }
      if (merged.length > r.promptMax) warnings.push(`Prompt trimmed ${merged.length} → ${r.promptMax}c.`);
      pkg.basicSettings.prompt = clip(merged, r.promptMax);

      const ekaScens = dedupeScenarios(pkg.intro?.scenarios);
      if (ekaScens.length < (pkg.intro?.scenarios || []).length) notes.push("Removed duplicate identical scenario(s)");
      pkg.intro.scenarios = ekaScens.map((sc, i) => ({
        name: clip(sc.name || (i === 0 ? "Default" : `Scenario ${i + 1}`), r.scenarioNameMax),
        prologue: clip(sc.prologue || "", r.prologueMax),
        openingScene: clip(sc.openingScene || "", r.openingMax),
        playGuide: clip(sc.playGuide || "", r.playGuideMax),
        suggestions: (sc.suggestions || []).filter(Boolean).slice(0, r.suggestionsCount).map((x) => clip(x, r.suggestionMax))
      }));

      if (!pkg.keywordBook?.length && pkg.characters?.length) {
        pkg.keywordBook = synthesizeKbsFromChars(pkg.characters, r.kbBodyMax, r.kbKeywordsMax);
        notes.push(`Synthesized ${pkg.keywordBook.length} KB entries from cast characters`);
      } else {
        pkg.keywordBook = (pkg.keywordBook || []).map((k) => ({
          ...k,
          title: clip(k.title || "Note", 40),
          body: clip(k.body || "", r.kbBodyMax),
          keywords: (k.keywords || []).map((w) => norm(w)).filter(Boolean).slice(0, r.kbKeywordsMax)
        }));
      }

      pkg.slashCommands = (pkg.slashCommands || []).map((s) => ({
        name: clip(String(s.name || "").replace(/^\/+/, "").trim(), r.slashNameMax),
        description: clip(s.description || "", r.slashDescMax),
        promptBody: clip(s.promptBody || "", r.slashBodyMax)
      }));

      pkg.publish.storyDescription = clip(pkg.publish.storyDescription || "", r.descMax);
      pkg.publish.hashtags = cleanTags(pkg.publish.hashtags || [], r.hashtagsMax, {
        skip: []
      }).map((t) => clip(t, r.tagMaxLen || 20));
      notes.push("Optimized for EKA (eka.chat) wizard");
      return { pkg, notes, warnings, targetPlatform };
    }

    // --- KAGESEKAI ---
    if (targetPlatform === "kagesekai") {
      const r = PLATFORM_RULES.kagesekai;
      let userFixes = 0;
      const fixUserVar = (str) =>
        String(str || "").replace(/\{\{(?!user\}\})([^}]*)\}\}/gi, (m, inner) => {
          if (/^user$/i.test(inner.trim())) {
            userFixes++;
            return "{{user}}";
          }
          return m;
        });

      pkg.basicSettings.prompt = fixUserVar(pkg.basicSettings.prompt);
      pkg.basicSettings.guideline = fixUserVar(pkg.basicSettings.guideline || pkg.intro?.scenarios?.[0]?.playGuide || "");
      pkg.basicSettings.aiReminder = fixUserVar(pkg.basicSettings.aiReminder);
      pkg.basicSettings.outputReminder = clip(fixUserVar(pkg.basicSettings.outputReminder), r.outputReminderMax);
      pkg.publish.storyDescription = fixUserVar(pkg.publish.storyDescription);
      pkg.intro.scenarios = (pkg.intro?.scenarios || []).map((sc) => ({
        ...sc,
        prologue: fixUserVar(sc.prologue),
        openingScene: fixUserVar(sc.openingScene)
      }));

      if (userFixes > 0) notes.push(`Normalized ${userFixes} variable(s) to lowercase {{user}}`);

      if (/https?:\/\/(?!s3\.alterworld\.ai)/i.test(pkg.publish.storyDescription || "")) {
        warnings.push("Plot (User) contains external URLs — KAGESEKAI may block saving.");
      }

      if (!pkg.characters?.length && pkg.keywordBook?.length) {
        pkg.characters = synthesizeCharsFromKbs(pkg.keywordBook, r.summaryWordsMax);
        notes.push(`Converted ${pkg.characters.length} KB notes into KAGESEKAI characters`);
      } else {
        pkg.characters = (pkg.characters || []).map((c) => {
          const sum = clampWords(c.summary || c.name, r.summaryWordsMax);
          return {
            ...c,
            summary: sum,
            userDescription: fixUserVar(c.userDescription || sum),
            aiPrompt: fixUserVar(c.aiPrompt || c.userDescription || sum),
            examples: fixUserVar(c.examples || "")
          };
        });
      }

      pkg.publish.hashtags = cleanTags(pkg.publish.hashtags || [], r.hashtagsMax);
      notes.push("Optimized for KAGESEKAI storyline rules");
      return { pkg, notes, warnings, targetPlatform };
    }

    // --- ISEKAI ZERO ---
    if (targetPlatform === "isekaizero") {
      const r = PLATFORM_RULES.isekaizero;
      pkg.basicSettings.prompt = clip(
        mergePromptSections(pkg.basicSettings, [
          ["GUIDELINES", pkg.basicSettings.guideline],
          ["REMINDERS", pkg.basicSettings.aiReminder]
        ]),
        r.promptMax
      );
      if (!pkg.characters?.length && pkg.keywordBook?.length) {
        pkg.characters = synthesizeCharsFromKbs(pkg.keywordBook, 40);
        notes.push(`Prepared ${pkg.characters.length} cast/codex entries from KB`);
      }
      pkg.publish.storyDescription = clip(pkg.publish.storyDescription || "", r.descMax);
      pkg.publish.hashtags = cleanTags(pkg.publish.hashtags || [], r.hashtagsMax);
      notes.push("Optimized for ISEKAI ZERO");
      return { pkg, notes, warnings, targetPlatform };
    }

    // --- WAKU ---
    if (targetPlatform === "waku") {
      const r = PLATFORM_RULES.waku;
      pkg.basicSettings.prompt = clip(
        mergePromptSections(pkg.basicSettings, [["GUIDE", pkg.basicSettings.guideline]]),
        r.promptMax
      );
      if (!pkg.characters?.length && pkg.keywordBook?.length) {
        pkg.characters = synthesizeCharsFromKbs(pkg.keywordBook, 35);
      }
      pkg.publish.storyDescription = clip(pkg.publish.storyDescription || "", r.descMax);
      pkg.publish.hashtags = cleanTags(pkg.publish.hashtags || [], r.hashtagsMax);
      notes.push("Optimized for WAKU (playwaku.app)");
      return { pkg, notes, warnings, targetPlatform };
    }

    return { pkg, notes, warnings, targetPlatform };
  }

  CP.optimizer = {
    PLATFORM_RULES,
    getPlatformRules,
    optimizeForPlatform
  };
})();
