import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import { highlightCode } from "../../utils/highlight";
import { resolveSourceReference, tokenizeTextWithReferences } from "../../utils/aiSourceReferences";

function ReferenceButton({ rawText, resolved, onRefClick, children }) {
  const targetDesc =
    resolved.status === "ambiguous"
      ? `${resolved.candidates.length} matches in workspace`
      : resolved.lineStart
      ? `${resolved.path}:${resolved.lineStart}`
      : resolved.path;

  return (
    <button
      type="button"
      onClick={() => onRefClick?.(rawText)}
      title={`Open ${targetDesc}`}
      className="mo-code mo-code-glass-inline inline cursor-pointer rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[#E6EDF3] underline decoration-[#2EA09E]/65 underline-offset-2 transition-colors hover:border-[#2EA09E]/65 hover:bg-[#171E27]/85 hover:text-[#38B5B3] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
    >
      {children}
    </button>
  );
}

function renderProseSegment(text, resolver, onRefClick, keyPrefix) {
  const segments = tokenizeTextWithReferences(text, resolver);
  return segments.map((seg, idx) =>
    seg.type === "ref" ? (
      <ReferenceButton
        key={`${keyPrefix}-${idx}`}
        rawText={seg.value}
        resolved={seg.resolved}
        onRefClick={onRefClick}
      >
        {seg.value}
      </ReferenceButton>
    ) : (
      <React.Fragment key={`${keyPrefix}-${idx}`}>{seg.value}</React.Fragment>
    )
  );
}

function renderInline(text, resolver, onRefClick) {
  const tokens = String(text || "").split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((tok, i) => {
    if (!tok) return null;
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length >= 2) {
      const inner = tok.slice(1, -1);
      const resolved = resolveSourceReference(inner, resolver);
      if (resolved) {
        return (
          <ReferenceButton key={i} rawText={inner} resolved={resolved} onRefClick={onRefClick}>
            {inner}
          </ReferenceButton>
        );
      }
      return (
        <code
          key={i}
          className="mo-code mo-code-glass-inline rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[#E6EDF3]"
        >
          {inner}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length >= 4) {
      const inner = tok.slice(2, -2);
      return (
        <strong key={i} className="font-semibold text-[#E6EDF3]">
          {renderProseSegment(inner, resolver, onRefClick, `b-${i}`)}
        </strong>
      );
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length >= 3 && !tok.startsWith("**")) {
      const inner = tok.slice(1, -1);
      return (
        <em key={i} className="italic text-[#C9D1D9]">
          {renderProseSegment(inner, resolver, onRefClick, `em-${i}`)}
        </em>
      );
    }
    if (tok.startsWith("[") && tok.endsWith(")")) {
      const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const [, label, target] = linkMatch;
        const resolved =
          resolveSourceReference(target, resolver) || resolveSourceReference(label, resolver);
        if (resolved) {
          return (
            <ReferenceButton
              key={i}
              rawText={resolveSourceReference(target, resolver) ? target : label}
              resolved={resolved}
              onRefClick={onRefClick}
            >
              {label}
            </ReferenceButton>
          );
        }
        if (/^https?:\/\//i.test(target)) {
          return (
            <a
              key={i}
              href={target}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#38B5B3] underline decoration-[#38B5B3]/50 underline-offset-2 hover:text-[#6EA8C7]"
            >
              {label}
            </a>
          );
        }
      }
    }
    return (
      <React.Fragment key={i}>
        {renderProseSegment(tok, resolver, onRefClick, `p-${i}`)}
      </React.Fragment>
    );
  });
}

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false);
  const tokenizedLines = React.useMemo(() => highlightCode(code, language || ""), [code, language]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard denial
    }
  };

  return (
    <div className="mo-code-glass-block my-3 overflow-hidden rounded-[12px]">
      <div className="mo-code-glass-header flex items-center justify-between px-3.5 py-2">
        <span className="mo-code text-[11px] font-semibold tracking-wide text-[#9BA5B0] uppercase">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-transparent px-2 py-0.5 text-[11px] text-[#9BA5B0] transition-colors hover:border-white/[0.08] hover:bg-white/[0.05] hover:text-[#E6EDF3] focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none"
          aria-label="Copy code block"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#2EA09E]" />
              <span className="text-[#2EA09E]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="mo-code overflow-x-auto px-4 py-3 text-[12.5px] leading-[1.6] text-[#E6EDF3]">
        <code>
          {tokenizedLines.map((lineTokens, lIdx) => (
            <div key={lIdx} className="min-h-[1.2em]">
              {lineTokens.length === 0
                ? "\n"
                : lineTokens.map((tok, tIdx) =>
                    tok.cls ? (
                      <span key={tIdx} className={`tok-${tok.cls}`}>
                        {tok.text}
                      </span>
                    ) : (
                      <span key={tIdx}>{tok.text}</span>
                    )
                  )}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

function isTableSeparator(line) {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line);
}

function parseTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Rich Markdown renderer supporting headings, lists, tables, blockquotes,
 * syntax-highlighted code blocks with copy buttons, and clickable repo references.
 */
export default function AIMarkdown({ content, resolver, onRefClick }) {
  if (!content) return null;

  const lines = String(content).split("\n");
  const blocks = [];
  let i = 0;
  let keyCounter = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trimStart().startsWith("```")) {
      const lang = line.trimStart().slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(<CodeBlock key={keyCounter++} language={lang} code={codeLines.join("\n")} />);
      continue;
    }

    // Blank line
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      blocks.push(<hr key={keyCounter++} className="my-3 border-[#232D3A]/80" />);
      i += 1;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? "mt-4 mb-1.5 text-base font-bold text-[#E6EDF3]"
          : level === 2
          ? "mt-3.5 mb-1.5 text-[14.5px] font-bold text-[#E6EDF3]"
          : "mt-3 mb-1 text-[13.5px] font-semibold text-[#E6EDF3]";
      blocks.push(
        <div key={keyCounter++} className={cls}>
          {renderInline(headingMatch[2], resolver, onRefClick)}
        </div>
      );
      i += 1;
      continue;
    }

    // Table (header + separator + body rows)
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={keyCounter++} className="my-3 overflow-x-auto rounded-[10px] border border-[#232D3A]">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead className="bg-[#11161D] text-[#E6EDF3]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="border-b border-[#232D3A] px-3 py-2 font-semibold">
                    {renderInline(h, resolver, onRefClick)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C242E] bg-[#0B0F14]/60 text-[#C9D1D9]">
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 align-top">
                      {renderInline(r[cIdx] || "", resolver, onRefClick)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith("> ")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trimStart().startsWith("> ")) {
        quoteLines.push(lines[i].trimStart().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={keyCounter++}
          className="my-2.5 border-l-2 border-[#2EA09E]/60 pl-3.5 text-[13.5px] leading-relaxed text-[#8B949E]"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInline(ql, resolver, onRefClick)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={keyCounter++} className="my-2 space-y-1.5 pl-4">
          {items.map((item, idx) => (
            <li key={idx} className="flex gap-2.5 text-[13.5px] leading-[1.65] text-[#C9D1D9]">
              <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2EA09E]" />
              <span className="min-w-0 flex-1">{renderInline(item, resolver, onRefClick)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={keyCounter++} className="my-2 space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="flex gap-2.5 text-[13.5px] leading-[1.65] text-[#C9D1D9]">
              <span className="mo-code mt-0.5 w-4 shrink-0 text-right text-[12px] font-semibold text-[#2EA09E]">
                {idx + 1}.
              </span>
              <span className="min-w-0 flex-1">{renderInline(item, resolver, onRefClick)}</span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Normal paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trimStart().startsWith("```") &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !lines[i].trimStart().startsWith("> ") &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={keyCounter++} className="text-[13.5px] leading-[1.7] text-[#C9D1D9]">
        {renderInline(paraLines.join(" "), resolver, onRefClick)}
      </p>
    );
  }

  return <div className="space-y-2.5">{blocks}</div>;
}
