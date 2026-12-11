// Experimental overlay mode: slides panel.html in from the left edge over the page.
(() => {
  if (window !== window.top || window.__spOverlay || !document.documentElement) return;
  if (document.contentType === "application/pdf") return;
  window.__spOverlay = true;

  const PANEL_URL = chrome.runtime.getURL("panel.html?overlay=1");
  const OPEN_MS = 150;
  const HIDE_MS = 280;
  let open = false, pinned = false, loaded = false, width = 240, push = true, savedPush = null, openTimer = 0, hideTimer = 0;

  const host = document.createElement("spaces-plus-overlay");
  host.style.cssText = "all:initial!important;position:fixed!important;inset:0 auto 0 0!important;width:0!important;height:100vh!important;z-index:2147483647!important;pointer-events:none!important;display:block!important;";
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .hot { position: fixed; top: 0; left: 0; bottom: 0; width: 6px; pointer-events: auto; z-index: 1; }
    .wrap {
      position: fixed; top: 0; left: 0; bottom: 0; width: var(--w, 240px); max-width: 90vw;
      pointer-events: none; z-index: 2; transform: translateX(-100%);
      transition: transform .16s cubic-bezier(.2, .8, .2, 1), box-shadow .16s ease;
    }
    .wrap.open {
      transform: translateX(0); pointer-events: auto;
      box-shadow: 4px 0 24px rgba(0, 0, 0, .24), 1px 0 0 rgba(0, 0, 0, .08);
    }
    .wrap.instant { transition: none; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: transparent; }
    .pin {
      position: absolute; top: 12px; left: 100%; width: 22px; height: 28px;
      display: grid; place-items: center; padding: 0; border: 0; cursor: pointer;
      border-radius: 0 7px 7px 0; background: rgba(28, 27, 34, .78); color: rgba(255, 255, 255, .78);
      box-shadow: 2px 1px 8px rgba(0, 0, 0, .2); opacity: 0; pointer-events: none;
      transition: opacity .15s, background .15s, color .15s;
    }
    .wrap.open .pin { opacity: 1; pointer-events: auto; }
    .pin:hover { background: rgba(28, 27, 34, .95); color: #fff; }
    .wrap.pinned .pin { background: #7448e8; color: #fff; }
    .pin svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    @media (prefers-reduced-motion: reduce) { .wrap, .pin { transition: none; } }
  `;

  const hot = document.createElement("div");
  hot.className = "hot";

  const wrap = document.createElement("div");
  wrap.className = "wrap";

  const frame = document.createElement("iframe");
  frame.allow = "clipboard-write";

  const pin = document.createElement("button");
  pin.className = "pin";
  pin.type = "button";
  const NS = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(NS, "svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", "M9.8 2.8 13.2 6.2l-1.4 1.4-.9-.3-2.5 2.5.4 2-1.2 1.2-2.2-2.2-2.6 2.6-.2-.2 2.6-2.6-2.2-2.2 1.2-1.2 2 .4 2.5-2.5-.3-.9z");
  icon.append(path);
  pin.append(icon);

  wrap.append(frame, pin);
  shadow.append(style, hot, wrap);

  // Shift the page right while pinned so the sidebar doesn't cover page content.
  function applyPush() {
    const root = document.documentElement;
    if (pinned && push && !document.fullscreenElement) {
      if (!savedPush) {
        savedPush = ["margin-left", "width", "box-sizing"].map((p) => [p, root.style.getPropertyValue(p), root.style.getPropertyPriority(p)]);
      }
      root.style.setProperty("margin-left", width + "px", "important");
      root.style.setProperty("width", `calc(100% - ${width}px)`, "important");
      root.style.setProperty("box-sizing", "border-box", "important");
    } else if (savedPush) {
      for (const [p, v, pri] of savedPush) v ? root.style.setProperty(p, v, pri) : root.style.removeProperty(p);
      savedPush = null;
    }
  }
  function setWidth(w) {
    width = Math.max(48, Math.min(520, Number(w) || 240));
    wrap.style.setProperty("--w", width + "px");
    applyPush();
  }
  // Leaving past the viewport's left edge (e.g. onto Chrome's vertical tab strip) should not close the overlay.
  const leftEdge = (e) => e.clientX <= 0 || (!e.relatedTarget && e.clientX <= 4);
  const reportOpen = (v) => chrome.runtime.sendMessage({ type: "overlayOpen", open: v }).catch(() => {});
  function clearHide() {
    clearTimeout(hideTimer);
    hideTimer = 0;
  }
  function openSoon() {
    clearTimeout(openTimer);
    openTimer = setTimeout(show, OPEN_MS);
  }
  function show(instant = false) {
    clearTimeout(openTimer);
    clearHide();
    if (!loaded) { frame.src = PANEL_URL; loaded = true; }
    if (instant && !open) {
      wrap.classList.add("instant");
      wrap.classList.add("open");
      void wrap.offsetWidth;
      wrap.classList.remove("instant");
    } else wrap.classList.add("open");
    if (!open) { open = true; reportOpen(true); }
  }
  function hide(silent = false) {
    clearTimeout(openTimer);
    clearHide();
    if (pinned) return;
    if (open) { open = false; if (!silent) reportOpen(false); }
    wrap.classList.remove("open");
  }
  function hideSoon() {
    if (pinned || hideTimer) return;
    hideTimer = setTimeout(hide, HIDE_MS);
  }
  function applyPinned(v) {
    pinned = !!v;
    wrap.classList.toggle("pinned", pinned);
    pin.title = pinned ? "Unpin sidebar" : "Pin sidebar open";
    applyPush();
    if (pinned) show();
  }

  hot.addEventListener("mouseenter", () => { if (open) clearHide(); else openSoon(); });
  hot.addEventListener("mouseleave", (e) => {
    clearTimeout(openTimer);
    if (open && !wrap.contains(e.relatedTarget) && !leftEdge(e)) hideSoon();
  });
  wrap.addEventListener("mouseenter", clearHide);
  wrap.addEventListener("mouseleave", (e) => { if (!leftEdge(e)) hideSoon(); });
  pin.addEventListener("click", () => {
    applyPinned(!pinned);
    chrome.storage.local.set({ overlayPinned: pinned }).catch(() => {});
  });

  // Moving over the page closes an unpinned overlay even if the pointer re-entered from outside via the iframe.
  // Ignore pointer positions inside the sidebar's width so moving right during the slide-in transition does not cancel clicks.
  const onMove = (e) => {
    if (!open || pinned) return;
    if (e.target === host || e.clientX <= width) clearHide();
    else hideSoon();
  };
  const onDown = (e) => { if (open && !pinned && e.target !== host && e.clientX > width) hide(); };
  const onVis = () => { if (document.hidden && !pinned) hide(true); };
  const onFs = () => {
    host.style.setProperty("display", document.fullscreenElement ? "none" : "block", "important");
    applyPush();
  };
  const onStorage = (c, area) => {
    if (area !== "local") return;
    if (c.settings) {
      const n = c.settings.newValue || {};
      if (n.mode !== "overlay") return destroy();
      push = n.overlayPush !== false;
      setWidth(n.dockWidth);
    }
    if (c.overlayPinned) {
      applyPinned(c.overlayPinned.newValue);
      if (!pinned) hide();
    }
  };
  const onMsg = (msg) => {
    if (msg === "openOverlay") return show(true);
    if (msg !== "toggleOverlay") return;
    if (open) {
      if (pinned) { applyPinned(false); chrome.storage.local.set({ overlayPinned: false }).catch(() => {}); }
      hide();
    } else show();
  };

  function destroy() {
    clearTimeout(openTimer);
    clearHide();
    pinned = false;
    applyPush();
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("visibilitychange", onVis);
    document.removeEventListener("fullscreenchange", onFs);
    chrome.storage.onChanged.removeListener(onStorage);
    chrome.runtime.onMessage.removeListener(onMsg);
    host.remove();
    window.__spOverlay = false;
  }

  chrome.storage.local.get(["settings", "overlayPinned"]).then(({ settings, overlayPinned }) => {
    if (settings?.mode !== "overlay") { window.__spOverlay = false; return; }
    push = settings.overlayPush !== false;
    setWidth(settings.dockWidth);
    applyPinned(overlayPinned);
    document.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("fullscreenchange", onFs);
    chrome.storage.onChanged.addListener(onStorage);
    chrome.runtime.onMessage.addListener(onMsg);
    onFs();
    document.documentElement.append(host);
    if (!pinned && !document.hidden) {
      chrome.runtime.sendMessage("shouldOpenOverlay").then((yes) => { if (yes) show(true); }).catch(() => {});
    }
  }).catch(() => { window.__spOverlay = false; });
})();
