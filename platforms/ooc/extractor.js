// Canon Events Story Porter — OOC.ai Bidirectional Extractor (v1.4.0)
// Fixed: full 50+ lazy/virtualized Media gallery scrolling + batched download,
// reliable multi-scenario Intro pill detection & switching, Cover preview extraction,
// and inline hosted Markdown image extraction.
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  const D = window.CanonOocDom || window.SweetoothStoryLoader;
  const CD = CP.dom;
  if (!D || !CD) return;

  const { sleep, norm, slugify, fetchImageAsBlob, guessExtFromMime, readChipsNearLabel } = CD;
  const MAX_HARVEST_IMAGES = 250;
  const HARVEST_BATCH_SIZE = 6;

  function readInputVal(opts) {
    const el = D.findField(opts);
    return el ? String(el.value || "").trim() : "";
  }

  function readDropdownVal(heading) {
    const h = D.getHeading([heading]);
    if (!h) return "";
    let cur = h;
    for (let d = 0; d < 4 && cur && cur !== document.body; d++) {
      cur = cur.parentElement;
      if (!cur) break;
      const trig = [...cur.querySelectorAll('button[role="combobox"],[role="combobox"],button,[role="button"]')].find((el) => {
        if (!D.isVisible(el)) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 120 && r.height >= 26 && r.height <= 90 && r.top >= h.getBoundingClientRect().top - 4;
      });
      if (trig) {
        const txt = norm(trig.innerText || trig.textContent || "");
        if (txt && !/^select\b|^set the expected/i.test(txt)) return txt;
      }
    }
    return "";
  }

  function readSelectedRadio(labels) {
    for (const lbl of labels) {
      const low = lbl.toLowerCase();
      for (const el of document.querySelectorAll('input[type="radio"]:checked, [role="radio"][aria-checked="true"], [role="radio"][data-state="checked"]')) {
        const box = el.closest("label") || el.parentElement;
        const txt = norm(box?.innerText || box?.textContent || "").toLowerCase();
        if (txt.includes(low)) return lbl;
      }
    }
    return "";
  }

  function extractCssBgUrl(el) {
    if (!el) return null;
    const bg = getComputedStyle(el).backgroundImage || "";
    const m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
    return m && m[1] && !/none/i.test(m[1]) ? m[1] : null;
  }

  async function harvestImageUrl(url, kind, group, desc, pkg, mediaBlobs, seenUrls) {
    const clean = String(url || "").trim();
    if (!clean || seenUrls.has(clean) || mediaBlobs.length >= MAX_HARVEST_IMAGES) return false;
    seenUrls.add(clean);

    const blob = await fetchImageAsBlob(clean);
    if (!blob || blob.size < 256) return false;
    const ext = guessExtFromMime(blob.type, clean);
    const idx = mediaBlobs.length + 1;
    const safeDesc = slugify(desc || `${kind}_${idx}`).slice(0, 32);
    const fn = kind === "cover"
      ? `${slugify(pkg.profile.storyName || "ooc_story")}_cover.${ext}`
      : `${safeDesc}_${idx}.${ext}`;

    if (kind === "cover" && !pkg.profile.coverFile) pkg.profile.coverFile = fn;
    const id = `${pkg.storyId || "story"}/${kind}/${fn}`;
    const mime = blob.type || `image/${ext}`;
    mediaBlobs.push({ id, storyKey: pkg.storyId || "story", filename: fn, kind, group: group || kind, description: desc || kind, mime, url: clean, blob });
    pkg.media.push({ id, filename: fn, kind, group: group || kind, description: desc || kind, mime, url: clean });
    return true;
  }

  async function extractProfile(pkg, mediaBlobs, seenUrls, includeImages) {
    const name = readInputVal({ placeholders: ["Enter the story name", "story name"], headings: ["Story Name"], tag: "input" });
    const intro = readInputVal({ placeholders: ["short description", "write a short"], headings: ["One-line introduction"], tag: "textarea,input" });
    if (name) pkg.profile.storyName = name;
    if (intro) pkg.profile.oneLineIntro = intro;
    pkg.storyId = slugify(pkg.profile.storyName || pkg.storyId || "ooc_story");

    if (!includeImages) return;

    // 1) Look near "Title Image" (up to 5 ancestors, supporting <img> or CSS background-image)
    const candidates = [];
    const hTitle = D.getHeading(["Title Image"]);
    if (hTitle) {
      let sec = hTitle.parentElement;
      for (let d = 0; d < 5 && sec && sec !== document.body; d++, sec = sec.parentElement) {
        if ((sec.innerText || "").length > 1500) break;
        const imgs = [...sec.querySelectorAll("img")].filter((im) => D.isVisible(im) && im.src && im.getBoundingClientRect().width >= 50);
        if (imgs.length) { candidates.push(...imgs.map((i) => i.src)); break; }
        const bgDiv = [...sec.querySelectorAll("div")].find((el) => D.isVisible(el) && el.getBoundingClientRect().width >= 60 && !!extractCssBgUrl(el));
        if (bgDiv) { candidates.push(extractCssBgUrl(bgDiv)); break; }
      }
    }

    // 2) Fallback: leftmost first card under the right-side "Preview" column
    if (!candidates.length) {
      const hPrev = D.getHeading(["Preview"]);
      if (hPrev) {
        const pr = hPrev.getBoundingClientRect();
        const prevImgs = [...document.querySelectorAll("img")].filter((im) => {
          if (!D.isVisible(im) || !im.src) return false;
          const r = im.getBoundingClientRect();
          if (r.top < pr.bottom - 10 || r.left < pr.left - 80) return false;
          return r.width >= 70 && r.height >= 90;
        }).sort((a, b) => {
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          return (Math.abs(ar.top - br.top) < 40 ? ar.left - br.left : ar.top - br.top);
        });
        if (prevImgs.length) candidates.push(prevImgs[0].src);
      }
    }

    for (const url of candidates) {
      if (await harvestImageUrl(url, "cover", "cover", "Title Image", pkg, mediaBlobs, seenUrls)) break;
    }
  }

  async function extractBasic(pkg) {
    const tmpl = readDropdownVal("Prompt Template");
    if (tmpl) pkg.basicSettings.promptTemplate = tmpl;
    const promptEl =
      D.findField({ headings: ["Story Details", "Prompt"], placeholders: ["What's the world like", "prompt"], tag: "textarea" }) ||
      D.getInputs(document, "textarea").sort((a, b) => (b.maxLength || 0) - (a.maxLength || 0))[0];
    if (promptEl && promptEl.value) pkg.basicSettings.prompt = String(promptEl.value);
  }

  async function expandAdvancedIfNeeded() {
    const advBtn = D.findClickable(["Advanced Settings"], { preferTags: ["button", '[role="button"]'] });
    if (advBtn) {
      const hasGuide = !!D.getHeading(["Play Guide", "Response Suggestions"]);
      if (!hasGuide) {
        D.fireClick(advBtn);
        await sleep(320);
      }
    }
  }

  function findScenarioTabs() {
    const proHeading = D.getHeading(["Prologue"]) || D.getHeading(["Starting Scenario Name"]);
    const proTop = proHeading ? proHeading.getBoundingClientRect().top : 999;
    const ignoreRx = /^\+?\s*add(\s+scenario)?$|^next$|^prev$|^back$|^save$|^profile$|^basic settings$|^intro$|^keyword book$|^slash command$|^publish$|^endings$|^media$|^stat$|^preview$|^cancel$|^delete$|^advanced settings$/i;

    const cleanTabLabel = (el) =>
      norm(el?.innerText || el?.textContent || "")
        .replace(/[×✕x]\s*$/i, "")
        .trim();

    const dedupeSorted = (elements) => {
      const sorted = [...elements].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      const out = [];
      for (const el of sorted) {
        const r = el.getBoundingClientRect();
        const label = cleanTabLabel(el).toLowerCase();
        if (!label) continue;
        // Skip duplicate wrapper/inner pairs on the same horizontal slot
        const dup = out.find((prev) => {
          const pr = prev.getBoundingClientRect();
          const pl = cleanTabLabel(prev).toLowerCase();
          return Math.abs(pr.left - r.left) < 12 || (pl === label && Math.abs(pr.top - r.top) < 20);
        });
        if (dup) {
          // Prefer the actual clickable button/tab or outermost pill container
          const isBetter =
            (el.matches('button,[role="tab"],[role="button"]') && !dup.matches('button,[role="tab"],[role="button"]')) ||
            (dup.contains(el) && el.matches('button,[role="tab"],[role="button"]'));
          if (isBetter) {
            const idx = out.indexOf(dup);
            out[idx] = el;
          }
          continue;
        }
        out.push(el);
      }
      return out;
    };

    // Strategy 1: locate the "+ Add" button above Prologue and grab all pills in its horizontal row
    const addCandidates = [...document.querySelectorAll('button,[role="button"],a,div,span')].filter((el) => {
      if (!D.isVisible(el) || el.closest(`#${D.PILL_ID}`)) return false;
      const r = el.getBoundingClientRect();
      if (r.top < 45 || r.top > proTop + 40) return false;
      const t = norm(el.innerText || el.textContent || "");
      return t.length <= 16 && /^\+?\s*add(\s+scenario)?$/i.test(t);
    });
    // Keep the innermost matching element, preferring button/[role="button"]
    const addBtn = addCandidates
      .filter((el) => !addCandidates.some((other) => other !== el && el.contains(other) && other.matches('button,[role="button"]')))
      .sort((a, b) => {
        const ab = a.matches('button,[role="button"]') ? 0 : 1;
        const bb = b.matches('button,[role="button"]') ? 0 : 1;
        if (ab !== bb) return ab - bb;
        return a.getBoundingClientRect().width - b.getBoundingClientRect().width;
      })[0];

    if (addBtn) {
      const addRect = addBtn.getBoundingClientRect();
      let rowContainer = addBtn.parentElement;
      for (let depth = 0; depth < 3 && rowContainer && rowContainer !== document.body; depth++) {
        const hr = rowContainer.getBoundingClientRect();
        if (hr.height > 150) break;
        const rowItems = [...rowContainer.querySelectorAll('button,[role="tab"],[role="button"],li,a,div,span')].filter((el) => {
          if (el === addBtn || el.contains(addBtn) || addBtn.contains(el)) return false;
          if (!D.isVisible(el) || el.closest(`#${D.PILL_ID}`)) return false;
          const r = el.getBoundingClientRect();
          if (Math.abs(r.top - addRect.top) > 36) return false;
          if (r.height < 22 || r.height > 64 || r.width < 24 || r.width > 320) return false;
          const t = cleanTabLabel(el);
          if (!t || t.length > 36 || ignoreRx.test(t)) return false;
          if ((el.innerText || "").includes("\n")) return false;
          // Exclude parent containers that wrap multiple distinct pills
          const hasTighterSameText = [...el.querySelectorAll('button,[role="tab"],[role="button"]')].some(
            (ch) => ch !== el && cleanTabLabel(ch).toLowerCase() === t.toLowerCase()
          );
          if (hasTighterSameText) return false;
          return true;
        });
        const deduped = dedupeSorted(rowItems);
        if (deduped.length >= 2) return deduped;
        rowContainer = rowContainer.parentElement;
      }
    }

    // Strategy 2: fallback scan for [role="tablist"] [role="tab"] or visible pills above Prologue (outside top wizard stepper)
    const stepperEl = [...document.querySelectorAll("nav,header,div,ol,ul")]
      .filter((el) => D.isVisible(el) && !el.closest(`#${D.PILL_ID}`) && (el.innerText || "").length <= 350 && ["Profile", "Basic Settings", "Intro"].every((k) => el.innerText.includes(k)))
      .sort((a, b) => a.innerText.length - b.innerText.length)[0];

    const tablistTabs = [...document.querySelectorAll('[role="tablist"] [role="tab"]')].filter((el) => {
      if (!D.isVisible(el) || el.closest(`#${D.PILL_ID}`) || (stepperEl && stepperEl.contains(el))) return false;
      const r = el.getBoundingClientRect();
      if (r.top < 65 || r.top > proTop + 40) return false;
      const t = cleanTabLabel(el);
      return t && t.length <= 36 && !ignoreRx.test(t);
    });
    if (tablistTabs.length >= 2) return dedupeSorted(tablistTabs);

    const rawTabs = [...document.querySelectorAll('button,[role="tab"],[role="button"]')].filter((el) => {
      if (!D.isVisible(el) || el.closest(`#${D.PILL_ID}`) || (stepperEl && stepperEl.contains(el))) return false;
      const r = el.getBoundingClientRect();
      if (r.top < 65 || r.top > proTop) return false;
      const t = cleanTabLabel(el);
      return t && t.length <= 32 && !ignoreRx.test(t);
    });
    return dedupeSorted(rawTabs);
  }

  async function readSingleScenario(index) {
    const nameEl =
      D.findField({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" }) ||
      D.getInputs(document, "input").find((el) => el.maxLength === 25);
    const proEl = D.findField({ placeholders: ["Use Auto-generate", "prologue"], headings: ["Prologue"], tag: "textarea" });
    const opEl = D.findField({ placeholders: ["character backgrounds", "worldview", "opening scene"], headings: ["Opening Scene"], tag: "textarea" });

    await expandAdvancedIfNeeded();
    const guideEl = D.findField({ placeholders: ["guide for the user", "play guide"], headings: ["Play Guide"], tag: "textarea" });

    const suggestions = [];
    const sh = D.getHeading(["Response Suggestions"]);
    if (sh) {
      let sec = sh.parentElement;
      for (let d = 0; d < 4 && sec && sec !== document.body; d++, sec = sec.parentElement) {
        if (/(Prologue|Opening Scene|Story Description|Hashtags)/i.test(sec.innerText || "")) break;
        const boxes = D.getInputs(sec, "textarea,input").filter((el) => {
          if (!(sh.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
          return !/auto-generate|user roles|guide for the user/i.test(el.getAttribute("placeholder") || "");
        });
        if (boxes.length) {
          boxes.forEach((b) => {
            const v = String(b.value || "").trim();
            if (v) suggestions.push(v);
          });
          break;
        }
      }
    }

    return {
      name: (nameEl?.value || "").trim() || (index === 0 ? "Default" : `Scenario ${index + 1}`),
      prologue: String(proEl?.value || ""),
      openingScene: String(opEl?.value || ""),
      playGuide: String(guideEl?.value || ""),
      suggestions
    };
  }

  async function extractIntro(pkg, onProgress = () => {}) {
    const scenarioTabs = findScenarioTabs();
    const rawScenarios = [];

    if (scenarioTabs.length > 1) {
      let prevSig = "";
      for (let i = 0; i < scenarioTabs.length; i++) {
        const tab = scenarioTabs[i];
        const tabLabel = norm(tab.innerText || tab.textContent || "").replace(/[×✕x]\s*$/i, "").trim();
        try { tab.scrollIntoView({ behavior: "auto", block: "nearest", inline: "center" }); } catch (_) {}
        try { tab.click(); } catch (_) {}
        const changed = await D.waitFor(() => {
          const curName = readInputVal({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" });
          const curPro = readInputVal({ placeholders: ["Use Auto-generate", "prologue"], headings: ["Prologue"], tag: "textarea" });
          const curSig = `${curName}::${curPro.slice(0, 80)}`;
          if (i === 0) {
            return !tabLabel || curName.toLowerCase() === tabLabel.toLowerCase();
          }
          return (curSig !== prevSig) || (tabLabel && curName.toLowerCase() === tabLabel.toLowerCase());
        }, i === 0 ? 500 : 1100, 90);
        if (!changed || (i === 0 && tabLabel && readInputVal({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" }).toLowerCase() !== tabLabel.toLowerCase())) {
          D.fireClick(tab);
          await sleep(i === 0 ? 320 : 420);
        } else {
          await sleep(200);
        }
        const sc = await readSingleScenario(i);
        if (tabLabel && (!sc.name || sc.name.toLowerCase() === "default") && tabLabel.toLowerCase() !== "default") {
          sc.name = tabLabel;
        }
        prevSig = `${sc.name}::${sc.prologue.slice(0, 80)}`;
        onProgress({ step: "intro", message: `📤 Intro scenario ${i + 1}/${scenarioTabs.length}: "${sc.name}"` });
        rawScenarios.push(sc);
      }
    } else {
      rawScenarios.push(await readSingleScenario(0));
    }

    // Deduplicate identical scenarios so a stray tab button can never duplicate Intro
    const seen = new Set();
    const unique = [];
    for (const sc of rawScenarios) {
      const sig = `${sc.name.trim().toLowerCase()}::${sc.prologue.slice(0, 120)}::${sc.openingScene.slice(0, 120)}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      unique.push(sc);
    }
    pkg.intro.scenarios = unique;
  }

  function isValidMediaUrl(url) {
    const clean = String(url || "").trim();
    if (!clean) return false;
    if (/^data:image\/svg/i.test(clean)) return false;
    if (/^data:/i.test(clean) && clean.length < 256) return false;
    return /^(https?:|blob:|data:image\/)/i.test(clean);
  }

  function collectVisibleMediaUrls(collectedMap) {
    let added = 0;
    const imgs = [...document.querySelectorAll("img")];
    for (const im of imgs) {
      if (im.closest(`#${D.PILL_ID}`)) continue;
      if (/avatar|icon|logo|emoji|badge/i.test(`${im.alt || ""} ${im.className || ""}`)) continue;
      const url = im.currentSrc || im.src || im.dataset?.src || im.getAttribute("data-src") || "";
      if (!isValidMediaUrl(url)) continue;
      const r = im.getBoundingClientRect();
      if (im.naturalWidth > 0 && im.naturalWidth < 48) continue;
      if (r.width > 0 && r.width < 48 && r.height > 0 && r.height < 48) continue;
      if (collectedMap.has(url)) continue;
      const cap =
        norm(im.alt || im.closest("figure,[data-caption]")?.innerText || "").split(/\n+/)[0].slice(0, 40) ||
        `media_${collectedMap.size + 1}`;
      collectedMap.set(url, cap);
      added++;
    }

    // Also inspect CSS background-image gallery tiles
    const bgTiles = [...document.querySelectorAll("div,figure,a")];
    for (const el of bgTiles) {
      if (el.closest(`#${D.PILL_ID}`)) continue;
      if (!D.isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 64 || r.height < 64 || r.width > 900 || r.height > 900) continue;
      const url = extractCssBgUrl(el);
      if (!isValidMediaUrl(url) || collectedMap.has(url)) continue;
      const cap = norm(el.getAttribute("aria-label") || el.innerText || "").split(/\n+/)[0].slice(0, 40) || `media_${collectedMap.size + 1}`;
      collectedMap.set(url, cap);
      added++;
    }
    return added;
  }

  function findMediaScrollContainers() {
    const containers = [];
    const seen = new Set();
    const docScroller = document.scrollingElement || document.documentElement;
    if (docScroller) {
      containers.push(docScroller);
      seen.add(docScroller);
    }

    for (const el of document.querySelectorAll("main,section,div")) {
      if (seen.has(el) || el.closest(`#${D.PILL_ID}`)) continue;
      if (el.scrollHeight <= el.clientHeight + 80) continue;
      const st = getComputedStyle(el);
      if (!/(auto|scroll|overlay)/i.test(st.overflowY || "")) continue;
      const imgCount = el.querySelectorAll("img").length;
      const r = el.getBoundingClientRect();
      if (imgCount >= 2 || (r.width >= 300 && r.height >= 200)) {
        containers.push(el);
        seen.add(el);
      }
    }
    // Sort containers with the most images first
    return containers.sort((a, b) => b.querySelectorAll("img").length - a.querySelectorAll("img").length);
  }

  function findMediaLoadMoreButton() {
    // Strictly match "Load more" / "Show more" / "More" — NEVER the wizard's bottom "Next" button!
    return [...document.querySelectorAll('button,[role="button"]')].find((el) => {
      if (!D.isVisible(el) || el.disabled || el.closest(`#${D.PILL_ID}`)) return false;
      const txt = norm(el.innerText || el.textContent || "");
      return /^(load\s+more|show\s+more|view\s+more|more\s+images|see\s+more)$/i.test(txt);
    }) || null;
  }

  async function scrollContainerAndCollect(sc, collectedMap) {
    const isDoc = sc === document.scrollingElement || sc === document.documentElement || sc === document.body;
    const getTop = () => (isDoc ? window.scrollY || sc.scrollTop || 0 : sc.scrollTop || 0);
    const setTop = (y) => {
      if (isDoc) window.scrollTo(0, y);
      else sc.scrollTop = y;
    };
    const getViewH = () => (isDoc ? window.innerHeight || 720 : sc.clientHeight || 500);
    const getMaxScroll = () => Math.max(0, (sc.scrollHeight || 0) - getViewH());

    const origTop = getTop();
    setTop(0);
    await sleep(160);
    collectVisibleMediaUrls(collectedMap);

    let lastMax = getMaxScroll();
    let curY = 0;
    let steps = 0;
    while (steps < 45) {
      const stepPx = Math.max(260, Math.round(getViewH() * 0.72));
      curY = Math.min(lastMax, curY + stepPx);
      setTop(curY);
      await sleep(260);
      collectVisibleMediaUrls(collectedMap);
      steps++;
      const newMax = getMaxScroll();
      if (curY >= newMax && newMax === lastMax) break;
      lastMax = newMax;
    }

    setTop(origTop);
  }

  async function extractMediaStep(pkg, mediaBlobs, seenUrls, onProgress = () => {}) {
    const collectedMap = new Map();
    collectVisibleMediaUrls(collectedMap);

    const scrollers = findMediaScrollContainers();
    onProgress({ step: "media", message: `🔍 Scanning Media gallery (${collectedMap.size} visible so far)...` });

    // Up to 10 Load More expansions + full virtualized scroll passes
    for (let round = 0; round < 10; round++) {
      for (const sc of scrollers) {
        await scrollContainerAndCollect(sc, collectedMap);
      }
      const loadMore = findMediaLoadMoreButton();
      if (!loadMore) break;
      const beforeCount = collectedMap.size;
      try { loadMore.click(); } catch (_) { D.fireClick(loadMore); }
      await sleep(600);
      collectVisibleMediaUrls(collectedMap);
      if (collectedMap.size === beforeCount) {
        // One more scroll attempt after click in case items rendered below
        for (const sc of scrollers) await scrollContainerAndCollect(sc, collectedMap);
        if (collectedMap.size === beforeCount) break;
      }
    }

    const entries = [...collectedMap.entries()].slice(0, MAX_HARVEST_IMAGES);
    onProgress({ step: "media", message: `🖼️ Downloading ${entries.length} Media image(s) in parallel...` });

    let done = 0;
    for (let i = 0; i < entries.length && mediaBlobs.length < MAX_HARVEST_IMAGES; i += HARVEST_BATCH_SIZE) {
      const chunk = entries.slice(i, i + HARVEST_BATCH_SIZE);
      await Promise.all(
        chunk.map(([url, cap]) =>
          harvestImageUrl(url, "illustration", "media", cap, pkg, mediaBlobs, seenUrls)
        )
      );
      done += chunk.length;
      const pct = Math.min(90, 40 + Math.round((done / Math.max(1, entries.length)) * 45));
      onProgress({ step: "media", pct, message: `🖼️ Media images: ${done}/${entries.length} (${mediaBlobs.length} saved)` });
    }
  }

  async function harvestMarkdownImages(pkg, mediaBlobs, seenUrls) {
    const texts = [
      pkg.basicSettings?.prompt || "",
      pkg.publish?.storyDescription || "",
      ...(pkg.intro?.scenarios || []).flatMap((sc) => [sc.prologue || "", sc.openingScene || "", sc.playGuide || ""]),
      ...(pkg.keywordBook || []).map((k) => k.body || "")
    ].join("\n");

    const rx = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/gi;
    const found = [];
    let m;
    while ((m = rx.exec(texts)) !== null && found.length < MAX_HARVEST_IMAGES) {
      found.push([m[2], norm(m[1] || "inline")]);
    }
    for (let i = 0; i < found.length && mediaBlobs.length < MAX_HARVEST_IMAGES; i += HARVEST_BATCH_SIZE) {
      const chunk = found.slice(i, i + HARVEST_BATCH_SIZE);
      await Promise.all(
        chunk.map(([url, alt]) => harvestImageUrl(url, "illustration", "inline", alt, pkg, mediaBlobs, seenUrls))
      );
    }
  }

  async function extractKeywordBook(pkg) {
    const bodyAreas = () => D.getInputs(document, "textarea").filter((el) => !/auto-generate/i.test(el.getAttribute("placeholder") || ""));
    const areas = bodyAreas();
    const kbs = [];

    for (let i = 0; i < areas.length; i++) {
      const bodyEl = areas[i];
      const card = D.enclosingCard(bodyEl, "Retrievable Body", "Application Scope") || D.enclosingCard(bodyEl, "Retrievable Info");
      const titleCand = card !== document
        ? norm((card.innerText || "").split(/\n+/)[0] || "").slice(0, 40)
        : `KB #${i + 1}`;
      const cleanTitle = titleCand && !/retrievable|keyword|application scope/i.test(titleCand) ? titleCand : `KB #${i + 1}`;

      const kws = readChipsNearLabel(["Keywords", "Keyword"], card);
      const scopes = readChipsNearLabel(["Application Scope"], card);
      const isAll = !scopes.length || scopes.length >= Math.max(2, pkg.intro.scenarios.length || 2);

      kbs.push({
        title: cleanTitle,
        body: String(bodyEl.value || ""),
        keywords: kws.slice(0, 5),
        scopeMode: isAll ? "all" : "scenario",
        scopes: isAll ? ["ALL"] : scopes,
        priority: true,
        tier: i === 0 ? "special" : "city"
      });
    }
    pkg.keywordBook = kbs;
  }

  async function extractSlashCommands(pkg) {
    const nameInputs = D.getInputs(document, "input").filter((el) => /recap|\/e\.g\./i.test(el.getAttribute("placeholder") || ""));
    const cmds = [];
    for (let i = 0; i < nameInputs.length; i++) {
      const nmEl = nameInputs[i];
      const card = D.enclosingCard(nmEl, "Prompt Body") || D.enclosingCard(nmEl, "Prompt");
      const descEl = D.findField({ placeholders: ["describe", "description"], headings: ["Description"], tag: "input,textarea", scope: card });
      const bodyEl = D.findField({ placeholders: ["prompt injected automatically", "enter prompt", "prompt"], headings: ["Prompt Body", "Prompt"], tag: "textarea", scope: card });
      const name = String(nmEl.value || "").trim().replace(/^\/+/, "");
      if (name || bodyEl?.value) {
        cmds.push({
          name,
          description: String(descEl?.value || ""),
          promptBody: String(bodyEl?.value || "")
        });
      }
    }
    pkg.slashCommands = cmds;
  }

  async function extractPublish(pkg) {
    const desc = readInputVal({ placeholders: ["detailed description", "description of your story"], headings: ["Story Description"], tag: "textarea" });
    if (desc) pkg.publish.storyDescription = desc;
    const genre = readDropdownVal("Genre");
    if (genre) pkg.publish.genre = genre;
    const aud = readDropdownVal("Target Audience");
    if (aud) pkg.publish.targetAudience = aud;
    const mode = readDropdownVal("Recommended Mode");
    if (mode) pkg.publish.recommendedMode = mode;

    const tags = readChipsNearLabel(["Hashtags", "Tags"]);
    if (tags.length) pkg.publish.hashtags = tags;

    const age = readSelectedRadio(["Not suitable for minors under 18", "Suitable for minors under 18"]);
    if (age) pkg.publish.ageRestriction = age;
    const vis = readSelectedRadio(["Private", "Public", "Unlisted"]);
    if (vis) pkg.publish.visibility = vis;
  }

  async function extractStep(stepKey, pkg, mediaBlobs, seenUrls, opts = {}, onProgress = () => {}) {
    const includeImages = opts.includeImages !== false;
    if (stepKey === "profile") await extractProfile(pkg, mediaBlobs, seenUrls, includeImages);
    else if (stepKey === "basic") await extractBasic(pkg);
    else if (stepKey === "intro") await extractIntro(pkg, onProgress);
    else if (stepKey === "media" && includeImages) await extractMediaStep(pkg, mediaBlobs, seenUrls, onProgress);
    else if (stepKey === "kbs") await extractKeywordBook(pkg);
    else if (stepKey === "slash") await extractSlashCommands(pkg);
    else if (stepKey === "publish") await extractPublish(pkg);
  }

  async function extractCurrentStep(opts = {}) {
    const step = D.detectActiveStep();
    const pkg = CP.schema.makeEmptyPackage({ sourcePlatform: "ooc", sourceUrl: location.href, sourceStudio: "OOC.ai Extractor" });
    const mediaBlobs = [];
    const seenUrls = new Set();
    await extractStep(step, pkg, mediaBlobs, seenUrls, opts);
    if (opts.includeImages !== false) await harvestMarkdownImages(pkg, mediaBlobs, seenUrls);
    pkg.storyId = slugify(pkg.profile.storyName || "ooc_story");
    return { ok: true, step, pkg, mediaBlobs };
  }

  async function extractAllSteps(opts = {}, onProgress = () => {}) {
    const pkg = CP.schema.makeEmptyPackage({ sourcePlatform: "ooc", sourceUrl: location.href, sourceStudio: "OOC.ai Extractor" });
    const mediaBlobs = [];
    const seenUrls = new Set();
    const includeImages = opts.includeImages !== false;
    const order = includeImages
      ? ["profile", "basic", "intro", "media", "kbs", "slash", "publish"]
      : ["profile", "basic", "intro", "kbs", "slash", "publish"];
    const warnings = [];

    for (let i = 0; i < order.length; i++) {
      const step = order[i];
      const pct = Math.round((i / (order.length + 1)) * 100);
      onProgress({ step, pct, message: `📤 Extracting ${D.STEP_LABELS[step] || step}...` });
      const nav = await D.navigateToStep(step);
      if (!nav.ok) {
        if (step !== "media") warnings.push(`${D.STEP_LABELS[step] || step}: ${nav.reason || "navigation failed"}`);
        continue;
      }
      await sleep(280);
      await extractStep(step, pkg, mediaBlobs, seenUrls, opts, onProgress);
    }

    if (includeImages) {
      onProgress({ step: "images", pct: 92, message: "🖼️ Harvesting hosted inline images..." });
      await harvestMarkdownImages(pkg, mediaBlobs, seenUrls);
    }

    pkg.storyId = slugify(pkg.profile.storyName || "ooc_story");
    onProgress({ step: "done", pct: 100, message: `✅ OOC extraction complete (${pkg.intro.scenarios.length} scen, ${pkg.keywordBook.length} KB, ${pkg.slashCommands.length} slash, ${mediaBlobs.length} img)` });
    return { ok: true, pkg, mediaBlobs, warnings };
  }

  window.CanonOocExtractor = { extractCurrentStep, extractAllSteps };
})();
