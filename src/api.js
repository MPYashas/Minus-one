const RAW_BASE_URL = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
const NORMALIZED_HOST =
  RAW_BASE_URL && !RAW_BASE_URL.includes(".") && !/^https?:\/\//i.test(RAW_BASE_URL) && !RAW_BASE_URL.startsWith("localhost")
    ? `${RAW_BASE_URL}.onrender.com`
    : RAW_BASE_URL;
const BASE_URL =
  NORMALIZED_HOST && !/^https?:\/\//i.test(NORMALIZED_HOST)
    ? `https://${NORMALIZED_HOST}`
    : NORMALIZED_HOST;
const DEFAULT_TIMEOUT_MS = 150_000;
const UPLOAD_TIMEOUT_MS = 300_000;
const CLIENT_TOKEN_KEY = "minusone_client_token";
let ephemeralClientToken = null;

function generateSecureToken() {
  const cryptoApi = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error(
      "Secure session creation is unavailable in this browser because a cryptographic random generator is missing.",
    );
  }
  const arr = new Uint8Array(18);
  cryptoApi.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getClientToken() {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const existing = window.localStorage.getItem(CLIENT_TOKEN_KEY);
      if (existing && /^[A-Za-z0-9_.-]{16,128}$/.test(existing)) {
        return existing;
      }
      const created = generateSecureToken();
      window.localStorage.setItem(CLIENT_TOKEN_KEY, created);
      return created;
    }
  } catch (err) {
    if (err?.message?.includes("Secure session creation is unavailable")) {
      throw err;
    }
  }

  if (!ephemeralClientToken) {
    ephemeralClientToken = generateSecureToken();
  }
  return ephemeralClientToken;
}

export function clearClientToken() {
  ephemeralClientToken = null;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(CLIENT_TOKEN_KEY);
    }
  } catch {
    // Ignore localStorage access/removal errors safely
  }
}

async function request(path, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    "X-MinusOne-Client-Token": getClientToken(),
    ...(options.headers || {}),
  };

  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers,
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

export async function checkHealth() {
  return request("/api/health", {}, 45_000);
}

export async function uploadRepo(file, { onUploadProgress } = {}) {
  const formData = new FormData();
  formData.append("file", file);

  if (typeof onUploadProgress !== "function") {
    return request("/api/upload", { method: "POST", body: formData }, UPLOAD_TIMEOUT_MS);
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE_URL}/api/upload`);
    xhr.setRequestHeader("X-MinusOne-Client-Token", getClientToken());
    xhr.timeout = UPLOAD_TIMEOUT_MS;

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

export async function startIntelligenceUpload(file, { onUploadProgress } = {}) {
  const formData = new FormData();
  formData.append("file", file);

  if (typeof onUploadProgress !== "function") {
    return request(
      "/api/intelligence/upload",
      {
        method: "POST",
        body: formData,
      },
      UPLOAD_TIMEOUT_MS,
    );
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE_URL}/api/intelligence/upload`);
    xhr.setRequestHeader("X-MinusOne-Client-Token", getClientToken());
    xhr.timeout = UPLOAD_TIMEOUT_MS;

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
      reject(new Error("The upload request timed out. Try a smaller repository."));
    };

    xhr.send(formData);
  });
}

export async function startIntelligenceGithub(url) {
  return request("/api/intelligence/upload/github", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ github_url: url }),
  });
}

export async function getIntelligenceStatus(analysisId) {
  return request(`/api/intelligence/${encodeURIComponent(analysisId)}/status`, {}, 15_000);
}

const INTELLIGENCE_EVENT_TYPES = [
  "repository_received",
  "extraction_started",
  "extraction_completed",
  "repository_started",
  "structure_scanned",
  "parsing_started",
  "language_detected",
  "function_extracted",
  "parsing_completed",
  "workflow_generated",
  "data_flow_generated",
  "graph_generated",
  "workspace_prepared",
  "cache_saved",
  "analysis_warning",
  "analysis_completed",
  "analysis_failed",
];

export function subscribeIntelligenceEvents(analysisId, { onEvent, onError } = {}) {
  const url = `${BASE_URL}/api/intelligence/${encodeURIComponent(analysisId)}/events`;
  const controller = new AbortController();
  const seen = new Set();

  const handle = (rawData) => {
    try {
      const parsed = JSON.parse(rawData || "{}");
      const key = parsed.event_id || parsed.seq;
      if (key != null && seen.has(key)) return;
      if (key != null) seen.add(key);
      onEvent?.(parsed);
      if (parsed.event_type === "analysis_completed" || parsed.event_type === "analysis_failed") {
        controller.abort();
      }
    } catch {
      // Ignore malformed keepalive frames
    }
  };

  (async () => {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "text/event-stream",
          "X-MinusOne-Client-Token": getClientToken(),
        },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        onError?.(new Error(`SSE stream failed (${res.status})`));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const dataLines = frame
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart());
          if (dataLines.length > 0) {
            handle(dataLines.join("\n"));
          }
        }
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        onError?.(err);
      }
    }
  })();

  return () => {
    controller.abort();
  };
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

export async function askAI(sessionId, question, selectionContext = null) {
  const payload = { session_id: sessionId, question };
  if (selectionContext) {
    payload.selection_context = selectionContext;
  }
  return request("/api/ai/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }, 60_000);
}

export async function clearAIHistory(sessionId) {
  return request(`/api/ai/history/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  }, 15_000);
}

export async function getWorkflows(sessionId) {
  return request(`/api/workflows/${encodeURIComponent(sessionId)}`, {}, 45_000);
}

export async function getWorkflowDetail(sessionId, workflowId) {
  return request(
    `/api/workflows/${encodeURIComponent(sessionId)}/${encodeURIComponent(workflowId)}`,
    {},
    30_000,
  );
}

export async function getWorkflowNode(sessionId, nodeId) {
  return request(
    `/api/workflows/${encodeURIComponent(sessionId)}/node/${encodeURIComponent(nodeId)}`,
    {},
    30_000,
  );
}

export async function getFileSymbols(sessionId, path) {
  const qs = path ? `?path=${encodeURIComponent(path)}` : "";
  return request(`/api/navigation/${encodeURIComponent(sessionId)}/symbols${qs}`, {}, 30_000);
}

export async function resolveSymbolNavigation(sessionId, symbolId) {
  return request(
    `/api/navigation/${encodeURIComponent(sessionId)}/symbol?symbol_id=${encodeURIComponent(symbolId)}`,
    {},
    30_000,
  );
}

export async function locateSymbolFromSource(sessionId, path, line) {
  const lineQs = line != null ? `&line=${encodeURIComponent(line)}` : "";
  return request(
    `/api/navigation/${encodeURIComponent(sessionId)}/locate?path=${encodeURIComponent(path)}${lineQs}`,
    {},
    30_000,
  );
}

export async function getSimplificationOverview(sessionId) {
  return request(`/api/simplification/${encodeURIComponent(sessionId)}`, {}, 30_000);
}

export async function getSimplificationView(
  sessionId,
  { level = "application", moduleId, fileId, functionId, expand } = {},
) {
  const params = new URLSearchParams();
  params.set("level", level);
  if (moduleId) params.set("module_id", moduleId);
  if (fileId) params.set("file_id", fileId);
  if (functionId) params.set("function_id", functionId);
  if (Array.isArray(expand) && expand.length > 0) {
    params.set("expand", expand.join(","));
  }
  return request(
    `/api/simplification/${encodeURIComponent(sessionId)}/view?${params.toString()}`,
    {},
    30_000,
  );
}

export async function getDataflowSummary(sessionId) {
  return request(`/api/dataflow/${encodeURIComponent(sessionId)}`, {}, 45_000);
}

export async function getDataflowGraph(
  sessionId,
  { scope = "function", functionId, fileId } = {},
) {
  const params = new URLSearchParams();
  params.set("scope", scope);
  if (functionId) params.set("function_id", functionId);
  if (fileId) params.set("file_id", fileId);
  return request(
    `/api/dataflow/${encodeURIComponent(sessionId)}/graph?${params.toString()}`,
    {},
    30_000,
  );
}

export async function getDataflowJourney(
  sessionId,
  { nodeId, scope = "function", functionId, fileId } = {},
) {
  const params = new URLSearchParams();
  params.set("node_id", nodeId);
  params.set("scope", scope);
  if (functionId) params.set("function_id", functionId);
  if (fileId) params.set("file_id", fileId);
  return request(
    `/api/dataflow/${encodeURIComponent(sessionId)}/journey?${params.toString()}`,
    {},
    30_000,
  );
}

export async function listSavedSessions() {
  return request("/api/sessions", {}, 15_000);
}

export async function restoreSavedSession(sessionId) {
  return request(
    `/api/sessions/${encodeURIComponent(sessionId)}/restore`,
    { method: "POST" },
    45_000,
  );
}

export async function deleteSavedSession(sessionId) {
  return request(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
    15_000,
  );
}

export async function getAIHistory(sessionId) {
  return request(`/api/ai/history/${encodeURIComponent(sessionId)}`, {}, 15_000);
}
