import React, { useState, useRef } from "react";
import { uploadRepo, uploadGithubUrl } from "../api";
import Logo from "./Logo";

const css = {
  root: {
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    background: "#080d16",
    color: "#e2e8f0",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  nav: {
    padding: "16px 40px",
    display: "flex",
    alignItems: "center",
    gap: "10px",
    borderBottom: "1px solid #1e2d4560",
  },
  navBrand: {
    fontSize: "18px",
    fontWeight: "700",
    background: "linear-gradient(135deg, #38bdf8, #818cf8, #e879f9)",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
  },
  main: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    padding: "60px 24px 40px",
  },
  heroSection: {
    textAlign: "center",
    maxWidth: "680px",
    marginBottom: "56px",
  },
  heroTag: {
    display: "inline-block",
    padding: "4px 14px",
    background: "rgba(56,189,248,0.1)",
    border: "1px solid rgba(56,189,248,0.25)",
    borderRadius: "20px",
    fontSize: "12px",
    color: "#38bdf8",
    marginBottom: "20px",
    fontWeight: "500",
  },
  heroTitle: {
    fontSize: "52px",
    fontWeight: "800",
    lineHeight: "1.1",
    marginBottom: "20px",
    letterSpacing: "-1.5px",
  },
  heroGradient: {
    background: "linear-gradient(135deg, #38bdf8 0%, #818cf8 50%, #e879f9 100%)",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
  },
  heroSub: {
    fontSize: "17px",
    color: "#64748b",
    lineHeight: "1.7",
    marginBottom: "32px",
  },
  featurePills: {
    display: "flex",
    gap: "10px",
    justifyContent: "center",
    flexWrap: "wrap",
  },
  pill: {
    padding: "6px 14px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "20px",
    fontSize: "12px",
    color: "#64748b",
  },
  uploadCard: {
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "16px",
    padding: "40px 44px",
    maxWidth: "520px",
    width: "100%",
  },
  cardTitle: {
    fontSize: "20px",
    fontWeight: "600",
    color: "#f1f5f9",
    marginBottom: "6px",
  },
  cardSub: {
    fontSize: "13px",
    color: "#64748b",
    marginBottom: "28px",
    lineHeight: "1.6",
  },
  tabs: {
    display: "flex",
    background: "#080d16",
    borderRadius: "10px",
    padding: "4px",
    marginBottom: "24px",
  },
  tab: (active) => ({
    flex: 1,
    padding: "9px 16px",
    background: active ? "#0d1526" : "transparent",
    border: active ? "1px solid #1e2d45" : "1px solid transparent",
    borderRadius: "8px",
    color: active ? "#f1f5f9" : "#64748b",
    cursor: "pointer",
    fontSize: "13px",
    fontWeight: active ? "600" : "400",
    transition: "all 0.15s",
  }),
  dropZone: (dragging) => ({
    border: `2px dashed ${dragging ? "#38bdf8" : "#1e2d45"}`,
    borderRadius: "12px",
    padding: "44px 24px",
    textAlign: "center",
    cursor: "pointer",
    transition: "all 0.2s",
    background: dragging ? "rgba(56,189,248,0.04)" : "transparent",
    marginBottom: "0",
  }),
  dropIcon: {
    margin: "0 auto 12px",
    display: "block",
  },
  dropText: {
    fontSize: "14px",
    color: "#94a3b8",
    marginBottom: "6px",
  },
  dropHint: {
    fontSize: "12px",
    color: "#475569",
  },
  fileName: {
    marginTop: "10px",
    fontSize: "13px",
    color: "#38bdf8",
    fontFamily: "monospace",
  },
  input: {
    width: "100%",
    padding: "12px 14px",
    background: "#080d16",
    border: "1px solid #1e2d45",
    borderRadius: "10px",
    color: "#f1f5f9",
    fontSize: "14px",
    outline: "none",
    boxSizing: "border-box",
  },
  btn: (disabled) => ({
    width: "100%",
    padding: "13px",
    background: disabled
      ? "#1e2d45"
      : "linear-gradient(135deg, #38bdf8, #818cf8)",
    border: "none",
    borderRadius: "10px",
    color: disabled ? "#475569" : "#fff",
    fontSize: "15px",
    fontWeight: "600",
    cursor: disabled ? "not-allowed" : "pointer",
    marginTop: "16px",
    transition: "all 0.15s",
  }),
  error: {
    marginTop: "14px",
    padding: "12px 14px",
    background: "rgba(239,68,68,0.08)",
    border: "1px solid rgba(239,68,68,0.25)",
    borderRadius: "8px",
    color: "#f87171",
    fontSize: "13px",
  },
  spinner: {
    display: "inline-block",
    width: "16px",
    height: "16px",
    border: "2px solid rgba(255,255,255,0.3)",
    borderTopColor: "#fff",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
    verticalAlign: "middle",
  },
  progressBar: {
    height: "2px",
    background: "#1e2d45",
    borderRadius: "2px",
    marginTop: "14px",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    background: "linear-gradient(90deg, #38bdf8, #818cf8)",
    animation: "progress 2s ease-in-out infinite",
    width: "60%",
  },
};

export default function UploadForm({ onUploadComplete, error, backendOk }) {
  const [mode, setMode] = useState("file");
  const [file, setFile] = useState(null);
  const [githubUrl, setGithubUrl] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState(null);
  const fileInputRef = useRef(null);

  const displayError = error || localError;

  const validateFile = (f) => {
    if (!f.name.toLowerCase().endsWith(".zip")) {
      setLocalError("Only .zip repository archives are supported.");
      return false;
    }
    if (f.size > 50 * 1024 * 1024) {
      setLocalError("ZIP files must be 50 MB or smaller.");
      return false;
    }
    setLocalError(null);
    return true;
  };

  const handleFileSelect = (e) => {
    const sel = e.target.files?.[0];
    if (sel && validateFile(sel)) setFile(sel);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && validateFile(dropped)) setFile(dropped);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setLocalError(null);
    setSubmitting(true);
    try {
      let result;
      if (mode === "file" && file) {
        result = await uploadRepo(file);
      } else if (mode === "github" && githubUrl.trim()) {
        result = await uploadGithubUrl(githubUrl.trim());
      } else {
        setLocalError("Please provide a file or GitHub URL.");
        setSubmitting(false);
        return;
      }
      // Hand off to parent — parent owns the loading screen from here
      onUploadComplete(result.session_id);
      // Don't set submitting=false here; parent will unmount this component
    } catch (err) {
      setLocalError(err.message || "Upload failed. Check the backend is running.");
      setSubmitting(false);
    }
  };

  const canSubmit =
    !submitting &&
    ((mode === "file" && file) || (mode === "github" && githubUrl.trim()));

  return (
    <div style={css.root}>
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes progress {
          0%   { transform: translateX(-100%); }
          100% { transform: translateX(250%); }
        }
      `}</style>

      {/* Nav */}
      <nav style={css.nav}>
        <Logo size={26} />
        <span style={css.navBrand}>MinusOne</span>
      </nav>

      <main style={css.main}>
        {/* Hero */}
        <div style={css.heroSection}>
          <div style={css.heroTag}>Interactive Code Intelligence Platform</div>
          <h1 style={css.heroTitle}>
            <span style={css.heroGradient}>Google Maps</span>
            <br />
            <span style={{ color: "#f1f5f9" }}>for your codebase</span>
          </h1>
          <p style={css.heroSub}>
            Upload any repository and explore its architecture as an interactive
            graph. Understand file relationships, trace dependencies, analyze
            change impact, and ask AI questions about your code.
          </p>
          <div style={css.featurePills}>
            {[
              "Architecture Graph",
              "Dependency Analysis",
              "AI Assistant",
              "Change Impact",
              "Code Health",
              "Python & JS/TS",
            ].map((f) => (
              <span key={f} style={css.pill}>{f}</span>
            ))}
          </div>
        </div>

        {/* Upload card */}
        <div style={css.uploadCard}>
          <h2 style={css.cardTitle}>Analyze a Repository</h2>
          <p style={css.cardSub}>
            Upload a ZIP archive or provide a public GitHub URL.
          </p>

          <div style={css.tabs}>
            <button style={css.tab(mode === "file")} onClick={() => setMode("file")}>
              Upload ZIP
            </button>
            <button style={css.tab(mode === "github")} onClick={() => setMode("github")}>
              GitHub URL
            </button>
          </div>

          {mode === "file" ? (
            <div
              style={css.dropZone(isDragging)}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
            >
              <svg
                style={css.dropIcon}
                width="40"
                height="40"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#475569"
                strokeWidth="1.5"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              <div style={css.dropText}>
                Drag & drop your repo ZIP here, or click to browse
              </div>
              <div style={css.dropHint}>Supports .zip files up to 50 MB</div>
              {file && <div style={css.fileName}>✓ {file.name}</div>}
            </div>
          ) : (
            <input
              style={css.input}
              type="text"
              placeholder="https://github.com/owner/repository"
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && canSubmit && handleSubmit()}
            />
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            onChange={handleFileSelect}
            style={{ display: "none" }}
          />

          <button
            style={css.btn(!canSubmit)}
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            {submitting ? (
              <>
                <span style={css.spinner} /> Uploading…
              </>
            ) : (
              "Analyze Repository →"
            )}
          </button>

          {submitting && (
            <div style={css.progressBar}>
              <div style={css.progressFill} />
            </div>
          )}

          {displayError && <div style={css.error}>{displayError}</div>}

          {/* Backend status indicator */}
          <div style={{ marginTop: "16px", fontSize: "12px", display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{
              width: "7px", height: "7px", borderRadius: "50%",
              background: backendOk === null ? "#fbbf24" : backendOk ? "#34d399" : "#f87171",
              display: "inline-block",
            }} />
            <span style={{ color: "#475569" }}>
              {backendOk === null
                ? "Checking backend…"
                : backendOk
                ? "Backend connected"
                : "Backend not reachable — make sure uvicorn is running on port 8000"}
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}
