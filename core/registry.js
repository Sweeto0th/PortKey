// Canon Events Story Porter — Platform Registry & URL Detector
(() => {
  "use strict";
  const CP = (window.CanonPorter = window.CanonPorter || {});
  CP.PANEL_ID = "canon-porter-host";
  CP.VERSION = "1.11.0";

  const PLATFORMS = [
    {
      id: "ooc",
      name: "OOC.ai",
      badge: "OOC",
      color: "#d9468f",
      hosts: [/(^|\.)ooc\.ai$/i],
      creatorHints: [/create|maker|build|wizard|new-story|write|compose|draft|my-stor|creator/i],
      capabilities: { import: true, extract: true, images: true, scenarios: true, keywordBook: true, characters: false, slashCommands: true }
    },
    {
      id: "kagesekai",
      name: "KAGESEKAI",
      badge: "KAGE",
      color: "#7c5cff",
      hosts: [/(^|\.)kagesekai\.ai$/i],
      creatorHints: [/\/storylines\/[^/]+\/edit/i, /\/characters\/[^/]+\/edit/i, /\/storylines\/new/i],
      capabilities: { import: true, extract: true, images: true, scenarios: true, keywordBook: false, characters: true, slashCommands: false }
    },
    {
      id: "isekaizero",
      name: "ISEKAI ZERO",
      badge: "ISEKAI",
      color: "#0ea5e9",
      hosts: [/(^|\.)(isekaizero\.(ai|com)|isekai\.world)$/i],
      creatorHints: [/create|studio|edit|build|world|story|codex|character/i],
      capabilities: { import: true, extract: true, images: true, scenarios: true, keywordBook: true, characters: true, slashCommands: false }
    },
    {
      id: "waku",
      name: "WAKU",
      badge: "WAKU",
      color: "#f59e0b",
      hosts: [/(^|\.)playwaku\.app$/i],
      creatorHints: [/create|studio|edit|build|story|character|world/i],
      capabilities: { import: true, extract: true, images: true, scenarios: true, keywordBook: true, characters: true, slashCommands: false }
    },
    {
      id: "eka",
      name: "EKA",
      badge: "EKA",
      color: "#10b981",
      hosts: [/(^|\.)eka\.chat$/i],
      creatorHints: [/create|maker|build|wizard|new-story|write|compose|draft|my-stor|creator|studio|edit/i],
      capabilities: { import: true, extract: true, images: true, scenarios: true, keywordBook: true, characters: false, slashCommands: true }
    },
    {
      id: "generic",
      name: "Generic",
      badge: "WEB",
      color: "#64748b",
      hosts: [],
      creatorHints: [/create|edit|studio|build|story|write/i],
      capabilities: { import: true, extract: true, images: true, scenarios: false, keywordBook: false, characters: false, slashCommands: false }
    }
  ];

  const adapters = {};

  function detectPlatform(url = location.href) {
    try {
      const host = new URL(url).hostname;
      return PLATFORMS.find((p) => p.hosts.some((re) => re.test(host))) || PLATFORMS[PLATFORMS.length - 1];
    } catch (_) {
      return PLATFORMS[PLATFORMS.length - 1];
    }
  }

  function registerAdapter(id, adapter) {
    if (!id || !adapter) return;
    adapters[id] = adapter;
  }

  function getAdapter(id) {
    return adapters[id] || null;
  }

  function getActiveAdapter() {
    const plat = detectPlatform(location.href);
    return adapters[plat.id] || adapters.generic || null;
  }

  CP.registry = {
    PLATFORMS,
    detectPlatform,
    registerAdapter,
    getAdapter,
    getActiveAdapter
  };
})();
