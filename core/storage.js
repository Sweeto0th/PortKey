// Canon Events Story Porter — IndexedDB + UI State Persistence
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});

  const DB_NAME = "canon-events-porter";
  const DB_VERSION = 1;
  const UI_KEY = "__canon_porter_ui_v1";

  let dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("media")) db.createObjectStore("media", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function withStore(storeName, mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let req;
      try {
        req = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(req instanceof IDBRequest ? req.result : req);
      tx.onerror = () => reject(tx.error);
    });
  }

  const kvGet = (key) => withStore("kv", "readonly", (s) => s.get(key));
  const kvSet = (key, value) => withStore("kv", "readwrite", (s) => s.put(value, key));
  const kvDel = (key) => withStore("kv", "readwrite", (s) => s.delete(key));

  const mediaClear = () => withStore("media", "readwrite", (s) => s.clear());
  const mediaAll = () => withStore("media", "readonly", (s) => s.getAll());
  const mediaPutAll = (items) =>
    withStore("media", "readwrite", (s) => {
      (items || []).forEach((it) => {
        if (it && it.id) s.put(it);
      });
    });

  async function mediaForStory(storyKey) {
    const all = await mediaAll();
    if (!storyKey) return all;
    return all.filter((m) => m.storyKey === storyKey);
  }

  async function mediaReplaceStory(storyKey, items) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("media", "readwrite");
      const store = tx.objectStore("media");
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = (ev) => {
        const cur = ev.target.result;
        if (cur) {
          if (cur.value?.storyKey === storyKey) cur.delete();
          cur.continue();
        } else {
          (items || []).forEach((it) => {
            if (it && it.id) store.put(Object.assign({}, it, { storyKey }));
          });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function resetAll() {
    await kvDel("queue");
    await kvDel("selectedIndex");
    await kvDel("extracted");
    await kvDel("rawKageZip");
    await mediaClear();
    try {
      localStorage.removeItem(UI_KEY);
    } catch (_) {}
  }

  const DEFAULT_UI = {
    open: true,
    min: false,
    tab: "import",
    pos: null,
    opts: {
      kbMode: "priority",
      kbScope: "auto",
      includeRun2: true,
      prefixSlash: false,
      uploadCover: true,
      includeImages: true
    },
    log: []
  };

  function getUI() {
    try {
      const raw = JSON.parse(localStorage.getItem(UI_KEY) || "null");
      if (!raw || typeof raw !== "object") return { ...DEFAULT_UI, opts: { ...DEFAULT_UI.opts }, log: [] };
      return {
        ...DEFAULT_UI,
        ...raw,
        opts: { ...DEFAULT_UI.opts, ...(raw.opts || {}) },
        log: Array.isArray(raw.log) ? raw.log.slice(-200) : []
      };
    } catch (_) {
      return { ...DEFAULT_UI, opts: { ...DEFAULT_UI.opts }, log: [] };
    }
  }

  function setUI(patch) {
    const cur = getUI();
    const next = {
      ...cur,
      ...patch,
      opts: patch?.opts ? { ...cur.opts, ...patch.opts } : cur.opts
    };
    if (Array.isArray(next.log)) next.log = next.log.slice(-200);
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(next));
    } catch (_) {}
    return next;
  }

  CP.storage = {
    kvGet,
    kvSet,
    kvDel,
    mediaClear,
    mediaAll,
    mediaPutAll,
    mediaForStory,
    mediaReplaceStory,
    resetAll,
    getUI,
    setUI
  };
})();
