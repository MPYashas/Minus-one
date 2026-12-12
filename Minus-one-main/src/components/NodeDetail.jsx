import React from "react";
import { X, FileCode2, Zap, Layers, Box, Code2, Package, Folder } from "lucide-react";
import { Badge, Button } from "./ui/Primitives";

function MetaSection({ label, children }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold tracking-wider text-[#8295A2] uppercase">
        {label}
      </div>
      <div>{children}</div>
    </div>
  );
}

const TYPE_ICON = {
  file: FileCode2,
  directory: Folder,
  class: Box,
  function: Code2,
  variable: Layers,
  package: Package,
};

export default function NodeDetail({ node, onClose, onOpenFile, onAnalyzeImpact }) {
  if (!node) return null;
  const m = node.metadata || {};
  const Icon = TYPE_ICON[node.type] || Box;
  const sourceFile =
    node.type === "file" ? node.id : typeof m.file === "string" ? m.file : null;

  return (
    <div className="mo-view-enter flex h-full flex-col bg-[#0C1E2A]/62 text-[#FFF3E5] backdrop-blur-2xl">
      <div className="flex items-start justify-between gap-3 border-b border-[#344956]/75 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[#344956] bg-[#071721]/75 text-[#FFF3E5]">
              <Icon className="h-4 w-4" />
            </div>
            <h3 className="truncate text-sm font-bold text-[#FFF3E5]" title={node.label}>
              {node.label}
            </h3>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Badge tone="ui">{node.type}</Badge>
            {m.is_entry_point && <Badge tone="amber">Entry Point</Badge>}
            {m.is_async && <Badge tone="sky">async</Badge>}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-[8px] p-1.5 text-[#8295A2] transition-colors hover:bg-[#263744] hover:text-[#FFF3E5]"
          aria-label="Close inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <MetaSection label={node.type === "file" || node.type === "directory" ? "Path" : "Identifier"}>
          <div className="mo-code rounded-[10px] border border-[#344956] bg-[#071721]/75 px-3 py-2 text-[11.5px] break-all text-[#A9B8C2]">
            {node.id}
          </div>
        </MetaSection>

        {m.layer && (
          <MetaSection label="Architectural Layer">
            <Badge tone="neutral">{m.layer}</Badge>
          </MetaSection>
        )}

        {m.module && (
          <MetaSection label="Module">
            <span className="mo-code text-xs break-all text-[#A9B8C2]">{m.module}</span>
          </MetaSection>
        )}

        {node.type === "class" && (
          <>
            {m.bases?.length > 0 && (
              <MetaSection label="Extends">
                <div className="flex flex-wrap gap-1.5">
                  {m.bases.map((b, i) => (
                    <span
                      key={`${b}-${i}`}
                      className="mo-code rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2 py-0.5 text-[11px] text-[#FFF3E5]"
                    >
                      {String(b)}
                    </span>
                  ))}
                </div>
              </MetaSection>
            )}

            {m.methods?.length > 0 && (
              <MetaSection label={`Methods (${m.methods.length})`}>
                <div className="flex flex-wrap gap-1.5">
                  {m.methods.slice(0, 20).map((mth, i) => {
                    const name = typeof mth === "string" ? mth : mth?.name || "method";
                    const isAsync = typeof mth === "object" && mth?.is_async;
                    return (
                      <span
                        key={`${name}-${i}`}
                        className="mo-code rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2 py-0.5 text-[11px] text-[#A9B8C2]"
                      >
                        {isAsync ? "async " : ""}
                        {name}()
                      </span>
                    );
                  })}
                  {m.methods.length > 20 && (
                    <span className="rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2 py-0.5 text-[11px] text-[#8295A2]">
                      +{m.methods.length - 20} more
                    </span>
                  )}
                </div>
              </MetaSection>
            )}

            {m.decorators?.filter(Boolean).length > 0 && (
              <MetaSection label="Decorators">
                <div className="flex flex-wrap gap-1.5">
                  {m.decorators.filter(Boolean).map((d, i) => (
                    <span
                      key={`${d}-${i}`}
                      className="mo-code rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2 py-0.5 text-[11px] text-[#A9B8C2]"
                    >
                      @{d}
                    </span>
                  ))}
                </div>
              </MetaSection>
            )}
          </>
        )}

        {node.type === "function" && (
          <>
            {m.params?.length > 0 && (
              <MetaSection label={`Parameters (${m.params.length})`}>
                <div className="flex flex-wrap gap-1.5">
                  {m.params.map((p, i) => (
                    <span
                      key={`${p}-${i}`}
                      className="mo-code rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2 py-0.5 text-[11px] text-[#FFF3E5]"
                    >
                      {String(p)}
                    </span>
                  ))}
                </div>
              </MetaSection>
            )}
            {m.returns && (
              <MetaSection label="Return Type">
                <span className="mo-code text-xs text-[#A9B8C2]">{m.returns}</span>
              </MetaSection>
            )}
            {m.decorators?.filter(Boolean).length > 0 && (
              <MetaSection label="Decorators">
                <div className="flex flex-wrap gap-1.5">
                  {m.decorators.filter(Boolean).map((d, i) => (
                    <span
                      key={`${d}-${i}`}
                      className="mo-code rounded-[8px] border border-[#344956] bg-[#071721]/75 px-2 py-0.5 text-[11px] text-[#A9B8C2]"
                    >
                      @{d}
                    </span>
                  ))}
                </div>
              </MetaSection>
            )}
          </>
        )}

        {node.type === "directory" && m.file_count !== undefined && (
          <MetaSection label="Files in Subtree">
            <span className="text-sm font-semibold text-[#FFF3E5]">{m.file_count}</span>
          </MetaSection>
        )}

        {node.type === "package" && (
          <MetaSection label="Origin">
            <Badge tone="rose">External package dependency</Badge>
          </MetaSection>
        )}
      </div>

      {(sourceFile || (node.type !== "directory" && node.type !== "package")) && (
        <div className="flex flex-col gap-2 border-t border-[#344956]/75 bg-[#071721]/50 px-5 py-3.5">
          {sourceFile && onOpenFile && (
            <Button
              size="sm"
              variant="primary"
              className="w-full"
              onClick={() => onOpenFile(sourceFile, m.line)}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              View Source{m.line ? ` (Line ${m.line})` : ""}
            </Button>
          )}
          {node.type !== "directory" && node.type !== "package" && onAnalyzeImpact && (
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => onAnalyzeImpact(node.id)}
            >
              <Zap className="h-3.5 w-3.5" />
              Analyze Change Impact
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
