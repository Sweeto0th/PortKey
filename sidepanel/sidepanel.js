// Canon Events Story Porter — Chrome Side Panel Controller (English, v1.9.0)
(() => {
  let activeTabId = null;
  let snap = null;
  let connected = false;
  let currentTab = "import";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function getActiveTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs && tabs[0] ? tabs[0] : null));
    });
  }

  async function rpc(cmd, payload = {}) {
    const tab = await getActiveTab();
    if (!tab?.id) return { ok: false, error: "No active tab." };
    activeTabId = tab.id;
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tab.id, { action: "SP_RPC", cmd, payload }, (res) => {
        if (chrome.runtime.lastError || !res) {
          resolve({ ok: false, error: "Tab not connected — refresh (F5)." });
        } else {
          resolve(res);
        }
      });
    });
  }

  async function fileToBase64(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    let bin = "";
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function sendFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => /\.(json|zip|md)$/i.test(f.name));
    if (!files.length) return;
    const encoded = [];
    for (const f of files) {
      encoded.push({ name: f.name, mime: f.type || "application/octet-stream", base64: await fileToBase64(f) });
    }
    await rpc("loadFilesBase64", { files: encoded });
    await refresh();
  }

  function renderKbEditor(cur) {
    if (!cur || !Array.isArray(cur.kbScopes) || !cur.kbScopes.length) return "";
    const kbMode = snap?.ui?.opts?.kbMode || "priority";
    const gScope = snap?.ui?.opts?.kbScope || "auto";
    const scenNames = cur.scenarioNames || ["Scenario 1"];
    const visible = cur.kbScopes.filter((k) => kbMode !== "priority" || k.priority);
    if (!visible.length) return "";

    const counts = { all: 0, byKey: {} };
    const rows = visible.map((kb) => {
      let active = kb.activeIdx || [0];
      if (gScope === "all") active = scenNames.map((_, i) => i);
      else if (gScope === "current_only") active = [0];
      const isAll = active.length === scenNames.length;
      if (isAll) counts.all++;
      else {
        const key = active.map((i) => `S${i + 1}`).join("+");
        counts.byKey[key] = (counts.byKey[key] || 0) + 1;
      }
      const lbl = `${kb.priority ? "★ " : ""}${kb.title}`;
      const pills = [
        `<button class="kp ${isAll ? "on all" : ""}" data-kb-all="${kb.idx}" title="All scenarios">ALL</button>`,
        ...scenNames.map((sn, si) => `<button class="kp ${active.includes(si) ? "on" : ""}" data-kb-s="${kb.idx}:${si}" title="${esc(sn)}">S${si + 1}</button>`)
      ].join("");
      return `<div class="krow ${gScope !== "auto" ? "dim" : ""}"><span class="kt" title="${esc(lbl)}">${esc(lbl)}</span><span class="kps">${pills}</span></div>`;
    }).join("");

    const parts = [];
    if (counts.all) parts.push(`${counts.all} ALL`);
    Object.keys(counts.byKey).sort().forEach((k) => parts.push(`${counts.byKey[k]} ${k}`));
    const forced = gScope === "all" ? " · forced ALL" : gScope === "current_only" ? " · forced S1" : "";
    return `<details class="kbox"><summary>Per-KB Scopes (${parts.join(" · ")}${forced})</summary><div class="klist">${rows}</div></details>`;
  }

  function highlightActivePlatform(platId) {
    document.querySelectorAll("#platform-links a").forEach((a) => {
      const isMatch = a.dataset.plat === platId;
      a.classList.toggle("active", isMatch);
      const right = a.querySelector("span:last-child");
      if (right) {
        right.className = isMatch ? "apill" : "";
        right.textContent = isMatch ? "ACTIVE" : "↗";
      }
    });
  }

  function updateGuidedHint(logs) {
    const el = $("guided-hint");
    if (!el) return;
    const recent = (logs || []).slice(-6).map((l) => l.line || "").reverse();
    const hit = recent.find((ln) => /press "Add" in Intro|press "Media images"|press "Scene images"|Upload Title Image|Upload Cover/i.test(ln));
    if (hit && currentTab === "import") {
      el.textContent = hit.replace(/^\[\d{2}:\d{2}:\d{2}\]\s*/, "Next action: ");
      el.classList.add("show");
    } else {
      el.classList.remove("show");
    }
  }

  function render() {
    $("offline-banner").classList.toggle("show", !connected);
    $("conn-dot").classList.toggle("off", !connected);
    $("sticky-import-bar").style.display = currentTab === "import" ? "flex" : "none";

    if (!connected || !snap) {
      $("conn-label").textContent = "No supported tab connected";
      $("btn-fill-all").disabled = true;
      $("btn-fill-cur").disabled = true;
      $("btn-ext-all").disabled = true;
      $("btn-ext-cur").disabled = true;
      highlightActivePlatform("");
      return;
    }

    const p = snap.platform || { name: "Platform", id: "generic" };
    const ver = snap.version ? `v${snap.version}` : "v1.9.0";
    $("hdr-ver").textContent = ver;
    $("tools-ver").textContent = `Unified Multi-Platform Engine · ${ver}`;
    $("conn-label").textContent = `${p.name} · Connected`;
    $("tools-url").textContent = snap.url || "--";
    highlightActivePlatform(p.id);

    const q = snap.queueSummary || [];
    const cur = snap.currentPkg;
    const opts = snap.ui?.opts || {};

    // Compact drop zone when queue already has items
    const dropZone = $("drop-zone");
    dropZone.classList.toggle("compact", q.length > 0);
    $("drop-title").textContent = q.length > 0 ? "＋ Add another .json, .zip or .md" : "Drop .json, .zip or .md story files";

    $("queue-badge").textContent = q.length ? `${snap.selectedIndex + 1} / ${q.length}` : "0 / 0";
    $("queue-nav").style.display = q.length > 1 ? "flex" : "none";
    const nextBtn = $("btn-next");
    if (nextBtn && q.length > 1) {
      const nextIdx = (snap.selectedIndex + 1) % q.length;
      nextBtn.textContent = `Next (${nextIdx + 1}/${q.length}) →`;
      nextBtn.classList.toggle("next-hi", !!snap.lastFillSuccess);
    }
    const sel = $("queue-select");
    if (sel) {
      sel.innerHTML = q.map((item) => `<option value="${item.idx}" ${item.idx === snap.selectedIndex ? "selected" : ""}>${item.idx + 1}. ${esc(item.name)}</option>`).join("");
    }

    // Import summary card (hidden when empty — drop zone already communicates empty state)
    $("import-summary").innerHTML = cur
      ? `<div class="card story-card">
          ${cur.coverUrl ? `<img class="cov" src="${cur.coverUrl}" alt="Cover">` : ""}
          <div class="sinfo">
            <div class="ctitle">${esc(cur.storyName)}</div>
            <div class="cmeta">Source: <b>${esc(cur.sourcePlatform)}</b>${cur.sourceStudio ? ` · ${esc(cur.sourceStudio)}` : ""}</div>
            <div class="chips">
              <span>Intro ${cur.introLen}c</span>
              <span>Prompt ${cur.promptLen}c</span>
              <span>${cur.scenariosCount} Scen</span>
              <span>${cur.kbsPriority}/${cur.kbsTotal} KB</span>
              ${cur.charactersCount ? `<span>${cur.charactersCount} Cast</span>` : ""}
              ${cur.slashCount ? `<span>${cur.slashCount} /cmd</span>` : ""}
              <span>${cur.tagsCount} Tags</span>
              <span>${cur.imagesCount} Img</span>
              ${cur.optimization?.notes?.length ? `<span style="border-color:rgba(52,211,153,0.45);color:#a7f3d0;background:rgba(16,185,129,0.12);" title="${esc([...(cur.optimization.notes || []), ...(cur.optimization.warnings || [])].join(' · '))}">⚡ Optimized</span>` : ""}
            </div>
          </div>
        </div>`
      : "";

    // Platform controls (No-Brainer Mode)
    const pc = $("platform-controls");
    const hasRun2 = !cur || cur.scenariosCount >= 2;
    const run2Html = hasRun2
      ? `<label class="chk"><input type="checkbox" id="opt-includeRun2" ${opts.includeRun2 ? "checked" : ""}> Include Run 2 (+ Add Scenario)</label>`
      : `<label class="chk dim" title="Only 1 scenario in selected story"><input type="checkbox" id="opt-includeRun2" disabled> Include Run 2 <span class="cmeta">(only 1 scenario)</span></label>`;

    if (p.id === "ooc" || p.id === "eka") {
      const steps = snap.steps || [];
      const quickSteps = steps.filter((s) => s.key === "cover" || s.key === "gallery" || s.key === "scenes");
      const manualSteps = steps
        .filter((s) => s.key !== "state" && s.key !== "cover" && s.key !== "gallery" && s.key !== "scenes")
        .map((s) => ({ key: s.key, label: String(s.label || s.key).replace(/^Type:\s*/i, "") }));

      pc.innerHTML = `
        <div class="card" style="display:flex;flex-direction:column;gap:8px;">
          ${quickSteps.length ? `<div class="grid2">
            ${quickSteps.map((s) => `<button class="sec sm" data-step="${esc(s.key)}" ${snap.busy || !cur ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
          </div>` : ""}
          <details class="kbox" ${cur ? "" : "open"}>
            <summary>Options &bull; ${opts.kbMode === "all" ? "All KBs" : "Priority KBs"}${hasRun2 && opts.includeRun2 ? " &bull; Run 2" : ""}${opts.uploadCover ? " &bull; Cover" : ""}</summary>
            <div style="display:flex;flex-direction:column;gap:7px;margin-top:8px;">
              <div class="row">
                <label class="lbl">KBs</label>
                <select id="opt-kbMode">
                  <option value="priority" ${opts.kbMode === "priority" ? "selected" : ""}>Priority only</option>
                  <option value="all" ${opts.kbMode === "all" ? "selected" : ""}>All KBs</option>
                </select>
              </div>
              ${p.id === "ooc" ? `<div class="row">
                <label class="lbl">Scope</label>
                <select id="opt-kbScope">
                  <option value="auto" ${opts.kbScope === "auto" ? "selected" : ""}>Auto (per-KB)</option>
                  <option value="all" ${opts.kbScope === "all" ? "selected" : ""}>Force ALL scenarios</option>
                  <option value="current_only" ${opts.kbScope === "current_only" ? "selected" : ""}>Force S1 only</option>
                </select>
              </div>
              ${renderKbEditor(cur)}` : ""}
              ${run2Html}
              <label class="chk"><input type="checkbox" id="opt-uploadCover" ${opts.uploadCover ? "checked" : ""}> Auto-upload Cover from ZIP</label>
              <label class="chk"><input type="checkbox" id="opt-prefixSlash" ${opts.prefixSlash ? "checked" : ""}> Prefix "/" on Slash Commands</label>
            </div>
          </details>
          ${manualSteps.length ? `<details class="kbox">
            <summary>Manual Step-by-Step (Fallback)</summary>
            <div class="grid2" style="margin-top:8px;">
              ${manualSteps.map((s) => `<button class="sec sm" data-step="${esc(s.key)}" ${snap.busy || !cur ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
            </div>
          </details>` : ""}
        </div>
      `;
    } else if (p.id === "waku") {
      const steps = snap.steps || [];
      const mediaSteps = steps.filter((s) => s.group === "media" || ["cover", "portraits", "scenes"].includes(s.key));
      const sectionSteps = steps.filter((s) => s.group === "section" || !["cover", "portraits", "scenes"].includes(s.key));
      pc.innerHTML = `
        <div class="card" style="display:flex;flex-direction:column;gap:8px;">
          <div class="grid3">
            ${mediaSteps.map((s) => `<button class="sec sm" data-step="${esc(s.key)}" ${snap.busy || !cur ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
          </div>
          ${sectionSteps.length ? `<details class="kbox">
            <summary>Manual Step-by-Step</summary>
            <div class="grid2" style="margin-top:8px;">
              ${sectionSteps.map((s) => `<button class="sec sm" data-step="${esc(s.key)}" ${snap.busy || !cur ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
            </div>
            <button class="sec sm" id="btn-waku-legacy" style="width:100%;margin-top:7px;">Legacy WAKU Panel</button>
          </details>` : ""}
        </div>
      `;
      $("btn-waku-legacy")?.addEventListener("click", () => rpc("wakuLegacy"));
    } else if (p.id === "kagesekai" || p.id === "isekaizero") {
      const steps = snap.steps || [];
      pc.innerHTML = `
        <div class="card" style="display:flex;flex-direction:column;gap:8px;">
          <div class="grid2">
            <button class="sec sm" id="btn-kage-resume" ${snap.busy ? "disabled" : ""}>Resume</button>
            <button class="sec sm" id="btn-kage-legacy">Full KAGE Panel</button>
          </div>
          ${steps.length ? `<details class="kbox">
            <summary>Manual Step-by-Step</summary>
            <div class="grid2" style="margin-top:8px;">
              ${steps.map((s) => `<button class="sec sm" data-step="${esc(s.key)}" ${snap.busy || !cur ? "disabled" : ""}>${esc(s.label)}</button>`).join("")}
            </div>
          </details>` : ""}
        </div>
      `;
      $("btn-kage-resume")?.addEventListener("click", () => rpc("kageResume"));
      $("btn-kage-legacy")?.addEventListener("click", () => rpc("kageLegacy"));
    } else {
      pc.innerHTML = `
        <div class="card" style="display:flex;flex-direction:column;gap:6px;">
          <label class="chk"><input type="checkbox" id="opt-uploadCover" ${opts.uploadCover ? "checked" : ""}> Auto-upload Cover from ZIP</label>
          <div class="cmeta">Semantic mapper active for <b>${esc(p.name)}</b>.</div>
        </div>
      `;
    }

    // Bind dynamic option handlers
    $("opt-kbMode")?.addEventListener("change", (e) => rpc("setOption", { key: "kbMode", value: e.target.value }));
    $("opt-kbScope")?.addEventListener("change", (e) => rpc("setOption", { key: "kbScope", value: e.target.value }));
    $("opt-includeRun2")?.addEventListener("change", (e) => rpc("setOption", { key: "includeRun2", value: e.target.checked }));
    $("opt-uploadCover")?.addEventListener("change", (e) => rpc("setOption", { key: "uploadCover", value: e.target.checked }));
    $("opt-prefixSlash")?.addEventListener("change", (e) => rpc("setOption", { key: "prefixSlash", value: e.target.checked }));

    pc.querySelectorAll("[data-step]").forEach((b) => {
      b.addEventListener("click", () => rpc("fillStep", { step: b.dataset.step }));
    });
    pc.querySelectorAll("[data-kb-all]").forEach((b) => {
      b.addEventListener("click", () => rpc("toggleKbScope", { ki: Number(b.dataset.kbAll), setAll: true }));
    });
    pc.querySelectorAll("[data-kb-s]").forEach((b) => {
      b.addEventListener("click", () => {
        const [ki, si] = b.dataset.kbS.split(":").map(Number);
        rpc("toggleKbScope", { ki, si, setAll: false });
      });
    });

    $("btn-fill-all").disabled = !!snap.busy || !cur;
    $("btn-fill-cur").disabled = !!snap.busy || !cur;
    $("btn-ext-all").disabled = !!snap.busy || !connected;
    $("btn-ext-cur").disabled = !!snap.busy || !connected;
    $("btn-stop").style.display = snap.busy ? "inline-flex" : "none";
    $("chk-include-images").checked = opts.includeImages !== false;

    // Extract preview or rich Canon Events Codex empty state
    const ex = snap.extracted;
    const stepText = snap.activeStep && snap.activeStep !== "unknown" ? snap.activeStep : "Auto-detect";
    $("extract-summary").innerHTML = ex
      ? `<div class="card story-card">
          ${ex.coverUrl ? `<img class="cov" src="${ex.coverUrl}" alt="Cover">` : ""}
          <div class="sinfo">
            <div class="ctitle">${esc(ex.storyName)}</div>
            <div class="cmeta">Extracted from <b>${esc(ex.sourcePlatform)}</b></div>
            <div class="chips">
              <span>Intro ${ex.introLen}c</span>
              <span>Prompt ${ex.promptLen}c</span>
              <span>${ex.scenariosCount} Scen</span>
              <span>${ex.kbsCount} KB</span>
              <span>${ex.charactersCount} Cast</span>
              <span>${ex.slashCount} /cmd</span>
              <span>${ex.tagsCount} Tags</span>
              <span>${ex.imagesCount} Img</span>
            </div>
            <div class="row" style="margin-top:8px;">
              <button class="pri sm" id="btn-exp-zip">Download .ZIP (${ex.imagesCount} img)</button>
              <button class="sec sm" id="btn-exp-json">.JSON</button>
            </div>
            <div class="grid2" style="margin-top:6px;">
              <button class="sec sm" id="btn-exp-copy">Copy JSON</button>
              <button class="sec sm" id="btn-exp-send">Send to Import</button>
            </div>
          </div>
        </div>`
      : `<div class="empty-codex">
          <img src="../assets/extract_codex.webp" alt="Canon Codex">
          <b>Extract ${esc(p.name)} Story</b>
          <span class="step-pill">Detected step: ${esc(stepText)}</span>
          <div class="cmeta">Pulls your open story into a universal <b>Canon v2 .json</b> or complete <b>.zip</b> archive with all images &amp; KAGESEKAI bundle.</div>
          <div class="chips" style="justify-content:center;">
            <span>Profile</span><span>Prompt</span><span>Scenarios</span><span>Media</span><span>KBs</span><span>Slash</span><span>Tags</span>
          </div>
        </div>`;

    $("btn-exp-zip")?.addEventListener("click", () => rpc("exportZip"));
    $("btn-exp-json")?.addEventListener("click", () => rpc("exportJson"));
    $("btn-exp-copy")?.addEventListener("click", () => rpc("copyExtractedJson"));
    $("btn-exp-send")?.addEventListener("click", () => {
      rpc("sendExtractedToImport");
      switchTab("import");
    });

    // Tools inspect
    if (snap.lastInspect) {
      $("diag-box").open = true;
      $("inspect-out").style.display = "block";
      $("inspect-out").textContent = snap.lastInspect.slice(0, 3500);
      $("btn-inspect-copy").disabled = false;
    } else {
      $("inspect-out").style.display = "none";
      $("btn-inspect-copy").disabled = true;
    }

    // Progress & Logs
    $("prog-fill").style.width = `${snap.progressPct || 0}%`;
    const logs = snap.ui?.log || [];
    $("log-sum").textContent = `Activity Log (${logs.length})`;
    $("logs-list").innerHTML = logs.slice(-80).map((l) => `<div class="l ${l.kind}">${esc(l.line)}</div>`).join("") || '<div class="cmeta">No activity yet.</div>';
    const last = logs[logs.length - 1];
    $("last-log").className = `last ${last?.kind || ""}`;
    $("last-log").textContent = last ? last.line : "Ready.";
    updateGuidedHint(logs);
  }

  function switchTab(tab) {
    currentTab = tab;
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.id === `pane-${tab}`));
    $("sticky-import-bar").style.display = tab === "import" ? "flex" : "none";
    updateGuidedHint(snap?.ui?.log || []);
  }

  async function refresh() {
    const res = await rpc("getSnapshot");
    if (res?.ok) {
      connected = true;
      snap = res;
    } else {
      connected = false;
      snap = null;
    }
    render();
  }

  // Wire static UI
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("btn-refresh").addEventListener("click", refresh);
  $("btn-float").addEventListener("click", () => rpc("toggleFloating"));

  const drop = $("drop-zone");
  const fileInp = $("file-input");
  fileInp.addEventListener("change", (e) => { if (e.target.files?.length) sendFiles(e.target.files); e.target.value = ""; });
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) sendFiles(e.dataTransfer.files); });

  $("btn-paste").addEventListener("click", () => { $("paste-modal").classList.add("open"); $("paste-ta").focus(); });
  $("btn-paste-cancel").addEventListener("click", () => $("paste-modal").classList.remove("open"));
  $("btn-paste-ok").addEventListener("click", async () => {
    const txt = $("paste-ta").value.trim();
    if (!txt) return;
    const r = await rpc("pasteJson", { text: txt });
    if (r?.ok) { $("paste-ta").value = ""; $("paste-modal").classList.remove("open"); refresh(); }
  });

  $("btn-clear").addEventListener("click", () => rpc("clearQueue"));
  $("btn-prev").addEventListener("click", () => snap && rpc("selectStory", { index: (snap.selectedIndex - 1 + snap.queueSummary.length) % snap.queueSummary.length }));
  $("btn-next").addEventListener("click", () => snap && rpc("selectStory", { index: (snap.selectedIndex + 1) % snap.queueSummary.length }));
  $("queue-select").addEventListener("change", (e) => rpc("selectStory", { index: parseInt(e.target.value, 10) || 0 }));

  $("btn-fill-all").addEventListener("click", () => rpc("fillAll"));
  $("btn-fill-cur").addEventListener("click", () => rpc("fillStep", { step: "current" }));
  $("btn-stop").addEventListener("click", () => rpc("stop"));

  $("chk-include-images").addEventListener("change", (e) => rpc("setOption", { key: "includeImages", value: e.target.checked }));
  $("btn-ext-all").addEventListener("click", () => rpc("extractAll"));
  $("btn-ext-cur").addEventListener("click", () => rpc("extractCurrent"));

  $("btn-inspect").addEventListener("click", () => rpc("inspectDom"));
  $("btn-inspect-copy").addEventListener("click", () => snap?.lastInspect && navigator.clipboard.writeText(snap.lastInspect));
  $("btn-ai-md").addEventListener("click", () => rpc("downloadAiConverter"));
  $("btn-template").addEventListener("click", () => rpc("downloadTemplate"));
  $("btn-reset").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.classList.add("armed"); b.textContent = "Confirm Reset"; return; }
    b.dataset.armed = "";
    b.classList.remove("armed");
    b.textContent = "Reset Cache";
    await rpc("resetAll");
    refresh();
  });
  $("btn-log-clear").addEventListener("click", () => rpc("clearLog"));

  // Live state pushes from active tab
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.action === "SP_STATE_PUSH" && msg.payload) {
      connected = true;
      snap = msg.payload;
      render();
    }
  });

  // Auto-sync when user switches tabs or reloads
  chrome.tabs.onActivated?.addListener(() => setTimeout(refresh, 150));
  chrome.tabs.onUpdated?.addListener((_id, info) => { if (info.status === "complete") setTimeout(refresh, 300); });

  refresh();
})();
