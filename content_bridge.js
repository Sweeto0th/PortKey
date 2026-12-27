// Canon Events Story Porter — Isolated World Bridge
// Bridges MAIN-world panel <-> MV3 background service worker, toolbar popup & Side Panel.
(() => {
  if (window.__CANON_BRIDGE_READY) return;
  window.__CANON_BRIDGE_READY = true;

  function getAssets() {
    return {
      logo: chrome.runtime.getURL("assets/logo.png"),
      heroBg: chrome.runtime.getURL("assets/hero_bg.webp"),
      portalDrop: chrome.runtime.getURL("assets/portal_drop.webp"),
      extractCodex: chrome.runtime.getURL("assets/extract_codex.webp"),
      toolsCrest: chrome.runtime.getURL("assets/tools_crest.webp"),
      sidebarBg: chrome.runtime.getURL("assets/sidebar_bg.jpg"),
      dropBanner: chrome.runtime.getURL("assets/drop_portal_banner.jpg"),
      aiSpark: chrome.runtime.getURL("assets/ai_spark.png")
    };
  }

  function pushAssets() {
    window.postMessage({ __canonBridge: true, type: "ASSETS_READY", assets: getAssets() }, "*");
  }

  // Push extension asset URLs immediately (and on demand when MAIN asks)
  pushAssets();
  setTimeout(pushAssets, 200);

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__canonBridge !== true) return;

    if (data.type === "ASSETS_REQ") {
      pushAssets();
      return;
    }

    if (data.type === "OPEN_SIDEPANEL") {
      try {
        chrome.runtime.sendMessage({ action: "CANON_OPEN_SIDEPANEL" }, () => {
          void chrome.runtime.lastError;
        });
      } catch (_) {}
      return;
    }

    if (data.type === "SP_STATE_PUSH") {
      try {
        chrome.runtime.sendMessage({ action: "SP_STATE_PUSH", payload: data.payload }, () => {
          void chrome.runtime.lastError;
        });
      } catch (_) {}
      return;
    }

    if (data.type === "FETCH_IMAGE") {
      const reqId = data.id;
      const url = data.url;
      try {
        chrome.runtime.sendMessage({ action: "CANON_FETCH_BLOB", url }, (res) => {
          const err = chrome.runtime.lastError;
          window.postMessage(
            {
              __canonBridge: true,
              type: "FETCH_IMAGE_RES",
              id: reqId,
              ok: !err && !!res?.ok,
              base64: res?.base64 || null,
              mime: res?.mime || null,
              error: err ? err.message : res?.error || null
            },
            "*"
          );
        });
      } catch (err) {
        window.postMessage(
          {
            __canonBridge: true,
            type: "FETCH_IMAGE_RES",
            id: reqId,
            ok: false,
            error: err?.message || String(err)
          },
          "*"
        );
      }
    }
  });

  // Relay popup & Side Panel commands -> MAIN world panel
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.action) return false;

    if (msg.action === "POPUP_TOGGLE_PANEL") {
      window.postMessage({ __canonBridge: true, type: "TOGGLE_PANEL" }, "*");
      sendResponse({ ok: true });
      return false;
    }

    if (msg.action === "POPUP_SHOW_TAB") {
      window.postMessage({ __canonBridge: true, type: "SHOW_TAB", tab: msg.tab || "import" }, "*");
      sendResponse({ ok: true });
      return false;
    }

    if (msg.action === "POPUP_PING") {
      const reqId = "ping_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      let done = false;
      const onReply = (ev) => {
        if (ev.source !== window || !ev.data || ev.data.__canonBridge !== true) return;
        if (ev.data.type !== "PING_RES" || ev.data.id !== reqId) return;
        done = true;
        window.removeEventListener("message", onReply);
        sendResponse(ev.data.payload || { ok: true });
      };
      window.addEventListener("message", onReply);
      window.postMessage({ __canonBridge: true, type: "PING_REQ", id: reqId }, "*");
      setTimeout(() => {
        if (!done) {
          window.removeEventListener("message", onReply);
          sendResponse({ ok: true, url: location.href, panelReady: false });
        }
      }, 450);
      return true;
    }

    if (msg.action === "SP_RPC") {
      const reqId = "rpc_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      let done = false;
      const timeoutMs = msg.cmd === "fillAll" || msg.cmd === "extractAll" || msg.cmd === "loadFilesBase64" ? 180000 : 12000;
      const onReply = (ev) => {
        if (ev.source !== window || !ev.data || ev.data.__canonBridge !== true) return;
        if (ev.data.type !== "SP_RPC_RES" || ev.data.id !== reqId) return;
        done = true;
        window.removeEventListener("message", onReply);
        sendResponse(ev.data.result || { ok: false, error: "Empty RPC reply" });
      };
      window.addEventListener("message", onReply);
      window.postMessage(
        {
          __canonBridge: true,
          type: "SP_RPC_REQ",
          id: reqId,
          cmd: msg.cmd,
          payload: msg.payload || {}
        },
        "*"
      );
      setTimeout(() => {
        if (!done) {
          window.removeEventListener("message", onReply);
          sendResponse({ ok: false, error: "RPC timeout — refresh the tab (F5)." });
        }
      }, timeoutMs);
      return true;
    }

    return false;
  });
})();
