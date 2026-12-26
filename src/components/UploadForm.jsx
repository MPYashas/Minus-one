import React, { useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import MinusOneWordmark from "./MinusOneWordmark";
import MinusOneLogoReveal from "../animation-lab/MinusOneLogoReveal";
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
}) {
  const [mode, setMode] = useState("file"); // "file" | "github"
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [selectedSource, setSelectedSource] = useState(null); // { kind: "zip", file } | { kind: "folder", entries, label, count }
  const [githubUrl, setGithubUrl] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isDropHovered, setIsDropHovered] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const surfaceRef = useRef(null);
  const toast = useToast();
  const { track: trackUploadInteraction } = useMotion("upload_dropzone");
  const { pulsing: fileReceivedPulse, trigger: triggerFileReceivedPulse } = useSuccessPulse(500);
  const { ref: browseMagRef, magneticProps: browseMagProps } = useMagnetic({ enabled: true, maxOffset: 5 });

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
    <div className="mo-midnight-grid relative flex min-h-screen flex-col overflow-x-hidden text-white">

      {/* Permanent Top Navigation */}
      <header
        className="relative z-20 flex items-center justify-between border-b border-[#4A4B53]/35 bg-[#0D1A2F]/55 px-5 py-3.5 backdrop-blur-2xl sm:px-10"
      >
        <div className="flex items-center gap-3">
          <div
            className="flex items-center"
            aria-label="Minus One"
          >
            <MinusOneWordmark size="sm" />
          </div>
          <span className="hidden rounded-full border border-[#4A4B53]/70 bg-[#071721]/80 px-2.5 py-0.5 text-[10.5px] font-medium text-[#AAB5C5] sm:inline-block">
            Code Intelligence
          </span>
        </div>

        <div className="flex items-center gap-2.5">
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

      {/* Main Content */}
      <main
        className="relative z-20 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 py-10 sm:py-14"
      >
        {isProcessing ? (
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
        ) : (
          <>
            {/* Scene 3 Heading */}
            <MaskReveal
              className={`mb-8 max-w-xl text-center transition-opacity duration-300 ${
                isDragging ? "opacity-45" : "opacity-100"
              }`}
            >
              <div className="mb-5 flex justify-center">
                <MinusOneLogoReveal sizeClassName="w-[min(58vw,280px)] sm:w-[min(44vw,320px)]" />
              </div>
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
                Upload your repository and discover how everything connects.
              </p>
            </MaskReveal>

            {/* Glassmorphism Upload Card with Animated Gradient Border */}
            <div
              className={`mo-upload-frame w-full max-w-[560px] ${
                isDragging ? "mo-upload-frame--drag scale-[1.015]" : ""
              } ${fileReceivedPulse ? "mo-success-pulse" : ""}`}
            >
              <div
                ref={surfaceRef}
                onMouseMove={handleSurfaceMouseMove}
                className="mo-upload-surface relative overflow-hidden p-6 sm:p-8"
                style={{
                  backgroundImage:
                    "radial-gradient(380px circle at var(--mo-spot-x, 50%) var(--mo-spot-y, 20%), rgba(34, 211, 238, 0.08), transparent 65%), linear-gradient(155deg, rgba(13, 26, 47, 0.84) 0%, rgba(7, 23, 33, 0.80) 62%, rgba(74, 75, 83, 0.22) 100%)",
                }}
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
                      className={`mo-dropzone-recessed group cursor-pointer rounded-[14px] px-6 py-8 text-center transition-all duration-300 ${
                        isDragging
                          ? "scale-[1.01] border border-solid border-cyan-300/80 bg-[#0D1A2F]/90 shadow-[inset_0_0_36px_rgba(34,211,238,0.16)]"
                          : "border border-dashed border-[#4A4B53]/80 bg-[#071721]/65 hover:border-cyan-300/45 hover:bg-[#0D1A2F]/70"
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
                            fileReceivedPulse
                              ? "scale-95 border-teal-300/75 bg-[#0D1A2F] text-teal-200 shadow-[0_0_28px_rgba(45,212,191,0.35)]"
                              : folderOpen
                              ? "scale-110 border-cyan-300/60 bg-[#0D1A2F] text-cyan-200 shadow-[0_0_26px_rgba(34,211,238,0.32)]"
                              : "border-cyan-300/25 bg-[#0D1A2F]/90 text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.14)] group-hover:scale-105 group-hover:border-cyan-300/45"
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
                      <div className="text-base font-semibold text-white transition-colors duration-200">
                        {isDragging ? "Release to add your repository." : "Drag & Drop your repository here"}
                      </div>
                      <div className="mt-1.5 text-xs font-medium text-[#AAB5C5]">or</div>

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
                          className="mo-btn-sheen inline-flex cursor-pointer items-center gap-2 rounded-[11px] border border-cyan-300/35 bg-gradient-to-r from-[#0D1A2F] via-[#132944] to-[#0D1A2F] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_24px_rgba(2,8,14,0.45),0_0_16px_rgba(34,211,238,0.12)] transition-[border-color,box-shadow,transform] duration-200 hover:border-cyan-300/65 hover:shadow-[0_10px_28px_rgba(2,8,14,0.55),0_0_22px_rgba(34,211,238,0.22)] active:scale-[0.97]"
                        >
                          <Upload className="h-3.5 w-3.5 text-cyan-200" />
                          Choose Repository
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

                      <div className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-[#AAB5C5]/75">
                        <span>ZIP archives &amp; folders supported · Maximum size {MAX_ZIP_UPLOAD_MB} MB</span>
                        <InfoButton helpId="upload-feature" />
                      </div>

                      {/* Selected File / Folder Pill */}
                      {selectedSource && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mo-code mo-mask-reveal mt-4 inline-flex max-w-full items-center gap-2 rounded-[9px] border border-teal-400/35 bg-[#0D1A2F]/95 px-3 py-1.5 text-xs font-medium text-white shadow-sm"
                        >
                          {selectedSource.kind === "zip" ? (
                            <FileArchive className="h-3.5 w-3.5 shrink-0 text-teal-300" />
                          ) : (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-teal-300" />
                          )}
                          <span className="truncate">{selectedSource.label}</span>
                          {selectedSource.sizeLabel && (
                            <span className="shrink-0 text-[10.5px] text-cyan-200/85">
                              {selectedSource.sizeLabel}
                            </span>
                          )}
                          {selectedSource.kind === "folder" && (
                            <span className="shrink-0 text-[10.5px] text-[#AAB5C5]">
                              · {selectedSource.count} files
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="ml-1 cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] font-sans font-semibold text-cyan-200 hover:bg-[#263744] hover:text-white"
                            aria-label="Change selected repository"
                          >
                            Change
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedSource(null)}
                            className="cursor-pointer rounded p-0.5 text-[#AAB5C5] hover:text-white"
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
                        className="mo-mask-reveal mt-4 w-full border-cyan-300/35 bg-[#12263F] hover:border-cyan-300/60 hover:bg-[#193454]"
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

                    {/* D. Connect GitHub Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        setMode("github");
                      }}
                      className="group flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-[12px] border border-[#4A4B53]/80 bg-[#071721]/70 px-4 py-3 text-xs font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 hover:border-cyan-300/45 hover:bg-[#0D1A2F]/90 hover:shadow-[0_10px_26px_rgba(2,8,14,0.45),0_0_20px_rgba(34,211,238,0.12)] active:translate-y-0 active:scale-[0.99]"
                    >
                      <GitHubIcon className="h-4 w-4 text-[#AAB5C5] transition-colors group-hover:text-cyan-200" />
                      <span>Connect GitHub</span>
                    </button>
                  </>
                ) : (
                  <MaskReveal className="space-y-4">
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
                        Analyzes Python, JavaScript/TypeScript, Java, C, C++, Go, Rust, and C# modules in the repository.
                      </p>
                    </div>

                    <Button
                      size="lg"
                      variant="primary"
                      magnetic
                      className="w-full border-cyan-300/35 bg-[#12263F] hover:border-cyan-300/60 hover:bg-[#193454]"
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
                    className="mo-error-shake mt-4 flex items-start gap-2.5 rounded-[10px] border border-rose-700/60 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
                  >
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

            {savedSessions.length > 0 && (
              <div className="mo-glass-l2 mt-5 w-full rounded-[16px] p-4 sm:p-5">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#A9B8C2] uppercase">
                    <Clock className="h-3.5 w-3.5 text-cyan-300" />
                    Recent Repositories ({savedSessions.length})
                    <InfoButton helpId="sessions-feature" />
                  </div>
                </div>
                <div className="divide-y divide-[#344956]/60">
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
                            <span className="mo-code truncate font-semibold text-white">
                              {sess.repo_name}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                sess.restorable
                                  ? "bg-emerald-950/60 text-emerald-300 border border-emerald-700/50"
                                  : "bg-amber-950/60 text-amber-300 border border-amber-700/50"
                              }`}
                            >
                              {sess.restorable ? "Complete" : "Incomplete"}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#8295A2]">
                            {sess.file_count} files · {sess.function_count} functions
                            {accessed ? ` · ${accessed}` : ""}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!sess.restorable || isRestoring}
                            onClick={() => onRestoreSession?.(sess.session_id)}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] border border-cyan-300/35 bg-[#12263F] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:border-cyan-300/65 hover:bg-[#193454] disabled:cursor-not-allowed disabled:opacity-50"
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
                              className="cursor-pointer rounded-[8px] border border-rose-500/60 bg-rose-950/70 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/80"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(sess.session_id)}
                              className="cursor-pointer rounded-[8px] border border-[#344956] bg-[#071721]/70 p-1.5 text-[#8295A2] hover:border-rose-500/50 hover:text-rose-300"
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
          </>
        )}
      </main>
    </div>
  );
}
