// Video Snap - background service worker
// Saves frames sent by the content script, remembers the folder picked in a
// one-time Save As dialog, numbers files 1, 2, 3..., and handles the shortcut.

const DEFAULTS = { enabled: true, folder: "VideoSnaps", format: "png", naming: "number", pickNext: false };

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(DEFAULTS);
  await chrome.storage.sync.set(cur);
  updateBadge(cur.enabled);
});

chrome.runtime.onStartup.addListener(async () => {
  const { enabled } = await chrome.storage.sync.get(DEFAULTS);
  updateBadge(enabled);
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.enabled) updateBadge(changes.enabled.newValue);
});

function updateBadge(enabled) {
  chrome.action.setBadgeText({ text: enabled ? "ON" : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#e53935" });
}

// ---------- path helpers ----------
const slash = (p) => (p || "").replace(/\\/g, "/").replace(/\/+$/, "");
const norm = (p) => slash(p).toLowerCase();
const dirname = (p) => slash(p).replace(/\/[^/]*$/, "");
const basename = (p) => slash(p).replace(/^.*\//, "");

// Folder is relative to Downloads. "" means Downloads itself.
function cleanFolder(folder) {
  return slash(folder)
    .split("/")
    .map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, "").trim())
    .filter((p) => p && p !== "." && p !== "..")
    .join("/");
}
const joinPath = (folder, name) => (folder ? `${folder}/${name}` : name);

// Accepts "oosd\unit 3", "Downloads\oosd\unit 3" or a full path pasted from
// File Explorer like "C:\Users\me\Downloads\oosd\unit 3".
async function parseFolderInput(value) {
  let p = slash(String(value || "").trim().replace(/^["']|["']$/g, ""));
  const isAbsolute = /^[a-z]:\//i.test(p) || p.startsWith("//");

  if (isAbsolute) {
    const { downloadsRoot } = await chrome.storage.local.get("downloadsRoot");
    if (downloadsRoot && (norm(p) === norm(downloadsRoot) || norm(p).startsWith(norm(downloadsRoot) + "/"))) {
      p = p.slice(slash(downloadsRoot).length + 1);
    } else {
      const i = norm(p).lastIndexOf("/downloads");
      const after = i >= 0 ? p.slice(i + "/downloads".length) : null;
      if (after === null || (after && !after.startsWith("/"))) {
        return { error: "That folder isn't inside Downloads. Browsers only let extensions save inside Downloads." };
      }
      p = after.slice(1);
    }
  } else {
    p = p.replace(/^downloads(\/|$)/i, "");
  }
  return { folder: cleanFolder(p) };
}

// ---------- numbering ----------
async function getCounters() {
  const { counters = {} } = await chrome.storage.local.get("counters");
  return counters;
}

async function setCounter(folder, last) {
  const counters = await getCounters();
  const key = norm(folder);
  counters[key] = { ...(counters[key] || {}), last };
  await chrome.storage.local.set({ counters });
}

// Next free number in a folder: one past the highest of the stored counter and
// any numbered snapshot this browser downloaded there that still exists.
async function nextNumber(folder) {
  const counters = await getCounters();
  const c = counters[norm(folder)] || { last: 0 };
  let max = c.last || 0;

  const { downloadsRoot } = await chrome.storage.local.get("downloadsRoot");
  const query = { filenameRegex: "[\\\\/]\\d+\\.(png|jpg)$", exists: true, limit: 2000 };
  if (c.since) query.startedAfter = c.since;
  const items = await chrome.downloads.search(query);
  for (const it of items) {
    const dir = norm(dirname(it.filename));
    const match = downloadsRoot
      ? dir === norm(joinPath(downloadsRoot, folder))
      : folder && dir.endsWith("/" + norm(folder));
    if (match) max = Math.max(max, parseInt(basename(it.filename), 10));
  }
  return max + 1;
}

// ---------- learning where Downloads is and which folder was picked ----------
async function relativeToDownloads(absDir) {
  const { downloadsRoot } = await chrome.storage.local.get("downloadsRoot");
  if (!downloadsRoot) return null;
  const d = slash(absDir), r = slash(downloadsRoot);
  if (norm(d) === norm(r)) return "";
  if (norm(d).startsWith(norm(r) + "/")) return d.slice(r.length + 1);
  return null;
}

// Find the Downloads folder by saving a tiny file there and deleting it again.
async function probeDownloadsRoot() {
  const id = await chrome.downloads.download({
    url: "data:text/plain,video-snap",
    filename: `video-snap-probe-${Date.now()}.txt`,
    conflictAction: "uniquify",
    saveAs: false,
  });
  const item = await waitDone(id);
  if (item && item.state === "complete") {
    await chrome.storage.local.set({ downloadsRoot: dirname(item.filename) });
    await chrome.downloads.removeFile(id).catch(() => {});
  }
  await chrome.downloads.erase({ id }).catch(() => {});
}

function waitDone(id) {
  return new Promise((resolve) => {
    const check = async () => {
      const [it] = await chrome.downloads.search({ id });
      if (!it || it.state !== "in_progress") {
        chrome.downloads.onChanged.removeListener(listener);
        resolve(it);
      }
    };
    const listener = (d) => { if (d.id === id && d.state) check(); };
    chrome.downloads.onChanged.addListener(listener);
    check();
  });
}

// Pending snapshot downloads, keyed by download id (kept in storage so they
// survive the worker sleeping while Save As is open).
async function getPending() {
  const { pendings = {} } = await chrome.storage.local.get("pendings");
  return pendings;
}
async function addPending(id, info) {
  const pendings = await getPending();
  pendings[id] = info;
  await chrome.storage.local.set({ pendings });
}
async function takePending(id) {
  const pendings = await getPending();
  const info = pendings[id];
  if (info) {
    delete pendings[id];
    await chrome.storage.local.set({ pendings });
  }
  return info;
}

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state && delta.state.current !== "in_progress") handleDone(delta.id);
});

const handled = new Set();
async function handleDone(id) {
  if (handled.has(id)) return;
  handled.add(id);
  const pending = await takePending(id);
  if (!pending) return;
  const [item] = await chrome.downloads.search({ id });

  if (!item || item.state !== "complete") {
    const cancelled = item && item.error === "USER_CANCELED";
    notifyTab(pending.tabId, cancelled ? "Save cancelled" : "Snapshot failed to save" + (item && item.error ? ` (${item.error})` : ""), !cancelled);
    return;
  }

  await chrome.storage.local.set({ lastSaved: { id: item.id, path: item.filename } });
  const where = item.filename.replace(/\//g, "\\");

  if (!pending.pick) {
    // A silent save tells us where Downloads is, for free.
    const rel = norm(joinPath(pending.folder, pending.name));
    const abs = slash(item.filename);
    if (norm(abs).endsWith("/" + rel)) {
      await chrome.storage.local.set({ downloadsRoot: abs.slice(0, abs.length - rel.length - 1) });
    }

    // Did it land in the folder we asked for? If not, the browser's own
    // "ask where to save each file" setting put up a Save As dialog.
    const { downloadsRoot } = await chrome.storage.local.get("downloadsRoot");
    const dir = norm(dirname(abs));
    const wanted = pending.folder ? "/" + norm(pending.folder) : "";
    const inFolder = downloadsRoot
      ? dir === norm(joinPath(downloadsRoot, pending.folder))
      : !wanted || dir.endsWith(wanted);
    await chrome.storage.local.set({ askDetected: !inFolder });

    notifyTab(
      pending.tabId,
      inFolder
        ? `Saved: ${where}`
        : `Saved: ${where}. Brave asked where to save because its "Ask where to save each file" setting is on. Turn it off to save automatically.`,
      !inFolder,
      item.id
    );
    return;
  }

  // The one-time Save As: remember the folder the user picked.
  const { downloadsRoot } = await chrome.storage.local.get("downloadsRoot");
  if (!downloadsRoot) await probeDownloadsRoot();
  const rel = await relativeToDownloads(dirname(item.filename));
  if (rel === null) {
    notifyTab(pending.tabId, `Saved: ${where}. Auto-save only works inside Downloads, so pick a folder there.`, true, item.id);
    return;
  }
  await chrome.storage.sync.set({ folder: rel });
  const base = basename(item.filename).replace(/\.[^.]+$/, "");
  const counters = await getCounters();
  counters[norm(rel)] = /^\d+$/.test(base)
    ? { last: parseInt(base, 10), since: new Date(Date.now() - 1000).toISOString() }
    : { last: 0 };
  await chrome.storage.local.set({ counters });
  notifyTab(pending.tabId, `Saved: ${where}. Next snaps go to this folder automatically.`, false, item.id);
}

function notifyTab(tabId, text, isError, downloadId) {
  if (tabId != null) chrome.tabs.sendMessage(tabId, { type: "toast", text, isError, downloadId }).catch(() => {});
}

// ---------- saving ----------
// Saves run one at a time so two quick clicks never get the same number.
let queue = Promise.resolve();
function enqueue(fn) {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}

async function saveFrame(msg, tabId) {
  const s = await chrome.storage.sync.get(DEFAULTS);
  const folder = cleanFolder(s.folder);
  const ext = msg.ext === "jpg" ? "jpg" : "png";
  const pick = !!s.pickNext;

  let name = msg.filename, n = null;
  if (s.naming === "number") {
    n = await nextNumber(folder);
    name = `${n}.${ext}`;
  }

  if (pick) await chrome.storage.sync.set({ pickNext: false });
  const id = await chrome.downloads.download({
    url: msg.dataUrl,
    filename: joinPath(folder, name),
    conflictAction: "uniquify",
    saveAs: pick,
  });
  await addPending(id, { pick, folder, name, tabId });
  // A small file can finish before it was recorded as pending; catch that here.
  const [now] = await chrome.downloads.search({ id });
  if (now && now.state !== "in_progress") handleDone(id);
  if (n != null && !pick) await setCounter(folder, n);

  return pick
    ? { ok: true, message: "Pick a folder. Later snaps will save there automatically." }
    : { ok: true, quiet: true }; // the full path is shown once the file is written
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "save-frame") {
    enqueue(() => saveFrame(msg, sender.tab && sender.tab.id))
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  // Fallback for videos that block canvas reads (cross-origin):
  // screenshot the visible tab; the content script crops it to the video.
  if (msg.type === "capture-tab") {
    chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError) sendResponse({ ok: false, error: chrome.runtime.lastError.message });
      else sendResponse({ ok: true, dataUrl });
    });
    return true;
  }

  if (msg.type === "set-folder") {
    (async () => {
      const r = await parseFolderInput(msg.value);
      if (r.error) return sendResponse({ ok: false, error: r.error });
      await chrome.storage.sync.set({ folder: r.folder, pickNext: false });
      sendResponse({ ok: true, folder: r.folder });
    })();
    return true;
  }

  if (msg.type === "show-file") {
    chrome.storage.local.get("lastSaved", ({ lastSaved }) => {
      const id = msg.id != null ? msg.id : lastSaved && lastSaved.id;
      if (id != null) chrome.downloads.show(id);
      else chrome.downloads.showDefaultFolder();
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "restart-numbering") {
    (async () => {
      const s = await chrome.storage.sync.get(DEFAULTS);
      const counters = await getCounters();
      counters[norm(cleanFolder(s.folder))] = { last: 0, since: new Date().toISOString() };
      await chrome.storage.local.set({ counters });
      sendResponse({ ok: true });
    })();
    return true;
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "take-snapshot") return;
  const { enabled } = await chrome.storage.sync.get(DEFAULTS);
  if (!enabled) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id != null) chrome.tabs.sendMessage(tab.id, { type: "snap-best" }).catch(() => {});
});
