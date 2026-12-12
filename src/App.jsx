import React, { useState, useEffect, useCallback, Component } from "react";
import { AlertTriangle } from "lucide-react";
import UploadForm from "./components/UploadForm";
import MainLayout from "./components/MainLayout";
import InteractiveMesh from "./components/InteractiveMesh";
import ExtractionLoader from "./components/ExtractionLoader";
import { ToastProvider, useToast } from "./components/ui/ToastProvider";
import { Button, Card } from "./components/ui/Primitives";
import { getAnalysis, uploadGithubUrl, uploadRepo } from "./api";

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
        <div className="mo-midnight-grid flex min-h-screen items-center justify-center p-6">
          <Card className="max-w-xl p-6">
            <div className="flex items-center gap-2.5 text-base font-bold text-rose-300">
              <AlertTriangle className="h-5 w-5" />
              Minus One · Render Error
            </div>
            <pre className="mo-code mt-3 max-h-64 overflow-auto rounded-[10px] border border-[#344956] bg-[#071721]/80 p-3 text-xs whitespace-pre-wrap break-all text-[#A9B8C2]">
              {this.state.error.message}
              {"\n\n"}
              {this.state.error.stack}
            </pre>
            <div className="mt-4">
              <Button variant="primary" onClick={() => this.setState({ error: null })}>
                Reset View
              </Button>
            </div>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppShell() {
  const [phase, setPhase] = useState("upload"); // "upload" | "loading" | "dashboard"
  const [loaderStage, setLoaderStage] = useState("uploading"); // "uploading" | "preparing" | "complete" | "error"
  const [lastRequest, setLastRequest] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [analysisData, setAnalysisData] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [backendOk, setBackendOk] = useState(null);
  const toast = useToast();

  useEffect(() => {
    fetch("/api/health", { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? setBackendOk(true) : setBackendOk(false)))
      .catch(() => setBackendOk(false));
  }, []);

  const runAnalysis = useCallback(
    async (req) => {
      setLastRequest(req);
      setUploadError(null);
      setLoaderStage("uploading");
      setPhase("loading");

      try {
        const uploadRes =
          req.mode === "file"
            ? await uploadRepo(req.file)
            : await uploadGithubUrl(req.githubUrl);

        setLoaderStage("preparing");
        const data = await getAnalysis(uploadRes.session_id);

        setLoaderStage("complete");
        await new Promise((r) => window.setTimeout(r, 420));

        setSessionId(uploadRes.session_id);
        setAnalysisData(data);
        setPhase("dashboard");
        toast.success(
          `Analyzed ${(data?.summary?.file_count ?? 0).toLocaleString()} files`
        );
      } catch (err) {
        const msg = err.message || "Repository extraction and analysis failed.";
        setUploadError(msg);
        setLoaderStage("error");
        toast.error(msg);
      }
    },
    [toast]
  );

  const handleReset = () => {
    setPhase("upload");
    setAnalysisData(null);
    setSessionId(null);
    setUploadError(null);
    setLastRequest(null);
  };

  if (phase === "loading") {
    return (
      <ExtractionLoader
        sourceLabel={lastRequest?.label}
        stageHint={loaderStage}
        error={uploadError}
        onRetry={lastRequest ? () => runAnalysis(lastRequest) : null}
        onBack={() => setPhase("upload")}
      />
    );
  }

  if (phase === "dashboard" && analysisData) {
    return (
      <ErrorBoundary>
        <MainLayout
          data={analysisData}
          sessionId={sessionId}
          onReset={handleReset}
        />
      </ErrorBoundary>
    );
  }

  return (
    <UploadForm
      onStartAnalysis={runAnalysis}
      error={uploadError}
      backendOk={backendOk}
    />
  );
}

export default function App() {
  return (
    <ToastProvider>
      <div className="relative min-h-full bg-[#071721]">
        <InteractiveMesh />
        <div className="relative z-10 min-h-full">
          <AppShell />
        </div>
      </div>
    </ToastProvider>
  );
}
