// Canon Events Story Porter — Background Service Worker (MV3)
// Provides CORS-free image fetching for ZIP extraction & Side Panel control.

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.action) return false;

  if (msg.action === "CANON_OPEN_SIDEPANEL") {
    (async () => {
      try {
        const winId = msg.windowId || sender?.tab?.windowId;
        if (chrome.sidePanel?.open) {
          if (winId) {
            await chrome.sidePanel.open({ windowId: winId });
          } else if (sender?.tab?.id) {
            await chrome.sidePanel.open({ tabId: sender.tab.id });
          }
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: "Side Panel API unavailable in this browser." });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.action === "CANON_FETCH_BLOB") {
    const url = String(msg.url || "");
    if (!/^https?:\/\//i.test(url)) {
      sendResponse({ ok: false, error: "Unsupported URL scheme" });
      return false;
    }

    (async () => {
      try {
        const resp = await fetch(url, { credentials: "omit", cache: "force-cache" });
        if (!resp.ok) {
          sendResponse({ ok: false, error: `HTTP ${resp.status}` });
          return;
        }
        const mime = resp.headers.get("content-type") || "application/octet-stream";
        const buf = await resp.arrayBuffer();
        if (buf.byteLength === 0) {
          sendResponse({ ok: false, error: "Empty response" });
          return;
        }
        if (buf.byteLength > 15 * 1024 * 1024) {
          sendResponse({ ok: false, error: "Image > 15 MB skipped" });
          return;
        }
        sendResponse({ ok: true, base64: arrayBufferToBase64(buf), mime });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  return false;
});
