// Canon Events Story Porter — Universal Schema (canon_story_package_v2)
// Handles JSON/ZIP loading, OOC v1 <-> Canon v2 <-> KAGESEKAI ZIP conversion & export.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const { norm, slugify, triggerDownload, guessExtFromMime } = CP.dom;

  const SCHEMA_ID = "canon_story_package_v2";

  function makeEmptyPackage(meta = {}) {
    return {
      schema: SCHEMA_ID,
      exportedAt: new Date().toISOString(),
      sourcePlatform: meta.sourcePlatform || CP.registry?.detectPlatform()?.id || "manual",
      sourceUrl: meta.sourceUrl || location.href,
      sourceStudio: meta.sourceStudio || "",
      storyId: meta.storyId || slugify(meta.storyName || "story"),
      profile: { storyName: "", oneLineIntro: "", coverFile: "" },
      basicSettings: { promptTemplate: "Custom Prompt", prompt: "", guideline: "", aiReminder: "", outputReminder: "" },
      intro: { scenarios: [] },
      characters: [],
      keywordBook: [],
      slashCommands: [],
      media: [],
      publish: {
        storyDescription: "",
        genre: "Romance",
        targetAudience: "All",
        recommendedMode: "Superb",
        hashtags: [],
        ageRestriction: "Not suitable for minors under 18",
        visibility: "Private"
      }
    };
  }

  function normalizePackage(raw) {
    if (!raw || typeof raw !== "object") return null;

    // Already canon_story_package_v2 or ooc_story_package_v1
    if (
      raw.schema === "canon_story_package_v2" ||
      raw.schema === "ooc_story_package_v1" ||
      raw.profile ||
      raw.basicSettings ||
      raw.keywordBook ||
      raw.slashCommands ||
      raw.characters
    ) {
      const base = makeEmptyPackage({
        sourcePlatform: raw.sourcePlatform || (raw.schema === "ooc_story_package_v1" ? "ooc" : "manual"),
        sourceUrl: raw.sourceUrl || "",
        sourceStudio: raw.sourceStudio || "",
        storyId: raw.storyId || ""
      });
      base.exportedAt = raw.exportedAt || base.exportedAt;
      base.profile = {
        storyName: String(raw.profile?.storyName || raw.title || raw.name || ""),
        oneLineIntro: String(raw.profile?.oneLineIntro || raw.summary || ""),
        coverFile: String(raw.profile?.coverFile || raw.cover || "")
      };
      base.basicSettings = {
        promptTemplate: String(raw.basicSettings?.promptTemplate || "Custom Prompt"),
        prompt: String(raw.basicSettings?.prompt || raw.prompt || ""),
        guideline: String(raw.basicSettings?.guideline || ""),
        aiReminder: String(raw.basicSettings?.aiReminder || ""),
        outputReminder: String(raw.basicSettings?.outputReminder || "")
      };
      base.intro = {
        scenarios: Array.isArray(raw.intro?.scenarios)
          ? raw.intro.scenarios.map((sc, i) => ({
              name: String(sc?.name || (i === 0 ? "Default" : `Scenario ${i + 1}`)),
              prologue: String(sc?.prologue || ""),
              openingScene: String(sc?.openingScene || ""),
              playGuide: String(sc?.playGuide || ""),
              suggestions: Array.isArray(sc?.suggestions) ? sc.suggestions.map(String).filter(Boolean).slice(0, 3) : []
            }))
          : []
      };
      base.characters = Array.isArray(raw.characters)
        ? raw.characters.map((c) => ({
            name: String(c?.name || ""),
            summary: String(c?.summary || ""),
            userDescription: String(c?.userDescription || c?.user || c?.description || ""),
            aiPrompt: String(c?.aiPrompt || c?.ai || c?.prompt || ""),
            examples: String(c?.examples || c?.dialogues || "")
          }))
        : [];
      base.keywordBook = Array.isArray(raw.keywordBook)
        ? raw.keywordBook.map((k) => ({
            title: String(k?.title || ""),
            body: String(k?.body || ""),
            keywords: Array.isArray(k?.keywords) ? k.keywords.map(String).filter(Boolean) : [],
            scopeMode: String(k?.scopeMode || "all"),
            scopes: Array.isArray(k?.scopes) ? k.scopes.map(String).filter(Boolean) : ["ALL"],
            scopeIndices: Array.isArray(k?.scopeIndices) ? k.scopeIndices : undefined,
            priority: k?.priority !== undefined ? !!k.priority : true,
            tier: String(k?.tier || "city")
          }))
        : [];
      base.slashCommands = Array.isArray(raw.slashCommands)
        ? raw.slashCommands.map((s) => ({
            name: String(s?.name || ""),
            description: String(s?.description || ""),
            promptBody: String(s?.promptBody || "")
          }))
        : [];
      base.media = Array.isArray(raw.media) ? raw.media.map((m) => ({ ...m })) : [];
      base.publish = {
        storyDescription: String(raw.publish?.storyDescription || raw.description || ""),
        genre: String(raw.publish?.genre || "Romance"),
        targetAudience: String(raw.publish?.targetAudience || "All"),
        recommendedMode: String(raw.publish?.recommendedMode || "Superb"),
        hashtags: Array.isArray(raw.publish?.hashtags) ? raw.publish.hashtags.map(String).filter(Boolean) : [],
        ageRestriction: String(raw.publish?.ageRestriction || "Not suitable for minors under 18"),
        visibility: String(raw.publish?.visibility || "Private")
      };
      if (!base.storyId) base.storyId = slugify(base.profile.storyName || "story");
      // A package read from a master archive is already resolved for this platform; keep its check.
      if (raw.master && typeof raw.master === "object") base.master = raw.master;
      return base;
    }

    // Loose KAGE story.json fallback
    if (raw.title || raw.plot_summary || raw.prompt_plot) {
      const base = makeEmptyPackage({ sourcePlatform: "kagesekai", storyId: slugify(raw.title || "kage_story") });
      base.profile.storyName = String(raw.title || "");
      base.profile.oneLineIntro = String(raw.plot_summary || raw.plotSummary || "").slice(0, 120);
      base.basicSettings.prompt = String(raw.prompt_plot || raw.promptPlot || "");
      base.basicSettings.guideline = String(raw.guideline || "");
      base.basicSettings.aiReminder = String(raw.reminder || "");
      base.basicSettings.outputReminder = String(raw.output_reminder || raw.outputReminder || "");
      base.publish.storyDescription = String(raw.plot_user || raw.plotUser || "");
      const fms = raw.first_messages || raw.firstMessages || [];
      base.intro.scenarios = fms.map((fm, idx) => ({
        name: Array.isArray(fm) ? String(fm[0] || `Scenario ${idx + 1}`) : `Scenario ${idx + 1}`,
        prologue: Array.isArray(fm) ? String(fm[1] || "") : String(fm || ""),
        openingScene: "",
        playGuide: "",
        suggestions: []
      }));
      return base;
    }
    return null;
  }

  // Standalone markdown parser matching canon-events KAGESEKAI format (works on ALL platforms!)
  function mdSections(md) {
    const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let cur = { level: 0, heading: "", fences: [], text: [] };
    out.push(cur);
    let inFence = false;
    let buf = [];
    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        if (inFence) { cur.fences.push(buf.join("\n")); buf = []; inFence = false; }
        else { inFence = true; buf = []; }
        continue;
      }
      if (inFence) { buf.push(line); continue; }
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      if (m) { cur = { level: m[1].length, heading: m[2].trim(), fences: [], text: [] }; out.push(cur); }
      else cur.text.push(line);
    }
    if (inFence) cur.fences.push(buf.join("\n"));
    return out;
  }

  const mdNorm = (s) => String(s || "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const sectionVal = (s) => (s.fences.length ? s.fences[0] : s.text.join("\n").trim());

  // Universal standalone Markdown story parser (accepts fenced ``` blocks OR plain Markdown paragraphs)
  function parseCanonMarkdown(mdText, filename = "story.md") {
    const raw = String(mdText || "");
    if (!raw.trim()) return null;

    // 1) If the .md embeds a JSON canon_story_package_v2 / ooc_story_package_v1 block, use it directly
    const jsonBlocks = raw.match(/```(?:json)?\s*([\s\S]*?)```/gi) || [];
    for (const blk of jsonBlocks) {
      const inner = blk.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
      if (!inner.startsWith("{")) continue;
      try {
        const parsed = JSON.parse(inner);
        if (parsed && (parsed.schema === "canon_story_package_v2" || parsed.schema === "ooc_story_package_v1" || parsed.profile || parsed.basicSettings)) {
          const normPkg = normalizePackage(parsed);
          if (normPkg) return normPkg;
        }
      } catch (_) {}
    }

    // 2) Structured Markdown heading parser
    const pkg = makeEmptyPackage({ sourcePlatform: "markdown", sourceStudio: "Markdown Import" });
    const sections = mdSections(raw);
    let mode = "main"; // main | prompt | scenario | kb | slash | cast | publish
    let curScenario = null;
    let curKb = null;
    let curCmd = null;
    let curChar = null;

    const ensureScenario = (nameHint = "") => {
      const s = { name: nameHint || `Scenario ${pkg.intro.scenarios.length + 1}`, prologue: "", openingScene: "", playGuide: "", suggestions: [] };
      pkg.intro.scenarios.push(s);
      curScenario = s;
      return s;
    };

    const parseTags = (txt) =>
      String(txt || "")
        .split(/[,\n]+/)
        .map((t) => t.trim().replace(/^#+/, "").trim())
        .filter(Boolean);

    const parseMetaLines = (textLines, target) => {
      const rest = [];
      for (const ln of textLines || []) {
        const m = /^\s*[-*]?\s*(keywords?|scope|priority|description|prompt|cover)\s*:\s*(.+)$/i.exec(ln);
        if (m) {
          target[m[1].toLowerCase().replace(/s$/, "")] = m[2].trim();
        } else {
          rest.push(ln);
        }
      }
      return rest.join("\n").trim();
    };

    for (const s of sections) {
      if (s.level === 0) continue;
      const hRaw = s.heading.trim();
      const h = mdNorm(hRaw);
      const val = sectionVal(s);

      if (s.level === 1) {
        if (!pkg.profile.storyName && hRaw && !/^my story/i.test(hRaw)) {
          pkg.profile.storyName = hRaw.slice(0, 50);
        }
        continue;
      }

      if (s.level === 2) {
        curKb = null; curCmd = null; curChar = null;
        if (/^(profile|main|overview|story info)$/.test(h)) { mode = "main"; continue; }
        if (/^(basic settings|prompt|system prompt|story details|world)$/.test(h)) {
          mode = "prompt";
          if (val) pkg.basicSettings.prompt = val;
          continue;
        }
        if (/^(intro|opening|scenario|start)/.test(h)) {
          mode = "scenario";
          const afterColon = hRaw.split(/[:—–-]\s*/).slice(1).join(" - ").trim();
          const scName = afterColon || (/^(intro|opening)$/.test(h) ? "Default" : hRaw.replace(/^#+\s*/, "").slice(0, 25));
          ensureScenario(scName.slice(0, 25));
          continue;
        }
        if (/^(keyword book|keyword notes?|lorebook|codex)/.test(h)) { mode = "kb"; continue; }
        if (/^(slash commands?|commands?)/.test(h)) { mode = "slash"; continue; }
        if (/^(characters?|cast)/.test(h)) { mode = "cast"; continue; }
        if (/^(publish|metadata|about|store)/.test(h)) {
          mode = "publish";
          if (val && h === "about") pkg.publish.storyDescription = val;
          continue;
        }
        // Direct KAGE-style H2 fields
        if (h === "title" && val) pkg.profile.storyName = val.trim().slice(0, 50);
        else if ((h === "plot summary" || h === "summary" || h === "one line introduction") && val) pkg.profile.oneLineIntro = val.trim();
        else if ((h === "prompt plot" || h === "story details") && val) pkg.basicSettings.prompt = val;
        else if (h === "plot" && val) pkg.publish.storyDescription = val;
        else if (h.startsWith("first message") && val) {
          const nm = hRaw.split(/\s[—–-]\s/).slice(1).join(" - ").trim() || `Scenario ${pkg.intro.scenarios.length + 1}`;
          const sc = ensureScenario(nm.slice(0, 25));
          sc.prologue = val;
        }
        continue;
      }

      // Level 3+ headings inside the active section mode
      if (mode === "main" || mode === "prompt") {
        if ((h === "story name" || h === "title") && val) pkg.profile.storyName = val.trim().slice(0, 50);
        else if ((h === "one line introduction" || h === "summary" || h === "plot summary" || h === "short description") && val) pkg.profile.oneLineIntro = val.trim();
        else if ((h === "cover" || h === "cover file" || h === "title image") && val) pkg.profile.coverFile = val.trim();
        else if ((h === "prompt" || h === "story details" || h === "prompt plot") && val) pkg.basicSettings.prompt = val;
        else if ((h === "guideline" || h === "prompt guideline") && val) pkg.basicSettings.guideline = val;
        else if ((h === "ai reminder" || h === "reminder") && val) pkg.basicSettings.aiReminder = val;
        else if ((h === "output reminder" || h === "ai output reminder") && val) pkg.basicSettings.outputReminder = val;
        else if ((h === "genre") && val) pkg.publish.genre = val.trim();
        else if ((h === "audience" || h === "target audience") && val) pkg.publish.targetAudience = val.trim();
        else if ((h === "content rating" || h === "age restriction" || h === "rating") && val) pkg.publish.ageRestriction = val.trim();
        else if ((h === "hashtags" || h === "tags") && val) pkg.publish.hashtags = parseTags(val);
        else if ((h === "story description" || h === "description" || h === "about") && val) pkg.publish.storyDescription = val;
      } else if (mode === "scenario") {
        if (!curScenario) ensureScenario("Default");
        if ((h === "name" || h === "scenario name" || h === "starting scenario name" || h === "opening title") && val) curScenario.name = val.trim().slice(0, 25);
        else if ((h === "prologue" || h === "first message") && val) curScenario.prologue = val;
        else if ((h === "opening scene" || h === "starting context" || h === "opening prompt") && val) curScenario.openingScene = val;
        else if (h === "play guide" && val) curScenario.playGuide = val;
        else if (/^suggested repl(y|ies)|^suggestion|^response suggestions/.test(h)) {
          if (s.fences.length) {
            s.fences.forEach((f) => { if (f.trim() && curScenario.suggestions.length < 3) curScenario.suggestions.push(f.trim()); });
          } else {
            const bullets = s.text.map((ln) => ln.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean);
            const joined = bullets.length > 1 && !/^suggested repl/i.test(h) ? bullets : [s.text.join("\n").trim()];
            joined.forEach((x) => { if (x && curScenario.suggestions.length < 3) curScenario.suggestions.push(x); });
          }
        }
      } else if (mode === "kb") {
        if (s.level === 3) {
          const meta = {};
          const bodyRest = parseMetaLines(s.text, meta);
          const kwMatch = /keywords?\s*:\s*(.+)$/i.exec(hRaw);
          const kws = kwMatch
            ? kwMatch[1].split(",").map((x) => x.trim()).filter(Boolean)
            : (meta.keyword ? meta.keyword.split(",").map((x) => x.trim()).filter(Boolean) : []);
          const cleanTitle = hRaw.replace(/^\d+[.)]\s*/, "").replace(/keywords?\s*:.*/i, "").trim() || kws[0] || `KB #${pkg.keywordBook.length + 1}`;
          const body = s.fences.length ? s.fences[0] : bodyRest;
          const isAll = !meta.scope || /^all$/i.test(meta.scope);
          curKb = {
            title: cleanTitle.slice(0, 40),
            body,
            keywords: (kws.length ? kws : [cleanTitle]).slice(0, 5),
            scopeMode: isAll ? "all" : "scenario",
            scopes: isAll ? ["ALL"] : meta.scope.split(",").map((x) => x.trim()).filter(Boolean),
            priority: meta.priority ? !/^(false|no|0)$/i.test(meta.priority) : true,
            tier: "special"
          };
          pkg.keywordBook.push(curKb);
        } else if (curKb && s.level >= 4) {
          if (h === "keywords" || h === "keyword") curKb.keywords = val.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 5);
          else if (h === "body" || h === "info" || h === "retrievable info") curKb.body = val;
        }
      } else if (mode === "slash") {
        if (s.level === 3) {
          const meta = {};
          const bodyRest = parseMetaLines(s.text, meta);
          const cmdName = hRaw.replace(/^\/+/, "").trim().slice(0, 20);
          curCmd = {
            name: cmdName,
            description: (meta.description || "").slice(0, 60),
            promptBody: s.fences.length ? s.fences[0] : (meta.prompt || bodyRest)
          };
          pkg.slashCommands.push(curCmd);
        } else if (curCmd && s.level >= 4) {
          if (h === "description" || h === "desc") curCmd.description = val.trim().slice(0, 60);
          else if (h === "prompt" || h === "prompt body") curCmd.promptBody = val;
        }
      } else if (mode === "cast") {
        if (s.level === 3) {
          const cleanName = hRaw.replace(/^\d+[.)]\s*/, "").split(",")[0].replace(/["“”]/g, "").trim();
          curChar = { name: cleanName.slice(0, 40), summary: "", userDescription: "", aiPrompt: "", examples: "" };
          pkg.characters.push(curChar);
        } else if (curChar && s.level >= 4) {
          if (/summary|role/.test(h)) curChar.summary = val;
          else if (/introduction|user description|description/.test(h) && !/prompt/.test(h)) curChar.userDescription = val;
          else if (/ai prompt|prompt description/.test(h)) curChar.aiPrompt = val;
          else if (/example/.test(h)) curChar.examples = val;
        }
      } else if (mode === "publish") {
        if ((h === "story description" || h === "description" || h === "plot" || h === "about") && val) pkg.publish.storyDescription = val;
        else if (h === "genre" && val) pkg.publish.genre = val.trim();
        else if ((h === "target audience" || h === "audience") && val) pkg.publish.targetAudience = val.trim();
        else if ((h === "content rating" || h === "age restriction" || h === "rating") && val) pkg.publish.ageRestriction = val.trim();
        else if ((h === "hashtags" || h === "tags") && val) pkg.publish.hashtags = parseTags(val);
        else if (h === "visibility" && val) pkg.publish.visibility = "Private"; // Always safe default
      }
    }

    // Filter out empty stub entries
    pkg.keywordBook = pkg.keywordBook.filter((k) => k.body || k.keywords.length);
    pkg.slashCommands = pkg.slashCommands.filter((c) => c.name || c.promptBody);
    pkg.characters = pkg.characters.filter((c) => c.name && (c.summary || c.aiPrompt || c.userDescription));
    pkg.intro.scenarios = pkg.intro.scenarios.filter((sc) => sc.prologue || sc.openingScene || sc.suggestions.length);

    const hasContent = !!(
      pkg.profile.storyName ||
      pkg.basicSettings.prompt ||
      pkg.intro.scenarios.length ||
      pkg.keywordBook.length ||
      pkg.slashCommands.length ||
      pkg.characters.length ||
      pkg.publish.storyDescription
    );
    if (!hasContent) return null;

    pkg.storyId = slugify(pkg.profile.storyName || filename.replace(/\.md$/i, "") || "md_story");
    return pkg;
  }

  function parseKageMarkdownBundle(texts) {
    const pkg = makeEmptyPackage({ sourcePlatform: "kagesekai", sourceStudio: "KAGESEKAI ZIP" });
    if (texts["story-fields.md"]) {
      for (const s of mdSections(texts["story-fields.md"])) {
        if (s.level !== 2 || !s.fences.length) continue;
        const h = mdNorm(s.heading);
        const val = s.fences[0];
        if (h === "title") pkg.profile.storyName = val.trim();
        else if (h === "plot summary") pkg.profile.oneLineIntro = val.trim();
        else if (h === "plot") pkg.publish.storyDescription = val;
        else if (h === "prompt plot") pkg.basicSettings.prompt = val;
        else if (h === "prompt guideline" || h === "guideline") pkg.basicSettings.guideline = val;
        else if (h === "ai reminder" || h === "reminder") pkg.basicSettings.aiReminder = val;
        else if (h === "ai output reminder" || h === "output reminder") pkg.basicSettings.outputReminder = val;
        else if (h.startsWith("first message")) {
          const name = s.heading.split(/\s[—–-]\s/).slice(1).join(" - ").trim() || `Scenario ${pkg.intro.scenarios.length + 1}`;
          pkg.intro.scenarios.push({ name, prologue: val, openingScene: "", playGuide: "", suggestions: [] });
        }
      }
    }
    if (texts["plot-user.html"]) {
      pkg.publish.storyDescription = texts["plot-user.html"].trim();
    }
    if (texts["kage.json"]) {
      try {
        const kj = JSON.parse(texts["kage.json"]);
        if (kj.category) pkg.publish.genre = String(kj.category);
        if (Array.isArray(kj.tags)) pkg.publish.hashtags = kj.tags.map(String);
        if (kj.cover) pkg.profile.coverFile = String(kj.cover);
        if (kj.rating === "18+") pkg.publish.ageRestriction = "Not suitable for minors under 18";
      } catch (_) {}
    }
    if (texts["characters.md"]) {
      const fieldMap = {
        name: "name",
        "description summary": "summary",
        summary: "summary",
        description: "userDescription",
        "prompt description": "aiPrompt",
        "example dialogues": "examples"
      };
      let cur = null;
      for (const s of mdSections(texts["characters.md"])) {
        if (s.level === 2) {
          const h = s.heading.replace(/^\d+[.)]\s*/, "");
          cur = { name: h.split(',')[0].replace(/["“”]/g, "").trim(), summary: "", userDescription: "", aiPrompt: "", examples: "" };
          pkg.characters.push(cur);
        } else if (s.level === 3 && cur && s.fences.length) {
          const k = fieldMap[mdNorm(s.heading)];
          if (k) cur[k] = k === "name" ? s.fences[0].trim() : s.fences[0];
        }
      }
      pkg.characters = pkg.characters.filter((c) => c.aiPrompt || c.summary);
      // Synthesize Keyword Book notes from KAGESEKAI characters for OOC/WAKU/IsekaiZero portability!
      pkg.characters.forEach((c) => {
        const parts = c.name.split(/\s+/).filter(Boolean);
        const kws = [...new Set([c.name, parts[0], parts.slice(-1)[0]].filter(Boolean))].slice(0, 5);
        const body = [c.summary, c.aiPrompt || c.userDescription].filter(Boolean).join("\n").slice(0, 800);
        if (body) {
          pkg.keywordBook.push({
            title: c.name.slice(0, 40),
            body,
            keywords: kws,
            scopeMode: "all",
            scopes: ["ALL"],
            priority: true,
            tier: "special"
          });
        }
      });
    }
    pkg.storyId = slugify(pkg.profile.storyName || "kage_story");
    return pkg;
  }

  function classifyZipImageKind(path) {
    const low = path.toLowerCase();
    if (/cover/.test(low)) return "cover";
    if (/profile/.test(low)) return "profile";
    if (/hidden/.test(low)) return "hidden";
    if (/background/.test(low)) return "background";
    if (/illustration/.test(low)) return "illustration";
    return "visible";
  }

  async function loadFiles(fileList) {
    const files = Array.from(fileList || []);
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    const packages = [];
    const mediaItems = []; // { id, storyKey, filename, kind, group, description, mime, blob }
    let rawKageZip = null;
    const masterLog = [];
    const masterStories = [];

    for (const file of files) {
      if (/\.json$/i.test(file.name)) {
        const parsed = JSON.parse(await file.text());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of arr) {
          const pkg = normalizePackage(item);
          if (pkg) packages.push(pkg);
        }
      } else if (/\.md$/i.test(file.name)) {
        const pkg = parseCanonMarkdown(await file.text(), file.name);
        if (pkg) packages.push(pkg);
      } else if (/\.zip$/i.test(file.name)) {
        if (!window.JSZip) throw new Error("JSZip failed to load.");
        const zip = await window.JSZip.loadAsync(file);
        // Master archive (master.json + core/ + platforms/): resolved here for the platform of this page.
        if (CP.master?.isMasterZip(zip)) {
          const m = await CP.master.load(zip, file);
          if (m) {
            packages.push(m.pkg);
            mediaItems.push(...m.mediaItems);
            if (m.rawKageZip) rawKageZip = m.rawKageZip;
            masterLog.push(...m.log);
            masterStories.push(m.pkg.storyId);
            continue;
          }
        }
        const entries = {};
        const imgEntries = [];

        zip.forEach((relPath, entry) => {
          if (entry.dir || /__MACOSX/.test(relPath)) return;
          const base = relPath.split("/").pop().toLowerCase();
          if (["story.json", "story.md", "fields.md", "story-fields.md", "characters.md", "kage.json", "plot-user.html"].includes(base)) {
            const depth = relPath.split("/").length;
            if (!entries[base] || depth < entries[base].depth) {
              entries[base] = { entry, depth };
            }
          } else if (/\.(webp|png|jpe?g|gif|avif)$/i.test(base)) {
            if (!relPath.split("/").some((seg) => seg.startsWith("_"))) {
              imgEntries.push({ relPath, base, entry });
            }
          }
        });

        let pkg = null;
        if (entries["story.json"]) {
          const parsed = JSON.parse(await entries["story.json"].entry.async("string"));
          pkg = normalizePackage(parsed);
        }
        // A native WAKU archive is fields.md + characters.md. characters.md alone must not make it a KAGESEKAI archive:
        // that parser never reads fields.md, so the story came out empty ("kage_story", prompt 0).
        const isWakuNative = !!entries["fields.md"] && !entries["story-fields.md"] && !entries["kage.json"] && !entries["story.json"];
        if (isWakuNative && window.WAKU_ENGINE?.loadFiles) continue; // on WAKU the panel hands the file to the WAKU engine
        const isKageNative = !isWakuNative && !!(entries["story-fields.md"] || entries["characters.md"] || entries["kage.json"]);
        if (isKageNative) rawKageZip = { name: file.name, blob: file };
        if (!pkg && isKageNative) {
          const texts = {};
          for (const k of ["story-fields.md", "characters.md", "kage.json", "plot-user.html"]) {
            if (entries[k]) texts[k] = await entries[k].entry.async("string");
          }
          pkg = parseKageMarkdownBundle(texts);
        }
        if (!pkg && (entries["story.md"] || entries["fields.md"])) {
          const mdEntry = entries["story.md"] || entries["fields.md"];
          const mdName = entries["story.md"] ? "story.md" : "fields.md";
          pkg = parseCanonMarkdown(await mdEntry.entry.async("string"), mdName);
        }

        if (pkg) {
          const storyKey = pkg.storyId || slugify(pkg.profile.storyName || file.name);
          pkg.storyId = storyKey;
          const loadedMedia = [];
          for (const im of imgEntries) {
            const blob = await im.entry.async("blob");
            const filename = im.relPath.split("/").pop();
            const kind = classifyZipImageKind(im.relPath);
            const mime = blob.type || `image/${guessExtFromMime("", filename)}`;
            const id = `${storyKey}/${kind}/${filename}`;
            const meta = { id, filename, kind, group: kind, description: filename.replace(/\.[^.]+$/, ""), mime, path: im.relPath };
            loadedMedia.push(meta);
            mediaItems.push({ ...meta, storyKey, blob });
          }
          if (loadedMedia.length) {
            const existingByName = new Set(pkg.media.map((m) => m.filename));
            loadedMedia.forEach((m) => {
              if (!existingByName.has(m.filename)) pkg.media.push(m);
            });
          }
          if (!pkg.profile.coverFile) {
            const cov = loadedMedia.find((m) => m.kind === "cover");
            if (cov) pkg.profile.coverFile = cov.filename;
          }
          packages.push(pkg);
        }
      }
    }

    return { packages, mediaItems, rawKageZip, masterLog, masterStories };
  }

  function buildKageMarkdownFiles(rawPkg) {
    const pkg = CP.optimizer?.optimizeForPlatform ? CP.optimizer.optimizeForPlatform(rawPkg, "kagesekai").pkg : rawPkg;
    const f = (t) => "```\n" + String(t || "").trim() + "\n```\n";
    const name = pkg.profile?.storyName || "Untitled Story";
    const summary = pkg.profile?.oneLineIntro || "";
    const plotUser = pkg.publish?.storyDescription || "";
    const promptPlot = pkg.basicSettings?.prompt || "";
    const guideline = pkg.basicSettings?.guideline || pkg.intro?.scenarios?.[0]?.playGuide || "";
    const reminder = pkg.basicSettings?.aiReminder || "";
    const outRem = pkg.basicSettings?.outputReminder || "";

    let storyMd = `# ${name} — story fields\n\n## Title\n${f(name)}\n## Plot Summary\n${f(summary)}\n## Plot (User)\n${f(plotUser)}\n## Prompt Plot (AI)\n${f(promptPlot)}\n`;
    if (guideline) storyMd += `## Prompt Guideline\n${f(guideline)}\n`;
    if (reminder) storyMd += `## AI Reminder\n${f(reminder)}\n`;
    if (outRem) storyMd += `## AI Output Reminder\n${f(outRem)}\n`;

    const scens = Array.isArray(pkg.intro?.scenarios) ? pkg.intro.scenarios : [];
    scens.forEach((sc, i) => {
      const sTitle = sc.name || `Opening scene ${i + 1}`;
      storyMd += `## First Message — ${sTitle}\n${f(sc.prologue || sc.openingScene || "")}\n`;
    });

    // Characters: prefer native characters[], else derive from priority keywordBook entries
    const chars = Array.isArray(pkg.characters) && pkg.characters.length
      ? pkg.characters
      : (pkg.keywordBook || []).map((kb) => ({
          name: (kb.title || "Entry").replace(/\[.*?\]/g, "").trim(),
          summary: (kb.keywords || []).join(", "),
          userDescription: kb.body || "",
          aiPrompt: kb.body || "",
          examples: ""
        }));

    let charsMd = `# ${name} — characters\n\n`;
    if (chars.length) {
      charsMd += `Create in this order: ${chars.map((c) => c.name.split(",")[0].trim()).join(", ")}.\n\n---\n\n`;
      chars.forEach((c, i) => {
        charsMd += `## ${i + 1}. ${c.name}\n\n`;
        charsMd += `### Description Summary\n${f(c.summary || c.name)}\n`;
        charsMd += `### Description (User)\n${f(c.userDescription || c.summary || "")}\n`;
        charsMd += `### Prompt Description (AI)\n${f(c.aiPrompt || c.userDescription || "")}\n`;
        if (c.examples) charsMd += `### Example Dialogues\n${f(c.examples)}\n`;
        charsMd += `---\n\n`;
      });
    }

    const kageJson = {
      category: pkg.publish?.genre || "Romance",
      rating: /not suitable|18\+/i.test(pkg.publish?.ageRestriction || "") ? "18+" : "All",
      secretMode: true,
      characterRating: "18+",
      characterSecretMode: true,
      tags: (pkg.publish?.hashtags || []).map((t) => t.replace(/^#+/, "")).slice(0, 10),
      saveEvery: 3,
      cover: pkg.profile?.coverFile || ""
    };

    return { storyMd, charsMd, kageJson };
  }

  async function buildZipBlob(pkg, mediaBlobs = [], { includeKageBundle = true } = {}) {
    if (!window.JSZip) throw new Error("JSZip failed to load.");
    const zip = new window.JSZip();
    const outPkg = normalizePackage(pkg) || makeEmptyPackage();
    zip.file("story.json", JSON.stringify(outPkg, null, 2));

    for (const m of mediaBlobs || []) {
      if (!m?.blob) continue;
      const folder = m.kind || "misc";
      const fname = m.filename || `img_${Date.now()}.${guessExtFromMime(m.mime || m.blob.type)}`;
      zip.file(`images/${folder}/${fname}`, m.blob);
    }

    if (includeKageBundle) {
      const { storyMd, charsMd, kageJson } = buildKageMarkdownFiles(outPkg);
      zip.file("story/story-fields.md", storyMd);
      zip.file("story/characters.md", charsMd);
      const coverItem = (mediaBlobs || []).find((m) => m.kind === "cover" && m.blob);
      if (coverItem) {
        kageJson.cover = coverItem.filename;
        zip.file(`story/UPLOAD/00_story_cover/${coverItem.filename}`, coverItem.blob);
      }
      for (const m of mediaBlobs || []) {
        if (!m?.blob || m.kind === "cover") continue;
        const sub = m.kind === "background" ? "90_backgrounds" : m.kind === "illustration" ? "91_illustrations" : `01_${slugify(m.group || "cast")}/${m.kind === "profile" ? "1_profile" : m.kind === "hidden" ? "3_hidden" : "2_visible"}`;
        zip.file(`story/UPLOAD/${sub}/${m.filename}`, m.blob);
      }
      zip.file("story/kage.json", JSON.stringify(kageJson, null, 2));
    }

    return zip.generateAsync({ type: "blob" });
  }

  async function toKageZipFile(pkg, mediaBlobs = []) {
    const blob = await buildZipBlob(pkg, mediaBlobs, { includeKageBundle: true });
    const name = `${slugify(pkg?.profile?.storyName || "story")}_kage.zip`;
    return new File([blob], name, { type: "application/zip" });
  }

  function exportAsJson(pkg) {
    const out = normalizePackage(pkg) || makeEmptyPackage();
    const fn = `${slugify(out.profile?.storyName || out.storyId || "story")}_canon.json`;
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    triggerDownload(blob, fn);
    return fn;
  }

  async function exportAsZip(pkg, mediaBlobs = [], opts = {}) {
    const out = normalizePackage(pkg) || makeEmptyPackage();
    const blob = await buildZipBlob(out, mediaBlobs, opts);
    const fn = `${slugify(out.profile?.storyName || out.storyId || "story")}_canon_porter.zip`;
    triggerDownload(blob, fn);
    return fn;
  }

  async function downloadUniversalTemplate() {
    const tpl = makeEmptyPackage({ sourcePlatform: "manual", storyId: "template_story" });
    tpl.profile = { storyName: "My Story Title", oneLineIntro: "Short catchy hook (max 50 chars for OOC).", coverFile: "" };
    tpl.basicSettings.prompt = "World, rules, tone, characters, and acting guidelines using {{user}}.";
    tpl.intro.scenarios = [
      {
        name: "Default",
        prologue: "Opening scene visible to the player.",
        openingScene: "AI context / world state for Turn 0.",
        playGuide: "Brief player tips.",
        suggestions: ["*Action one.*\n\"Dialogue one.\"", "*Action two.*\n\"Dialogue two.\""]
      }
    ];
    tpl.characters = [
      { name: "Alice Example", summary: "Short card summary.", userDescription: "Public profile.", aiPrompt: "AI personality, voice, goals.", examples: "Alice: \"Hey there.\"" }
    ];
    tpl.keywordBook = [
      { title: "Alice [AL]", body: "Retrievable lore body (<= 800c for OOC).", keywords: ["Alice", "AL", "cafe", "secret", "night"], scopeMode: "all", scopes: ["ALL"], priority: true, tier: "special" }
    ];
    tpl.publish.storyDescription = "Detailed store description (<= 2000c for OOC).";
    tpl.publish.hashtags = ["Romance", "Interactive"];

    if (typeof window.JSZip === "function") {
      const zip = new window.JSZip();
      const bt = "```";
      const sampleMd = [
        "# My Story Title",
        "",
        "## Profile",
        "### Story Name",
        "My Story Title",
        "### One-line introduction",
        "Short catchy hook under 50 characters.",
        "### Cover",
        "cover.webp",
        "",
        "## Basic Settings",
        "### Prompt",
        bt,
        "World, rules, tone, characters, and acting guidelines using {{user}}.",
        bt,
        "",
        "## Scenario 1: Default",
        "### Prologue",
        bt,
        "Opening scene visible to the player.",
        bt,
        "### Opening Scene",
        bt,
        "Hidden AI context for Turn 0.",
        bt,
        "### Play Guide",
        "Brief player tips.",
        "### Suggested Replies",
        "- *Action one.* \"Dialogue one.\"",
        "- *Action two.* \"Dialogue two.\"",
        "",
        "## Keyword Book",
        "### Alice",
        "- Keywords: Alice, cafe, key, secret",
        "- Scope: ALL",
        "- Priority: true",
        bt,
        "Retrievable lore note (<= 800 chars).",
        bt,
        "",
        "## Slash Commands",
        "### /status",
        "- Description: Show current scene status.",
        bt,
        "Pause narration and show a concise status sheet for {{user}}.",
        bt,
        "",
        "## Publish",
        "### Story Description",
        "Detailed store description (<= 2000 chars).",
        "### Genre",
        "Fantasy",
        "### Target Audience",
        "All",
        "### Age Restriction",
        "Not suitable for minors under 18",
        "### Hashtags",
        "Fantasy, Romance, Interactive"
      ].join("\n");
      zip.file("AI_CONVERTER.md", buildAiConverterMarkdown());
      zip.file("story.json", JSON.stringify(tpl, null, 2));
      zip.file("story.md", sampleMd);
      zip.file("images/README.txt", "Place your images here:\n- cover.webp (main 3:4 cover matching profile.coverFile)\n- Name_Scene.webp (portraits / expressions)\n- bg_Place.webp (backgrounds / scenes)\n");
      const blob = await zip.generateAsync({ type: "blob" });
      const fn = "canon_events_ai_template.zip";
      triggerDownload(blob, fn);
      return fn;
    }
    return exportAsZip(tpl, [], { includeKageBundle: true });
  }

  function buildAiConverterMarkdown() {
    const bt = "```";
    return [
      "# Canon Events Story Porter — AI Story Converter Spec (`canon_story_package_v2`)",
      "",
      "## Your Task",
      "Convert the story material **already provided in this conversation** into a single valid `canon_story_package_v2` JSON file for **Canon Events Story Porter** (portable across **OOC.ai**, **EKA**, **KAGESEKAI**, **ISEKAI ZERO**, and **WAKU**).",
      "",
      "**Do NOT act as a creative writer or invent unnecessary lore.** Strictly map, format, and trim only where required to respect platform limits.",
      "",
      "---",
      "",
      "## Strict Output Rules",
      "1. Return **ONLY** a single valid UTF-8 JSON code block (`" + bt + "json ... " + bt + "`).",
      "2. Properly escape all quotes (`\\\"`) and line breaks (`\\n`). Zero trailing commas, zero comments.",
      "3. Use `{{user}}` for the player placeholder everywhere in prompts/lore.",
      "4. Keep `publish.visibility` set to `\"Private\"` (the extension never auto-publishes).",
      "5. Respect every character limit below strictly; tighten wording without losing key facts if a field is over the limit.",
      "",
      "---",
      "",
      "## Field Limits (Exact)",
      "| Field | Limit | Notes |",
      "| --- | --- | --- |",
      "| `profile.storyName` | ≤ 50 chars | Letters, numbers, and spaces only |",
      "| `profile.oneLineIntro` | ≤ 50 chars | Short catchy hook |",
      "| `basicSettings.prompt` | ≤ 12,000 chars | Main world/rules/cast system prompt (`{{user}}`) |",
      "| `intro.scenarios[]` | 1–3 scenarios (EKA max 10) | First start is index `0` |",
      "| `intro.scenarios[].name` | ≤ 25 chars | e.g. `\"Default\"`, `\"Play WITH Alice\"`, `\"Play AS Alice\"` |",
      "| `intro.scenarios[].prologue` | ≤ 2,000 chars | Visible opening message |",
      "| `intro.scenarios[].openingScene` | ≤ 2,000 chars | Hidden AI Turn-0 context |",
      "| `intro.scenarios[].playGuide` | ≤ 1,000 chars | Player tips |",
      "| `intro.scenarios[].suggestions[]` | max 3, ≤ 400 chars each | (WAKU max 200 chars) |",
      "| `characters[]` | optional array | `name` (≤40), `summary` (≤500), `userDescription`, `aiPrompt`, `examples` |",
      "| `keywordBook[]` | max 20 entries | `title` (≤40), `body` (≤800), `keywords` (1–5, ≤20c each) |",
      "| `slashCommands[]` | max 20 entries | `name` (≤20, no leading `/`), `description` (≤60), `promptBody` (≤800) |",
      "| `publish.storyDescription` | ≤ 2,000 chars | Store page description |",
      "| `publish.genre` | enum | `Romance` \\| `Fantasy` \\| `Sci-Fi` \\| `History` \\| `Horror` \\| `Slice of Life` \\| `Oriental Fantasy` \\| `Others` |",
      "| `publish.targetAudience` | enum | `All` \\| `Male-oriented` \\| `Female-oriented` |",
      "| `publish.hashtags[]` | max 10 (EKA max 15) | Plain tags without leading `#` (≤20 chars each) |",
      "| `publish.ageRestriction` | enum | `\"Not suitable for minors under 18\"` \\| `\"Suitable for minors under 18\"` |",
      "",
      "---",
      "",
      "## Exact JSON Schema",
      bt + "json",
      JSON.stringify({
        schema: "canon_story_package_v2",
        sourcePlatform: "manual",
        storyId: "my_story_slug",
        profile: {
          storyName: "My Story Title",
          oneLineIntro: "Short hook under 50 characters.",
          coverFile: "cover.webp"
        },
        basicSettings: {
          promptTemplate: "Custom Prompt",
          prompt: "World, characters, rules, and tone using {{user}}.",
          guideline: "",
          aiReminder: "",
          outputReminder: ""
        },
        intro: {
          scenarios: [
            {
              name: "Default",
              prologue: "Opening message visible to the player.",
              openingScene: "Hidden Turn-0 context for the AI.",
              playGuide: "Brief player guide.",
              suggestions: [
                "*Action one.*\n\"Dialogue one.\"",
                "*Action two.*\n\"Dialogue two.\"",
                "*Action three.*\n\"Dialogue three.\""
              ]
            }
          ]
        },
        characters: [
          {
            name: "Alice Example",
            summary: "Short card summary (<=500c).",
            userDescription: "Public profile shown to players.",
            aiPrompt: "Personality, voice, speech quirks, goals.",
            examples: "Alice: \"Hey there.\""
          }
        ],
        keywordBook: [
          {
            title: "Alice",
            body: "Retrievable lore note (<=800c).",
            keywords: ["Alice", "cafe", "key", "secret", "night"],
            scopeMode: "all",
            scopes: ["ALL"],
            priority: true,
            tier: "special"
          }
        ],
        slashCommands: [
          {
            name: "status",
            description: "Show current scene status.",
            promptBody: "Pause narration and output a concise status sheet for {{user}}."
          }
        ],
        media: [
          {
            filename: "cover.webp",
            kind: "cover",
            group: "cover",
            description: "Main 3:4 cover image"
          }
        ],
        publish: {
          storyDescription: "Detailed store description (<=2000c).",
          genre: "Fantasy",
          targetAudience: "All",
          recommendedMode: "Superb",
          hashtags: ["Fantasy", "Romance", "Interactive"],
          ageRestriction: "Not suitable for minors under 18",
          visibility: "Private"
        }
      }, null, 2),
      bt,
      "",
      "---",
      "",
      "## Optional `.zip` Layout (if bundling images)",
      bt + "text",
      "story.json",
      "images/",
      "  cover.webp            # Main 3:4 cover (matches profile.coverFile)",
      "  Alice_Calm.webp       # Character portrait / expression",
      "  bg_Tavern.webp        # Scene / background image",
      bt,
      "",
      "Now convert the story material in this conversation into the exact `canon_story_package_v2` JSON block above."
    ].join("\n");
  }

  function downloadAiConverterMd() {
    const md = buildAiConverterMarkdown();
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const fn = "canon_events_ai_converter.md";
    triggerDownload(blob, fn);
    return fn;
  }

  CP.schema = {
    SCHEMA_ID,
    makeEmptyPackage,
    normalizePackage,
    parseCanonMarkdown,
    parseKageMarkdownBundle,
    loadFiles,
    buildZipBlob,
    toKageZipFile,
    exportAsJson,
    exportAsZip,
    downloadUniversalTemplate,
    buildAiConverterMarkdown,
    downloadAiConverterMd
  };
})();
