import React, { useEffect, useRef, useState } from "react";
import { Download, FileCode, Image as ImageIcon, Globe, Loader2 } from "lucide-react";
import { Button } from "./ui/Primitives";
import { useToast } from "./ui/ToastProvider";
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
  const toast = useToast();

  const closeMenu = () => {
    if (!open || closing) return;
    setClosing(true);
    window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 150);
  };

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        closeMenu();
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape" && open) closeMenu();
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  });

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
        size={size}
        variant="secondary"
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
        {busyFormat ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        <span>{busyFormat ? `Exporting ${busyFormat.toUpperCase()}…` : "Export"}</span>
      </Button>

      {open && (
        <div
          className={`${
            closing ? "mo-popover-exit" : "mo-popover-enter"
          } mo-glass-hud absolute right-0 z-[70] mt-2 w-68 overflow-hidden p-2`}
          role="menu"
          aria-label={`Export ${visualizationName}`}
        >
          <div className="border-b border-[#344956]/70 px-2.5 py-1.5">
            <div className="text-[10.5px] font-bold tracking-wider text-[#8295A2] uppercase">
              Export Visualization
            </div>
            <div className="truncate text-xs font-semibold text-[#FFF3E5]">
              {visualizationName}
              {detailName ? ` · ${detailName}` : ""}
            </div>
          </div>

          <div className="mt-1.5 space-y-1">
            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => handleExport("svg")}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#263744] disabled:opacity-50"
            >
              <FileCode className="h-4 w-4 shrink-0 text-[#6EA8C7]" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#FFF3E5]">SVG Vector</div>
                <div className="text-[10.5px] text-[#8295A2]">Scalable lossless vector</div>
              </div>
              <span className="mo-code text-[10px] text-[#A9B8C2]">.svg</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => handleExport("png")}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#263744] disabled:opacity-50"
            >
              <ImageIcon className="h-4 w-4 shrink-0 text-[#84B59A]" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#FFF3E5]">PNG Image (2×)</div>
                <div className="text-[10.5px] text-[#8295A2]">High-resolution raster</div>
              </div>
              <span className="mo-code text-[10px] text-[#A9B8C2]">.png</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => handleExport("html")}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[#263744] disabled:opacity-50"
            >
              <Globe className="h-4 w-4 shrink-0 text-[#C9B28A]" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#FFF3E5]">Interactive HTML</div>
                <div className="text-[10.5px] text-[#8295A2]">Standalone pan, zoom &amp; inspect</div>
              </div>
              <span className="mo-code text-[10px] text-[#A9B8C2]">.html</span>
            </button>
          </div>

          <label className="mt-1.5 flex cursor-pointer items-center gap-2 border-t border-[#344956]/70 px-2.5 pt-2 pb-1 text-[11px] text-[#A9B8C2]">
            <input
              type="checkbox"
              checked={transparentPng}
              onChange={(e) => setTransparentPng(e.target.checked)}
              className="rounded border-[#344956] bg-[#071721]"
            />
            <span>Transparent PNG background</span>
          </label>
        </div>
      )}
    </div>
  );
}
