import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileCode, Image as ImageIcon, Globe, Loader2, Check } from "lucide-react";
import { Button } from "./ui/Primitives";
import { InfoButton } from "./ui/ContextualHelp";
import { CrossfadeIcon, OriginMenu, ToggleSwitch } from "./ui/MotionPrimitives";
import { useToast } from "./ui/ToastProvider";
import { useSuccessPulse } from "../utils/motionSystem";
import {
  buildExportFilename,
  exportInteractiveHtml,
  exportPng,
  exportSvg,
} from "../utils/exportVisualization";

export default function ExportMenu({
  getSvg,
  getGraphData,
  visualizationName,
  vizSlug,
  detailName = "",
  title,
  subtitle = "",
  disabled = false,
  size = "sm",
}) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [busyFormat, setBusyFormat] = useState(null);
  const [transparentPng, setTransparentPng] = useState(false);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const toast = useToast();
  const { pulsing: exportSuccess, trigger: triggerExportSuccess } = useSuccessPulse(900);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      if (!open || closing) return;
      setClosing(true);
      window.setTimeout(() => {
        setOpen(false);
        setClosing(false);
        if (restoreFocus) triggerRef.current?.focus();
      }, 150);
    },
    [open, closing]
  );

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        closeMenu();
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") closeMenu(true);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, closeMenu]);

  const handleExport = async (format) => {
    if (busyFormat) return;
    const svgEl = getSvg?.();
    const graphData = getGraphData?.() || { nodes: [], edges: [] };

    if (!svgEl || (!graphData.nodes?.length && !svgEl.querySelector("rect, circle, path, polygon"))) {
      toast.error(`Nothing to export: ${visualizationName} is currently empty.`);
      closeMenu();
      return;
    }

    const filename = buildExportFilename(vizSlug, detailName, format);
    setBusyFormat(format);

    try {
      if (format === "svg") {
        exportSvg(svgEl, filename);
        toast.success(`Exported ${visualizationName} as ${filename}`);
      } else if (format === "png") {
        await exportPng(svgEl, filename, { transparentBg: transparentPng, scale: 2 });
        toast.success(`Exported ${visualizationName} as ${filename}`);
      } else if (format === "html") {
        exportInteractiveHtml(
          svgEl,
          {
            title: title || visualizationName,
            subtitle,
            visualizationType: visualizationName,
            nodes: graphData.nodes || [],
            edges: graphData.edges || [],
          },
          filename
        );
        toast.success(`Exported interactive HTML: ${filename}`);
      }
      triggerExportSuccess();
      closeMenu();
    } catch (err) {
      toast.error(err?.message || `Failed to export ${visualizationName}.`);
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <Button
        ref={triggerRef}
        size={size}
        variant="secondary"
        success={exportSuccess}
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={disabled || Boolean(busyFormat)}
        onClick={() => {
          if (open) closeMenu();
          else {
            setClosing(false);
            setOpen(true);
          }
        }}
        title={disabled ? `No ${visualizationName} diagram available to export` : `Export ${visualizationName}`}
      >
        <CrossfadeIcon stateKey={busyFormat ? "busy" : exportSuccess ? "done" : "idle"}>
          {busyFormat ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-200" />
          ) : exportSuccess ? (
            <Check className="h-3.5 w-3.5 text-teal-300" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
        </CrossfadeIcon>
        <span>
          {busyFormat
            ? `Exporting ${busyFormat.toUpperCase()}…`
            : exportSuccess
            ? "Exported"
            : "Export"}
        </span>
      </Button>

      <OriginMenu
        open={open}
        closing={closing}
        origin="top right"
        ariaLabel={`Export ${visualizationName}`}
        className="absolute right-0 z-[70] mt-2 w-68 overflow-hidden p-2"
      >
          <div className="flex items-center justify-between border-b border-[#232D3A]/70 px-2.5 py-1.5">
            <div className="min-w-0">
              <div className="text-[10.5px] font-bold tracking-wider text-[#6E7681] uppercase">
                Export Visualization
              </div>
              <div className="truncate text-xs font-semibold text-[#E6EDF3]">
                {visualizationName}
                {detailName ? ` · ${detailName}` : ""}
              </div>
            </div>
            <InfoButton helpId="export-feature" />
          </div>

          <div className="mt-1.5 space-y-1">
            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => handleExport("svg")}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#171E27] disabled:opacity-50"
            >
              <FileCode className="h-4 w-4 shrink-0 text-[#6EA8C7]" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#E6EDF3]">SVG Vector</div>
                <div className="text-[10.5px] text-[#6E7681]">Scalable lossless vector</div>
              </div>
              <span className="mo-code text-[10px] text-[#8B949E]">.svg</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => handleExport("png")}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#171E27] disabled:opacity-50"
            >
              <ImageIcon className="h-4 w-4 shrink-0 text-[#84B59A]" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#E6EDF3]">PNG Image (2×)</div>
                <div className="text-[10.5px] text-[#6E7681]">High-resolution raster</div>
              </div>
              <span className="mo-code text-[10px] text-[#8B949E]">.png</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => handleExport("html")}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#171E27] disabled:opacity-50"
            >
              <Globe className="h-4 w-4 shrink-0 text-[#C9B28A]" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#E6EDF3]">Interactive HTML</div>
                <div className="text-[10.5px] text-[#6E7681]">Standalone pan, zoom &amp; inspect</div>
              </div>
              <span className="mo-code text-[10px] text-[#8B949E]">.html</span>
            </button>
          </div>

          <div className="mt-1.5 border-t border-[#232D3A]/70 px-2.5 pt-2 pb-1">
            <ToggleSwitch
              checked={transparentPng}
              onChange={setTransparentPng}
              label="Transparent PNG background"
              interactionKey="export_transparent_png"
            />
          </div>
      </OriginMenu>
    </div>
  );
}
