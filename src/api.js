const BASE_URL = import.meta.env.VITE_API_URL || "";
const DEFAULT_TIMEOUT_MS = 150_000;

async function request(path, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Request failed" }));
      throw new Error(err.detail || "Request failed");
    }

    return res.json();
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("The analysis request timed out. Try a smaller repository.");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function uploadRepo(file, { onUploadProgress } = {}) {
  const formData = new FormData();
  formData.append("file", file);

  if (typeof onUploadProgress !== "function") {
    return request("/api/upload", { method: "POST", body: formData });
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE_URL}/api/upload`);
    xhr.timeout = DEFAULT_TIMEOUT_MS;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onUploadProgress(pct);
      }
    };

    xhr.upload.onload = () => {
      onUploadProgress(100);
    };

    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = { detail: "Request failed" };
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        reject(new Error(data?.detail || "Request failed"));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Could not reach the Minus One backend."));
    };

    xhr.ontimeout = () => {
      reject(new Error("The analysis request timed out. Try a smaller repository."));
    };

    xhr.send(formData);
  });
}

export async function uploadGithubUrl(url) {
  return request("/api/upload/github", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ github_url: url }),
  });
}

export async function getAnalysis(sessionId) {
  return request(`/api/analysis/${encodeURIComponent(sessionId)}`);
}

export async function getFileIndex(sessionId) {
  return request(`/api/analysis/${encodeURIComponent(sessionId)}/files`, {}, 30_000);
}

export async function getSourceFile(sessionId, path) {
  return request(
    `/api/analysis/${encodeURIComponent(sessionId)}/source?path=${encodeURIComponent(path)}`,
    {},
    30_000,
  );
}

export async function getHealth(sessionId) {
  return request(`/api/insights/${encodeURIComponent(sessionId)}/health`, {}, 30_000);
}

export async function getImpact(sessionId, nodeId) {
  return request(`/api/insights/${encodeURIComponent(sessionId)}/impact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_id: nodeId }),
  }, 30_000);
}

export async function getCallgraph(sessionId) {
  return request(`/api/insights/${encodeURIComponent(sessionId)}/callgraph`, {}, 30_000);
}

export async function askAI(sessionId, question) {
  return request("/api/ai/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId, question }),
  }, 60_000);
}
