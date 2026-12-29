import React, { useState, useEffect, useCallback, useRef, Component, lazy, Suspense } from "react";
import { AlertTriangle } from "lucide-react";
import UploadForm from "./components/UploadForm";
import InteractiveMesh from "./components/InteractiveMesh";
import FlowingWaveBackground from "./animation-lab/FlowingWaveBackground";
import WaveOverlayBackground from "./components/WaveOverlayBackground";
import { ToastProvider, useToast } from "./components/ui/ToastProvider";
import { MotionProvider } from "./utils/motionSystem";
import { Button, Card } from "./components/ui/Primitives";
import {
  checkHealth,
  clearClientToken,
  deleteSavedSession,
  getAnalysis,
  getDataflowSummary,
  getFileIndex,
  getHealth,
  getIntelligenceStatus,
  getWorkflows,
  listSavedSessions,
  restoreSavedSession,
  startIntelligenceGithub,
  startIntelligenceUpload,
  subscribeIntelligenceEvents,
} from "./api";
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
            <div className="flex items-center gap-2.5 text-base font-bold text-[#E6EDF3]">
              <AlertTriangle className="h-5 w-5" />
              Minus One · Render Error
            </div>
            <pre className="mo-code mt-3 max-h-64 overflow-auto rounded-[10px] bg-[#0B0F14] p-3 text-xs whitespace-pre-wrap break-all text-[#8B949E]">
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

function AppShell({ onMeshModeChange, onPhaseChange }) {
  const [phase, setPhase] = useState("upload"); // "upload" | "loading" | "dashboard"
  const [loaderStage, setLoaderStage] = useState("uploading"); // "packaging" | "uploading" | "analyzing" | "preparing" | "complete" | "error"
  const [uploadPercent, setUploadPercent] = useState(0);
  const [summaryPreview, setSummaryPreview] = useState(null);
  const [lastRequest, setLastRequest] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [analysisData, setAnalysisData] = useState(null);
  const [preloadedData, setPreloadedData] = useState(null);
  const [liveIntelligence, setLiveIntelligence] = useState(null);
  const [repoIdentity, setRepoIdentity] = useState({ name: "", fullLabel: "", sourceType: "repo" });
  const [uploadError, setUploadError] = useState(null);
  const [backendOk, setBackendOk] = useState(null);
  const [introMeshMode, setIntroMeshMode] = useState("normal");
  const [hasAnalyzedInSession, setHasAnalyzedInSession] = useState(false);
  const [savedSessions, setSavedSessions] = useState([]);
  const [restoringSessionId, setRestoringSessionId] = useState(null);
  const runIdRef = useRef(0);
  const unsubEventsRef = useRef(null);
  const toast = useToast();

  useEffect(() => {
    onPhaseChange?.(phase);
  }, [phase, onPhaseChange]);

  useEffect(() => {
    return () => {
      unsubEventsRef.current?.();
      unsubEventsRef.current = null;
    };
  }, []);

  const refreshSavedSessions = useCallback(() => {
    listSavedSessions()
      .then((res) => {
        setSavedSessions(Array.isArray(res?.sessions) ? res.sessions : []);
      })
      .catch(() => {});
  }, []);

  const handleRestoreSession = useCallback(
    async (targetSid, { silent = false } = {}) => {
      if (!targetSid) return;
      setRestoringSessionId(targetSid);
      try {
        const restored = await restoreSavedSession(targetSid);
        setSessionId(restored.session_id);
        setAnalysisData(restored.analysis);
        setRepoIdentity({
          name: restored.repo_name || "Repository",
          fullLabel: restored.source_label || restored.repo_name || "",
          sourceType: restored.source_type || "repo",
        });
        setPreloadedData({
          fileIndex: restored.file_index || null,
          workflowsPayload: restored.workflows || null,
          dataflowSummary: restored.dataflow || null,
          healthReport: restored.health || null,
        });
        try {
          window.sessionStorage.setItem("minusone_active_session_id", restored.session_id);
        } catch {
          // ignore storage errors
        }
        setPhase("dashboard");
        if (!silent) {
          toast.success(`Restored ${restored.repo_name}`);
        }
      } catch (err) {
        try {
          if (window.sessionStorage.getItem("minusone_active_session_id") === targetSid) {
            window.sessionStorage.removeItem("minusone_active_session_id");
          }
        } catch {
          // ignore
        }
        if (!silent) {
          toast.error(err.message || "Could not restore saved repository session.");
        }
        refreshSavedSessions();
      } finally {
        setRestoringSessionId(null);
      }
    },
    [toast, refreshSavedSessions]
  );

  const handleDeleteSession = useCallback(
    async (targetSid) => {
      try {
        await deleteSavedSession(targetSid);
        setSavedSessions((prev) => prev.filter((s) => s.session_id !== targetSid));
        try {
          if (window.sessionStorage.getItem("minusone_active_session_id") === targetSid) {
            window.sessionStorage.removeItem("minusone_active_session_id");
          }
        } catch {
          // ignore
        }
        toast.success("Saved session deleted");
      } catch (err) {
        toast.error(err.message || "Failed to delete session.");
      }
    },
    [toast]
  );

  const handleResetBrowserIdentity = useCallback(async () => {
    clearClientToken();
    setSessionId(null);
    setAnalysisData(null);
    setPreloadedData(null);
    setRestoringSessionId(null);
    setSavedSessions([]);
    try {
      window.sessionStorage.removeItem("minusone_active_session_id");
    } catch {
      // ignore storage errors
    }
    try {
      const res = await listSavedSessions();
      setSavedSessions(Array.isArray(res?.sessions) ? res.sessions : []);
      toast.success("Browser identity reset. A new identity is now active.");
    } catch (err) {
      toast.error(err?.message || "Browser token cleared, but failed to refresh saved sessions.");
      throw err;
    }
  }, [toast]);

  useEffect(() => {
    refreshSavedSessions();
    try {
      const activeSid = window.sessionStorage.getItem("minusone_active_session_id");
      if (activeSid) {
        handleRestoreSession(activeSid, { silent: true });
      }
    } catch {
      // ignore
    }
  }, [refreshSavedSessions, handleRestoreSession]);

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
      unsubEventsRef.current?.();
      unsubEventsRef.current = null;

      setLastRequest(req);
      setUploadError(null);
      setSummaryPreview(null);
      setPreloadedData(null);
      setLiveIntelligence(null);
      setUploadPercent(0);
      setPhase("loading");

      try {
        let jobInfo;
        if (req.mode === "folder") {
          setLoaderStage("packaging");
          const { zipFile } = await packageFolderAsZip(req.entries);
          if (currentRunId !== runIdRef.current) return;
          setLoaderStage("uploading");
          jobInfo = await startIntelligenceUpload(zipFile, {
            onUploadProgress: (pct) => {
              if (currentRunId !== runIdRef.current) return;
              setUploadPercent(pct);
              if (pct >= 100) setLoaderStage("analyzing");
            },
          });
        } else if (req.mode === "file") {
          setLoaderStage("uploading");
          jobInfo = await startIntelligenceUpload(req.file, {
            onUploadProgress: (pct) => {
              if (currentRunId !== runIdRef.current) return;
              setUploadPercent(pct);
              if (pct >= 100) setLoaderStage("analyzing");
            },
          });
        } else {
          setLoaderStage("analyzing");
          jobInfo = await startIntelligenceGithub(req.githubUrl);
        }

        if (currentRunId !== runIdRef.current) return;
        const analysisId = jobInfo.analysis_id;
        const sid = jobInfo.session_id;

        // Wait for SSE completion (with status polling fallback)
        await new Promise((resolve, reject) => {
          let settled = false;
          let pollTimer = null;
          let consecutivePollErrors = 0;

          const finish = (fn, val) => {
            if (settled) return;
            settled = true;
            if (pollTimer) window.clearInterval(pollTimer);
            unsubEventsRef.current?.();
            unsubEventsRef.current = null;
            fn(val);
          };

          const applySnapshot = (ev) => {
            if (currentRunId !== runIdRef.current) return;
            setLiveIntelligence((prev) => {
              const prevLog = prev?.activityLog || [];
              const nextLog = ev.message && !prevLog.some((item) => item.message === ev.message)
                ? [...prevLog.slice(-14), { seq: ev.seq, message: ev.message, stage: ev.stage }]
                : prevLog;
              const evData = ev.data || {};
              return {
                stage: ev.stage || ev.status || prev?.stage,
                progress: ev.progress ?? prev?.progress ?? 0,
                message: ev.message || prev?.message || "",
                stats: { ...(prev?.stats || {}), ...(ev.stats || {}) },
                workspaceReadiness: {
                  ...(prev?.workspaceReadiness || {}),
                  ...(ev.workspace_readiness || {}),
                },
                warnings: ev.warnings || prev?.warnings || [],
                cacheHit: Boolean(ev.cache_hit || prev?.cacheHit),
                universeNodes: evData.universe_nodes || prev?.universeNodes || [],
                universeEdges: evData.universe_edges || prev?.universeEdges || [],
                highlights: evData.highlights || prev?.highlights || null,
                activityLog: nextLog,
              };
            });

            const st = ev.stage || ev.status;
            if (st === "READY" || st === "PARTIALLY_READY" || ev.event_type === "analysis_completed") {
              finish(resolve, ev);
            } else if (st === "FAILED" || ev.event_type === "analysis_failed") {
              finish(reject, new Error(ev.error || ev.message || "Repository analysis failed."));
            }
          };

          unsubEventsRef.current = subscribeIntelligenceEvents(analysisId, {
            onEvent: applySnapshot,
            onError: () => {
              // Fallback poll will recover if SSE disconnects
            },
          });

          pollTimer = window.setInterval(async () => {
            if (settled || currentRunId !== runIdRef.current) return;
            try {
              const snap = await getIntelligenceStatus(analysisId);
              consecutivePollErrors = 0;
              applySnapshot(snap);
            } catch (pollErr) {
              consecutivePollErrors += 1;
              if (consecutivePollErrors >= 5) {
                finish(
                  reject,
                  new Error(pollErr?.message || "Lost connection to the analysis job.")
                );
              }
            }
          }, 900);
        });

        if (currentRunId !== runIdRef.current) return;
        setLoaderStage("preparing");

        const [data, filesRes, wfRes, dfRes, healthRes] = await Promise.all([
          getAnalysis(sid),
          getFileIndex(sid).catch(() => null),
          getWorkflows(sid).catch(() => null),
          getDataflowSummary(sid).catch(() => null),
          getHealth(sid).catch(() => null),
        ]);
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
        setPreloadedData({
          fileIndex: filesRes?.files || null,
          workflowsPayload: wfRes,
          dataflowSummary: dfRes,
          healthReport: healthRes,
        });
        setLoaderStage("complete");
        onMeshModeChange?.("complete");
        await new Promise((r) => window.setTimeout(r, 900));
        if (currentRunId !== runIdRef.current) return;

        setSessionId(sid);
        setAnalysisData(data);
        try {
          window.sessionStorage.setItem("minusone_active_session_id", sid);
        } catch {
          // ignore
        }
        setPhase("dashboard");
        refreshSavedSessions();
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
    unsubEventsRef.current?.();
    unsubEventsRef.current = null;
    onMeshModeChange?.("normal");
    setHasAnalyzedInSession(true);
    setPhase("upload");
    setAnalysisData(null);
    setPreloadedData(null);
    setLiveIntelligence(null);
    setSessionId(null);
    setRepoIdentity({ name: "", fullLabel: "", sourceType: "repo" });
    setUploadError(null);
    setSummaryPreview(null);
    setUploadPercent(0);
    setLastRequest(null);
    try {
      window.sessionStorage.removeItem("minusone_active_session_id");
    } catch {
      // ignore
    }
    refreshSavedSessions();
  };

  if (phase === "dashboard" && analysisData) {
    return (
      <div className="mo-view-enter min-h-full">
        <ErrorBoundary>
          <Suspense
            fallback={
              <div className="flex min-h-screen items-center justify-center bg-[#0B0F14] text-sm text-[#8B949E]">
                Loading workspace…
              </div>
            }
          >
            <MainLayout
              key={sessionId}
              data={analysisData}
              sessionId={sessionId}
              preloadedData={preloadedData}
              repoName={repoIdentity.name}
              repoFullLabel={repoIdentity.fullLabel}
              repoSourceType={repoIdentity.sourceType}
              savedSessions={savedSessions}
              restoringSessionId={restoringSessionId}
              onRestoreSession={handleRestoreSession}
              onRefreshSessions={refreshSavedSessions}
              onReset={handleReset}
              onMeshModeChange={onMeshModeChange}
            />
          </Suspense>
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
      liveIntelligence={liveIntelligence}
      sourceLabel={lastRequest?.label}
      repoName={repoIdentity.name}
      summaryPreview={summaryPreview}
      onEnterDashboard={() => {
        if (analysisData) setPhase("dashboard");
      }}
      onRetry={lastRequest ? () => runAnalysis(lastRequest) : null}
      savedSessions={savedSessions}
      restoringSessionId={restoringSessionId}
      onRestoreSession={handleRestoreSession}
      onDeleteSession={handleDeleteSession}
      onResetBrowserIdentity={handleResetBrowserIdentity}
      onBackToUpload={() => {
        unsubEventsRef.current?.();
        unsubEventsRef.current = null;
        setUploadError(null);
        setLiveIntelligence(null);
        setPhase("upload");
      }}
    />
  );
}

const MainLayout = lazy(() => import("./components/MainLayout"));
const AnimationLab = lazy(() => import("./animation-lab/AnimationLab"));

export default function App() {
  useEffect(() => {
    const handleMouseMove = (e) => {
      const card = e.target.closest?.(".interactive-card");
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`); card.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
    };
    document.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => document.removeEventListener("mousemove", handleMouseMove);
  }, []);
  const [meshMode, setMeshMode] = useState("normal");
  const [phase, setPhase] = useState("upload");

  if (
    typeof window !== "undefined" &&
    window.location.pathname.replace(/\/+$/, "") === "/animation-lab"
  ) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#0B0F14]" />}>
        <AnimationLab />
      </Suspense>
    );
  }

  return (
    <MotionProvider>
      <ToastProvider>
        <div className="relative min-h-full bg-transparent">
          {phase !== "ready" && <WaveOverlayBackground triggerKey={phase} />}
          {phase === "upload" && <FlowingWaveBackground />}
          {phase === "upload" && <InteractiveMesh performanceMode={meshMode} />}
          <div className="relative z-10 min-h-full">
            <AppShell onMeshModeChange={setMeshMode} onPhaseChange={setPhase} />
          </div>
        </div>
      </ToastProvider>
    </MotionProvider>
  );
}
