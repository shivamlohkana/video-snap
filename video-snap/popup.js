const DEFAULTS = { enabled: true, folder: "VideoSnaps", format: "png", naming: "number", pickNext: false };
const $ = (id) => document.getElementById(id);
const win = (p) => p.replace(/\//g, "\\");

function status(text, isError) {
  $("status").textContent = text || "";
  $("status").className = "status" + (isError ? " err" : "");
}

async function show() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  const { downloadsRoot, lastSaved, askDetected } = await chrome.storage.local.get(["downloadsRoot", "lastSaved", "askDetected"]);

  $("enabled").checked = s.enabled;
  $("format").value = s.format;
  $("naming").value = s.naming;

  $("folderPath").textContent = downloadsRoot
    ? win(downloadsRoot + (s.folder ? "/" + s.folder : ""))
    : "Downloads" + (s.folder ? "\\" + win(s.folder) : "");
  if (document.activeElement !== $("folderInput")) $("folderInput").value = win(s.folder || "");

  $("lastFile").textContent = lastSaved ? "Last snapshot: " + win(lastSaved.path).replace(/^.*\\/, "") : "";
  $("warn").style.display = askDetected ? "block" : "none";
}

show();
chrome.storage.onChanged.addListener(show);

// The old "pick with Save As" mode is replaced by the folder box.
chrome.storage.sync.set({ pickNext: false });

$("enabled").addEventListener("change", (e) => chrome.storage.sync.set({ enabled: e.target.checked }));
$("format").addEventListener("change", (e) => chrome.storage.sync.set({ format: e.target.value }));
$("naming").addEventListener("change", (e) => chrome.storage.sync.set({ naming: e.target.value }));

$("change").addEventListener("click", () => {
  $("edit").hidden = !$("edit").hidden;
  if (!$("edit").hidden) { $("folderInput").focus(); $("folderInput").select(); }
});

// The popup saves the folder itself (no round trip to the background worker),
// so this works even if the worker is asleep or still running older code.
async function saveFolder() {
  try {
    const res = await parseFolderInput($("folderInput").value);
    if (res.error) return status(res.error, true);
    await chrome.storage.sync.set({ folder: res.folder, pickNext: false });
    $("edit").hidden = true;
    status("Saved. Every snapshot now goes to Downloads" + (res.folder ? "\\" + win(res.folder) : "") + ", no questions asked.");
  } catch (e) {
    status("Couldn't set that folder: " + ((e && e.message) || e), true);
  }
}
$("saveFolder").addEventListener("click", saveFolder);
$("folderInput").addEventListener("keydown", (e) => { if (e.key === "Enter") saveFolder(); });

$("open").addEventListener("click", () => chrome.runtime.sendMessage({ type: "show-file" }));

$("restart").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "restart-numbering" }, () => status("Next snapshot will be 1."));
});

$("openSettings").addEventListener("click", () => chrome.tabs.create({ url: "chrome://settings/downloads" }));
