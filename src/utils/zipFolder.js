// Pure-JS uncompressed (STORE) ZIP builder for folder uploads.
// Produces standard UTF-8 ZIP archives compatible with Python's zipfile module.

import {
  MAX_FOLDER_PAYLOAD_BYTES,
  MAX_ZIP_UPLOAD_BYTES,
  MAX_ZIP_UPLOAD_MB,
} from "./uploadLimits.js";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "__pycache__",
  ".venv",
  "venv",
  "env",
  ".env",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "vendor",
  ".tox",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".idea",
  ".vscode",
  "coverage",
  ".nyc_output",
]);

const MAX_FILES = 4500;
const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024;

// Precompute CRC-32 lookup table once
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function shouldSkipPath(relPath) {
  const parts = relPath.split("/").filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    if (SKIP_DIRS.has(parts[i]) || parts[i].startsWith(".")) return true;
  }
  const filename = parts[parts.length - 1] || "";
  if (!filename || filename === ".DS_Store" || filename === "Thumbs.db") return true;
  return false;
}

export async function packageFolderAsZip(entries) {
  const encoder = new TextEncoder();
  const filtered = [];
  const seen = new Set();
  let totalBytes = 0;

  for (const item of entries) {
    const rawPath = (item.relativePath || item.file.webkitRelativePath || item.file.name || "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");

    if (!rawPath || rawPath.includes("..") || rawPath.includes("\0")) continue;
    if (shouldSkipPath(rawPath)) continue;
    if (item.file.size > MAX_SINGLE_FILE_BYTES) continue;
    if (seen.has(rawPath)) continue;

    if (filtered.length >= MAX_FILES) {
      throw new Error("Folder exceeds the 4,500-file analysis limit. Upload a smaller folder or .zip.");
    }
    if (totalBytes + item.file.size > MAX_FOLDER_PAYLOAD_BYTES) {
      throw new Error(
        `Folder exceeds the ${MAX_ZIP_UPLOAD_MB} MB upload limit. Upload a compressed .zip archive instead.`
      );
    }

    seen.add(rawPath);
    totalBytes += item.file.size;
    filtered.push({ path: rawPath, file: item.file });
  }

  if (filtered.length === 0) {
    throw new Error("No analyzable files found in the selected folder.");
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { path, file } of filtered) {
    const nameBytes = encoder.encode(path);
    const dataBytes = new Uint8Array(await file.arrayBuffer());
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local file header (30 bytes + filename)
    const localHeader = new ArrayBuffer(30);
    const lv = new DataView(localHeader);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE (uncompressed)
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length

    localParts.push(new Uint8Array(localHeader), nameBytes, dataBytes);

    // Central directory header (46 bytes + filename)
    const centralHeader = new ArrayBuffer(46);
    const cv = new DataView(centralHeader);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, 0, true); // mod time
    cv.setUint16(14, 0x5421, true); // mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra len
    cv.setUint16(32, 0, true); // comment len
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset

    centralParts.push(new Uint8Array(centralHeader), nameBytes);
    offset += 30 + nameBytes.length + size;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, filtered.length, true);
  ev.setUint16(10, filtered.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blob = new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], {
    type: "application/zip",
  });
  if (blob.size > MAX_ZIP_UPLOAD_BYTES) {
    throw new Error(
      `Folder archive exceeds the ${MAX_ZIP_UPLOAD_MB} MB upload limit. Upload a compressed .zip archive instead.`
    );
  }

  const firstPart = filtered[0].path.split("/")[0] || "repository";
  return {
    zipFile: new File([blob], `${firstPart}.zip`, { type: "application/zip" }),
    fileCount: filtered.length,
    rootName: firstPart,
  };
}

export async function collectDroppedEntries(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entries.length === 0) {
    const files = Array.from(dataTransfer?.files || []);
    return { kind: "files", files };
  }

  // Single .zip file dropped directly
  if (
    entries.length === 1 &&
    entries[0].isFile &&
    entries[0].name.toLowerCase().endsWith(".zip")
  ) {
    const files = Array.from(dataTransfer.files || []);
    return { kind: "zip", files };
  }

  const collected = [];
  const readDirAll = (dirReader) =>
    new Promise((resolve, reject) => {
      const all = [];
      const readBatch = () => {
        dirReader.readEntries((batch) => {
          if (!batch.length) resolve(all);
          else {
            all.push(...batch);
            readBatch();
          }
        }, reject);
      };
      readBatch();
    });

  const walkEntry = async (entry, prefix) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) return;
      const children = await readDirAll(entry.createReader());
      for (const child of children) {
        await walkEntry(child, rel);
      }
    } else if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      collected.push({ relativePath: rel, file });
    }
  };

  for (const entry of entries) {
    await walkEntry(entry, "");
  }

  return { kind: "folder", entries: collected };
}
