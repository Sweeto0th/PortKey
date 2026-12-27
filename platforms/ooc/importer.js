(() => {
  const L = window.SweetoothStoryLoader;
  if (!L || L.RUNNERS) return;

  const {
    norm,
    clip,
    cleanName,
    normalizeHashtags,
    emit,
    checkCancel,
    sleep,
    waitFor,
    isVisible,
    fireClick,
    pressEnter,
    setNativeValue,
    addChipItems,
    getInputs,
    byPlaceholder,
    getHeading,
    findField,
    findClickable,
    findPortalOption,
    selectDropdown,
    selectRadio,
    applyKbScope,
    enclosingCard
  } = L;

  // ---------------------------------------------------------------------------
  // Step 1: Profile
  // ---------------------------------------------------------------------------
  async function fillProfile(pkg, opts = {}) {
    const p = pkg?.profile || {};
    const warnings = [];
    let filled = 0;

    // Optional: auto-attach cover image blob from ZIP into OOC's file input
    if (opts.uploadCover !== false && Array.isArray(opts.mediaBlobs) && opts.mediaBlobs.length) {
      const cover = opts.mediaBlobs.find((m) => m?.kind === "cover" && m?.blob) || opts.mediaBlobs.find((m) => m?.blob);
      if (cover) {
        const fileInp = document.querySelector('input[type="file"][accept*="image"], input[type="file"]');
        if (fileInp && window.CanonPorter?.dom?.injectFileInput?.(fileInp, [cover])) {
          filled++;
          emit({ step: "profile", message: `✓ Title Image: ${cover.filename}` });
          await sleep(350);
        }
      }
    }

    const nameEl = findField({
      placeholders: ["Enter the story name", "story name"],
      headings: ["Story Name"],
      tag: "input"
    });
    if (nameEl && p.storyName) {
      const val = cleanName(p.storyName);
      setNativeValue(nameEl, val);
      filled++;
      emit({ step: "profile", message: `✓ Story Name (${val})` });
      await sleep(120);
    } else if (p.storyName) {
      warnings.push("Story Name field not found.");
    }

    const shortEl = findField({
      placeholders: ["Write a short description", "short description of the story"],
      headings: ["One-line introduction"],
      tag: "textarea, input"
    });
    if (shortEl && p.oneLineIntro) {
      const val = clip(p.oneLineIntro, 50);
      setNativeValue(shortEl, val);
      filled++;
      emit({ step: "profile", message: `✓ One-line intro (${val.length}/50)` });
    } else if (p.oneLineIntro) {
      warnings.push("One-line introduction field not found.");
    }

    if (findClickable(["Upload"], { exactOnly: true, preferTags: ["button", '[role="button"]'] })) {
      warnings.push("Remember to upload the Title Image (cover) manually.");
    }
    return { ok: filled > 0, filled, warnings };
  }

  // ---------------------------------------------------------------------------
  // Step 2: Basic Settings (Custom Prompt)
  // ---------------------------------------------------------------------------
  async function fillBasicSettings(pkg) {
    const b = pkg?.basicSettings || {};
    const warnings = [];
    let filled = 0;

    const tpl = b.promptTemplate || "Custom Prompt";
    let ddOk = await selectDropdown({
      triggerTexts: ["Default Prompt", "Custom Prompt"],
      heading: "Prompt Template",
      optionText: tpl
    });
    if (!ddOk) {
      await sleep(320);
      ddOk = await selectDropdown({
        triggerTexts: ["Default Prompt", "Custom Prompt"],
        heading: "Prompt Template",
        optionText: tpl
      });
    }
    const stillDefault = tpl.toLowerCase().includes("custom") &&
      !!findClickable(["Default Prompt"], { preferTags: ['button[role="combobox"]', '[role="combobox"]', "button", '[role="button"]'] });
    if (ddOk && !stillDefault) {
      emit({ step: "basic", message: `✓ Prompt Template → ${tpl}` });
    } else {
      warnings.push("Failed to switch to Custom Prompt — please switch it manually.");
      emit({ step: "basic", message: "⚠️ Failed to switch to Custom Prompt — please switch it manually." });
    }

    await sleep(360);
    const modal = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].find(isVisible);
    if (modal) {
      const okBtn = findClickable(["Confirm", "Continue", "Change", "OK", "Yes"], {
        scope: modal,
        preferTags: ["button", '[role="button"]']
      });
      if (okBtn) {
        fireClick(okBtn);
        await sleep(300);
      }
    }

    const promptEl = await waitFor(() =>
      getInputs(document, "textarea").sort((a, b2) => {
        const ra = a.getBoundingClientRect();
        const rb = b2.getBoundingClientRect();
        return rb.height * rb.width - ra.height * ra.width;
      })[0] || null, 1800, 120
    );

    if (promptEl && b.prompt) {
      const val = clip(b.prompt, 12000);
      setNativeValue(promptEl, val);
      filled++;
      emit({ step: "basic", message: `✓ Core Prompt (${val.length}c)` });
    } else {
      warnings.push("Prompt textarea not found.");
    }
    return { ok: filled > 0, filled, warnings };
  }

  // ---------------------------------------------------------------------------
  // Step 3: Intro (Scenarios, Advanced Settings, Suggestions)
  // ---------------------------------------------------------------------------
  async function ensureSuggestions(count) {
    const h = getHeading(["Response Suggestions"]);
    if (!h) return [];

    let sec = null;
    for (let d = 0, cur = h; d < 4 && cur && cur !== document.body; d++, cur = cur.parentElement) {
      const txt = cur.innerText || "";
      if (/(Prologue|Opening Scene|Story Description|Hashtags)/i.test(txt)) break;
      if (txt.includes("Add Suggestions") || txt.includes("Response Suggestions")) {
        sec = cur;
        if (txt.includes("Add Suggestions")) break;
      }
    }
    if (!sec) return [];

    const sugInputs = () =>
      getInputs(sec, "input, textarea").filter((el) => {
        // Immune to scrolling (replaces stale getBoundingClientRect check)
        if (!(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
        const ph = el.getAttribute("placeholder") || "";
        return !/auto-generate|user roles|guide for the user|background|type and press enter|hashtag/i.test(ph);
      });

    for (let g = 0; sugInputs().length < count && g < 3; g++) {
      checkCancel();
      const btn = findClickable(["Add Suggestions", "Add Suggestion"], {
        scope: sec,
        preferTags: ["button", '[role="button"]']
      });
      if (!btn) break;
      fireClick(btn);
      await sleep(280);
    }
    return sugInputs();
  }

  async function fillIntro(pkg, opts = {}) {
    const all = Array.isArray(pkg?.intro?.scenarios) ? pkg.intro.scenarios : [];
    const list = opts.includeRun2 !== false ? all : all.slice(0, 1);
    const warnings = [];
    let filled = 0;

    if (!list.length) return { ok: false, filled: 0, warnings: ["No scenarios found in intro.scenarios."] };

    for (let i = 0; i < list.length; i++) {
      checkCancel();
      const sc = list[i] || {};
      emit({ step: "intro", message: `Scenario ${i + 1}/${list.length}: ${sc.name || "Default"}` });

      if (i > 0) {
        const proHeading = getHeading(["Prologue"]) || getHeading(["Starting Scenario Name"]);
        const proTop = proHeading ? proHeading.getBoundingClientRect().top : 600;
        const addBtn =
          [...document.querySelectorAll('button,[role="button"]')].find((el) => {
            if (!isVisible(el) || el.closest(`#${D.PILL_ID}`)) return false;
            const r = el.getBoundingClientRect();
            if (r.top < 45 || r.top > proTop + 40) return false;
            const t = norm(el.innerText || el.textContent || "");
            return t.length <= 16 && /^\+?\s*add(\s+scenario)?$/i.test(t);
          }) ||
          (() => {
            const fb = findClickable(["+ Add", "Add Scenario", "Add"], { preferTags: ["button", '[role="button"]'] });
            return fb && norm(fb.textContent).length <= 16 ? fb : null;
          })();

        if (addBtn) {
          const prevNameEl = findField({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" });
          const prevProEl = findField({ placeholders: ["Use Auto-generate", "prologue"], headings: ["Prologue"], tag: "textarea" });
          const prevName = String(prevNameEl?.value || "").trim();
          const prevPro = String(prevProEl?.value || "");

          try { addBtn.scrollIntoView({ behavior: "auto", block: "center" }); addBtn.click(); } catch (_) {}
          let switched = await waitFor(() => {
            const curName = String(findField({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" })?.value || "").trim();
            const curPro = String(findField({ placeholders: ["Use Auto-generate", "prologue"], headings: ["Prologue"], tag: "textarea" })?.value || "");
            return curName !== prevName || curPro !== prevPro || curPro === "";
          }, 600, 90);
          if (!switched) {
            fireClick(addBtn);
            await waitFor(() => {
              const curName = String(findField({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" })?.value || "").trim();
              const curPro = String(findField({ placeholders: ["Use Auto-generate", "prologue"], headings: ["Prologue"], tag: "textarea" })?.value || "");
              return curName !== prevName || curPro !== prevPro || curPro === "";
            }, 900, 90);
          }
          await sleep(220);
        } else {
          warnings.push(`"+ Add" button not found (scenario ${i + 1}).`);
          break;
        }
      }

      const proEl = findField({ placeholders: ["Use Auto-generate", "prologue"], headings: ["Prologue"], tag: "textarea" });
      if (proEl && sc.prologue) {
        setNativeValue(proEl, clip(sc.prologue, 2000));
        filled++;
        await sleep(100);
      } else if (sc.prologue) {
        warnings.push(`Prologue not found (#${i + 1}).`);
      }

      let desiredName = String(sc.name || "").trim();
      if (i === 0 && (!desiredName || desiredName.toLowerCase() === "default") && all.length > 1) {
        const s2 = String(all[1]?.name || "").trim();
        const m = s2.match(/^Play\s+AS\s+(.+)$/i);
        if (m && m[1]) desiredName = `Play WITH ${m[1].trim()}`;
      }
      const nmEl =
        findField({ placeholders: ["starting scenario", "scenario name"], headings: ["Starting Scenario Name"], tag: "input" }) ||
        getInputs(document, "input").find((el) => el.maxLength === 25 || (el.value || "").trim() === "Default");
      if (nmEl && desiredName) {
        const val = clip(desiredName, 25);
        if ((nmEl.value || "").trim() !== val) {
          setNativeValue(nmEl, val);
          filled++;
          emit({ step: "intro", message: `✓ Scenario Name: ${val}` });
          await sleep(100);
        }
      } else if (desiredName) {
        warnings.push(`Starting Scenario Name field not found (#${i + 1}).`);
      }

      const opEl = findField({ placeholders: ["User roles, relationships", "opening scene"], headings: ["Opening Scene"], tag: "textarea" });
      if (opEl && sc.openingScene) {
        setNativeValue(opEl, clip(sc.openingScene, 2000));
        filled++;
        await sleep(100);
      }

      let guideEl = byPlaceholder(["Please write a guide for the user", "guide for the user"], document, "textarea");
      if (!guideEl && (sc.playGuide || sc.suggestions?.length)) {
        const adv = findClickable(["Advanced Settings"], { preferTags: ["button", '[role="button"]'] });
        if (adv) {
          fireClick(adv);
          guideEl = await waitFor(() => byPlaceholder(["guide for the user"], document, "textarea"), 1500);
        }
      }

      if (guideEl && sc.playGuide) {
        setNativeValue(guideEl, clip(sc.playGuide, 1000));
        filled++;
        await sleep(100);
      } else if (sc.playGuide) {
        warnings.push(`Play Guide not found (#${i + 1}).`);
      }

      const sugs = (Array.isArray(sc.suggestions) ? sc.suggestions : []).filter(Boolean).slice(0, 3);
      if (sugs.length) {
        const inputs = await ensureSuggestions(sugs.length);
        if (!inputs.length) {
          warnings.push(`Response Suggestions fields not found (#${i + 1}).`);
        } else {
          for (let j = 0; j < Math.min(sugs.length, inputs.length); j++) {
            setNativeValue(inputs[j], clip(sugs[j], 400));
            filled++;
            await sleep(80);
          }
          emit({ step: "intro", message: `✓ ${Math.min(sugs.length, inputs.length)}/${sugs.length} Suggestions` });
        }
      }
    }
    return { ok: filled > 0, filled, warnings };
  }

  // ---------------------------------------------------------------------------
  // Step 4: Keyword Book (Sequential keyword -> Enter chips)
  // ---------------------------------------------------------------------------
  async function fillKeywordBook(pkg, opts = {}) {
    const raw = Array.isArray(pkg?.keywordBook) ? pkg.keywordBook : [];
    const list = opts.kbMode === "priority" ? raw.filter((k) => k?.priority) : raw;
    const warnings = [];
    let filled = 0;

    if (!list.length) return { ok: false, filled: 0, warnings: ["No Keyword Book entries match this filter."] };

    const allScens = Array.isArray(pkg?.intro?.scenarios) ? pkg.intro.scenarios : [];
    const knownScenarios = allScens.map((sc, idx) => {
      let nm = String(sc?.name || "").trim();
      if (idx === 0 && (!nm || nm.toLowerCase() === "default") && allScens.length > 1) {
        const s2 = String(allScens[1]?.name || "").trim();
        const m = s2.match(/^Play\s+AS\s+(.+)$/i);
        if (m && m[1]) nm = `Play WITH ${m[1].trim()}`;
      }
      return nm || `Scenario ${idx + 1}`;
    });

    const bodyAreas = () =>
      getInputs(document, "textarea").filter((el) => !/auto-generate/i.test(el.getAttribute("placeholder") || ""));

    let scopeChecked = 0;
    let scopeOk = 0;
    const scopeBadNames = [];

    for (let i = 0; i < list.length; i++) {
      checkCancel();
      const kb = list[i];
      emit({ step: "kbs", current: i + 1, total: list.length, message: `KB ${i + 1}/${list.length}: ${kb.title || "Note"}` });

      const prev = bodyAreas().length;
      const addBtn = findClickable(["Add Keyword Note"], { preferTags: ["button", '[role="button"]'] });
      if (!addBtn) {
        warnings.push("'Add Keyword Note +' button not found.");
        break;
      }
      fireClick(addBtn);

      const bodyEl = await waitFor(() => {
        const a = bodyAreas();
        return a.length > prev ? a[a.length - 1] : null;
      }, 2200);
      if (!bodyEl) {
        warnings.push(`Carte KB #${i + 1} non apparue.`);
        continue;
      }
      const card = enclosingCard(bodyEl, "Retrievable Body", "Application Scope");

      // Optional header title rename
      if (kb.title && card !== document) {
        try {
          const cr = card.getBoundingClientRect();
          const topBtns = [...card.querySelectorAll("button")].filter(
            (b) => isVisible(b) && b.getBoundingClientRect().top - cr.top < 55
          );
          if (topBtns.length >= 3 && topBtns[0].querySelector("svg")) {
            fireClick(topBtns[0]);
            await sleep(140);
            const ti = getInputs(card, "input").find(
              (inp) => !/keyword/i.test(inp.getAttribute("placeholder") || "") && inp.getBoundingClientRect().top - cr.top < 60
            );
            if (ti) {
              setNativeValue(ti, clip(kb.title, 40), { keepFocus: true });
              pressEnter(ti);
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
        placeholders: ["Add the keyword", "keyword"],
        headings: ["Keyword"],
        tag: "input",
        scope: card
      });
      if (kwEl && kb.keywords?.length) {
        const added = await addChipItems(kwEl, kb.keywords, 5, "kbs");
        emit({ step: "kbs", current: i + 1, total: list.length, message: `✓ KB ${i + 1}/${list.length} (${added} kw)` });
      } else {
        warnings.push(`Keyword input not found (KB #${i + 1}).`);
      }

      if (typeof applyKbScope === "function") {
        const scopeRes = await applyKbScope(card, kb, opts.kbScope || "auto", knownScenarios);
        if (!scopeRes?.skipped) {
          scopeChecked++;
          const selText = scopeRes?.selected?.length ? scopeRes.selected.join(" + ") : (scopeRes?.mode || "?");
          if (scopeRes?.ok && scopeRes.verified !== false) {
            scopeOk++;
            emit({
              step: "kbs",
              message: `  ↳ ✅ Scope verified: ${selText}${scopeRes.changed ? ` (${scopeRes.changed} updated)` : ""}`
            });
            if (scopeRes.warning) {
              emit({ step: "kbs", message: `  ↳ ⚠️ ${scopeRes.warning}` });
              warnings.push(`KB #${i + 1}: ${scopeRes.warning}`);
            }
          } else {
            const badLbl = kb.title || `KB #${i + 1}`;
            const reason = scopeRes?.warning || scopeRes?.reason || "Scope mismatch";
            scopeBadNames.push(badLbl);
            warnings.push(`KB #${i + 1}: ${reason}`);
            emit({ step: "kbs", message: `  ↳ ❌ ${reason}` });
          }
        }
      }

      if (list.length > 4 && card !== document) {
        try {
          const cr = card.getBoundingClientRect();
          const topBtns = [...card.querySelectorAll("button")].filter(
            (b) => isVisible(b) && b.getBoundingClientRect().top - cr.top < 55
          );
          if (topBtns.length >= 2 && topBtns[topBtns.length - 1].querySelector("svg")) {
            fireClick(topBtns[topBtns.length - 1]);
            await sleep(90);
          }
        } catch (_) {}
      }
      await sleep(200);
    }
    if (scopeChecked > 0) {
      if (scopeOk === scopeChecked) {
        emit({ step: "kbs", message: `✅ KB scope check: ${scopeOk}/${scopeChecked} verified` });
      } else {
        emit({
          step: "kbs",
          message: `⚠️ KB scope check: ${scopeOk}/${scopeChecked} verified (review: ${scopeBadNames.join(", ")})`
        });
      }
    }
    return { ok: filled > 0, filled, warnings };
  }

  // ---------------------------------------------------------------------------
  // Step 5: Slash Commands
  // ---------------------------------------------------------------------------
  async function fillSlashCommands(pkg, opts = {}) {
    const list = Array.isArray(pkg?.slashCommands) ? pkg.slashCommands : [];
    const warnings = [];
    let filled = 0;

    if (!list.length) return { ok: false, filled: 0, warnings: ["No Slash Commands to fill."] };

    const nameInputs = () =>
      getInputs(document, "input").filter((el) => /recap|\/e\.g\./i.test(el.getAttribute("placeholder") || ""));

    for (let i = 0; i < list.length; i++) {
      checkCancel();
      const cmd = list[i];
      const rawName = String(cmd.name || "").trim().replace(/^\/+/, "");
      const prev = nameInputs().length;

      const addBtn = findClickable(["+ Add slash command", "Add slash command"], {
        preferTags: ["button", '[role="button"]']
      });
      if (!addBtn) {
        warnings.push("'+ Add slash command' button not found.");
        break;
      }

      fireClick(addBtn);
      await sleep(250);
      const newOpt = await waitFor(() => {
        const f = findPortalOption("New");
        return f && f !== addBtn && norm(f.textContent).toLowerCase() === "new" ? f : null;
      }, 1500);
      if (!newOpt) {
        warnings.push(`'New' option not found (#${i + 1}).`);
        continue;
      }

      fireClick(newOpt);
      const nmEl = await waitFor(() => {
        const a = nameInputs();
        return a.length > prev ? a[a.length - 1] : null;
      }, 2200);
      if (!nmEl) {
        warnings.push(`Carte Slash #${i + 1} non apparue.`);
        continue;
      }

      const card = enclosingCard(nmEl, "Prompt Body");
      setNativeValue(nmEl, clip(opts.prefixSlash ? `/${rawName}` : rawName, 20));
      await sleep(90);

      const descEl = findField({
        placeholders: ["Describe what this slash command does", "slash command does"],
        headings: ["Description"],
        tag: "input, textarea",
        scope: card
      });
      if (descEl && cmd.description) setNativeValue(descEl, clip(cmd.description, 60));

      const bodyEl = findField({
        placeholders: ["The prompt injected automatically", "injected automatically"],
        headings: ["Prompt Body"],
        tag: "textarea",
        scope: card
      });
      if (bodyEl && cmd.promptBody) {
        setNativeValue(bodyEl, clip(cmd.promptBody, 800));
        filled++;
        emit({ step: "slash", current: i + 1, total: list.length, message: `✓ /${rawName}` });
      } else {
        warnings.push(`Prompt Body not found (Slash #${i + 1}).`);
      }
      await sleep(200);
    }
    return { ok: filled > 0, filled, warnings };
  }

  // ---------------------------------------------------------------------------
  // Step 6: Publish (Never auto-clicks Save / Publish!)
  // ---------------------------------------------------------------------------
  async function fillPublish(pkg) {
    const pub = pkg?.publish || {};
    const warnings = [];
    let filled = 0;

    const descEl = findField({
      placeholders: ["background, plot", "story’s background", "story's background", "detailed description"],
      headings: ["Story Description"],
      tag: "textarea"
    });
    if (descEl && pub.storyDescription) {
      const val = clip(pub.storyDescription, 2000);
      setNativeValue(descEl, val);
      filled++;
      emit({ step: "publish", message: `✓ Story Description (${val.length}/2000)` });
    } else if (pub.storyDescription) {
      warnings.push("Story Description textarea not found.");
    }

    if (pub.genre) {
      if (await selectDropdown({ triggerTexts: ["Select a genre"], heading: "Genre", optionText: pub.genre })) {
        filled++;
        emit({ step: "publish", message: `✓ Genre → ${pub.genre}` });
      } else {
        warnings.push(`Genre '${pub.genre}' non sélectionné.`);
      }
    }

    if (pub.targetAudience) {
      if (await selectDropdown({ triggerTexts: ["Set the expected target"], heading: "Target Audience", optionText: pub.targetAudience })) {
        filled++;
        emit({ step: "publish", message: `✓ Target → ${pub.targetAudience}` });
      } else {
        warnings.push(`Target Audience '${pub.targetAudience}' non sélectionné.`);
      }
    }

    if (pub.recommendedMode) {
      await selectDropdown({ heading: "Recommended Mode", optionText: pub.recommendedMode });
    }

    const tags = opts?.preserveHashtags
      ? [...new Set((pub.hashtags || []).map((t) => norm(t).replace(/^#+/, "")).filter(Boolean))].slice(0, 10)
      : normalizeHashtags(pub.hashtags || []);
    if (tags.length) {
      const tagEl = findField({
        placeholders: ["Type and press enter"],
        headings: ["Hashtags"],
        tag: "input"
      });
      if (tagEl) {
        const added = await addChipItems(tagEl, tags, 10, "publish");
        filled++;
        emit({ step: "publish", message: `✓ ${added}/${tags.length} hashtags` });
      } else {
        warnings.push("Hashtags input not found.");
      }
    }

    if (pub.ageRestriction && (await selectRadio(pub.ageRestriction))) filled++;
    if (pub.visibility && (await selectRadio(pub.visibility))) filled++;

    emit({ step: "publish", message: "🛡️ Ready! Review everything, then click Save / Publish yourself." });
    return { ok: filled > 0, filled, warnings };
  }

  L.RUNNERS = {
    profile: fillProfile,
    basic: fillBasicSettings,
    intro: fillIntro,
    kbs: fillKeywordBook,
    slash: fillSlashCommands,
    publish: fillPublish
  };
})();
