import React, { useState, useRef } from "react";
import {
  UploadCloud,
  GitBranch,
  FileArchive,
  ArrowRight,
  AlertCircle,
  Workflow,
  GitFork,
  Sparkles,
  Zap,
  HeartPulse,
  FolderTree,
  CheckCircle2,
} from "lucide-react";
import Logo from "./Logo";
import { Button } from "./ui/Primitives";
import { useToast } from "./ui/ToastProvider";

const FEATURES = [
  { label: "Function Map", icon: Workflow },
  { label: "Dependency Graph", icon: GitFork },
  { label: "Project Explorer", icon: FolderTree },
  { label: "AI Assistant", icon: Sparkles },
  { label: "Change Impact", icon: Zap },
  { label: "Code Health", icon: HeartPulse },
];

export default function UploadForm({ onStartAnalysis, error, backendOk }) {
  const [mode, setMode] = useState("file");
  const [file, setFile] = useState(null);
  const [githubUrl, setGithubUrl] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState(null);
  const fileInputRef = useRef(null);
  const toast = useToast();

  const displayError = error || localError;

  const validateFile = (f) => {
    if (!f.name.toLowerCase().endsWith(".zip")) {
      const msg = "Only .zip repository archives are supported.";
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
    if (sel && validateFile(sel)) {
      setFile(sel);
      toast.info(`Selected ${sel.name}`);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && validateFile(dropped)) {
      setFile(dropped);
      toast.info(`Selected ${dropped.name}`);
    }
  };

  const handleSubmit = () => {
    setLocalError(null);
    if (mode === "file" && file) {
      onStartAnalysis({ mode: "file", file, label: file.name });
    } else if (mode === "github" && githubUrl.trim()) {
      const url = githubUrl.trim();
      onStartAnalysis({ mode: "github", githubUrl: url, label: url });
    } else {
      setLocalError("Please provide a file or GitHub URL.");
    }
  };

  const canSubmit = (mode === "file" && !!file) || (mode === "github" && !!githubUrl.trim());

  return (
    <div className="mo-midnight-grid flex min-h-screen flex-col text-[#FFF3E5]">
      {/* Top Navigation */}
      <header className="flex items-center justify-between border-b border-[#A9B8C2]/18 bg-[#0C1E2A]/60 px-5 py-3.5 backdrop-blur-2xl sm:px-10">
        <div className="flex items-center gap-3">
          <Logo size={28} />
          <div className="flex items-center gap-2.5">
            <span className="text-base font-bold tracking-tight text-[#FFF3E5]">
              Minus One
            </span>
            <span className="hidden rounded-full border border-[#344956] bg-[#071721]/80 px-2.5 py-0.5 text-[10.5px] font-medium text-[#A9B8C2] sm:inline-block">
              Code Intelligence
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-full border border-[#344956] bg-[#071721]/75 px-3 py-1.5 text-xs">
          <span
            className={`h-2 w-2 rounded-full ${
              backendOk === null
                ? "bg-amber-400"
                : backendOk
                ? "bg-emerald-400"
                : "bg-rose-400"
            }`}
          />
          <span className="text-[#A9B8C2]">
            {backendOk === null
              ? "Checking engine…"
              : backendOk
              ? "Engine online"
              : "Backend offline"}
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-5 py-12 sm:py-16">
        <div className="mo-view-enter mb-10 max-w-2xl text-center">
          <div className="mo-glass-hud mb-4 inline-flex items-center gap-2 px-3.5 py-1 text-xs font-medium text-[#A9B8C2]">
            <Sparkles className="h-3.5 w-3.5 text-[#FFF3E5]" />
            Minus One · Code Intelligence Platform
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-[#FFF3E5] sm:text-5xl sm:leading-[1.1]">
            Architectural clarity
            <span className="block text-[#A9B8C2]">for your codebase</span>
          </h1>
          <p className="mt-4 text-base leading-relaxed text-[#A9B8C2] sm:text-[17px]">
            Upload any Python or JavaScript/TypeScript repository to map function
            calls, trace module dependencies, simulate change impact, and query AI
            grounded in static analysis.
          </p>

          <div className="mo-stagger mt-6 flex flex-wrap items-center justify-center gap-2">
            {FEATURES.map(({ label, icon: Icon }) => (
              <span
                key={label}
                className="mo-glass-hud inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#A9B8C2]"
              >
                <Icon className="h-3.5 w-3.5 text-[#FFF3E5]/85" strokeWidth={1.8} />
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Upload Card */}
        <div className="mo-view-enter mo-glass-card w-full max-w-[520px] p-6 sm:p-8">
          <div className="mb-5">
            <h2 className="text-lg font-bold tracking-tight text-[#FFF3E5]">
              Analyze a Repository
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#A9B8C2]">
              Upload a ZIP archive or provide a public GitHub repository URL.
            </p>
          </div>

          {/* Mode Tabs */}
          <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-[10px] border border-[#344956] bg-[#071721]/75 p-1">
            <button
              type="button"
              onClick={() => setMode("file")}
              className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-[8px] px-3 py-2 text-xs font-semibold transition-all ${
                mode === "file"
                  ? "bg-[#344956] text-[#FFF3E5] shadow-xs"
                  : "text-[#A9B8C2] hover:bg-[#263744]/60 hover:text-[#FFF3E5]"
              }`}
            >
              <FileArchive className="h-3.5 w-3.5" />
              Upload ZIP
            </button>
            <button
              type="button"
              onClick={() => setMode("github")}
              className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-[8px] px-3 py-2 text-xs font-semibold transition-all ${
                mode === "github"
                  ? "bg-[#344956] text-[#FFF3E5] shadow-xs"
                  : "text-[#A9B8C2] hover:bg-[#263744]/60 hover:text-[#FFF3E5]"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              GitHub URL
            </button>
          </div>

          {mode === "file" ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
              className={`cursor-pointer rounded-[12px] border-2 border-dashed px-6 py-9 text-center transition-all duration-200 ${
                isDragging
                  ? "border-[#FFF3E5]/75 bg-[#263744]/70"
                  : "border-[#344956] bg-[#071721]/55 hover:border-[#A9B8C2]/55 hover:bg-[#263744]/50"
              }`}
            >
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-[12px] border border-[#A9B8C2]/25 bg-[#0C1E2A]/80 text-[#FFF3E5] backdrop-blur-md">
                <UploadCloud className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div className="text-sm font-semibold text-[#FFF3E5]">
                Drag & drop your repository ZIP here
              </div>
              <div className="mt-1 text-xs text-[#8295A2]">
                or click to browse · supports .zip archives up to 50 MB
              </div>
              {file && (
                <div className="mo-code mt-3 inline-flex items-center gap-1.5 rounded-[8px] border border-[#496373] bg-[#344956] px-3 py-1 text-xs font-medium text-[#FFF3E5]">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                  {file.name}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#FFF3E5]">
                Public GitHub Repository URL
              </label>
              <input
                type="text"
                placeholder="https://github.com/owner/repository"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && canSubmit && handleSubmit()}
                className="mo-code w-full rounded-[10px] border border-[#344956] bg-[#071721]/75 px-3.5 py-2.5 text-sm text-[#FFF3E5] placeholder:text-[#8295A2] focus:border-[#A9B8C2]/65 focus:outline-none"
              />
              <p className="text-[11px] text-[#8295A2]">
                Analyzes Python, JavaScript, and TypeScript modules in the repository.
              </p>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            onChange={handleFileSelect}
            className="hidden"
          />

          <Button
            size="lg"
            variant="primary"
            className="mt-5 w-full"
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            Analyze Repository
            <ArrowRight className="h-4 w-4" />
          </Button>

          {displayError && (
            <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-rose-700/60 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <span>{displayError}</span>
            </div>
          )}

          {backendOk === false && (
            <div className="mt-4 text-xs text-[#8295A2]">
              Backend not reachable — verify{" "}
              <code className="mo-code font-semibold text-[#FFF3E5]">uvicorn</code> is running on
              port 8000.
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
