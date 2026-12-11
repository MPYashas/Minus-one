import React, { useState, useEffect, Component } from "react";
import { AlertTriangle } from "lucide-react";
import UploadForm from "./components/UploadForm";
import MainLayout from "./components/MainLayout";
import InteractiveMesh from "./components/InteractiveMesh";
import Logo from "./components/Logo";
import { ToastProvider, useToast } from "./components/ui/ToastProvider";
import { Button, Card, Skeleton } from "./components/ui/Primitives";
import { getAnalysis } from "./api";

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

function LoadingScreen({ message }) {
  return (
    <div className="mo-midnight-grid flex min-h-screen flex-col items-center justify-center gap-6 px-6">
      <div className="mo-glass-card mo-view-enter w-full max-w-md space-y-4 p-6">
        <div className="flex items-center gap-3">
          <Logo size={28} />
          <div>
            <div className="text-sm font-bold text-[#FFF3E5]">Minus One</div>
            <div className="text-xs text-[#A9B8C2]">
              {message || "Analyzing repository…"}
            </div>
          </div>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-[#071721]">
          <div className="mo-scan-bar h-full w-1/2 rounded-full bg-[#A9B8C2]" />
        </div>
        <div className="space-y-2 pt-1">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      </div>
    </div>
  );
}

function AppShell() {
  const [phase, setPhase] = useState("upload"); // "upload" | "loading" | "dashboard"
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

  const handleUploadComplete = async (sid) => {
    setUploadError(null);
    setPhase("loading");
    try {
      const data = await getAnalysis(sid);
      setSessionId(sid);
      setAnalysisData(data);
      setPhase("dashboard");
      toast.success(
        `Analyzed ${(data?.summary?.file_count ?? 0).toLocaleString()} files`
      );
    } catch (err) {
      const msg = err.message || "Failed to load analysis results.";
      setUploadError(msg);
      toast.error(msg);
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
    return <LoadingScreen message="Building architecture, dependency & function maps…" />;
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
      onUploadComplete={handleUploadComplete}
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
