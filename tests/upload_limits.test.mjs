import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  MAX_ZIP_UPLOAD_BYTES,
  MAX_ZIP_UPLOAD_MB,
  validateZipFile,
} from "../src/utils/uploadLimits.js";

test("ZIP upload limit constant is 100 MB", () => {
  assert.equal(MAX_ZIP_UPLOAD_MB, 100);
  assert.equal(MAX_ZIP_UPLOAD_BYTES, 100 * 1024 * 1024);
});

test("validateZipFile accepts ZIPs below 50 MB, between 50-100 MB, and exactly 100 MB", () => {
  for (const size of [
    25 * 1024 * 1024,
    75 * 1024 * 1024,
    100 * 1024 * 1024,
  ]) {
    const res = validateZipFile({ name: "repo.zip", size });
    assert.equal(res.valid, true);
    assert.equal(res.error, null);
  }
});

test("validateZipFile rejects ZIPs exceeding 100 MB and non-ZIP files", () => {
  const overLimit = validateZipFile({
    name: "huge.zip",
    size: 100 * 1024 * 1024 + 1,
  });
  assert.equal(overLimit.valid, false);
  assert.equal(overLimit.error, "ZIP files must be 100 MB or smaller.");

  const nonZip = validateZipFile({ name: "repo.tar.gz", size: 1024 });
  assert.equal(nonZip.valid, false);
  assert.match(nonZip.error, /\.zip/i);
});

test("UploadForm displays 100 MB limit and delegates to shared validateZipFile", () => {
  const source = fs.readFileSync(
    new URL("../src/components/UploadForm.jsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /MAX_ZIP_UPLOAD_MB/);
  assert.doesNotMatch(source, /50\s*\*\s*1024\s*\*\s*1024/);
  assert.doesNotMatch(source, /up to 50 MB/);
});
