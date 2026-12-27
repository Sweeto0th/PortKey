// Canon Events Story Porter — Dedicated EKA (eka.chat) Wizard Importer (v1.4.2)
// Matches EKA's exact UI:
// - Image settings: Card 3:4 / Profile 1:1 cover step before Story Name
// - Basic Settings: direct "Story Details" textarea (0/12 000, NO Custom Prompt switch)
// - Keyword Book: "Retrievable Info" (0/800) + "Keywords" ("Add a keyword", 0/5, + btn, NO Application Scope)
// - Slash Command: reuses "Slash Command 1" directly, "e.g. recap" / "Description" / "Prompt Body"
// - Publish: "Genre" dropdown, clickable pill buttons for "Rating" (SFW/NSFW), "Visibility", "Target Audience",
//   "Tags" (up to 15, max 20 chars each, "Type and press Enter" + btn), and 18+ / rights confirmation checkbox
(() => {
  "use strict";
  const D = window.CanonOocDom || window.SweetoothStoryLoader;
  const CP = (window.CanonPorter = window.CanonPorter || {});
  if (!D) return;

  const {
    norm, clip, cleanName, emit, checkCancel, sleep, waitFor, isVisible,
    fireClick, setNativeValue, addChipItems, getInputs, getHeading,
    findField, findClickable, selectDropdown, enclosingCard
  } = D;

  function findLargestTextarea(scope = document) {
    const list = getInputs(scope, "textarea").filter((el) => !/auto-generate/i.test(el.getAttribute("placeholder") || ""));
    if (!list.length) return null;
    return list.sort((a, b) => (b.maxLength || 0) - (a.maxLength || 0) || b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0];
  }

  async function clickPillUnderHeading(headingLabels, optionLabel) {
    const h = getHeading(headingLabels);
    if (!h) return false;
    const targetLow = String(optionLabel || "").trim().toLowerCase();
    const hTop = h.getBoundingClientRect().top;

    let cur = h;
    for (let d = 0; d < 4 && cur && cur !== document.body; d++) {
      cur = cur.parentElement;
      if (!cur) break;
      if ((cur.innerText || "").length > 700) break;

      const btns = [...cur.querySelectorAll('button,[role="button"],[role="radio"],label')].filter((b) => {
        if (!isVisible(b) || b.closest(`#${D.PILL_ID}`)) return false;
        const r = b.getBoundingClientRect();
        if (r.top < hTop - 4) return false;
        const txt = norm(b.innerText || b.textContent || "").toLowerCase();
        return txt === targetLow;
      });
      if (btns.length) {
        const hit = btns[0];
        try { hit.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
        await sleep(80);
        try { hit.click(); } catch (_) {}
        await sleep(120);
        // Verify if React expects full pointer sequence
        const activeStyle = hit.getAttribute("aria-pressed") === "true" || hit.getAttribute("aria-checked") === "true" || hit.getAttribute("data-state") === "active";
        if (!activeStyle) fireClick(hit);
        await sleep(120);
        return true;
      }
    }
    return false;
  }

  function findStoryNameField() {
    return findField({
      placeholders: ["Enter the story name", "story name", "character name", "name"],
      headings: ["Story Name", "Name"],
      tag: "input"
    });
  }

  function hasUploadedTitleThumb() {
    const hTitle = getHeading(["Title Image"]);
    if (!hTitle) return false;
    let sec = hTitle.parentElement;
    for (let d = 0; d < 4 && sec && sec !== document.body; d++, sec = sec.parentElement) {
      if ((sec.innerText || "").length > 600) break;
      const thumb = [...sec.querySelectorAll("img")].find((im) => {
        if (!isVisible(im) || im.closest(`#${D.PILL_ID}`)) return false;
        const r = im.getBoundingClientRect();
        return r.width >= 60 && r.height >= 60;
      });
      if (thumb) return true;
    }
    return false;
  }

  function findImageSettingsContainer() {
    // 1) Explicit dialog/modal overlay (Story Name may remain mounted in the DOM behind the backdrop!)
    const modals = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], div[class*="modal"], div[class*="dialog"]')].filter((el) => {
      if (!isVisible(el) || el.closest(`#${D.PILL_ID}`)) return false;
      const t = el.innerText || "";
      return t.includes("Image settings") || (t.includes("Card 3:4") && t.includes("Profile 1:1"));
    });
    if (modals.length) {
      return modals.sort((a, b) => (a.innerText || "").length - (b.innerText || "").length)[0];
    }

    // 2) Heading-based fallback (works for both modal overlays and standalone full-screen views)
    const h = getHeading(["Image settings"]) || (getHeading(["Card 3:4"]) && getHeading(["Profile 1:1"]) ? getHeading(["Card 3:4"]) : null);
    if (!h) return null;

    let cur = h;
    for (let d = 0; d < 5 && cur && cur !== document.body; d++) {
      cur = cur.parentElement;
      if (!cur || cur === document.body) break;
      const hasConfirmBtn = !!(
        findClickable(["Next"], { scope: cur, exactOnly: true, preferTags: ["button", '[role="button"]'] }) ||
        findClickable(["Confirm", "Apply", "Done", "Save", "Continue"], { scope: cur, exactOnly: true, preferTags: ["button", '[role="button"]'] })
      );
      if (hasConfirmBtn) return cur;
    }
    return document;
  }

  function isImageSettingsScreen() {
    return !!findImageSettingsContainer();
  }

  async function confirmImageSettingsIfOpen(warnings) {
    const scope = findImageSettingsContainer();
    if (!scope) return { confirmed: false, blocked: false };

    const hasCoverImg = await waitFor(
      () => {
        const list = [...scope.querySelectorAll("img")].length ? [...scope.querySelectorAll("img")] : [...document.querySelectorAll("img")];
        return list.some(
          (im) => isVisible(im) && !im.closest(`#${D.PILL_ID}`) && im.getBoundingClientRect().width >= 100
        );
      },
      2000,
      100
    );

    if (!hasCoverImg) {
      return { confirmed: false, blocked: true };
    }

    const findBtn = (targetScope) =>
      findClickable(["Next"], { scope: targetScope, exactOnly: true, preferTags: ["button", '[role="button"]'] }) ||
      findClickable(["Confirm", "Apply", "Done", "Save", "Continue"], { scope: targetScope, exactOnly: true, preferTags: ["button", '[role="button"]'] });

    const btn = findBtn(scope) || (scope === document ? findBtn(document) : null);

    if (!btn) {
      warnings.push("Confirmation button (Next/Confirm) not found on 'Image settings'.");
      return { confirmed: false, blocked: false };
    }

    emit({ step: "profile", message: "✓ Image settings confirmed → waiting for modal to close..." });
    try { btn.scrollIntoView({ behavior: "auto", block: "center" }); btn.click(); } catch (_) {}
    let closed = await waitFor(() => !isImageSettingsScreen(), 4000, 120);
    if (!closed) {
      fireClick(btn);
      closed = await waitFor(() => !isImageSettingsScreen(), 3500, 120);
    }
    await sleep(300);
    return { confirmed: true, blocked: false, closed: !!closed };
  }

  async function fillProfile(pkg, opts = {}) {
    const p = pkg?.profile || {};
    const warnings = [];
    let filled = 0;

    // Stage A: already on EKA's "Image settings" (Card 3:4 / Profile 1:1) screen
    if (isImageSettingsScreen()) {
      const alreadyHasPreview = [...document.querySelectorAll("img")].some(
        (im) => isVisible(im) && !im.closest(`#${D.PILL_ID}`) && im.getBoundingClientRect().width >= 100
      );
      if (!alreadyHasPreview && opts.uploadCover !== false && Array.isArray(opts.mediaBlobs) && opts.mediaBlobs.length) {
        const cover = opts.mediaBlobs.find((m) => m?.kind === "cover" && m?.blob) || opts.mediaBlobs.find((m) => m?.blob);
        if (cover) {
          const fileInp = document.querySelector('input[type="file"][accept*="image"], input[type="file"]');
          if (fileInp && CP.dom?.injectFileInput?.(fileInp, [cover])) {
            filled++;
            emit({ step: "profile", message: `✓ Cover uploaded on Image settings: ${cover.filename}` });
            await sleep(500);
          }
        }
      }
      const res = await confirmImageSettingsIfOpen(warnings);
      if (res.blocked) {
        return {
          ok: false,
          filled,
          warnings: ["Upload a cover image on 'Image settings', then click Next or re-run Auto-Fill."]
        };
      }
    }

    // Stage B: on Profile — attach cover ONLY if no Title Image thumbnail is already uploaded
    if (!isImageSettingsScreen() && !hasUploadedTitleThumb() && opts.uploadCover !== false && Array.isArray(opts.mediaBlobs) && opts.mediaBlobs.length) {
      const cover = opts.mediaBlobs.find((m) => m?.kind === "cover" && m?.blob) || opts.mediaBlobs.find((m) => m?.blob);
      if (cover) {
        const fileInp = document.querySelector('input[type="file"][accept*="image"], input[type="file"]');
        if (fileInp && CP.dom?.injectFileInput?.(fileInp, [cover])) {
          filled++;
          emit({ step: "profile", message: `✓ Cover image attached: ${cover.filename}` });
          // Wait for EKA to open the "Image settings" confirmation modal after cover injection
          const openedSettings = await waitFor(() => isImageSettingsScreen(), 2800, 100);
          if (openedSettings) {
            const res = await confirmImageSettingsIfOpen(warnings);
            if (res.blocked) {
              return {
                ok: false,
                filled,
                warnings: ["Cover preview did not load on 'Image settings'. Please verify and click Next."]
              };
            }
          } else {
            await sleep(400);
          }
        }
      }
    }

    // Stage C: ensure modal is closed, then wait / retry for Story Name & One-line introduction fields
    if (isImageSettingsScreen()) {
      await confirmImageSettingsIfOpen(warnings);
    }
    let nameEl = await waitFor(() => !isImageSettingsScreen() && findStoryNameField(), 4500, 120);
    if (!nameEl && isImageSettingsScreen()) {
      await confirmImageSettingsIfOpen(warnings);
      nameEl = await waitFor(() => !isImageSettingsScreen() && findStoryNameField(), 3000, 120);
    }

    if (nameEl && p.storyName) {
      const val = cleanName(p.storyName) || clip(p.storyName, 50);
      setNativeValue(nameEl, val);
      if ((nameEl.value || "").trim() !== val.trim()) {
        await sleep(160);
        setNativeValue(nameEl, val);
      }
      filled++;
      emit({ step: "profile", message: `✓ Story Name: "${val}"` });
    } else if (p.storyName) {
      warnings.push("Story Name field not found.");
    }

    const introEl = await waitFor(
      () => findField({
        placeholders: ["short description", "write a short", "one-line"],
        headings: ["One-line introduction", "Short Description", "Summary"],
        tag: "textarea,input"
      }),
      1500,
      100
    );
    if (introEl && p.oneLineIntro) {
      const max = introEl.maxLength > 0 ? introEl.maxLength : 100;
      const val = clip(p.oneLineIntro, max);
      setNativeValue(introEl, val);
      filled++;
      emit({ step: "profile", message: `✓ One-line intro (${val.length}/${max})` });
    } else if (p.oneLineIntro) {
      warnings.push("One-line introduction field not found.");
    }

    // Give EKA validation a brief tick so the "Next" button enables cleanly
    await sleep(220);
    return { ok: filled > 0, filled, warnings };
  }

  // EKA has NO Custom Prompt dropdown — paste directly into "Story Details *" (0/12 000)!
  async function fillBasicSettings(pkg) {
    const prompt = String(pkg?.basicSettings?.prompt || "");
    const warnings = [];
    let filled = 0;

    if (!prompt) return { ok: false, filled: 0, warnings: ["No prompt content in package."] };

    const ta =
      findField({
        placeholders: ["what's the world like", "universe, characters", "describe the universe", "prompt"],
        headings: ["Story Details", "Prompt"],
        tag: "textarea"
      }) || findLargestTextarea(document);

    if (ta) {
      const max = ta.maxLength > 0 ? ta.maxLength : 12000;
      const val = clip(prompt, max);
      setNativeValue(ta, val);
      filled++;
      emit({ step: "basic", message: `✓ Story Details (${val.length}/${max})` });
    } else {
      warnings.push("Story Details textarea not found.");
    }

    return { ok: filled > 0, filled, warnings };
  }

  async function fillIntro(pkg, opts = {}) {
    if (D.RUNNERS?.intro) return D.RUNNERS.intro(pkg, opts);
    return { ok: false, filled: 0, warnings: ["Intro runner unavailable."] };
  }

  // EKA Keyword Book: "Retrievable Info" (0/800) + "Keywords" ("Add a keyword", 0/5, + btn), NO Application Scope!
  async function fillKeywordBook(pkg, opts = {}) {
    const raw = Array.isArray(pkg?.keywordBook) ? pkg.keywordBook : [];
    const list = opts.kbMode === "priority" ? raw.filter((k) => k?.priority) : raw;
    const warnings = [];
    let filled = 0;

    if (!list.length) return { ok: false, filled: 0, warnings: ["No Keyword Book entries match this filter."] };

    const bodyAreas = () =>
      getInputs(document, "textarea").filter((el) => !/auto-generate|what's the world like/i.test(el.getAttribute("placeholder") || ""));

    for (let i = 0; i < list.length; i++) {
      checkCancel();
      const kb = list[i];
      emit({ step: "kbs", current: i + 1, total: list.length, message: `KB ${i + 1}/${list.length}: ${kb.title || "Note"}` });

      let bodyEl = null;
      const existing = bodyAreas();
      // Reuse existing empty card (e.g. "Keyword Note 1" already open on EKA)
      const emptyExisting = existing.find((el) => !(el.value || "").trim());
      if (emptyExisting && i < existing.length) {
        bodyEl = emptyExisting;
      } else {
        const prev = existing.length;
        const addBtn = findClickable(["Add Keyword Note", "Add Note"], { preferTags: ["button", '[role="button"]'] });
        if (!addBtn) {
          warnings.push("'Add Keyword Note' button not found.");
          break;
        }
        fireClick(addBtn);
        bodyEl = await waitFor(() => {
          const a = bodyAreas();
          return a.length > prev ? a[a.length - 1] : null;
        }, 2200, 90);
      }

      if (!bodyEl) {
        warnings.push(`KB card #${i + 1} did not appear.`);
        continue;
      }

      const card = enclosingCard(bodyEl, "Retrievable Info") !== document
        ? enclosingCard(bodyEl, "Retrievable Info")
        : enclosingCard(bodyEl, "Retrievable Body");

      // Optional header title rename (pencil button next to "Keyword Note 1")
      if (kb.title && card !== document) {
        try {
          const cr = card.getBoundingClientRect();
          const topBtns = [...card.querySelectorAll("button")].filter(
            (b) => isVisible(b) && b.getBoundingClientRect().top - cr.top < 55
          );
          if (topBtns.length >= 2 && topBtns[0].querySelector("svg")) {
            fireClick(topBtns[0]);
            await sleep(140);
            const ti = getInputs(card, "input").find(
              (inp) => !/keyword/i.test(inp.getAttribute("placeholder") || "") && inp.getBoundingClientRect().top - cr.top < 60
            );
            if (ti) {
              setNativeValue(ti, clip(kb.title, 40), { keepFocus: true });
              D.pressEnter(ti);
              ti.blur();
              await sleep(100);
            }
          }
        } catch (_) {}
      }

      setNativeValue(bodyEl, clip(kb.body || "", 800));
      filled++;
      await sleep(100);

      const kwEl = findField({
        placeholders: ["Add a keyword", "Add the keyword", "keyword"],
        headings: ["Keywords", "Keyword"],
        tag: "input",
        scope: card
      });
      if (kwEl && kb.keywords?.length) {
        const added = await addChipItems(kwEl, kb.keywords, 5, "kbs");
        emit({ step: "kbs", current: i + 1, total: list.length, message: `✓ KB ${i + 1}/${list.length} (${added} kw)` });
      } else {
        warnings.push(`Keywords input not found (KB #${i + 1}).`);
      }

      // Collapse completed card if > 4 notes to keep page snappy
      if (list.length > 4 && card !== document) {
        try {
          const cr = card.getBoundingClientRect();
          const topBtns = [...card.querySelectorAll("button")].filter(
            (b) => isVisible(b) && b.getBoundingClientRect().top - cr.top < 55
          );
          const chevron = topBtns[topBtns.length - 1];
          if (chevron && chevron.querySelector("svg") && !/delete/i.test(norm(chevron.innerText))) {
            fireClick(chevron);
            await sleep(90);
          }
        } catch (_) {}
      }
      await sleep(180);
    }
    return { ok: filled > 0, filled, warnings };
  }

  // EKA Slash Commands: direct cards ("Slash Command 1") with Name ("e.g. recap"), Description, Prompt Body.
  // No mandatory "New" submenu — reuses empty card 1, clicks "+ Add slash command", only clicks "New" if popup appears!
  async function fillSlashCommands(pkg, opts = {}) {
    const list = Array.isArray(pkg?.slashCommands) ? pkg.slashCommands : [];
    const warnings = [];
    let filled = 0;

    if (!list.length) return { ok: false, filled: 0, warnings: ["No Slash Commands in package."] };

    const nameInputs = () =>
      getInputs(document, "input").filter((el) => /recap|slash command|\/e\.g\./i.test(el.getAttribute("placeholder") || ""));

    for (let i = 0; i < list.length; i++) {
      checkCancel();
      const cmd = list[i];
      const rawName = String(cmd.name || "").trim().replace(/^\/+/, "");
      const finalName = opts.prefixSlash ? `/${rawName}` : rawName;

      let nmEl = null;
      const existing = nameInputs();
      const emptyExisting = existing.find((el) => !(el.value || "").trim());

      if (emptyExisting) {
        nmEl = emptyExisting;
      } else {
        const prev = existing.length;
        const addBtn = findClickable(["+ Add slash command", "Add slash command", "Add Slash Command"], {
          preferTags: ["button", '[role="button"]']
        });
        if (!addBtn) {
          warnings.push("'+ Add slash command' button not found.");
          break;
        }
        fireClick(addBtn);

        // Wait directly for new input first (EKA adds card immediately without "New" dropdown)
        nmEl = await waitFor(() => {
          const arr = nameInputs();
          return arr.length > prev ? arr[arr.length - 1] : null;
        }, 1200, 90);

        // Optional fallback if a "New" menu appeared (OOC-style)
        if (!nmEl) {
          const newOpt = await waitFor(() => D.findPortalOption("New", addBtn), 1000, 90);
          if (newOpt) {
            fireClick(newOpt);
            nmEl = await waitFor(() => {
              const arr = nameInputs();
              return arr.length > prev ? arr[arr.length - 1] : null;
            }, 2000, 90);
          }
        }
      }

      if (!nmEl) {
        warnings.push(`Slash Command card #${i + 1} (${rawName}) not found.`);
        continue;
      }

      const card = enclosingCard(nmEl, "Prompt Body") !== document
        ? enclosingCard(nmEl, "Prompt Body")
        : enclosingCard(nmEl, "Slash Command Name");

      setNativeValue(nmEl, clip(finalName, 20));
      filled++;
      await sleep(80);

      const descEl = findField({
        placeholders: ["describe what this slash command does", "describe", "description"],
        headings: ["Description"],
        tag: "textarea,input",
        scope: card
      });
      if (descEl && cmd.description) {
        setNativeValue(descEl, clip(cmd.description, 60));
        filled++;
        await sleep(80);
      }

      const bodyEl = findField({
        placeholders: ["prompt injected automatically", "injected automatically", "enter prompt", "prompt"],
        headings: ["Prompt Body", "Prompt"],
        tag: "textarea",
        scope: card
      });
      if (bodyEl && cmd.promptBody) {
        setNativeValue(bodyEl, clip(cmd.promptBody, 800));
        filled++;
        emit({ step: "slash", current: i + 1, total: list.length, message: `✓ /${rawName}` });
      } else {
        warnings.push(`Prompt Body not found (/${rawName}).`);
      }
      await sleep(160);
    }
    return { ok: filled > 0, filled, warnings };
  }

  async function checkAdultRightsCheckbox() {
    const rx = /confirm that all characters.*adults|18\+.*third-party rights/i;
    const textEl = [...document.querySelectorAll("label,span,p,div")]
      .filter((el) => {
        if (!isVisible(el) || el.closest(`#${D.PILL_ID}`)) return false;
        const t = norm(el.innerText || el.textContent || "");
        return t.length > 18 && t.length < 260 && rx.test(t);
      })
      .sort((a, b) => (a.innerText || "").length - (b.innerText || "").length)[0];

    if (!textEl) return { ok: false, found: false };

    const isChecked = (el) =>
      !!el &&
      (el.checked === true ||
        el.getAttribute("aria-checked") === "true" ||
        el.getAttribute("data-state") === "checked" ||
        el.getAttribute("aria-pressed") === "true" ||
        (el.tagName !== "INPUT" && !!el.querySelector("svg")));

    const tr = textEl.getBoundingClientRect();
    let box = null;
    let cur = textEl;
    for (let d = 0; d < 4 && cur && cur !== document.body && !box; d++) {
      if ((cur.innerText || "").length >= 360) break;
      box = cur.querySelector('input[type="checkbox"]') || cur.querySelector('[role="checkbox"]');
      if (!box) {
        box = [...cur.querySelectorAll("button,div,span")].find((el) => {
          if (el === textEl || el.contains(textEl) || !isVisible(el)) return false;
          const r = el.getBoundingClientRect();
          if (r.width < 14 || r.width > 32 || r.height < 14 || r.height > 32) return false;
          return r.left <= tr.left + 8 && Math.abs((r.top + r.height / 2) - (tr.top + tr.height / 2)) <= 24;
        }) || null;
      }
      cur = cur.parentElement;
    }

    const labelEl = textEl.closest("label");
    const target = box || labelEl || textEl;

    if (isChecked(box)) return { ok: true, found: true, already: true };

    try { target.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
    await sleep(80);
    try { target.click(); } catch (_) {}
    await sleep(140);
    if (!isChecked(box)) {
      fireClick(target);
      await sleep(140);
    }
    if (!isChecked(box) && labelEl && labelEl !== target) {
      fireClick(labelEl);
      await sleep(140);
    }
    if (!isChecked(box) && textEl !== target) {
      fireClick(textEl);
      await sleep(140);
    }
    return { ok: box ? isChecked(box) : true, found: true, already: false };
  }

  // EKA Publish: Genre dropdown, pill buttons (Rating SFW/NSFW, Visibility Public/Private, Target Audience),
  // Tags (up to 15, max 20 chars each, "Type and press Enter" + btn), and 18+ / rights checkbox
  async function fillPublish(pkg) {
    const pub = pkg?.publish || {};
    const warnings = [];
    let filled = 0;

    const descEl = findField({
      placeholders: ["background, plot", "story's background", "story’s background", "detailed description"],
      headings: ["Story Description"],
      tag: "textarea"
    });
    if (descEl && pub.storyDescription) {
      const val = clip(pub.storyDescription, 2000);
      setNativeValue(descEl, val);
      filled++;
      emit({ step: "publish", message: `✓ Story Description (${val.length}/2000)` });
    }

    if (pub.genre) {
      if (await selectDropdown({ triggerTexts: ["Select a genre"], heading: "Genre", optionText: pub.genre })) {
        filled++;
        emit({ step: "publish", message: `✓ Genre → ${pub.genre}` });
      } else {
        warnings.push(`Genre '${pub.genre}' could not be selected.`);
      }
    }

    // Rating pill button: SFW / NSFW
    const wantsNsfw = /not suitable|18\+|nsfw|adult/i.test(String(pub.ageRestriction || ""));
    const ratingTarget = wantsNsfw ? "NSFW" : "SFW";
    if (await clickPillUnderHeading(["Rating"], ratingTarget)) {
      filled++;
      emit({ step: "publish", message: `✓ Rating → ${ratingTarget}` });
    }

    // Visibility pill button: safe default Private (never publishes!)
    const visTarget = "Private";
    if (await clickPillUnderHeading(["Visibility"], visTarget)) {
      filled++;
      emit({ step: "publish", message: `✓ Visibility → ${visTarget}` });
    }

    // Target Audience pill button: All / Male-oriented / Female-oriented
    if (pub.targetAudience) {
      if (await clickPillUnderHeading(["Target Audience"], pub.targetAudience)) {
        filled++;
        emit({ step: "publish", message: `✓ Target Audience → ${pub.targetAudience}` });
      }
    }

    // Tags (up to 15, max 20 chars per tag)
    const rawTags = Array.isArray(pub.hashtags) ? pub.hashtags : [];
    const seen = new Set();
    const tags = [];
    for (const raw of rawTags) {
      const clean = norm(raw).replace(/^#+/, "").slice(0, 20).trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      tags.push(clean);
      if (tags.length >= 15) break;
    }

    if (tags.length) {
      const tagEl = findField({
        placeholders: ["Type and press Enter", "Add a tag", "tag"],
        headings: ["Tags", "Hashtags"],
        tag: "input"
      });
      if (tagEl) {
        try { tagEl.scrollIntoView({ behavior: "auto", block: "center" }); } catch (_) {}
        await sleep(120);
        const added = await addChipItems(tagEl, tags, 15, "publish");
        filled += added;
        emit({ step: "publish", message: `✓ ${added}/${tags.length} tags added` });
      } else {
        warnings.push("Tags input not found.");
      }
    }

    // Auto-check 18+ & third-party rights confirmation checkbox (never clicks Save / Publish / Submit)
    const confirmRes = await checkAdultRightsCheckbox();
    if (confirmRes.found) {
      if (confirmRes.ok) {
        filled++;
        emit({ step: "publish", message: "✓ Confirmed 18+ & third-party rights checkbox" });
      } else {
        warnings.push("18+ / third-party rights checkbox could not be verified as checked.");
      }
    } else {
      warnings.push("18+ / third-party rights checkbox not found.");
    }

    emit({ step: "publish", message: "🛡️ Ready! Review everything, then click Save / Publish yourself." });
    return { ok: filled > 0, filled, warnings };
  }

  async function findMediaFileInput() {
    let inp = document.querySelector('input[type="file"][accept*="image"], input[type="file"]');
    if (inp) return inp;

    const addBtn = findClickable(["Add Media", "Add Image", "Upload Image", "Upload"], {
      preferTags: ["button", '[role="button"]']
    });
    if (addBtn) {
      fireClick(addBtn);
      inp = await waitFor(
        () => document.querySelector('input[type="file"][accept*="image"], input[type="file"]'),
        800,
        90
      );
    }
    return inp || null;
  }

  async function fillMedia(pkg, opts = {}) {
    const gallery = (Array.isArray(opts.mediaBlobs) ? opts.mediaBlobs : []).filter((m) => m?.blob && m.kind !== "cover");
    const warnings = [];
    let filled = 0;

    if (!gallery.length) {
      emit({ step: "media", message: "ℹ️ No gallery images in package — skipping Media." });
      return { ok: true, filled: 0, skipped: true, warnings };
    }

    let fileInp = await findMediaFileInput();
    if (!fileInp) {
      warnings.push("Media file input not found on this page.");
      return { ok: false, filled: 0, warnings };
    }

    if (fileInp.multiple) {
      const BATCH = 8;
      for (let i = 0; i < gallery.length; i += BATCH) {
        checkCancel();
        const batch = gallery.slice(i, i + BATCH);
        fileInp = (await findMediaFileInput()) || fileInp;
        if (CP.dom?.injectFileInput?.(fileInp, batch)) {
          filled += batch.length;
          emit({ step: "media", message: `🖼️ Media batch ${Math.min(i + batch.length, gallery.length)}/${gallery.length}...` });
        } else {
          warnings.push(`Failed to attach Media batch starting at #${i + 1}.`);
        }
        await sleep(1100);
        if (isImageSettingsScreen()) {
          await confirmImageSettingsIfOpen(warnings);
        }
      }
    } else {
      for (let i = 0; i < gallery.length; i++) {
        checkCancel();
        const item = gallery[i];
        fileInp = (await findMediaFileInput()) || fileInp;
        if (CP.dom?.injectFileInput?.(fileInp, [item])) {
          filled++;
          emit({ step: "media", message: `🖼️ Media ${i + 1}/${gallery.length}: ${item.filename}` });
        } else {
          warnings.push(`Failed to attach Media image #${i + 1} (${item.filename}).`);
        }
        const openedSettings = await waitFor(() => isImageSettingsScreen(), 900, 100);
        if (openedSettings) {
          await confirmImageSettingsIfOpen(warnings);
        } else {
          await sleep(750);
        }
      }
    }

    return { ok: filled > 0, filled, warnings };
  }

  window.CanonEkaRunners = {
    profile: fillProfile,
    basic: fillBasicSettings,
    intro: fillIntro,
    media: fillMedia,
    kbs: fillKeywordBook,
    slash: fillSlashCommands,
    publish: fillPublish
  };
})();
