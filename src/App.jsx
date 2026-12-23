import React, { useState, useEffect, useCallback, useRef, Component } from "react";
import { AlertTriangle } from "lucide-react";
import UploadForm from "./components/UploadForm";
import MainLayout from "./components/MainLayout";
import InteractiveMesh from "./components/InteractiveMesh";
import { ToastProvider, useToast } from "./components/ui/ToastProvider";
import { MotionProvider } from "./utils/motionSystem";
import { Button, Card } from "./components/ui/Primitives";
import { checkHealth, getAnalysis, uploadGithubUrl, uploadRepo } from "./api";
import { packageFolderAsZip } from "./utils/zipFolder";

function deriveRepositoryIdentity(req, data) {
  const fromSummary =
    data?.summary?.repo_name ||
    data?.summary?.repository_name ||
    data?.summary?.name;
  if (typeof fromSummary === "string" && fromSummary.trim()) {
    const clean = fromSummary.trim();
    return { name: clean, fullLabel: clean, sourceType: req?.mode || "repo" };
  }

  if (req?.mode === "github" && req.githubUrl) {
    const match = req.githubUrl
      .trim()
      .match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
    if (match?.[1]) {
      return {
        name: match[1],
        fullLabel: req.githubUrl.trim(),
        sourceType: "github",
      };
    }
  }

  const rawLabel = (req?.label || "").trim();
  if (rawLabel) {
    const cleanName = rawLabel.replace(/\.zip$/i, "").replace(/\/+$/, "");
    return {
      name: cleanName || rawLabel,
      fullLabel: rawLabel,
      sourceType: req?.mode || "file",
    };
  }

  return { name: "", fullLabel: "", sourceType: "repo" };
}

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

function AppShell({ onMeshModeChange }) {
  const [phase, setPhase] = useState("upload"); // "upload" | "loading" | "dashboard"
  const [loaderStage, setLoaderStage] = useState("uploading"); // "packaging" | "uploading" | "analyzing" | "preparing" | "complete" | "error"
  const [uploadPercent, setUploadPercent] = useState(0);
  const [summaryPreview, setSummaryPreview] = useState(null);
  const [lastRequest, setLastRequest] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [analysisData, setAnalysisData] = useState(null);
  const [repoIdentity, setRepoIdentity] = useState({ name: "", fullLabel: "", sourceType: "repo" });
  const [uploadError, setUploadError] = useState(null);
  const [backendOk, setBackendOk] = useState(null);
  const [introMeshMode, setIntroMeshMode] = useState("normal");
  const [hasAnalyzedInSession, setHasAnalyzedInSession] = useState(false);
  const runIdRef = useRef(0);
  const toast = useToast();

  useEffect(() => {
    let cancelled = false;
    checkHealth()
      .then(() => {
        if (!cancelled) setBackendOk(true);
      })
      .catch(() => {
        if (!cancelled) setBackendOk(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "dashboard") {
      onMeshModeChange?.(phase === "upload" ? introMeshMode : "normal");
    }
  }, [phase, introMeshMode, onMeshModeChange]);

  const runAnalysis = useCallback(
    async (req) => {
      const currentRunId = ++runIdRef.current;
      setLastRequest(req);
      setUploadError(null);
      setSummaryPreview(null);
      setUploadPercent(0);
      setPhase("loading");

      try {
        let uploadRes;
        if (req.mode === "folder") {
          setLoaderStage("packaging");
          const { zipFile } = await packageFolderAsZip(req.entries);
          setLoaderStage("uploading");
          uploadRes = await uploadRepo(zipFile, {
            onUploadProgress: (pct) => {
              setUploadPercent(pct);
              if (pct >= 100) {
                setLoaderStage("analyzing");
              }
            },
          });
        } else if (req.mode === "file") {
          setLoaderStage("uploading");
          uploadRes = await uploadRepo(req.file, {
            onUploadProgress: (pct) => {
              setUploadPercent(pct);
              if (pct >= 100) {
                setLoaderStage("analyzing");
              }
            },
          });
        } else {
          setLoaderStage("analyzing");
          uploadRes = await uploadGithubUrl(req.githubUrl);
        }

        setLoaderStage("preparing");
        const data = await getAnalysis(uploadRes.session_id);
        if (currentRunId !== runIdRef.current) return;

        const isEmptyRepo =
          (data?.summary?.file_count ?? 0) === 0 &&
          (data?.architecture_map?.nodes?.length ?? 0) === 0 &&
          (data?.dependency_graph?.nodes?.length ?? 0) === 0 &&
          (data?.knowledge_graph?.nodes?.length ?? 0) === 0;

        if (isEmptyRepo) {
          const unsupported = (data?.summary?.language_breakdown || [])
            .filter((l) => !l.supported)
            .map((l) => l.name);
          const extra = unsupported.length
            ? ` Detected unsupported language(s): ${unsupported.join(", ")}.`
            : "";
          throw new Error(
            `This repository is empty or contains no supported Python, JavaScript/TypeScript, Java, C, C++, Go, Rust, or C# files.${extra}`
          );
        }

        const derivedIdentity = deriveRepositoryIdentity(req, data);
        setRepoIdentity(derivedIdentity);
        setSummaryPreview(data.summary);
        setLoaderStage("complete");
        onMeshModeChange?.("complete");
        await new Promise((r) => window.setTimeout(r, 900));
        if (currentRunId !== runIdRef.current) return;

        setSessionId(uploadRes.session_id);
        setAnalysisData(data);
        setPhase("dashboard");
        toast.success(
          `Analyzed ${(data?.summary?.file_count ?? 0).toLocaleString()} files`
        );
      } catch (err) {
        if (currentRunId !== runIdRef.current) return;
        const msg = err.message || "Repository extraction and analysis failed.";
        setUploadError(msg);
        setLoaderStage("error");
        toast.error(msg);
      }
    },
    [toast, onMeshModeChange]
  );

  const handleReset = () => {
    runIdRef.current++;
    onMeshModeChange?.("normal");
    setHasAnalyzedInSession(true);
    setPhase("upload");
    setAnalysisData(null);
    setSessionId(null);
    setRepoIdentity({ name: "", fullLabel: "", sourceType: "repo" });
    setUploadError(null);
    setSummaryPreview(null);
    setUploadPercent(0);
    setLastRequest(null);
  };

  if (phase === "dashboard" && analysisData) {
    return (
      <div className="mo-view-enter min-h-full">
        <ErrorBoundary>
          <MainLayout
            key={sessionId}
            data={analysisData}
            sessionId={sessionId}
            repoName={repoIdentity.name}
            repoFullLabel={repoIdentity.fullLabel}
            repoSourceType={repoIdentity.sourceType}
            onReset={handleReset}
            onMeshModeChange={onMeshModeChange}
          />
        </ErrorBoundary>
      </div>
    );
  }

  return (
    <UploadForm
      onStartAnalysis={runAnalysis}
      error={uploadError}
      backendOk={backendOk}
      onIntroModeChange={setIntroMeshMode}
      skipIntroOnMount={hasAnalyzedInSession}
      isProcessing={phase === "loading"}
      loaderStage={loaderStage}
      uploadPercent={uploadPercent}
      sourceLabel={lastRequest?.label}
      repoName={repoIdentity.name}
      summaryPreview={summaryPreview}
      onEnterDashboard={() => {
        if (analysisData) setPhase("dashboard");
      }}
      onRetry={lastRequest ? () => runAnalysis(lastRequest) : null}
      onBackToUpload={() => {
        setUploadError(null);
        setPhase("upload");
      }}
    />
  );
}

export default function App() {
  const [meshMode, setMeshMode] = useState("normal");

  return (
    <MotionProvider>
      <ToastProvider>
        <div className="relative min-h-full bg-[#071721]">
          <InteractiveMesh performanceMode={meshMode} />
          <div className="relative z-10 min-h-full">
            <AppShell onMeshModeChange={setMeshMode} />
          </div>
        </div>
      </ToastProvider>
    </MotionProvider>
  );
}
