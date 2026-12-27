(() => {
  const PLATFORMS = [
    { name: "OOC.ai", re: /(^|\.)ooc\.ai$/i },
    { name: "KAGESEKAI", re: /(^|\.)kagesekai\.ai$/i },
    { name: "ISEKAI ZERO", re: /(^|\.)(isekaizero\.(ai|com)|isekai\.world)$/i },
    { name: "WAKU", re: /(^|\.)playwaku\.app$/i },
    { name: "EKA", re: /(^|\.)eka\.chat$/i }
  ];

  function detectFromUrl(url) {
    try {
      const host = new URL(url).hostname;
      return PLATFORMS.find((p) => p.re.test(host))?.name || null;
    } catch (_) {
      return null;
    }
  }

  let activeTab = null;

  function setStatus(name, url, state, ok) {
    document.getElementById("plat-name").textContent = name;
    document.getElementById("tab-url").textContent = url || "--";
    document.getElementById("conn-state").textContent = state;
    document.getElementById("conn-dot").classList.toggle("off", !ok);
    const dis = !ok;
    document.getElementById("btn-toggle").disabled = dis;
    document.getElementById("btn-open-import").disabled = dis;
    document.getElementById("btn-open-extract").disabled = dis;
  }

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab) {
      setStatus("No active tab", "", "Offline", false);
      return;
    }
    activeTab = tab;
    const url = tab.url || "";
    const plat = detectFromUrl(url);
    if (!plat) {
      setStatus("Unsupported site", url, "Open a creator tab", false);
      return;
    }
    chrome.tabs.sendMessage(tab.id, { action: "POPUP_PING" }, (res) => {
      if (chrome.runtime.lastError || !res) {
        setStatus(plat, url, "Refresh tab (F5)", false);
      } else {
        setStatus(res.platformName || plat, url, res.panelReady ? "Connected" : "Loading...", true);
      }
    });
  });

  function sendToTab(action, extra) {
    if (!activeTab?.id) return;
    chrome.tabs.sendMessage(activeTab.id, Object.assign({ action }, extra || {}), () => {
      window.close();
    });
  }

  document.getElementById("btn-sidepanel").addEventListener("click", async () => {
    try {
      if (chrome.sidePanel?.open && activeTab?.windowId) {
        await chrome.sidePanel.open({ windowId: activeTab.windowId });
      }
    } catch (_) {}
    window.close();
  });

  document.getElementById("btn-toggle").addEventListener("click", () => sendToTab("POPUP_TOGGLE_PANEL"));
  document.getElementById("btn-open-import").addEventListener("click", () => sendToTab("POPUP_SHOW_TAB", { tab: "import" }));
  document.getElementById("btn-open-extract").addEventListener("click", () => sendToTab("POPUP_SHOW_TAB", { tab: "extract" }));
})();
