import React, { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  Folder,
  FolderOpen,
  FolderUp,
  FileArchive,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Upload,
  X,
  Clock,
  Trash2,
  RotateCcw,
  ChevronDown,
} from "lucide-react";
import MinusOneLogoReveal from "../animation-lab/MinusOneLogoReveal";
import DecodingHeadline from "./DecodingHeadline";
import ExtractionLoader from "./ExtractionLoader";
import { Button } from "./ui/Primitives";
import { InfoButton } from "./ui/ContextualHelp";
import { CrossfadeIcon, MaskReveal } from "./ui/MotionPrimitives";
import { useToast } from "./ui/ToastProvider";
import { useMagnetic, useMotion, useSuccessPulse } from "../utils/motionSystem";
import { collectDroppedEntries } from "../utils/zipFolder";
import { MAX_ZIP_UPLOAD_MB, validateZipFile as validateZip } from "../utils/uploadLimits";

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function GitHubIcon({ className = "h-4 w-4" }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}

export default function UploadForm({
  onStartAnalysis,
  error,
  backendOk,
  onIntroModeChange,
  skipIntroOnMount = false,
  isProcessing = false,
  loaderStage = "uploading",
  uploadPercent = 0,
  liveIntelligence = null,
  sourceLabel = "",
  repoName = "",
  summaryPreview = null,
  onEnterDashboard,
  onRetry,
  onBackToUpload,
  savedSessions = [],
  restoringSessionId = null,
  onRestoreSession,
  onDeleteSession,
  onResetBrowserIdentity,
}) {
  const [mode, setMode] = useState("file"); // "file" | "github"
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [confirmResetIdentity, setConfirmResetIdentity] = useState(false);
  const [isResettingIdentity, setIsResettingIdentity] = useState(false);
  const [selectedSource, setSelectedSource] = useState(null); // { kind: "zip", file } | { kind: "folder", entries, label, count }
  const [githubUrl, setGithubUrl] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isDropHovered, setIsDropHovered] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const surfaceRef = useRef(null);
  const uploadSectionRef = useRef(null);
  const runwayRef = useRef(null);
  const stickyStageRef = useRef(null);
  const brandStageRef = useRef(null);
  const logoScrollRef = useRef(null);
  const headlineScrollRef = useRef(null);
  const introExtrasRef = useRef(null);
  const cueBtnRef = useRef(null);
  const uploadStageRef = useRef(null);
  const toast = useToast();
  const { track: trackUploadInteraction, prefersReducedMotion, intensity } = useMotion("upload_dropzone");
  const { pulsing: fileReceivedPulse, trigger: triggerFileReceivedPulse } = useSuccessPulse(500);
  const { ref: browseMagRef, magneticProps: browseMagProps } = useMagnetic({ enabled: true, maxOffset: 5 });

  const animateScroll = !isProcessing && !prefersReducedMotion && intensity !== "minimal";

  // Coordinated entrance for subtitle + scroll cue (overlaps logo & headline reveal)
  useEffect(() => {
    if (!animateScroll) return undefined;
    const extras = introExtrasRef.current;
    if (!extras) return undefined;
    const tween = gsap.fromTo(
      extras,
      { autoAlpha: 0, y: 12 },
      { autoAlpha: 1, y: 0, duration: 0.6, delay: 0.45, ease: "power2.out", clearProps: "transform" }
    );
    return () => tween.kill();
  }, [animateScroll]);

  // Single rAF-smoothed scroll-progress driver (zero React re-renders per frame, zero negative margins)
  useEffect(() => {
    const runwayEl = runwayRef.current;
    const stickyEl = stickyStageRef.current;
    const brandEl = brandStageRef.current;
    const logoEl = logoScrollRef.current;
    const headEl = headlineScrollRef.current;
    const extrasEl = introExtrasRef.current;
    const cueEl = cueBtnRef.current;
    const uploadEl = uploadStageRef.current;

    if (!animateScroll) {
      if (runwayEl) runwayEl.style.minHeight = "";
      if (stickyEl) stickyEl.style.transform = "";
      if (brandEl) brandEl.style.transform = "";
      if (logoEl) logoEl.style.transform = "";
      if (headEl) headEl.style.transform = "";
      if (extrasEl) {
        extrasEl.style.opacity = "";
        extrasEl.style.transform = "";
      }
      if (uploadEl) {
        uploadEl.style.opacity = "1";
        uploadEl.style.transform = "";
        uploadEl.style.pointerEvents = "auto";
        uploadEl.style.visibility = "visible";
        uploadEl.removeAttribute("inert");
        uploadEl.removeAttribute("aria-hidden");
      }
      return undefined;
    }

    let targetP = 0;
    let currentP = 0;
    let rafId = null;

    const getTransitionDist = () => {
      const vh = Math.max(420, document.documentElement?.clientHeight || window.innerHeight || 800);
      return vh * 0.68;
    };

    const syncRunwayHeight = () => {
      if (!runwayEl || !uploadEl) return;
      const dist = getTransitionDist();
      const contentH = uploadEl.offsetHeight || 640;
      const vh = Math.max(420, document.documentElement?.clientHeight || window.innerHeight || 800);
      runwayEl.style.minHeight = `${Math.max(vh - 42 + dist, dist + contentH + 24)}px`;
    };

    const applyDOM = (p, scrollY) => {
      const vh = Math.max(420, document.documentElement?.clientHeight || window.innerHeight || 800);
      const dist = vh * 0.68;
      const introPhase = Math.max(0, Math.min(1, (p - 0.15) / 0.5));
      const easedIntro = 1 - Math.pow(1 - introPhase, 3);

      // Center brand stage at p=0, glide smoothly to top-centre (y=0) by p=0.65
      const startCenterY = Math.max(40, (vh - 42) * 0.5 - 150);
      const brandY = (1 - easedIntro) * startCenterY;

      if (brandEl) {
        brandEl.style.transform = `translate3d(0, ${brandY.toFixed(2)}px, 0)`;
      }
      if (logoEl) {
        const s = 1 - easedIntro * 0.58; // 1.0 -> 0.42 (origin-top)
        logoEl.style.transform = `scale(${s.toFixed(4)})`;
      }
      if (headEl) {
        const logoH = logoEl?.offsetHeight || 160;
        const logoShrinkOffset = -(logoH * 0.58 * easedIntro) - easedIntro * 2;
        const hs = 1 - easedIntro * 0.36; // 1.0 -> 0.64
        headEl.style.transform = `translate3d(0, ${logoShrinkOffset.toFixed(2)}px, 0) scale(${hs.toFixed(4)})`;
      }
      if (extrasEl) {
        const exOp = Math.max(0, 1 - Math.max(0, (p - 0.12) / 0.3));
        extrasEl.style.opacity = exOp.toFixed(3);
        extrasEl.style.pointerEvents = exOp > 0.1 ? "auto" : "none";
      }
      if (cueEl) {
        const cueOp = Math.max(0, 1 - p / 0.2);
        cueEl.style.opacity = cueOp.toFixed(3);
        cueEl.style.pointerEvents = cueOp > 0.1 ? "auto" : "none";
      }

      // Allow settled page (including long Recent Repositories) to scroll naturally past 100%
      const extraScroll = Math.max(0, scrollY - dist);
      if (stickyEl) {
        stickyEl.style.transform = `translate3d(0, ${(-extraScroll).toFixed(2)}px, 0)`;
      }

      const uploadPhase = Math.max(0, Math.min(1, (p - 0.18) / 0.52));
      const easedUpload = 1 - Math.pow(1 - uploadPhase, 3);
      if (uploadEl) {
        const uY = (1 - easedUpload) * 32;
        uploadEl.style.opacity = easedUpload.toFixed(3);
        uploadEl.style.transform = `translate3d(0, ${uY.toFixed(2)}px, 0)`;
        const interactive = easedUpload > 0.15;
        uploadEl.style.pointerEvents = interactive ? "auto" : "none";
        uploadEl.style.visibility = easedUpload > 0.01 ? "visible" : "hidden";
        if (interactive) {
          uploadEl.removeAttribute("inert");
          uploadEl.removeAttribute("aria-hidden");
        } else {
          uploadEl.setAttribute("inert", "");
          uploadEl.setAttribute("aria-hidden", "true");
        }
      }
    };

    const tick = () => {
      rafId = null;
      const diff = targetP - currentP;
      if (Math.abs(diff) < 0.001) {
        currentP = targetP;
        applyDOM(currentP, window.scrollY);
        return;
      }
      currentP += diff * 0.18;
      applyDOM(currentP, window.scrollY);
      rafId = window.requestAnimationFrame(tick);
    };

    const syncImmediate = () => {
      syncRunwayHeight();
      const dist = getTransitionDist();
      targetP = Math.max(0, Math.min(1, window.scrollY / dist));
      currentP = targetP;
      applyDOM(currentP, window.scrollY);
    };

    const onScroll = () => {
      const dist = getTransitionDist();
      targetP = Math.max(0, Math.min(1, window.scrollY / dist));
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    syncImmediate();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", syncImmediate, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", syncImmediate);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [animateScroll, savedSessions.length, mode, selectedSource]);

  const displayError = error || localError;

  useEffect(() => {
    onIntroModeChange?.(isDragging ? "drag" : "normal");
  }, [isDragging, onIntroModeChange]);

  const handleSurfaceMouseMove = (e) => {
    const el = surfaceRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * 100;
    const py = ((e.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty("--mo-spot-x", `${px.toFixed(1)}%`);
    el.style.setProperty("--mo-spot-y", `${py.toFixed(1)}%`);
  };

  const triggerError = (msg) => {
    setLocalError(msg);
    setErrorShakeKey((k) => k + 1);
    toast.error(msg);
  };

  const validateZipFile = (f) => {
    const { valid, error: validationError } = validateZip(f);
    if (!valid) {
      triggerError(validationError);
      return false;
    }
    setLocalError(null);
    return true;
  };

  const handleFileSelect = (e) => {
    const sel = e.target.files?.[0];
    e.target.value = "";
    if (sel && validateZipFile(sel)) {
      trackUploadInteraction();
      triggerFileReceivedPulse();
      setSelectedSource({
        kind: "zip",
        file: sel,
        label: sel.name,
        sizeLabel: formatBytes(sel.size),
      });
      toast.info(`Selected ${sel.name}`);
    }
  };

  const handleFolderSelect = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const entries = files.map((file) => ({
      relativePath: file.webkitRelativePath || file.name,
      file,
    }));
    const rootName = (entries[0].relativePath.split("/")[0] || "repository").trim();
    const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
    setLocalError(null);
    trackUploadInteraction();
    triggerFileReceivedPulse();
    setSelectedSource({
      kind: "folder",
      entries,
      label: `${rootName}/`,
      count: entries.length,
      sizeLabel: formatBytes(totalBytes),
    });
    toast.info(`Selected folder ${rootName}/ (${entries.length} files)`);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    setLocalError(null);

    try {
      const dropped = await collectDroppedEntries(e.dataTransfer);
      if (dropped.kind === "zip" || dropped.kind === "files") {
        const file = dropped.files?.[0];
        if (!file) return;
        if (validateZipFile(file)) {
          trackUploadInteraction();
          triggerFileReceivedPulse();
          setSelectedSource({
            kind: "zip",
            file,
            label: file.name,
            sizeLabel: formatBytes(file.size),
          });
          toast.info(`Selected ${file.name}`);
        }
        return;
      }

      if (dropped.kind === "folder") {
        if (!dropped.entries.length) {
          triggerError("The dropped folder is empty or contains only ignored files.");
          return;
        }
        const rootName = (dropped.entries[0].relativePath.split("/")[0] || "repository").trim();
        const totalBytes = dropped.entries.reduce((sum, entry) => sum + (entry.file?.size || 0), 0);
        trackUploadInteraction();
        triggerFileReceivedPulse();
        setSelectedSource({
          kind: "folder",
          entries: dropped.entries,
          label: `${rootName}/`,
          count: dropped.entries.length,
          sizeLabel: formatBytes(totalBytes),
        });
        toast.info(`Selected folder ${rootName}/ (${dropped.entries.length} files)`);
      }
    } catch (err) {
      triggerError(err?.message || "Could not read dropped repository.");
    }
  };

  const handleSubmit = () => {
    setLocalError(null);
    if (mode === "file" && selectedSource) {
      if (selectedSource.kind === "zip") {
        onStartAnalysis({
          mode: "file",
          file: selectedSource.file,
          label: selectedSource.label,
        });
      } else {
        onStartAnalysis({
          mode: "folder",
          entries: selectedSource.entries,
          label: selectedSource.label,
        });
      }
    } else if (mode === "github" && githubUrl.trim()) {
      const url = githubUrl.trim().replace(/^https:\/\/github\.com/i, "https://github.com");
      if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\/?$/.test(url)) {
        const msg = "Enter a valid public GitHub URL (https://github.com/owner/repository).";
        setLocalError(msg);
        toast.error(msg);
        return;
      }
      onStartAnalysis({ mode: "github", githubUrl: url, label: url });
    } else {
      setLocalError("Please select a repository archive/folder or enter a GitHub URL.");
    }
  };

  const canSubmit =
    (mode === "file" && !!selectedSource) || (mode === "github" && !!githubUrl.trim());

  const folderOpen = isDragging || isDropHovered;

  return (
    <div className="relative flex min-h-screen w-full flex-col overflow-x-clip bg-transparent text-[#E6EDF3]">

      {/* Permanent Top Navigation */}
      <header
        className="relative z-20 flex items-center justify-between border-b border-[#232D3A] bg-[#11161D] px-5 py-2.5 sm:px-10"
      >
        <div className="flex items-center gap-3">
          <span className="hidden text-[10.5px] font-semibold tracking-wider text-[#6E7681] uppercase sm:inline-block">
            Code Intelligence
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-[11px]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                backendOk === null
                  ? "bg-[#8B949E]"
                  : backendOk
                  ? "bg-[#2EA09E]"
                  : "bg-[#6E7681]"
              }`}
            />
            <span className="text-[#8B949E]">
              {backendOk === null
                ? "Checking engine…"
                : backendOk
                ? "Engine online"
                : "Backend offline"}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      {isProcessing ? (
        <main className="relative z-20 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 py-4 sm:py-6">
          <ExtractionLoader
            embedded
            sourceLabel={sourceLabel}
            repoName={repoName}
            stageHint={loaderStage}
            uploadPercent={uploadPercent}
            liveIntelligence={liveIntelligence}
            summaryPreview={summaryPreview}
            error={error}
            onEnterDashboard={onEnterDashboard}
            onRetry={onRetry}
            onBack={onBackToUpload}
          />
        </main>
      ) : (
        <div ref={runwayRef} className="relative z-20 flex w-full flex-1 flex-col">
          {/* Single Sticky Full-Viewport Stage */}
          <div
            ref={stickyStageRef}
            data-testid="cinematic-intro"
            className={
              animateScroll
                ? "sticky top-0 z-20 flex min-h-[calc(100svh-42px)] w-full flex-col items-center px-5 pb-10"
                : "flex w-full flex-col items-center px-5 pt-6 pb-10"
            }
          >
            <div
              ref={brandStageRef}
              className={`pointer-events-none z-30 mx-auto flex w-full max-w-4xl flex-col items-center text-center will-change-transform ${
                animateScroll ? "absolute inset-x-0 top-6 px-5" : "relative"
              }`}
            >
              <div
                ref={logoScrollRef}
                className="mb-4 flex w-full origin-top justify-center will-change-transform"
              >
                <MinusOneLogoReveal
                  sizeClassName={
                    animateScroll
                      ? "w-full max-w-[520px] sm:max-w-[660px] lg:max-w-[740px]"
                      : "w-full max-w-[260px] sm:max-w-[300px]"
                  }
                />
              </div>

              <div
                ref={headlineScrollRef}
                className="origin-top will-change-transform"
              >
                <DecodingHeadline />
              </div>

              {animateScroll ? (
                <div ref={introExtrasRef} className="mt-3 flex flex-col items-center">
                  <p className="max-w-xl text-sm leading-relaxed text-[#8B949E] sm:text-base">
                    Upload your repository and discover how everything connects.
                  </p>
                  <button
                    ref={cueBtnRef}
                    type="button"
                    onClick={() => {
                      const vh = Math.max(420, document.documentElement?.clientHeight || window.innerHeight || 800);
                      window.scrollTo({ top: vh * 0.68, behavior: "smooth" });
                    }}
                    aria-label="Scroll to repository upload"
                    className="pointer-events-auto mt-10 inline-flex cursor-pointer flex-col items-center gap-1 text-[10.5px] font-semibold tracking-widest text-[#6E7681] uppercase transition-colors hover:text-[#2EA09E] focus-visible:outline-none"
                  >
                    <span>Scroll to upload</span>
                    <ChevronDown className="h-4 w-4 text-[#2EA09E]" />
                  </button>
                </div>
              ) : (
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#8B949E]">
                  Upload your repository and discover how everything connects.
                </p>
              )}
            </div>

            {/* Upload Workspace Section (~40px visible gap below settled headline, zero negative margins) */}
            <main
              ref={uploadStageRef}
              className={`relative z-20 mx-auto flex w-full max-w-4xl flex-col items-center will-change-transform ${
                animateScroll ? "pt-[162px] sm:pt-[190px]" : "mt-10"
              }`}
            >
              <section
                ref={uploadSectionRef}
                aria-label="Repository Upload"
                className="flex w-full flex-col items-center"
              >
                <div
                  className={`mo-upload-frame w-full max-w-[640px] rounded-[18px] border border-[#232D3A] ${
                    isDragging ? "mo-upload-frame--drag scale-[1.015]" : ""
                  } ${fileReceivedPulse ? "mo-success-pulse" : ""}`}
                >
              <div
                ref={surfaceRef}
                onMouseMove={handleSurfaceMouseMove}
                className="mo-upload-surface relative overflow-hidden bg-[#11161D] p-5 sm:p-6"
              >
                {mode === "file" ? (
                  <>
                    {/* Drag & Drop Area */}
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      onDragEnter={(e) => {
                        e.preventDefault();
                        setIsDragging(true);
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) {
                          setIsDragging(false);
                        }
                      }}
                      onDrop={handleDrop}
                      onMouseEnter={() => setIsDropHovered(true)}
                      onMouseLeave={() => setIsDropHovered(false)}
                      onClick={() => fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      aria-label="Drag and drop repository ZIP or folder"
                      className={`group cursor-pointer rounded-[14px] px-6 py-6 text-center transition-all duration-300 ${
                        isDragging
                          ? "scale-[1.01] border border-solid border-[#2EA09E] bg-[#171E27]"
                          : "border border-dashed border-[#232D3A] bg-[#0B0F14] hover:border-[#2EA09E]/60 hover:bg-[#171E27]"
                      }`}
                    >
                      {/* A. Animated Folder Icon */}
                      <div className="relative mx-auto mb-3 flex h-14 w-14 items-center justify-center">
                        <div
                          className={`mo-float-folder relative flex h-14 w-14 items-center justify-center rounded-2xl transition-all duration-300 ${
                            fileReceivedPulse
                              ? "scale-95 bg-[#171E27] text-[#2EA09E]"
                              : folderOpen
                              ? "scale-110 bg-[#171E27] text-[#2EA09E]"
                              : "bg-[#171E27] text-[#E6EDF3] group-hover:scale-105 group-hover:text-[#2EA09E]"
                          }`}
                        >
                          <CrossfadeIcon stateKey={folderOpen ? "open" : selectedSource ? "received" : "closed"}>
                            {folderOpen ? (
                              <FolderOpen className="h-7 w-7" strokeWidth={1.65} />
                            ) : (
                              <Folder className="h-7 w-7" strokeWidth={1.65} />
                            )}
                          </CrossfadeIcon>
                        </div>
                      </div>

                      {/* B. Drag & Drop Copy */}
                      <div className="text-base font-semibold text-[#E6EDF3] transition-colors duration-200">
                        {isDragging ? "Release to add your repository." : "Drag & Drop your repository here"}
                      </div>
                      <div className="mt-1.5 text-xs font-medium text-[#8B949E]">or</div>

                      {/* C. Prominent Choose Repository + Folder Selection */}
                      <div
                        className="mt-4 flex flex-wrap items-center justify-center gap-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          ref={browseMagRef}
                          {...browseMagProps}
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-[11px] bg-[#2EA09E] px-5 py-2.5 text-xs font-semibold text-[#0B0F14] transition-colors duration-200 hover:bg-[#38B5B3] active:scale-[0.97]"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Upload ZIP
                        </button>

                        <button
                          type="button"
                          onClick={() => folderInputRef.current?.click()}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-[11px] bg-[#171E27] px-4 py-2.5 text-xs font-semibold text-[#E6EDF3] transition-colors duration-200 hover:bg-[#1F2936] active:scale-[0.97]"
                        >
                          <FolderUp className="h-3.5 w-3.5 text-[#2EA09E]" />
                          Select Folder
                        </button>
                      </div>

                      <div className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-[#8B949E]">
                        <span>ZIP archives &amp; folders supported · Maximum size {MAX_ZIP_UPLOAD_MB} MB</span>
                        <InfoButton helpId="upload-feature" />
                      </div>
                      <p className="mt-1.5 text-[11px] tracking-wide text-[#6E7681]">
                        Static analysis · Dependency mapping · AI-powered code exploration
                      </p>

                      {/* Selected File / Folder Pill */}
                      {selectedSource && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mo-code mo-mask-reveal mt-4 inline-flex max-w-full items-center gap-2 rounded-[9px] border border-[#2EA09E]/45 bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#E6EDF3] shadow-sm"
                        >
                          {selectedSource.kind === "zip" ? (
                            <FileArchive className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                          ) : (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-[#2EA09E]" />
                          )}
                          <span className="truncate">{selectedSource.label}</span>
                          {selectedSource.sizeLabel && (
                            <span className="shrink-0 text-[10.5px] text-[#2EA09E]">
                              {selectedSource.sizeLabel}
                            </span>
                          )}
                          {selectedSource.kind === "folder" && (
                            <span className="shrink-0 text-[10.5px] text-[#8B949E]">
                              · {selectedSource.count} files
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="ml-1 cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] font-sans font-semibold text-[#2EA09E] hover:bg-[#171E27] hover:text-[#E6EDF3]"
                            aria-label="Change selected repository"
                          >
                            Change
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedSource(null)}
                            className="cursor-pointer rounded p-0.5 text-[#8B949E] hover:text-[#E6EDF3]"
                            aria-label="Clear selected repository"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    {selectedSource && (
                      <Button
                        size="lg"
                        variant="primary"
                        magnetic
                        className="mo-mask-reveal mt-4 w-full"
                        onClick={handleSubmit}
                      >
                        Analyze Repository
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    )}

                    {/* Divider */}
                    <div className="my-4 flex items-center gap-3">
                      <span className="h-px flex-1 bg-[#232D3A]" />
                      <span className="text-[11px] font-medium tracking-wider text-[#6E7681] uppercase">
                        or
                      </span>
                      <span className="h-px flex-1 bg-[#232D3A]" />
                    </div>

                    {/* D. Connect GitHub Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        setMode("github");
                      }}
                      className="group flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-[12px] bg-[#171E27] px-4 py-3 text-xs font-semibold text-[#E6EDF3] transition-colors duration-200 hover:bg-[#1F2936] active:scale-[0.99]"
                    >
                      <GitHubIcon className="h-4 w-4 text-[#8B949E] transition-colors group-hover:text-[#2EA09E]" />
                      <span>Connect GitHub</span>
                    </button>
                  </>
                ) : (
                  <MaskReveal className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#232D3A] bg-[#171E27] text-[#2EA09E]">
                          <GitHubIcon className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-[#E6EDF3]">
                            Connect GitHub Repository
                          </div>
                          <div className="text-[11px] text-[#8B949E]">
                            Clone and decode any public GitHub repository
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setLocalError(null);
                          setMode("file");
                        }}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#232D3A] bg-[#171E27] px-2.5 py-1 text-[11px] font-medium text-[#8B949E] transition-colors hover:border-[#2EA09E]/50 hover:text-[#E6EDF3]"
                      >
                        <FileArchive className="h-3 w-3" />
                        Upload Files
                      </button>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-[#E6EDF3]">
                        Public GitHub Repository URL
                      </label>
                      <input
                        autoFocus
                        type="url"
                        placeholder="https://github.com/owner/repository"
                        value={githubUrl}
                        onChange={(e) => setGithubUrl(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && canSubmit && handleSubmit()}
                        className="mo-code w-full rounded-[11px] border border-[#232D3A] bg-[#0B0F14] px-3.5 py-2.5 text-sm text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-[#2EA09E] focus:outline-none"
                      />
                      <p className="mt-1.5 text-[11px] text-[#8B949E]">
                        Analyzes Python, JavaScript/TypeScript, Java, C, C++, Go, Rust, and C# modules in the repository.
                      </p>
                    </div>

                    <Button
                      size="lg"
                      variant="primary"
                      magnetic
                      className="w-full"
                      disabled={!canSubmit}
                      onClick={handleSubmit}
                    >
                      Analyze Repository
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </MaskReveal>
                )}

                {/* Hidden inputs for ZIP & Folder browsing */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip"
                  onChange={handleFileSelect}
                  className="hidden"
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  webkitdirectory=""
                  directory=""
                  multiple
                  onChange={handleFolderSelect}
                  className="hidden"
                />

                {displayError && (
                  <div
                    key={errorShakeKey}
                    className="mo-error-shake mt-4 flex items-start gap-2.5 rounded-[10px] bg-[#171E27] px-3.5 py-2.5 text-xs text-[#E6EDF3]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8B949E]" />
                    <span>{displayError}</span>
                  </div>
                )}

                {backendOk === false && (
                  <div className="mt-4 text-xs text-[#8B949E]">
                    Backend not reachable — verify{" "}
                    <code className="mo-code font-semibold text-[#E6EDF3]">uvicorn</code> is running on
                    port 8000.
                  </div>
                )}
              </div>
            </div>

            {savedSessions.length > 0 && (
              <div className="mo-glass-l2 mt-6 w-full max-w-[640px] rounded-[18px] border border-[#232D3A] p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#8B949E] uppercase">
                    <Clock className="h-3.5 w-3.5 text-[#2EA09E]" />
                    Recent Repositories ({savedSessions.length})
                    <InfoButton helpId="sessions-feature" />
                  </div>
                  {onResetBrowserIdentity && !confirmResetIdentity && (
                    <button
                      type="button"
                      onClick={() => setConfirmResetIdentity(true)}
                      className="cursor-pointer text-[11px] font-medium text-[#6E7681] underline-offset-2 transition-colors hover:text-[#E6EDF3] hover:underline"
                    >
                      Reset Browser Identity
                    </button>
                  )}
                </div>
                {confirmResetIdentity && (
                  <div className="mb-3 rounded-[10px] bg-[#0B0F14] p-3 text-xs text-[#E6EDF3]">
                    <p className="font-semibold text-[#E6EDF3]">Reset Browser Identity?</p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-[#8B949E]">
                      <li>This browser will receive a new identity.</li>
                      <li>Previously saved repositories associated with the old identity will no longer appear.</li>
                      <li>Clearing the token does NOT revoke the old token server-side.</li>
                    </ul>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isResettingIdentity}
                        onClick={async () => {
                          setIsResettingIdentity(true);
                          try {
                            await onResetBrowserIdentity();
                            setConfirmResetIdentity(false);
                          } catch {
                            // Keep confirmation/error visible on refresh failure
                          } finally {
                            setIsResettingIdentity(false);
                          }
                        }}
                        className="cursor-pointer rounded-[8px] bg-[#2EA09E] px-2.5 py-1 text-[11px] font-semibold text-[#0B0F14] hover:bg-[#38B5B3] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isResettingIdentity ? "Resetting…" : "Confirm Reset"}
                      </button>
                      <button
                        type="button"
                        disabled={isResettingIdentity}
                        onClick={() => setConfirmResetIdentity(false)}
                        className="cursor-pointer rounded-[8px] bg-[#171E27] px-2.5 py-1 text-[11px] font-semibold text-[#8B949E] hover:text-[#E6EDF3]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                <div className="divide-y divide-[#1C242E]">
                  {savedSessions.slice(0, 6).map((sess) => {
                    const isRestoring = restoringSessionId === sess.session_id;
                    const isConfirming = confirmDeleteId === sess.session_id;
                    const accessed =
                      Number.isFinite(Number(sess.last_accessed_at)) && Number(sess.last_accessed_at) > 0
                        ? new Date(Number(sess.last_accessed_at) * 1000).toLocaleString()
                        : "";
                    return (
                      <div
                        key={sess.session_id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="mo-code truncate font-semibold text-[#E6EDF3]">
                              {sess.repo_name}
                            </span>
                            <span
                              className={`text-[11px] font-medium ${
                                sess.restorable ? "text-[#2EA09E]" : "text-[#8B949E]"
                              }`}
                            >
                              · {sess.restorable ? "Complete" : "Incomplete"}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#6E7681]">
                            {sess.file_count} files · {sess.function_count} functions
                            {accessed ? ` · ${accessed}` : ""}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!sess.restorable || isRestoring}
                            onClick={() => onRestoreSession?.(sess.session_id)}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#171E27] px-2.5 py-1 text-[11px] font-semibold text-[#E6EDF3] transition-colors hover:bg-[#1E2733] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <RotateCcw className={`h-3 w-3 ${isRestoring ? "animate-spin" : ""}`} />
                            {isRestoring ? "Restoring…" : "Reopen"}
                          </button>

                          {isConfirming ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                onDeleteSession?.(sess.session_id);
                              }}
                              className="cursor-pointer rounded-[8px] bg-[#171E27] px-2.5 py-1 text-[11px] font-semibold text-[#E6EDF3] hover:bg-[#1E2733]"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(sess.session_id)}
                              className="cursor-pointer rounded-[8px] bg-[#171E27] p-1.5 text-[#6E7681] hover:text-[#E6EDF3]"
                              aria-label={`Delete ${sess.repo_name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            </section>
          </main>
          </div>
        </div>
      )}
    </div>
  );
}
