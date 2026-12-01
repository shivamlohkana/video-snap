// Video Snap - content script
// Adds a camera button to videos. On YouTube it sits in the player's control bar;
// on other sites it floats over the top-right corner of the video you hover.

(() => {
  if (window.__videoSnapLoaded) return;
  window.__videoSnapLoaded = true;

  const DEFAULTS = { enabled: true, folder: "VideoSnaps", format: "png", naming: "number", pickNext: false };
  let settings = { ...DEFAULTS };
  const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname);

  const CAMERA_SVG =
    '<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true">' +
    '<path fill="currentColor" d="M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9zm3 4.5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>';

  // ---------- settings ----------
  chrome.storage.sync.get(DEFAULTS, (s) => {
    settings = s;
    refresh();
  });
  chrome.storage.onChanged.addListener((changes) => {
    for (const k in changes) settings[k] = changes[k].newValue;
    refresh();
  });

  // ---------- helpers ----------
  function pad(n) { return String(n).padStart(2, "0"); }

  function fmtTime(sec) {
    sec = Math.floor(sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}h${pad(m)}m${pad(s)}s` : `${m}m${pad(s)}s`;
  }

  function pageTitle() {
    let t = document.title || location.hostname;
    t = t.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube$/, "");
    return t.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "video";
  }

  function buildName(video) {
    const ext = settings.format === "jpg" ? "jpg" : "png";
    const d = new Date();
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    return `${pageTitle()} @ ${fmtTime(video.currentTime)} (${stamp}).${ext}`;
  }

  let lastToast = null;
  function toast(text, isError, downloadId) {
    if (lastToast) lastToast.remove();
    const el = document.createElement("div");
    el.className = "vsnap-toast" + (isError ? " vsnap-toast-err" : "");
    el.textContent = text;
    if (downloadId != null) {
      el.classList.add("vsnap-toast-click");
      const link = document.createElement("span");
      link.className = "vsnap-toast-link";
      link.textContent = "Show in folder";
      el.appendChild(link);
      el.addEventListener("click", () => chrome.runtime.sendMessage({ type: "show-file", id: downloadId }));
    }
    (document.fullscreenElement || document.body).appendChild(el);
    lastToast = el;
    const ms = downloadId != null ? 4500 : 2200;
    setTimeout(() => el.classList.add("vsnap-toast-out"), ms);
    setTimeout(() => { el.remove(); if (lastToast === el) lastToast = null; }, ms + 500);
  }

  function flash(video) {
    const r = video.getBoundingClientRect();
    const el = document.createElement("div");
    el.className = "vsnap-flash";
    Object.assign(el.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    (document.fullscreenElement || document.body).appendChild(el);
    setTimeout(() => el.remove(), 350);
  }

  function send(msg) {
    return new Promise((resolve) => chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(res || { ok: false, error: "No response" });
    }));
  }

  // ---------- capture ----------
  function grabFromVideo(video) {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) throw new Error("Video has no frame yet");
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);
    // Throws SecurityError if the video is cross-origin without CORS.
    return settings.format === "jpg" ? c.toDataURL("image/jpeg", 0.95) : c.toDataURL("image/png");
  }

  // Fallback: screenshot the visible tab and crop to the video's box.
  async function grabFromTab(video) {
    document.documentElement.classList.add("vsnap-hide-ui");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const res = await send({ type: "capture-tab" });
    document.documentElement.classList.remove("vsnap-hide-ui");
    if (!res.ok) throw new Error(res.error || "Tab capture failed");

    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = res.dataUrl; });
    const r = video.getBoundingClientRect();
    const scale = img.width / window.innerWidth;
    const sx = Math.max(0, r.left * scale), sy = Math.max(0, r.top * scale);
    const sw = Math.min(img.width - sx, r.width * scale), sh = Math.min(img.height - sy, r.height * scale);
    const c = document.createElement("canvas");
    c.width = Math.round(sw); c.height = Math.round(sh);
    c.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return settings.format === "jpg" ? c.toDataURL("image/jpeg", 0.95) : c.toDataURL("image/png");
  }

  async function snap(video) {
    if (!video) return toast("No video found", true);
    let dataUrl;
    try {
      dataUrl = grabFromVideo(video);
    } catch (e) {
      // Only iframes' top-level tab can be captured, which is fine: captureVisibleTab
      // shows the whole tab. For iframes the crop is relative to the frame, so only
      // use the fallback in the top frame.
      if (window !== window.top) return toast("Can't capture this embedded video", true);
      try { dataUrl = await grabFromTab(video); }
      catch (e2) { return toast("Snapshot failed: " + e2.message, true); }
    }
    flash(video);
    const ext = settings.format === "jpg" ? "jpg" : "png";
    const res = await send({ type: "save-frame", dataUrl, ext, filename: buildName(video) });
    if (res.ok) { if (!res.quiet) toast(res.message || "Saved"); }
    else toast("Save failed: " + res.error, true);
  }

  function bestVideo() {
    const vids = [...document.querySelectorAll("video")].filter((v) => v.videoWidth && v.getBoundingClientRect().width > 50);
    if (!vids.length) return null;
    const playing = vids.filter((v) => !v.paused);
    const pool = playing.length ? playing : vids;
    return pool.sort((a, b) => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    })[0];
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "snap-best" && settings.enabled && window === window.top) snap(bestVideo());
    if (msg.type === "toast" && window === window.top) toast(msg.text, msg.isError, msg.downloadId);
  });

  // ---------- YouTube: button in the control bar ----------
  function ensureYouTubeButton() {
    document.querySelectorAll(".html5-video-player").forEach((player) => {
      // Put the button right before the Settings (gear) button, whatever group it's in.
      const settingsBtn = player.querySelector(".ytp-settings-button");
      const controls = player.querySelector(".ytp-right-controls");
      if (!settingsBtn && !controls) return;
      let btn = player.querySelector(".vsnap-yt-btn");
      if (!settings.enabled) { if (btn) btn.remove(); return; }
      if (btn) {
        if (settingsBtn && btn.nextElementSibling !== settingsBtn) settingsBtn.before(btn);
        return;
      }
      btn = document.createElement("button");
      btn.className = "ytp-button vsnap-yt-btn";
      btn.title = "Snapshot (Alt+Shift+S)";
      btn.setAttribute("aria-label", "Take snapshot");
      btn.innerHTML = CAMERA_SVG;
      btn.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        snap(player.querySelector("video"));
      });
      if (settingsBtn) settingsBtn.before(btn);
      else controls.insertBefore(btn, controls.firstChild);
    });
  }

  // ---------- Other sites: floating hover button ----------
  let floatBtn = null, hoverVideo = null, hideTimer = null;

  function getFloatBtn() {
    if (floatBtn) return floatBtn;
    floatBtn = document.createElement("button");
    floatBtn.className = "vsnap-float-btn";
    floatBtn.title = "Snapshot (Alt+Shift+S)";
    floatBtn.innerHTML = CAMERA_SVG;
    floatBtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      snap(hoverVideo);
    });
    floatBtn.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    floatBtn.addEventListener("mouseleave", scheduleHide);
    return floatBtn;
  }

  function placeFloat(video) {
    const btn = getFloatBtn();
    const host = document.fullscreenElement || document.body;
    if (btn.parentNode !== host) host.appendChild(btn);
    const r = video.getBoundingClientRect();
    btn.style.left = Math.max(0, r.right - 52) + "px";
    btn.style.top = Math.max(0, r.top + 12) + "px";
    btn.style.display = "flex";
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (floatBtn) floatBtn.style.display = "none"; }, 1200);
  }

  function videoUnderPoint(x, y) {
    for (const v of document.querySelectorAll("video")) {
      const r = v.getBoundingClientRect();
      if (r.width > 120 && r.height > 80 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
    }
    return null;
  }

  document.addEventListener("mousemove", (e) => {
    if (!settings.enabled || isYouTube) return;
    const v = videoUnderPoint(e.clientX, e.clientY);
    if (v) {
      hoverVideo = v;
      clearTimeout(hideTimer);
      placeFloat(v);
    } else if (floatBtn && floatBtn.style.display !== "none" && e.target !== floatBtn && !floatBtn.contains(e.target)) {
      scheduleHide();
    }
  }, { passive: true });

  window.addEventListener("scroll", () => { if (floatBtn) floatBtn.style.display = "none"; }, { passive: true });
  document.addEventListener("fullscreenchange", () => { if (floatBtn) floatBtn.style.display = "none"; });

  // ---------- keep things in sync ----------
  function refresh() {
    if (isYouTube) ensureYouTubeButton();
    if (!settings.enabled && floatBtn) floatBtn.style.display = "none";
  }

  if (isYouTube) {
    new MutationObserver(() => ensureYouTubeButton()).observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("yt-navigate-finish", ensureYouTubeButton);
  }
})();
