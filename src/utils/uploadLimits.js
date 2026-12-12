export const MAX_ZIP_UPLOAD_MB = 100;
export const MAX_ZIP_UPLOAD_BYTES = MAX_ZIP_UPLOAD_MB * 1024 * 1024;
// Reserve headroom for uncompressed STORE ZIP headers when packaging a folder client-side
export const MAX_FOLDER_PAYLOAD_BYTES = 95 * 1024 * 1024;

export function validateZipFile(file) {
  if (!file || typeof file.name !== "string" || !file.name.toLowerCase().endsWith(".zip")) {
    return {
      valid: false,
      error: "Only .zip archives or repository folders are supported.",
    };
  }
  if (typeof file.size === "number" && file.size > MAX_ZIP_UPLOAD_BYTES) {
    return {
      valid: false,
      error: `ZIP files must be ${MAX_ZIP_UPLOAD_MB} MB or smaller.`,
    };
  }
  return { valid: true, error: null };
}
