/**
 * Centralized Contextual Intelligence Guide registry for MinusOne.
 *
 * Every entry accurately reflects MinusOne's actual implementation (including
 * static-analysis boundaries, confidence levels, and language limitations).
 */

export const HELP_REGISTRY = {
  // ── Feature-Level Explanations ───────────────────────────────────────────
  "overview-feature": {
    id: "overview-feature",
    level: "feature",
    category: "Overview",
    title: "Repository Overview",
    whatItIs:
      "A high-level summary of your repository's size, languages, directory layout, and entry into MinusOne's specialized workspaces.",
    howMinusOneDoesIt:
      "Built directly from MinusOne's single-pass repository scan and shared parser metadata across supported languages.",
    whyItMatters:
      "Gives newcomers and reviewers an immediate mental model of project scale and composition before diving into files or graphs.",
    howToInterpret:
      "Check the language breakdown and analysis status first: 'complete' means all supported files parsed cleanly; 'partial' indicates syntax warnings or unsupported files.",
    limitations:
      "Non-code assets and unsupported languages are counted in file totals or marked unsupported without symbol extraction.",
  },
  "explorer-feature": {
    id: "explorer-feature",
    level: "feature",
    category: "Project Explorer",
    title: "Project Explorer",
    whatItIs:
      "An interactive file tree and source previewer for browsing directories and inspecting actual uploaded code.",
    howMinusOneDoesIt:
      "Displays the repository's indexed file tree and fetches exact original source text from the session's source store.",
    whyItMatters:
      "Lets you inspect code side-by-side with architectural insights without leaving MinusOne.",
    howToInterpret:
      "Click any folder to expand it, or click any file to view syntax-highlighted source code and jump to symbols.",
    limitations:
      "Binary or oversized files are excluded during repository ingestion for safety and performance.",
  },
  "workflow-feature": {
    id: "workflow-feature",
    level: "feature",
    category: "Workflow Visualization",
    title: "Workflow Explorer",
    whatItIs:
      "A visual map of how execution flows from an entry point (such as an API route, CLI command, or main function) through called functions.",
    howMinusOneDoesIt:
      "Traces static call edges, conditional branches, and entry-point decorators/signatures from parsed ASTs without executing the code.",
    whyItMatters:
      "Helps you understand end-to-end feature execution in seconds instead of manually jumping across dozens of files.",
    howToInterpret:
      "Start at the entry node on the left/top and follow directed arrows through downstream function calls and branches.",
    example:
      "An HTTP route handler calling validateInput() -> processOrder() -> saveRecord() appears as a connected execution chain.",
    limitations:
      "Dynamic dispatch, runtime callbacks, or reflection that cannot be resolved statically may not appear as edges.",
  },
  "dataflow-feature": {
    id: "dataflow-feature",
    level: "feature",
    category: "Data Flow",
    title: "Data Flow Explorer",
    whatItIs:
      "Tracks how values enter functions as parameters, get assigned or transformed, pass between functions or files, and exit as return values.",
    howMinusOneDoesIt:
      "Uses exact SSA-style AST analysis for Python, brace-scoped lexical tracking for JS/TS and Java, and approximate adapters for Go, Rust, C#, C, and C++.",
    whyItMatters:
      "Pinpoints where a variable was modified or passed across file boundaries when debugging unexpected values.",
    howToInterpret:
      "Select a node to highlight its upstream origins (where data came from) and downstream consumers (where data goes). Dashed lines indicate reassignments or approximate links.",
    limitations:
      "Non-Python languages and dynamic property mutations use lexical/approximate tracking and are labeled accordingly.",
  },
  "dependency-feature": {
    id: "dependency-feature",
    level: "feature",
    category: "Dependency Graph",
    title: "Dependency Graph",
    whatItIs:
      "Shows which files and modules import each other, plus external third-party packages used by the repository.",
    howMinusOneDoesIt:
      "Resolves relative and package-level import/include statements into directed file-to-file and file-to-package edges.",
    whyItMatters:
      "Reveals tightly coupled modules, external library reliance, and potential circular import chains.",
    howToInterpret:
      "Arrows point from the importing file to the imported target. Files with many incoming arrows are foundational hubs.",
    limitations:
      "Dynamically constructed import paths (e.g., importlib or computed require) cannot always be resolved statically.",
  },
  "architecture-feature": {
    id: "architecture-feature",
    level: "feature",
    category: "Architecture",
    title: "Architecture Map",
    whatItIs:
      "A high-level structural view organizing repository files and directories into architectural layers.",
    howMinusOneDoesIt:
      "Groups parsed files by directory hierarchy and inferred architectural role (entry/API, core logic, data/models, utilities, tests).",
    whyItMatters:
      "Helps you see how responsibilities are separated across the codebase at a glance.",
    howToInterpret:
      "Click a module or file node to inspect its connections and jump directly to its source code.",
    limitations:
      "Layer grouping is inferred from paths and static structure rather than runtime deployment topology.",
  },
  "simplification-feature": {
    id: "simplification-feature",
    level: "feature",
    category: "Code Simplification",
    title: "Simplified Architectural Map",
    whatItIs:
      "A progressive abstraction view that collapses noisy low-level details so you can explore the system from Application -> Module -> File -> Function.",
    howMinusOneDoesIt:
      "Aggregates fine-grained dependency and knowledge graph nodes into expandable hierarchical levels on demand.",
    whyItMatters:
      "Makes large repositories readable by hiding implementation noise until you choose to drill down.",
    howToInterpret:
      "Start at Application level and double-click or expand nodes to reveal inner files and functions.",
    limitations:
      "Simplification groups structural nodes for clarity; always inspect the underlying source before refactoring.",
  },
  "impact-feature": {
    id: "impact-feature",
    level: "feature",
    category: "Change Impact",
    title: "Change Impact Analysis",
    whatItIs:
      "Estimates which files, classes, and functions could be affected if you modify a selected component.",
    howMinusOneDoesIt:
      "Traverses reverse dependency and call-graph edges upstream from the selected symbol to find direct and transitive dependents.",
    whyItMatters:
      "Reduces the risk of breaking distant features when editing shared utilities, models, or APIs.",
    howToInterpret:
      "'Affected by this change' lists callers/importers that depend on your selection; 'This component depends on' lists its own dependencies.",
    limitations:
      "Impact is computed from static imports and call edges; runtime-only coupling (message queues, reflection, database triggers) is not included.",
  },
  "health-feature": {
    id: "health-feature",
    level: "feature",
    category: "Code Health",
    title: "Code Health & Maintainability",
    whatItIs:
      "Evaluates structural code quality across complexity, coupling, code duplication, dead-code indicators, and modularity.",
    howMinusOneDoesIt:
      "Combines exact Python AST metrics, approximate cross-language complexity scans, bounded duplicate hashing, and dependency centrality.",
    whyItMatters:
      "Highlights maintainability hotspots with exact file/line evidence so you know where refactoring will pay off most.",
    howToInterpret:
      "Review the 0–100 score alongside individual category bars and prioritized hotspots; click any external-link icon to inspect the code directly.",
    limitations:
      "Non-Python complexity and lexical duplicate checks are approximate, and unreferenced-function checks are conservative ('potential') to avoid false certainty.",
  },
  "ai-feature": {
    id: "ai-feature",
    level: "feature",
    category: "AI Assistant",
    title: "Repository-Aware AI Assistant",
    whatItIs:
      "A conversational assistant that answers questions about your uploaded codebase using retrieved source snippets and graph context.",
    howMinusOneDoesIt:
      "Ranks relevant symbols, dependencies, and source lines from the active session, sends bounded context to the configured Gemini/OpenAI provider, and persists Q&A history per session.",
    whyItMatters:
      "Lets you ask architecture, flow, or debugging questions in plain English and jump directly to cited source lines.",
    howToInterpret:
      "Check the cited file references below each answer to verify findings directly in Source Viewer.",
    limitations:
      "Only retrieved snippets and bounded metadata are sent to the AI model; if a question falls outside retrieved context, the assistant should not be treated as exhaustive.",
  },
  "export-feature": {
    id: "export-feature",
    level: "feature",
    category: "Export",
    title: "Visualization Export",
    whatItIs:
      "Downloads the active diagram or graph for documentation, reports, or offline review.",
    howMinusOneDoesIt:
      "Sanitizes the rendered SVG canvas, resets zoom transforms to fit the full diagram, and packages PNG, SVG, JSON, or self-contained interactive HTML.",
    whyItMatters:
      "Lets you embed MinusOne architecture maps into design docs, PRs, or presentations.",
    howToInterpret:
      "SVG/PNG are best for slides and docs; Interactive HTML preserves pan/zoom offline; JSON provides raw node/edge metadata.",
    limitations:
      "Exports include graph structure and metadata only — raw repository source code is stripped for safety.",
  },
  "upload-feature": {
    id: "upload-feature",
    level: "feature",
    category: "Repository Upload",
    title: "Repository Ingestion",
    whatItIs:
      "Imports a codebase from a ZIP archive, a local folder, or a public GitHub URL for static analysis.",
    howMinusOneDoesIt:
      "Safely extracts/validates files (enforcing the 100 MB ZIP limit and path-traversal checks), skips build/vendor folders, and streams live progress over SSE.",
    whyItMatters:
      "Prepares all MinusOne workspaces in a single pass so switching tabs is instant once analysis finishes.",
    howToInterpret:
      "Choose ZIP or Folder for local/private code, or paste a public GitHub URL to analyze an open-source repository.",
    limitations:
      "Private GitHub repositories requiring authentication are not supported via URL; upload them as a ZIP or folder instead.",
  },
  "sessions-feature": {
    id: "sessions-feature",
    level: "feature",
    category: "Persistent Sessions",
    title: "Recent Repositories & Session Restoration",
    whatItIs:
      "Saves analyzed repository snapshots and AI chat history so you can reopen projects after refreshing or restarting.",
    howMinusOneDoesIt:
      "Stores session metadata and AI turns in SQLite alongside atomic JSON workspace artifacts, scoped to your browser's client token.",
    whyItMatters:
      "Avoids re-uploading and re-analyzing repositories every time you return.",
    howToInterpret:
      "'Complete' sessions restore all workspaces immediately; 'Incomplete' sessions indicate missing or outdated artifacts.",
    limitations:
      "Ownership is browser-token scoped (not multi-user login). On ephemeral hosts without a persistent disk, saved sessions reset on redeploy.",
  },

  // ── Metric-Level Explanations ────────────────────────────────────────────
  "metric-files": {
    id: "metric-files",
    level: "metric",
    category: "Overview",
    title: "Analyzed Files",
    whatItIs:
      "The total number of source files discovered and indexed in your repository (excluding ignored directories like node_modules or .git).",
    howMinusOneDoesIt:
      "Walks the repository tree up to configured file-count bounds and records viewable and parseable files.",
    whyItMatters:
      "Indicates repository scale and whether any truncation occurred on very large projects.",
    howToInterpret:
      "Click the Files card to inspect the full file breakdown.",
  },
  "metric-functions-classes": {
    id: "metric-functions-classes",
    level: "metric",
    category: "Overview",
    title: "Functions & Classes",
    whatItIs:
      "The count of functions, methods, classes, structs, and interfaces extracted across supported source files.",
    howMinusOneDoesIt:
      "Extracted via Python's ast module, Tree-sitter (C, C++, Go, Rust, C#), and language-specific parsers (JS/TS, Java).",
    whyItMatters:
      "Measures behavioral surface area and powers Function Map, Workflow Explorer, and Change Impact.",
    howToInterpret:
      "Click the card to browse extracted symbols and jump to their definitions.",
  },
  "metric-languages": {
    id: "metric-languages",
    level: "metric",
    category: "Overview",
    title: "Detected Languages",
    whatItIs:
      "Programming languages identified by file extension and parser registry matching.",
    howMinusOneDoesIt:
      "Maps file extensions to MinusOne's supported language adapters and reports unsupported languages honestly.",
    whyItMatters:
      "Determines which intelligence features (AST data flow, Tree-sitter parsing, complexity) apply to each file.",
    howToInterpret:
      "Supported languages get full structural graphs; unsupported languages are still viewable in Project Explorer.",
  },
  "metric-analysis-status": {
    id: "metric-analysis-status",
    level: "metric",
    category: "Overview",
    title: "Analysis Status",
    whatItIs:
      "Indicates whether every supported file parsed cleanly ('complete') or if syntax/truncation/unsupported warnings occurred ('partial').",
    howMinusOneDoesIt:
      "Aggregates parser diagnostics and repository truncation flags during the initial analysis pass.",
    whyItMatters:
      "Lets you know right away if a syntax error or unsupported file may leave gaps in graphs.",
    howToInterpret:
      "Even when 'partial', MinusOne still analyzes all valid files and isolates errors to the affected files.",
  },
  "metric-health-score": {
    id: "metric-health-score",
    level: "metric",
    category: "Code Health",
    title: "Unified Health Score (0–100)",
    whatItIs:
      "A weighted summary of structural maintainability combining complexity (30), coupling (25), duplication (20), dead code (15), and modularity (10).",
    howMinusOneDoesIt:
      "Starts at 100 and subtracts size-normalized penalties only for measured metrics — unmeasured languages do not penalize the score.",
    whyItMatters:
      "Provides a transparent baseline to track whether refactoring improves codebase health over time.",
    howToInterpret:
      "80–100: Healthy Architecture; 60–79: Fair Maintainability; below 60: Review Recommended.",
    limitations:
      "Static metrics cannot measure runtime performance, test coverage, or business-logic correctness.",
  },
  "metric-complexity": {
    id: "metric-complexity",
    level: "metric",
    category: "Code Health",
    title: "Cyclomatic Complexity",
    whatItIs:
      "Estimates how many different execution paths a function can take. Higher complexity generally means more branches and more cases to test.",
    howMinusOneDoesIt:
      "Counts decision points (if, loops, exception handlers, boolean operators) via exact Python AST or comment/string-stripped lexical scans for other languages.",
    whyItMatters:
      "Functions with high complexity (11+) are harder to understand and more prone to subtle bugs.",
    howToInterpret:
      "1–5 Low; 6–10 Moderate; 11–20 High; 21+ Critical. Comments and strings are ignored.",
    example:
      "A function with 1 loop, 2 if-statements, and 1 'and' condition has complexity 1 + 1 + 2 + 1 = 5.",
    limitations:
      "Non-Python complexity counts are labeled 'approx' because they use lexical scanning rather than full semantic ASTs.",
  },
  "metric-nesting-depth": {
    id: "metric-nesting-depth",
    level: "metric",
    category: "Code Health",
    title: "Nesting Depth",
    whatItIs:
      "How many levels deep conditional blocks, loops, or try/catch blocks are nested inside a function.",
    howMinusOneDoesIt:
      "Tracks block depth in Python ASTs and brace depth in C-family/JS/Java/Go/Rust functions.",
    whyItMatters:
      "Deep nesting (4+ levels) forces readers to hold many conditions in mind at once.",
    howToInterpret:
      "Depth ≤ 3 is easy to follow; depth ≥ 4 can usually be simplified with early returns or helper functions.",
  },
  "metric-coupling": {
    id: "metric-coupling",
    level: "metric",
    category: "Code Health",
    title: "Module Coupling (Fan-In / Fan-Out)",
    whatItIs:
      "Measures how many files import a module (Fan-In) and how many dependencies a file pulls in (Fan-Out).",
    howMinusOneDoesIt:
      "Computes in-degree and out-degree centrality on MinusOne's resolved dependency graph.",
    whyItMatters:
      "High fan-in modules affect many callers if changed; high fan-out files are sensitive to changes elsewhere.",
    howToInterpret:
      "High fan-in is normal for core utilities, but keep their interfaces stable and focused.",
  },
  "metric-modularity": {
    id: "metric-modularity",
    level: "metric",
    category: "Code Health",
    title: "Class Modularity",
    whatItIs:
      "Evaluates whether classes stay focused or grow too large with too many methods.",
    howMinusOneDoesIt:
      "Counts methods per class from the knowledge graph and flags classes exceeding 15 methods.",
    whyItMatters:
      "Oversized 'god classes' often mix unrelated responsibilities and become difficult to test.",
    howToInterpret:
      "Consider splitting classes with 15+ methods into smaller, single-purpose collaborators.",
  },
  "metric-duplicates": {
    id: "metric-duplicates",
    level: "metric",
    category: "Code Health",
    title: "Duplicate Code Groups",
    whatItIs:
      "Repeated blocks of 6 or more normalized lines appearing multiple times in the same file or across files.",
    howMinusOneDoesIt:
      "Uses bounded O(N) rolling-window hashing after stripping comments, whitespace, and trivial boilerplate/imports.",
    whyItMatters:
      "Duplicated logic means bug fixes must be applied in multiple places, increasing drift risk.",
    howToInterpret:
      "'structural' indicates Python AST-backed blocks; 'lexical' indicates normalized text similarity. Click any location pill to inspect it.",
    limitations:
      "Lexical similarity detects repeated syntax patterns, not full semantic equivalence.",
  },
  "metric-dead-code": {
    id: "metric-dead-code",
    level: "metric",
    category: "Code Health",
    title: "Conservative Dead Code",
    whatItIs:
      "Flags unreachable statements, unused imports/locals, and internal functions with no static callers.",
    howMinusOneDoesIt:
      "Uses Python AST flow checks for unreachable code/unused imports/locals, and conservatively checks the call graph while protecting entry points, tests, dunders, and framework decorators.",
    whyItMatters:
      "Removing confirmed dead code reduces clutter and confusion for new contributors.",
    howToInterpret:
      "'confirmed' = unreachable after return/raise; 'likely' = unused import/local; 'potential' = no static caller found (verify before deleting).",
    limitations:
      "Dynamic dispatch, reflection, or external callers cannot always be seen statically, so unreferenced symbols are never labeled 'confirmed'.",
  },
  "metric-hotspots": {
    id: "metric-hotspots",
    level: "metric",
    category: "Code Health",
    title: "Maintainability Hotspots",
    whatItIs:
      "A prioritized list of files and functions where complexity, size, coupling, duplication, or dead code converge.",
    howMinusOneDoesIt:
      "Ranks findings by severity and confidence with concrete evidence and a suggested refactoring action.",
    whyItMatters:
      "Focuses your engineering time on the highest-leverage improvements first.",
    howToInterpret:
      "Start with 'high' severity items and click the external-link icon to jump straight to the exact line range.",
  },
  "metric-confidence-levels": {
    id: "metric-confidence-levels",
    level: "metric",
    category: "Analysis Confidence",
    title: "Confirmed vs. Approximate Confidence",
    whatItIs:
      "Tells you how certain MinusOne's static analysis is about a finding or relationship.",
    howMinusOneDoesIt:
      "Labels AST-verified Python/JS/TS/Java intra-function flows as 'confirmed', and heuristic or multi-candidate cross-language links as 'approximate'.",
    whyItMatters:
      "Prevents misleading developers by being transparent about static-analysis boundaries.",
    howToInterpret:
      "Dashed edges or 'approximate' / 'potential' badges mean the link is inferred lexically and worth double-checking in source.",
  },
  "metric-data-lineage": {
    id: "metric-data-lineage",
    level: "metric",
    category: "Data Flow",
    title: "Data Lineage & SSA Versions",
    whatItIs:
      "The step-by-step path of a value as it is assigned, reassigned (v1 -> v2), transformed, passed as an argument, or returned.",
    howMinusOneDoesIt:
      "Assigns versioned identifiers to variable reassignments and links caller arguments to callee parameters across functions and files.",
    whyItMatters:
      "Makes it easy to trace where a value originated and every transformation applied to it.",
    howToInterpret:
      "Select any node to see its Upstream Origins and Downstream Destinations in the right inspector.",
  },
  "metric-direct-impact": {
    id: "metric-direct-impact",
    level: "metric",
    category: "Change Impact",
    title: "Affected by This Change",
    whatItIs:
      "Files, classes, or functions that directly or transitively call or import the selected symbol.",
    howMinusOneDoesIt:
      "Walks reverse dependency and call edges from the selected node ID in the precomputed impact index.",
    whyItMatters:
      "Shows what you need to re-test or update if you change the selected component's behavior or signature.",
    howToInterpret:
      "Hop distance / relationship badges distinguish direct dependents from deeper transitive callers.",
  },
  "metric-indirect-impact": {
    id: "metric-indirect-impact",
    level: "metric",
    category: "Change Impact",
    title: "This Component Depends On",
    whatItIs:
      "Upstream modules, packages, or functions that the selected component relies on to work.",
    howMinusOneDoesIt:
      "Follows outgoing dependency and call edges from the selected symbol.",
    whyItMatters:
      "Helps you understand what external or internal assumptions this component makes.",
    howToInterpret:
      "If any listed dependency changes behavior, this component may be impacted.",
  },
  "metric-callers-callees": {
    id: "metric-callers-callees",
    level: "metric",
    category: "Call Graph",
    title: "Callers & Callees",
    whatItIs:
      "Callers are functions that invoke a function; callees are functions that it invokes.",
    howMinusOneDoesIt:
      "Matches function call expressions against parsed symbol tables within and across files.",
    whyItMatters:
      "Clarifies who relies on a function and what work it delegates elsewhere.",
    howToInterpret:
      "High caller count indicates a shared utility or core service function.",
  },
  "metric-entry-points": {
    id: "metric-entry-points",
    level: "metric",
    category: "Workflows",
    title: "Detected Entry Points",
    whatItIs:
      "Starting points where execution enters your application, such as web routes, CLI commands, or main() functions.",
    howMinusOneDoesIt:
      "Identifies framework decorators (FastAPI/Flask/Spring), main/handler signatures, and exported entry files.",
    whyItMatters:
      "Anchors workflow graphs so you can trace real user or request journeys from start to finish.",
    howToInterpret:
      "Select an entry point in the left list to render its downstream execution paths.",
  },
  "metric-circular-deps": {
    id: "metric-circular-deps",
    level: "metric",
    category: "Dependencies",
    title: "Circular & Mutual Dependencies",
    whatItIs:
      "Occurs when Module A imports Module B and Module B (directly or indirectly) imports Module A.",
    howMinusOneDoesIt:
      "Captures directed import/include edges between files so mutual cycles remain visible without infinite traversal loops.",
    whyItMatters:
      "Circular dependencies can cause import-order bugs and make modules hard to test in isolation.",
    howToInterpret:
      "Look for bidirectional edges or opposing arrows between two files in the Dependency Graph.",
  },

  // ── Interaction-Level Explanations ───────────────────────────────────────
  "action-quick-jump": {
    id: "action-quick-jump",
    level: "interaction",
    category: "Navigation",
    title: "Quick Jump (Ctrl+K)",
    whatItIs:
      "Instant keyboard-driven search across files, functions, and classes in the active repository.",
    howMinusOneDoesIt:
      "Filters indexed repository symbols client-side and navigates directly to the selected workspace or source line.",
    whyItMatters:
      "Saves time when jumping between distant parts of a large codebase.",
    howToInterpret:
      "Type a symbol or filename, use Arrow keys + Enter to jump, or press Escape to close.",
  },
  "action-trace-journey": {
    id: "action-trace-journey",
    level: "interaction",
    category: "Data Flow",
    title: "Trace Data Journey",
    whatItIs:
      "Clicking any node in Data Flow Explorer computes its full upstream origin chain and downstream consumer chain.",
    howMinusOneDoesIt:
      "Runs bounded cycle-safe BFS traversal via /api/dataflow/{session_id}/journey and fetches the surrounding source snippet.",
    whyItMatters:
      "Lets you follow a single variable across transformations and files without manual searching.",
    howToInterpret:
      "Click any listed Upstream or Downstream chip in the inspector to step along the journey.",
  },
  "action-source-nav": {
    id: "action-source-nav",
    level: "interaction",
    category: "Navigation",
    title: "Bidirectional Source Navigation",
    whatItIs:
      "Jump from any graph node, hotspot, or AI reference directly to its exact file and highlighted line range in Source Viewer.",
    howMinusOneDoesIt:
      "Passes file path, start/end line numbers, and symbol ID to Source Viewer while recording back/forward navigation history.",
    whyItMatters:
      "Keeps visual diagrams tightly grounded in the actual source code.",
    howToInterpret:
      "Use the back/forward buttons in the topbar or close Source Viewer to return to your exact graph state.",
  },
  "action-clear-ai": {
    id: "action-clear-ai",
    level: "interaction",
    category: "AI Assistant",
    title: "Clear Conversation",
    whatItIs:
      "Resets the multi-turn AI chat history for the current repository session.",
    howMinusOneDoesIt:
      "Clears both in-memory turns and persisted SQLite conversation rows via DELETE /api/ai/history/{session_id}.",
    whyItMatters:
      "Lets you start a fresh topic without older Q&A context influencing new answers.",
    howToInterpret:
      "Only the current session's chat history is cleared; your repository analysis remains intact.",
  },
  "action-graph-controls": {
    id: "action-graph-controls",
    level: "interaction",
    category: "Graphs",
    title: "Zoom, Pan & Filter Controls",
    whatItIs:
      "Interactive canvas controls to zoom in/out, fit the graph to view, search nodes, or filter by node/edge type.",
    howMinusOneDoesIt:
      "Uses D3 zoom/pan transforms and client-side layout filtering without re-running backend analysis.",
    whyItMatters:
      "Makes dense graphs easy to inspect on both large monitors and smaller laptop screens.",
    howToInterpret:
      "Scroll to zoom, drag background to pan, drag nodes to adjust, and click Fit/Reset to recenter.",
  },
  "action-simplification-review": {
    id: "action-simplification-review",
    level: "interaction",
    category: "Code Simplification",
    title: "Developer-Reviewed Abstraction",
    whatItIs:
      "Provides progressive hierarchy views and structural observations — MinusOne never auto-rewrites your source files.",
    howMinusOneDoesIt:
      "Builds read-only abstraction layers from parsed symbols and dependencies.",
    whyItMatters:
      "Keeps refactoring decisions safely under developer review.",
    howToInterpret:
      "Use the level selector or click nodes to drill down from modules to files and functions.",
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
    notes.push(`Current repository score is ${context.score}/100 (${band}).`);
  }
  if (context.confidence === "approximate") {
    notes.push("This item uses approximate lexical tracking rather than full semantic AST resolution.");
  }
  if (context.language) {
    notes.push(`Active language context: ${context.language}.`);
  }
  if (context.empty) {
    notes.push("No items were detected for this scope in the current repository.");
  }

  return notes.length ? { ...base, contextNote: notes.join(" ") } : base;
}

export function listHelpIds() {
  return Object.keys(HELP_REGISTRY);
}
