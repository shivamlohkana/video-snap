// Video Snap - folder/path helpers shared by the background worker and the popup.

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
