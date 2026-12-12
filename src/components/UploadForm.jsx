import React, { useEffect, useRef, useState } from "react";
import {
  Folder,
  FolderOpen,
  FolderUp,
  FileArchive,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  SkipForward,
  Upload,
  X,
} from "lucide-react";
import Logo from "./Logo";
import ExtractionLoader from "./ExtractionLoader";
import { Button } from "./ui/Primitives";
import { useToast } from "./ui/ToastProvider";
import { collectDroppedEntries } from "../utils/zipFolder";

const INTRO_SEEN_KEY = "minusone_intro_seen";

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

function getInitialScene() {
  if (typeof window === "undefined") return "ready";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) return "ready";
  try {
    return window.localStorage.getItem(INTRO_SEEN_KEY) === "1" ? "returning" : "reveal";
  } catch {
    return "reveal";
  }
}

export default function UploadForm({
  onStartAnalysis,
  error,
  backendOk,
  onIntroModeChange,
  isProcessing = false,
  loaderStage = "uploading",
  uploadPercent = 0,
  sourceLabel = "",
  summaryPreview = null,
  onRetry,
  onBackToUpload,
}) {
  const [scene, setScene] = useState(getInitialScene); // "reveal" | "transition" | "returning" | "ready"
  const [logoFlightStyle, setLogoFlightStyle] = useState(null);
  const [mode, setMode] = useState("file"); // "file" | "github"
  const [selectedSource, setSelectedSource] = useState(null); // { kind: "zip", file } | { kind: "folder", entries, label, count }
  const [githubUrl, setGithubUrl] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isDropHovered, setIsDropHovered] = useState(false);
  const [localError, setLocalError] = useState(null);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const headerLogoRef = useRef(null);
  const introLogoRef = useRef(null);
  const toast = useToast();

  const markIntroSeen = () => {
    try {
      window.localStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // ignore storage failures
    }
  };

  // Drive Scenes 1 -> 2 -> 3 continuously without reloading
  useEffect(() => {
    if (isProcessing) {
      setScene("ready");
      onIntroModeChange?.("normal");
      return;
    }

    if (scene === "ready") {
      onIntroModeChange?.("normal");
      return;
    }

    if (scene === "returning") {
      onIntroModeChange?.("normal");
      const t = window.setTimeout(() => setScene("ready"), 340);
      return () => window.clearTimeout(t);
    }

    if (scene === "reveal") {
      onIntroModeChange?.("intro");
      setLogoFlightStyle(null);
      const t = window.setTimeout(() => {
        setScene("transition");
      }, 1950);
      return () => window.clearTimeout(t);
    }

    if (scene === "transition") {
      onIntroModeChange?.("normal");
      const headerEl = headerLogoRef.current;
      const introEl = introLogoRef.current;
      if (headerEl && introEl) {
        const targetRect = headerEl.getBoundingClientRect();
        const startRect = introEl.getBoundingClientRect();
        const dx =
          targetRect.left + targetRect.width / 2 - (startRect.left + startRect.width / 2);
        const dy =
          targetRect.top + targetRect.height / 2 - (startRect.top + startRect.height / 2);
        const scale = targetRect.width / Math.max(1, startRect.width);
        window.requestAnimationFrame(() => {
          setLogoFlightStyle({
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`,
          });
        });
      }

      const doneTimer = window.setTimeout(() => {
        markIntroSeen();
        setScene("ready");
        setLogoFlightStyle(null);
      }, 950);
      return () => window.clearTimeout(doneTimer);
    }
  }, [scene, isProcessing, onIntroModeChange]);

  const handleSkipIntro = () => {
    markIntroSeen();
    setLogoFlightStyle(null);
    setScene("ready");
    onIntroModeChange?.("normal");
  };

  const handleReplayIntro = () => {
    setLogoFlightStyle(null);
    setScene("reveal");
  };

  const displayError = error || localError;

  const validateZipFile = (f) => {
    if (!f.name.toLowerCase().endsWith(".zip")) {
      const msg = "Only .zip archives or repository folders are supported.";
      setLocalError(msg);
      toast.error(msg);
      return false;
    }
    if (f.size > 50 * 1024 * 1024) {
      const msg = "ZIP files must be 50 MB or smaller.";
      setLocalError(msg);
      toast.error(msg);
      return false;
    }
    setLocalError(null);
    return true;
  };

  const handleFileSelect = (e) => {
    const sel = e.target.files?.[0];
    e.target.value = "";
    if (sel && validateZipFile(sel)) {
      setSelectedSource({ kind: "zip", file: sel, label: sel.name });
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
    setLocalError(null);
    setSelectedSource({
      kind: "folder",
      entries,
      label: `${rootName}/`,
      count: entries.length,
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
          setSelectedSource({ kind: "zip", file, label: file.name });
          toast.info(`Selected ${file.name}`);
        }
        return;
      }

      if (dropped.kind === "folder") {
        if (!dropped.entries.length) {
          const msg = "The dropped folder is empty or contains only ignored files.";
          setLocalError(msg);
          toast.error(msg);
          return;
        }
        const rootName = (dropped.entries[0].relativePath.split("/")[0] || "repository").trim();
        setSelectedSource({
          kind: "folder",
          entries: dropped.entries,
          label: `${rootName}/`,
          count: dropped.entries.length,
        });
        toast.info(`Selected folder ${rootName}/ (${dropped.entries.length} files)`);
      }
    } catch (err) {
      const msg = err?.message || "Could not read dropped repository.";
      setLocalError(msg);
      toast.error(msg);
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

  const showIntroOverlay = scene === "reveal" || scene === "transition";
  const uploadVisible = isProcessing || scene === "transition" || scene === "ready" || scene === "returning";
  const headerBrandVisible = isProcessing || scene === "ready" || scene === "returning";
  const folderOpen = isDragging || isDropHovered;

  return (
    <div className="mo-midnight-grid relative flex min-h-screen flex-col overflow-x-hidden text-white">
      {/* Subtle Light Sweep during Scene 2 */}
      {scene === "transition" && (
        <div
          aria-hidden="true"
          className="mo-light-sweep pointer-events-none fixed inset-y-0 left-0 z-30 w-1/2 bg-gradient-to-r from-transparent via-cyan-300/12 to-transparent blur-2xl"
        />
      )}

      {/* Scene 1 & Scene 2 Continuous Intro Overlay */}
      {showIntroOverlay && (
        <div
          aria-hidden={scene === "transition"}
          className={`fixed inset-0 z-40 flex flex-col items-center justify-center px-6 transition-opacity duration-500 ${
            scene === "transition" ? "pointer-events-none" : ""
          }`}
        >
          {/* Ambient radial glow behind centered logo */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute h-72 w-72 rounded-full bg-cyan-400/10 blur-[72px] transition-opacity duration-700 ${
              scene === "transition" ? "opacity-0" : "opacity-100"
            }`}
          />

          {/* Centered Logo that glides smoothly to the top-left header */}
          <div
            ref={introLogoRef}
            style={
              logoFlightStyle
                ? {
                    ...logoFlightStyle,
                    transition: "transform 820ms cubic-bezier(0.22, 1, 0.36, 1)",
                    willChange: "transform",
                  }
                : { willChange: "transform" }
            }
            className="relative flex items-center justify-center rounded-2xl p-3"
          >
            <div className="mo-logo-reveal relative flex items-center justify-center">
              <div className="absolute inset-0 rounded-2xl bg-cyan-400/12 blur-xl" />
              <div className="relative flex h-20 w-20 items-center justify-center rounded-2xl border border-cyan-300/20 bg-[#0D1A2F]/80 shadow-[0_0_40px_rgba(34,211,238,0.16)] backdrop-blur-xl">
                <Logo size={46} />
              </div>
            </div>
          </div>

          {/* Brand & Tagline */}
          <div
            className={`mt-6 text-center transition-all duration-500 ${
              scene === "transition" ? "translate-y-2 opacity-0" : "opacity-100"
            }`}
          >
            <div className="mo-tagline-rise text-xs font-semibold tracking-[0.28em] text-[#AAB5C5] uppercase">
              Minus One
            </div>
            <p className="mo-tagline-rise mt-2.5 text-lg font-medium tracking-tight text-white sm:text-xl">
              Understand your code. Before you change it.
            </p>
          </div>

          {/* Skip Intro Button */}
          {scene === "reveal" && (
            <button
              type="button"
              onClick={handleSkipIntro}
              className="fixed right-6 bottom-6 z-50 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#4A4B53]/75 bg-[#0D1A2F]/80 px-3.5 py-1.5 text-xs font-medium text-[#AAB5C5] backdrop-blur-md transition-all duration-200 hover:border-cyan-300/45 hover:text-white active:scale-[0.98]"
            >
              <span>Skip Intro</span>
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Permanent Top Navigation */}
      <header
        className={`relative z-20 flex items-center justify-between border-b border-[#4A4B53]/35 bg-[#0D1A2F]/55 px-5 py-3.5 backdrop-blur-2xl transition-opacity duration-500 sm:px-10 ${
          uploadVisible ? "opacity-100" : "opacity-0"
        }`}
      >
        <div className="flex items-center gap-3">
          <div
            ref={headerLogoRef}
            className={`flex h-8 w-8 items-center justify-center rounded-[10px] border border-cyan-300/20 bg-[#071721]/85 shadow-[0_0_16px_rgba(34,211,238,0.12)] transition-opacity duration-300 ${
              headerBrandVisible ? "opacity-100" : "opacity-0"
            }`}
          >
            <Logo size={22} />
          </div>
          <div
            className={`flex items-center gap-2.5 transition-opacity duration-500 ${
              headerBrandVisible ? "opacity-100" : "opacity-0"
            }`}
          >
            <span className="text-base font-bold tracking-tight text-white">
              Minus One
            </span>
            <span className="hidden rounded-full border border-[#4A4B53]/70 bg-[#071721]/80 px-2.5 py-0.5 text-[10.5px] font-medium text-[#AAB5C5] sm:inline-block">
              Code Intelligence
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {!isProcessing && scene === "ready" && (
            <button
              type="button"
              onClick={handleReplayIntro}
              className="hidden cursor-pointer items-center gap-1.5 rounded-full border border-[#4A4B53]/65 bg-[#071721]/65 px-3 py-1 text-[11px] font-medium text-[#AAB5C5] transition-colors hover:border-cyan-300/40 hover:text-white sm:inline-flex"
              title="Replay opening animation"
            >
              <RotateCcw className="h-3 w-3" />
              Replay Intro
            </button>
          )}

          <div className="flex items-center gap-2 rounded-full border border-[#4A4B53]/75 bg-[#071721]/75 px-3 py-1.5 text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                backendOk === null
                  ? "bg-amber-400"
                  : backendOk
                  ? "bg-teal-400 shadow-[0_0_8px_rgba(45,212,191,0.75)]"
                  : "bg-rose-400"
              }`}
            />
            <span className="text-[#AAB5C5]">
              {backendOk === null
                ? "Checking engine…"
                : backendOk
                ? "Engine online"
                : "Backend offline"}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content (Scenes 3 & 4) */}
      <main
        className={`relative z-20 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 py-10 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] sm:py-14 ${
          uploadVisible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-6 opacity-0"
        }`}
      >
        {isProcessing ? (
          <ExtractionLoader
            embedded
            sourceLabel={sourceLabel}
            stageHint={loaderStage}
            uploadPercent={uploadPercent}
            summaryPreview={summaryPreview}
            error={error}
            onRetry={onRetry}
            onBack={onBackToUpload}
          />
        ) : (
          <>
            {/* Scene 3 Heading */}
            <div className="mb-8 max-w-xl text-center">
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-cyan-300/20 bg-[#0D1A2F]/75 px-3.5 py-1 text-xs font-medium text-[#AAB5C5] shadow-[0_0_20px_rgba(34,211,238,0.08)] backdrop-blur-md">
                <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.9)]" />
                Understand your code. Before you change it.
              </div>
              <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                Your codebase.{" "}
                <span className="bg-gradient-to-r from-white via-cyan-100 to-teal-200 bg-clip-text text-transparent">
                  Decoded.
                </span>
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-[#AAB5C5] sm:text-base">
                Start by uploading your repository.
              </p>
            </div>

            {/* Glassmorphism Upload Card with Animated Gradient Border */}
            <div className="mo-upload-frame w-full max-w-[560px]">
              <div className="mo-upload-surface p-6 sm:p-8">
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
                      className={`group cursor-pointer rounded-[14px] border border-dashed px-6 py-8 text-center transition-all duration-300 ${
                        isDragging
                          ? "border-cyan-300/75 bg-[#0D1A2F]/90 shadow-[inset_0_0_32px_rgba(34,211,238,0.12)]"
                          : "border-[#4A4B53]/80 bg-[#071721]/60 hover:border-cyan-300/45 hover:bg-[#0D1A2F]/70"
                      }`}
                    >
                      {/* A. Animated Folder Icon */}
                      <div className="relative mx-auto mb-4 flex h-16 w-16 items-center justify-center">
                        <div
                          aria-hidden="true"
                          className={`absolute inset-0 rounded-full bg-cyan-400/20 blur-xl transition-all duration-300 ${
                            folderOpen ? "scale-125 opacity-100" : "scale-100 opacity-70"
                          }`}
                        />
                        <div
                          className={`mo-float-folder relative flex h-14 w-14 items-center justify-center rounded-2xl border transition-all duration-300 ${
                            folderOpen
                              ? "scale-110 border-cyan-300/55 bg-[#0D1A2F] text-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.28)]"
                              : "border-cyan-300/25 bg-[#0D1A2F]/90 text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.14)] group-hover:scale-105 group-hover:border-cyan-300/45"
                          }`}
                        >
                          {folderOpen ? (
                            <FolderOpen className="h-7 w-7" strokeWidth={1.65} />
                          ) : (
                            <Folder className="h-7 w-7" strokeWidth={1.65} />
                          )}
                        </div>
                      </div>

                      {/* B. Drag & Drop Copy */}
                      <div className="text-base font-semibold text-white">
                        Drag &amp; Drop your repository here
                      </div>
                      <div className="mt-1.5 text-xs font-medium text-[#AAB5C5]">or</div>

                      {/* C. Prominent Browse Files + Folder Selection */}
                      <div
                        className="mt-4 flex flex-wrap items-center justify-center gap-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="mo-btn-sheen inline-flex cursor-pointer items-center gap-2 rounded-[11px] border border-cyan-300/35 bg-gradient-to-r from-[#0D1A2F] via-[#132944] to-[#0D1A2F] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_24px_rgba(2,8,14,0.45),0_0_16px_rgba(34,211,238,0.12)] transition-all duration-200 hover:border-cyan-300/65 hover:shadow-[0_10px_28px_rgba(2,8,14,0.55),0_0_22px_rgba(34,211,238,0.22)] active:scale-[0.97]"
                        >
                          <Upload className="h-3.5 w-3.5 text-cyan-200" />
                          Browse Files
                        </button>

                        <button
                          type="button"
                          onClick={() => folderInputRef.current?.click()}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-[11px] border border-[#4A4B53]/80 bg-[#071721]/80 px-4 py-2.5 text-xs font-semibold text-[#AAB5C5] transition-all duration-200 hover:border-cyan-300/40 hover:bg-[#0D1A2F] hover:text-white active:scale-[0.97]"
                        >
                          <FolderUp className="h-3.5 w-3.5 text-teal-200/85" />
                          Select Folder
                        </button>
                      </div>

                      <div className="mt-3 text-[11px] text-[#AAB5C5]/75">
                        Supports repository folders &amp; <span className="mo-code">.zip</span> archives up to 50 MB
                      </div>

                      {/* Selected File / Folder Pill */}
                      {selectedSource && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mo-code mt-4 inline-flex max-w-full items-center gap-2 rounded-[9px] border border-teal-400/35 bg-[#0D1A2F]/95 px-3 py-1.5 text-xs font-medium text-white shadow-sm"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-300" />
                          <span className="truncate">{selectedSource.label}</span>
                          {selectedSource.kind === "folder" && (
                            <span className="shrink-0 text-[10.5px] text-[#AAB5C5]">
                              ({selectedSource.count} files)
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedSource(null)}
                            className="ml-1 cursor-pointer rounded p-0.5 text-[#AAB5C5] hover:text-white"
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
                        className="mt-4 w-full border-cyan-300/35 bg-[#12263F] hover:border-cyan-300/60 hover:bg-[#193454]"
                        onClick={handleSubmit}
                      >
                        Analyze Repository
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    )}

                    {/* Divider */}
                    <div className="my-4 flex items-center gap-3">
                      <span className="h-px flex-1 bg-[#4A4B53]/50" />
                      <span className="text-[11px] font-medium tracking-wider text-[#AAB5C5]/70 uppercase">
                        or
                      </span>
                      <span className="h-px flex-1 bg-[#4A4B53]/50" />
                    </div>

                    {/* D. Connect GitHub Repository Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        setMode("github");
                      }}
                      className="group flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-[12px] border border-[#4A4B53]/80 bg-[#071721]/70 px-4 py-3 text-xs font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 hover:border-cyan-300/45 hover:bg-[#0D1A2F]/90 hover:shadow-[0_10px_26px_rgba(2,8,14,0.45),0_0_20px_rgba(34,211,238,0.12)] active:translate-y-0 active:scale-[0.99]"
                    >
                      <GitHubIcon className="h-4 w-4 text-[#AAB5C5] transition-colors group-hover:text-cyan-200" />
                      <span>Connect GitHub Repository</span>
                    </button>
                  </>
                ) : (
                  <div className="mo-view-enter space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-cyan-300/25 bg-[#071721]/85 text-cyan-200">
                          <GitHubIcon className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-white">
                            Connect GitHub Repository
                          </div>
                          <div className="text-[11px] text-[#AAB5C5]">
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
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#4A4B53]/70 bg-[#071721]/70 px-2.5 py-1 text-[11px] font-medium text-[#AAB5C5] transition-colors hover:border-cyan-300/40 hover:text-white"
                      >
                        <FileArchive className="h-3 w-3" />
                        Upload Files
                      </button>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-white">
                        Public GitHub Repository URL
                      </label>
                      <input
                        autoFocus
                        type="url"
                        placeholder="https://github.com/owner/repository"
                        value={githubUrl}
                        onChange={(e) => setGithubUrl(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && canSubmit && handleSubmit()}
                        className="mo-code w-full rounded-[11px] border border-[#4A4B53]/85 bg-[#071721]/85 px-3.5 py-2.5 text-sm text-white placeholder:text-[#AAB5C5]/55 focus:border-cyan-300/60 focus:outline-none"
                      />
                      <p className="mt-1.5 text-[11px] text-[#AAB5C5]/80">
                        Analyzes Python, JavaScript, and TypeScript modules in the repository.
                      </p>
                    </div>

                    <Button
                      size="lg"
                      variant="primary"
                      className="w-full border-cyan-300/35 bg-[#12263F] hover:border-cyan-300/60 hover:bg-[#193454]"
                      disabled={!canSubmit}
                      onClick={handleSubmit}
                    >
                      Analyze Repository
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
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
                  <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-rose-700/60 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                    <span>{displayError}</span>
                  </div>
                )}

                {backendOk === false && (
                  <div className="mt-4 text-xs text-[#AAB5C5]">
                    Backend not reachable — verify{" "}
                    <code className="mo-code font-semibold text-white">uvicorn</code> is running on
                    port 8000.
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
