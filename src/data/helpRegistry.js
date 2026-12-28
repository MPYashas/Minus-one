/**
 * Centralized Contextual Intelligence Guide registry for MinusOne.
 *
 * Every entry provides a concise (20–40 word), technically accurate explanation
 * tailored to its exact feature, metric, or control.
 */

export const HELP_REGISTRY = {
  // ── Feature-Level Explanations ───────────────────────────────────────────
  "overview-feature": {
    id: "overview-feature",
    level: "feature",
    category: "Overview",
    title: "Repository Overview",
    whatItIs:
      "Summarizes repository scale, detected languages, directory layout, and entry points into each workspace.",
    howMinusOneDoesIt:
      "Built from MinusOne's single-pass file scan and multi-language parser metadata.",
    limitations:
      "Unsupported languages are counted in file totals without symbol extraction.",
  },
  "explorer-feature": {
    id: "explorer-feature",
    level: "feature",
    category: "Project Explorer",
    title: "Project Explorer",
    whatItIs:
      "Interactive directory tree and source viewer for browsing indexed repository files.",
    howMinusOneDoesIt:
      "Loads the session file index and retrieves exact source lines from the backend source store.",
    limitations:
      "Binary and oversized files are excluded during ingestion.",
  },
  "function-map-feature": {
    id: "function-map-feature",
    level: "feature",
    category: "Visual Intelligence",
    title: "Function Map",
    whatItIs:
      "Interactive symbol graph showing classes, functions, variables, files, and their call or inheritance links.",
    howMinusOneDoesIt:
      "Extracts symbols and call edges from parsed ASTs and groups them by connectivity.",
    limitations:
      "Dynamic runtime callbacks or reflection may not appear as static edges.",
  },
  "workflow-feature": {
    id: "workflow-feature",
    level: "feature",
    category: "Visual Intelligence",
    title: "Workflow Explorer",
    whatItIs:
      "Traces step-by-step execution paths from entry points through downstream calls, branches, loops, and error handlers.",
    howMinusOneDoesIt:
      "Infers control flow and call chains statically from parsed ASTs without running your code.",
    limitations:
      "Dynamic dispatch or runtime event hooks cannot always be resolved statically.",
  },
  "dataflow-feature": {
    id: "dataflow-feature",
    level: "feature",
    category: "Visual Intelligence",
    title: "Data Flow Explorer",
    whatItIs:
      "Visualizes how values enter as parameters, transform across operations, pass between functions, and return.",
    howMinusOneDoesIt:
      "Uses SSA-style AST tracking for Python, lexical tracking for JS/TS/Java, and approximate adapters for C/C++/Go/Rust/C#.",
    limitations:
      "Non-Python and dynamic property mutations are marked as approximate.",
  },
  "dependency-feature": {
    id: "dependency-feature",
    level: "feature",
    category: "Visual Intelligence",
    title: "Dependency Graph",
    whatItIs:
      "Maps internal file-to-file imports alongside external third-party packages used across the codebase.",
    howMinusOneDoesIt:
      "Resolves static import and include statements into directed dependency edges.",
    limitations:
      "Dynamically computed import paths may not be resolved.",
  },
  "architecture-feature": {
    id: "architecture-feature",
    level: "feature",
    category: "Visual Intelligence",
    title: "Layer Architecture",
    whatItIs:
      "Groups repository directories into architectural layers and shows inter-layer dependencies.",
    howMinusOneDoesIt:
      "Classifies folders by path conventions, entry-point presence, and resolved import edges.",
  },
  "simplification-feature": {
    id: "simplification-feature",
    level: "feature",
    category: "Visual Intelligence",
    title: "Simplified Map",
    whatItIs:
      "Progressive 5-level map that lets you drill down from Application to Module, File, Function, and Code.",
    howMinusOneDoesIt:
      "Aggregates dependency and symbol graphs into expandable groups on demand.",
  },
  "impact-feature": {
    id: "impact-feature",
    level: "feature",
    category: "Change Impact",
    title: "Change Impact Analysis",
    whatItIs:
      "Identifies files, classes, and functions likely affected when you modify a selected component.",
    howMinusOneDoesIt:
      "Traverses reverse call and import edges upstream from the selected symbol.",
    limitations:
      "Covers static references only; runtime coupling such as queues or reflection is excluded.",
  },
  "health-feature": {
    id: "health-feature",
    level: "feature",
    category: "Code Health",
    title: "Code Health",
    whatItIs:
      "Evaluates structural quality across complexity, coupling, duplication, dead-code signals, and class modularity.",
    howMinusOneDoesIt:
      "Combines Python AST metrics, cross-language lexical scans, duplicate block hashing, and dependency centrality.",
    limitations:
      "Non-Python complexity and lexical duplicate checks are approximate.",
  },
  "ai-feature": {
    id: "ai-feature",
    level: "feature",
    category: "AI Assistant",
    title: "AI Assistant",
    whatItIs:
      "Answers codebase questions using retrieved source snippets, symbol metadata, and graph context.",
    howMinusOneDoesIt:
      "Ranks relevant files and symbols for your prompt, sends bounded context to the AI provider, and saves chat history.",
  },
  "export-feature": {
    id: "export-feature",
    level: "feature",
    category: "Export",
    title: "Visualization Export",
    whatItIs:
      "Downloads the current diagram as SVG, PNG, JSON metadata, or self-contained interactive HTML.",
    howMinusOneDoesIt:
      "Resets zoom to fit the full SVG canvas and strips raw source code from exported metadata.",
  },
  "upload-feature": {
    id: "upload-feature",
    level: "feature",
    category: "Repository Upload",
    title: "Repository Ingestion",
    whatItIs:
      "Imports a codebase from a ZIP archive (up to 100 MB), local folder, or public GitHub URL.",
    howMinusOneDoesIt:
      "Validates paths, skips build/vendor folders, and streams real-time analysis progress.",
    limitations:
      "Private GitHub URLs are unsupported; upload them as a ZIP or folder.",
  },
  "sessions-feature": {
    id: "sessions-feature",
    level: "feature",
    category: "Sessions",
    title: "Saved Sessions",
    whatItIs:
      "Stores analyzed repository snapshots and AI chat history for quick reopening.",
    howMinusOneDoesIt:
      "Persists session metadata in SQLite and workspace artifacts scoped to your browser token.",
  },

  // ── Metric-Level Explanations ────────────────────────────────────────────
  "metric-files": {
    id: "metric-files",
    level: "metric",
    category: "Overview",
    title: "Analyzed Files",
    whatItIs:
      "Total indexed files in the repository, excluding ignored folders like node_modules and .git.",
    howMinusOneDoesIt:
      "Walks the uploaded tree up to configured file limits and records viewable and parseable files.",
  },
  "metric-functions-classes": {
    id: "metric-functions-classes",
    level: "metric",
    category: "Overview",
    title: "Functions & Classes",
    whatItIs:
      "Count of functions, methods, classes, structs, and interfaces extracted across supported languages.",
    howMinusOneDoesIt:
      "Parsed using Python ast, Tree-sitter (C/C++/Go/Rust/C#), and JS/TS/Java adapters.",
  },
  "metric-languages": {
    id: "metric-languages",
    level: "metric",
    category: "Overview",
    title: "Detected Languages",
    whatItIs:
      "Programming languages detected by file extension and matched against MinusOne's parser registry.",
    howMinusOneDoesIt:
      "Supported languages produce full graphs; unsupported files remain viewable in Project Explorer.",
  },
  "metric-analysis-status": {
    id: "metric-analysis-status",
    level: "metric",
    category: "Overview",
    title: "Analysis Status",
    whatItIs:
      "Shows whether all supported files parsed cleanly ('complete') or if syntax/truncation warnings occurred ('partial').",
    howMinusOneDoesIt:
      "Aggregates parser diagnostics and truncation flags without blocking valid files.",
  },
  "metric-health-score": {
    id: "metric-health-score",
    level: "metric",
    category: "Code Health",
    title: "Health Score (0–100)",
    whatItIs:
      "Weighted score across complexity (30), coupling (25), duplication (20), dead code (15), and modularity (10).",
    howMinusOneDoesIt:
      "Starts at 100 and subtracts size-normalized penalties only for measured metrics.",
  },
  "metric-complexity": {
    id: "metric-complexity",
    level: "metric",
    category: "Code Health",
    title: "Cyclomatic Complexity",
    whatItIs:
      "Counts independent execution paths per function (1–5 Low, 6–10 Moderate, 11–20 High, 21+ Critical).",
    howMinusOneDoesIt:
      "Tallies branches, loops, exception handlers, and boolean operators via Python AST or lexical scans.",
    limitations:
      "Lexical scans on non-Python languages are labeled 'approx'.",
  },
  "metric-nesting-depth": {
    id: "metric-nesting-depth",
    level: "metric",
    category: "Code Health",
    title: "Nesting Depth",
    whatItIs:
      "Maximum depth of nested conditionals, loops, or try/catch blocks inside a function.",
    howMinusOneDoesIt:
      "Measured from Python AST block depth and brace depth in C-family/JS/Java/Go/Rust.",
  },
  "metric-coupling": {
    id: "metric-coupling",
    level: "metric",
    category: "Code Health",
    title: "Module Coupling",
    whatItIs:
      "Measures incoming dependents (Fan-In) and outgoing imports (Fan-Out) per file.",
    howMinusOneDoesIt:
      "Computes in-degree and out-degree counts on the resolved dependency graph.",
  },
  "metric-modularity": {
    id: "metric-modularity",
    level: "metric",
    category: "Code Health",
    title: "Class Modularity",
    whatItIs:
      "Tracks method counts per class to spot oversized classes (>15 methods).",
    howMinusOneDoesIt:
      "Counts methods attached to each class node in the knowledge graph.",
  },
  "metric-duplicates": {
    id: "metric-duplicates",
    level: "metric",
    category: "Code Health",
    title: "Duplicate Code Groups",
    whatItIs:
      "Repeated blocks of 6+ normalized lines found within a file or across multiple files.",
    howMinusOneDoesIt:
      "Uses rolling-window hashing after stripping comments, whitespace, and boilerplate imports.",
    limitations:
      "Lexical matches detect similar syntax rather than full semantic equivalence.",
  },
  "metric-dead-code": {
    id: "metric-dead-code",
    level: "metric",
    category: "Code Health",
    title: "Conservative Dead Code",
    whatItIs:
      "Flags unreachable statements, unused imports/locals, and internal functions with no static callers.",
    howMinusOneDoesIt:
      "Checks Python AST control flow and static call edges while protecting entry points and tests.",
    limitations:
      "Unreferenced symbols are marked 'potential' because dynamic callers may exist.",
  },
  "metric-hotspots": {
    id: "metric-hotspots",
    level: "metric",
    category: "Code Health",
    title: "Maintainability Hotspots",
    whatItIs:
      "Prioritized files and symbols where high complexity, coupling, duplication, or dead code converge.",
    howMinusOneDoesIt:
      "Ranks findings by severity with exact file/line references and suggested actions.",
  },
  "metric-confidence-levels": {
    id: "metric-confidence-levels",
    level: "metric",
    category: "Analysis Confidence",
    title: "Analysis Confidence",
    whatItIs:
      "Indicates whether a finding is AST-verified ('confirmed') or inferred lexically ('approximate').",
    howMinusOneDoesIt:
      "Labels heuristic cross-language links and dashed edges so you can verify them in source.",
  },
  "metric-data-lineage": {
    id: "metric-data-lineage",
    level: "metric",
    category: "Data Flow",
    title: "Data Lineage",
    whatItIs:
      "Tracks variable assignments, reassignments (v1 → v2), transformations, and cross-function parameter flow.",
    howMinusOneDoesIt:
      "Assigns SSA-style versions and links caller arguments to callee parameters.",
  },
  "metric-direct-impact": {
    id: "metric-direct-impact",
    level: "metric",
    category: "Change Impact",
    title: "Affected by This Change",
    whatItIs:
      "Files, classes, and functions that directly or transitively call or import the selected symbol.",
    howMinusOneDoesIt:
      "Walks reverse dependency and call edges from the selected node.",
  },
  "metric-indirect-impact": {
    id: "metric-indirect-impact",
    level: "metric",
    category: "Change Impact",
    title: "This Component Depends On",
    whatItIs:
      "Upstream modules, packages, and functions that the selected component calls or imports.",
    howMinusOneDoesIt:
      "Follows outgoing dependency and call edges from the selected symbol.",
  },
  "metric-callers-callees": {
    id: "metric-callers-callees",
    level: "metric",
    category: "Call Graph",
    title: "Callers & Callees",
    whatItIs:
      "Callers are functions invoking a target; callees are functions the target invokes.",
    howMinusOneDoesIt:
      "Matches call expressions against parsed symbol tables within and across files.",
  },
  "metric-entry-points": {
    id: "metric-entry-points",
    level: "metric",
    category: "Workflows",
    title: "Detected Entry Points",
    whatItIs:
      "Application starting points such as web routes, CLI commands, and main() functions.",
    howMinusOneDoesIt:
      "Matches framework decorators, handler signatures, and entry-file patterns.",
  },
  "metric-circular-deps": {
    id: "metric-circular-deps",
    level: "metric",
    category: "Dependencies",
    title: "Circular Dependencies",
    whatItIs:
      "Mutual import loops where Module A and Module B depend on each other directly or transitively.",
    howMinusOneDoesIt:
      "Preserves directed import edges so bidirectional cycles remain visible in the graph.",
  },

  // ── Interaction-Level Explanations ───────────────────────────────────────
  "action-quick-jump": {
    id: "action-quick-jump",
    level: "interaction",
    category: "Navigation",
    title: "Quick Jump (Ctrl+K)",
    whatItIs:
      "Keyboard-driven search across repository files, classes, and functions.",
    howMinusOneDoesIt:
      "Filters indexed symbols client-side and opens the selected file or impact view.",
  },
  "action-trace-journey": {
    id: "action-trace-journey",
    level: "interaction",
    category: "Data Flow",
    title: "Trace Data Journey",
    whatItIs:
      "Selecting any Data Flow node traces its upstream origins and downstream consumers.",
    howMinusOneDoesIt:
      "Runs bounded cycle-safe traversal and loads the node's surrounding source snippet.",
  },
  "action-source-nav": {
    id: "action-source-nav",
    level: "interaction",
    category: "Navigation",
    title: "Source Navigation",
    whatItIs:
      "Jumps from any graph node, hotspot, or citation directly to its highlighted line range.",
    howMinusOneDoesIt:
      "Opens Source Viewer at the exact line while recording back/forward history.",
  },
  "action-clear-ai": {
    id: "action-clear-ai",
    level: "interaction",
    category: "AI Assistant",
    title: "Clear Conversation",
    whatItIs:
      "Clears the AI Assistant chat history for the current session without affecting repository analysis.",
    howMinusOneDoesIt:
      "Deletes persisted session Q&A turns via DELETE /api/ai/history/{session_id}.",
  },
  "action-graph-controls": {
    id: "action-graph-controls",
    level: "interaction",
    category: "Graphs",
    title: "Canvas & Filter Controls",
    whatItIs:
      "Zoom, pan, fit-to-view, and filter controls for inspecting dense graphs.",
    howMinusOneDoesIt:
      "Applies D3 zoom transforms and client-side filtering without re-running analysis.",
  },
  "action-simplification-review": {
    id: "action-simplification-review",
    level: "interaction",
    category: "Code Simplification",
    title: "Read-Only Abstraction",
    whatItIs:
      "Progressive hierarchy views for exploring structure without modifying your source files.",
    howMinusOneDoesIt:
      "Builds read-only module and file groupings from parsed symbols and imports.",
  },
};

export function hasHelpEntry(helpId) {
  return Boolean(helpId && Object.prototype.hasOwnProperty.call(HELP_REGISTRY, helpId));
}

export function getHelpEntry(helpId, context = null) {
  if (!hasHelpEntry(helpId)) return null;
  const base = HELP_REGISTRY[helpId];
  if (!context || typeof context !== "object") return base;

  const notes = [];
  if (typeof context.score === "number") {
    const band =
      context.score >= 80
        ? "Healthy (80–100)"
        : context.score >= 60
        ? "Fair (60–79)"
        : "Needs review (<60)";
    notes.push(`Current score: ${context.score}/100 (${band}).`);
  }
  if (context.confidence === "approximate") {
    notes.push("Uses approximate lexical tracking.");
  }
  if (context.language) {
    notes.push(`Language: ${context.language}.`);
  }
  if (context.empty) {
    notes.push("No items detected in this scope.");
  }

  return notes.length ? { ...base, contextNote: notes.join(" ") } : base;
}

export function listHelpIds() {
  return Object.keys(HELP_REGISTRY);
}
