import React, { useState, useEffect, Component } from "react";
import UploadForm from "./components/UploadForm";
import MainLayout from "./components/MainLayout";
import { getAnalysis } from "./api";

// ── Error boundary: catches render crashes in child components ───────────────
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{
          minHeight: "100vh",
          background: "#080d16",
          color: "#e2e8f0",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "column",
          gap: "16px",
          fontFamily: "monospace",
          padding: "40px",
        }}>
          <div style={{ fontSize: "24px", color: "#f87171" }}>⚠ Render Error</div>
          <div style={{
            padding: "16px 20px",
            background: "#0d1526",
            border: "1px solid rgba(239,68,68,0.3)",
            borderRadius: "10px",
            fontSize: "13px",
            color: "#f87171",
            maxWidth: "700px",
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
          }}>
            {this.state.error.message}
            {"\n\n"}
            {this.state.error.stack}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            style={{
              padding: "10px 24px",
              background: "#1e2d45",
              border: "1px solid #334155",
              borderRadius: "8px",
              color: "#94a3b8",
              cursor: "pointer",
              fontSize: "13px",
            }}
          >
            Reset
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Loading screen shown while fetching analysis after upload ────────────────
function LoadingScreen({ message }) {
  return (
    <div style={{
      minHeight: "100vh",
      background: "#080d16",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "column",
      gap: "20px",
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    }}>
      <style>{`
        @keyframes spin2 { to { transform: rotate(360deg); } }
        @keyframes pulse { 0%,100%{opacity:0.4} 50%{opacity:1} }
      `}</style>
      <div style={{
        width: "48px", height: "48px",
        border: "3px solid #1e2d45",
        borderTopColor: "#38bdf8",
        borderRadius: "50%",
        animation: "spin2 0.9s linear infinite",
      }} />
      <div style={{ color: "#64748b", fontSize: "14px", animation: "pulse 1.5s ease-in-out infinite" }}>
        {message || "Analyzing repository…"}
      </div>
    </div>
  );
}

// ── Root component ────────────────────────────────────────────────────────────
export default function App() {
  const [phase, setPhase] = useState("upload"); // "upload" | "loading" | "dashboard"
  const [sessionId, setSessionId] = useState(null);
  const [analysisData, setAnalysisData] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [backendOk, setBackendOk] = useState(null); // null=checking, true, false

  // Check backend is reachable on first load
  useEffect(() => {
    fetch("/api/health", { signal: AbortSignal.timeout(5000) })
      .then((r) => r.ok ? setBackendOk(true) : setBackendOk(false))
      .catch(() => setBackendOk(false));
  }, []);

  // Called by UploadForm once the upload POST succeeds and returns a session_id
  const handleUploadComplete = async (sid) => {
    setUploadError(null);
    setPhase("loading");
    try {
      const data = await getAnalysis(sid);
      setSessionId(sid);
      setAnalysisData(data);
      setPhase("dashboard");
    } catch (err) {
      setUploadError(err.message || "Failed to load analysis results.");
      setPhase("upload");
    }
  };

  const handleReset = () => {
    setPhase("upload");
    setAnalysisData(null);
    setSessionId(null);
    setUploadError(null);
  };

  if (phase === "loading") {
    return <LoadingScreen message="Analyzing repository…" />;
  }

  if (phase === "dashboard" && analysisData) {
    return (
      <ErrorBoundary>
        <MainLayout data={analysisData} sessionId={sessionId} onReset={handleReset} />
      </ErrorBoundary>
    );
  }

  // Default: upload form
  return (
    <UploadForm
      onUploadComplete={handleUploadComplete}
      error={uploadError}
      backendOk={backendOk}
    />
  );
}
