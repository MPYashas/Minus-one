# MinusOne – Interactive Code Intelligence Platform

> "Google Maps for your codebase."

MinusOne is a web-based developer tool that analyzes a software repository and
visualizes its internal structure as an interactive graph. Upload any Python,
JavaScript / TypeScript, Java, C, or C++ repository and explore files, classes,
functions, imports, and their relationships — without reading every file manually.

## Acknowledgements and Open-Source Attribution

MinusOne builds upon **CodeAtlas**, an open-source codebase visualization and analysis project created by **Krishna Shahane** and licensed under the **MIT License** (see [`LICENSE`](LICENSE)).

Our team forked and extended this upstream foundation—preserving the original MIT License and copyright notice—to add and refine capabilities across the platform, including:

- **Interactive code visualization:** Unified six-mode Visual Intelligence workspace (Simplified Map, Function Map, Dependency Graph, Layer Architecture, Workflow Explorer, and Data Flow) with fullscreen mode.
- **Cross-language code analysis:** Expanded static analysis across Python, JavaScript/JSX/TypeScript/TSX (Tree-sitter AST), Java, C, C++, Go, Rust, C#, COBOL, and Fortran.
- **Workflow and data-flow exploration:** Execution-path inference and cross-function/cross-file data lineage visualization.
- **AI-powered code understanding:** Context-grounded repository Q&A via Google Gemini or OpenAI.
- **Change-impact and code health analysis:** Dependency impact tracing and cyclomatic complexity, hotspot, duplication, and dead-code scoring.
- **Repository session persistence:** SQLite and JSON artifact persistence for restoring analyzed workspaces.
- **Export capabilities:** Standalone SVG, PNG, and interactive HTML diagram exports.

We gratefully acknowledge **Krishna Shahane** for creating the original CodeAtlas foundation that made MinusOne possible.

## Features

| Feature | Description |
|---|---|
| **Repository Upload** | Upload a ZIP archive or enter a public GitHub URL |
| **Interactive Dashboard** | Every statistic card opens a detailed, searchable view of real analysis data |
| **Repository Explorer** | Expandable directory tree with file counts, breadcrumbs, search, and a directory treemap |
| **Source Code Viewer** | Click any file, class, function, or entry point to read the actual source with syntax highlighting, line numbers, and in-file search |
| **Architecture Graph** | Interactive directory-layer graph with zoom, pan, and node details |
| **Dependency Graph** | File-to-file and external-package dependency map (including resolved `#include` dependencies for C/C++) |
| **Knowledge Graph** | Classes, functions, and variables — with call and inheritance edges |
| **Change Impact Analysis** | Select any symbol and see what else it may affect |
| **Code Health Dashboard** | Fan-in/fan-out metrics, largest classes, most-called functions |
| **AI Code Assistant** | Ask natural-language questions about the repository (Gemini or OpenAI key) |

### Supported languages

| Language | Extensions | Parser |
|---|---|---|
| Python | `.py` | Python `ast` module |
| JavaScript / TypeScript | `.js`, `.jsx`, `.ts`, `.tsx` | Regex-based extraction |
| Java | `.java` | Custom token-stream lexer + recursive-descent parser |
| C | `.c`, `.h` | Tree-sitter (`tree-sitter-c`) |
| C++ | `.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`, `.hxx` | Tree-sitter (`tree-sitter-cpp`) |

C/C++ parsing extracts functions and prototypes, parameters, local and global
variables, `#define` macros, structs, unions, enums, typedefs, `#include`
dependencies, call expressions, and lightweight control-flow steps. `.h` headers
that contain C++ syntax (or are paired only with C++ sources) are automatically
parsed as C++.

C/C++ analysis is static and Tree-sitter-based: it does not run the
preprocessor or use compilation flags, so structure that depends on heavy macro
expansion may be under-reported.

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Python 3.10+, FastAPI, Uvicorn |
| Parsing | Python `ast` module (Python), Regex (JS/TS), custom lexer/parser (Java), Tree-sitter grammars (C and C++) |
| Frontend | React 19, D3.js 7, Vite 8 |
| Communication | REST JSON API |

---

## Setup

### Prerequisites

- Python 3.10 or later
- Node.js 22 or later (for the frontend)
- `git` (for GitHub URL analysis)

### 1 — Clone / extract the project

```
# If you downloaded a ZIP, extract it.
# The project root contains package.json and pyproject.toml.
cd minusone
```

### 2 — Install Python dependencies

```bash
pip install -r requirements.txt
```

For optional AI assistant support:

```bash
pip install openai
```

### 3 — Install Node dependencies

```bash
npm install
```

### 4 — Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` and set the values you need:

```
# Required for the backend
MINUSONE_CORS_ORIGINS=http://localhost:5173

# Optional — enables the AI Code Assistant
OPENAI_API_KEY=sk-...

# Optional — override model (default: gpt-4o-mini)
OPENAI_MODEL=gpt-4o-mini

# Optional — use a compatible provider (Ollama, Azure, etc.)
OPENAI_BASE_URL=http://localhost:11434/v1
```

If `OPENAI_API_KEY` is not set, the AI assistant tab displays a clear
"not configured" message instead of crashing.

### 5 — Start the backend

```bash
# Windows PowerShell
$env:MINUSONE_CORS_ORIGINS="http://localhost:5173"; uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# macOS / Linux
MINUSONE_CORS_ORIGINS=http://localhost:5173 uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

The API will be available at `http://127.0.0.1:8000`.
Interactive docs: `http://127.0.0.1:8000/docs`.

### 6 — Start the frontend

In a separate terminal:

```bash
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Usage

1. Open `http://localhost:5173`.
2. Upload a `.zip` file of a repository **or** enter a public GitHub URL.
3. Wait for analysis to complete (a few seconds for small repos).
4. Explore the six views using the left sidebar:
   - **Overview** — summary statistics and quick navigation
   - **Repository Explorer** — browse files and their symbols
   - **Architecture Graph** — interactive graph; click nodes for details
   - **AI Assistant** — ask questions about the codebase
   - **Change Impact** — search for a function or class and see what it touches
   - **Code Health** — fan-in/fan-out metrics and health score

---

## API endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/upload` | Upload a ZIP file |
| `POST` | `/api/upload/github` | Clone and analyze a GitHub repo |
| `GET`  | `/api/analysis/{id}` | Retrieve analysis result |
| `GET`  | `/api/analysis/{id}/files` | File index (paths, dirs, languages, entry points) |
| `GET`  | `/api/analysis/{id}/source?path=` | One file's source text (path-validated) |
| `GET`  | `/api/insights/{id}/health` | Code health metrics |
| `POST` | `/api/insights/{id}/impact` | Change impact for a node |
| `GET`  | `/api/insights/{id}/callgraph` | Call-graph edges |
| `POST` | `/api/ai/ask` | Ask the AI assistant |
| `GET`  | `/api/health` | Backend health check |

---

## Limits

| Limit | Value |
|---|---|
| Max ZIP upload | 100 MB |
| Max extracted size | 250 MB |
| Max files analyzed | 5 000 |
| Max source file | 2 MB |
| Session TTL | 1 hour |
| Max concurrent sessions | 32 |

---

## Development

```bash
# Run backend tests
pip install -r requirements-dev.txt
pytest

# Lint Python
ruff check .

# Frontend production build
npm run build
```

---

## Project structure

```
├── app/
│   ├── main.py                  FastAPI application, middleware
│   ├── store.py                 In-memory session store (LRU, TTL)
│   ├── source_store.py          Session-scoped source file contents
│   ├── models/
│   │   └── schemas.py           Pydantic models (Node, Edge, Graph, …)
│   ├── routers/
│   │   ├── upload.py            ZIP and GitHub upload endpoints
│   │   ├── analysis.py          Analysis retrieval endpoint
│   │   ├── files.py             File index + source retrieval endpoints
│   │   ├── insights.py          Health, impact, callgraph endpoints
│   │   └── ai.py                AI assistant endpoint
│   └── services/
│       ├── repo_loader.py       ZIP extraction and git clone
│       ├── python_parser.py     AST-based Python analysis
│       ├── js_parser.py         Regex-based JS/TS analysis
│       ├── analyzer.py          Orchestrates parsing and graph building
│       ├── graph_builder.py     Builds architecture, dependency, knowledge graphs
│       └── parsers/
│           ├── registry.py      Language parser registry and detection
│           ├── base.py          Shared parse-result models and helpers
│           ├── extensions.py    Language detection by file extension
│           ├── c_cpp_common.py Shared Tree-sitter utilities for C and C++
│           ├── c_parser.py      Tree-sitter C analysis (`.c`, `.h`)
│           ├── cpp_parser.py    Tree-sitter C++ analysis (`.cpp`, `.hpp`, …)
│           ├── java_parser.py   Lexer + recursive-descent Java analysis
│           └── *_adapter.py     Language adapters registered in the registry
├── src/
│   ├── App.jsx                  Root component, upload → dashboard routing
│   ├── api.js                   All fetch calls to the backend
│   ├── styles.css               Shared interactive + responsive + syntax styles
│   ├── components/
│   │   ├── UploadForm.jsx       Landing page + upload form
│   │   ├── MainLayout.jsx       Sidebar navigation + view router + source modal
│   │   ├── Logo.jsx             SVG logo component
│   │   ├── NodeDetail.jsx       Reusable node detail panel
│   │   ├── SourceViewer.jsx     Full-screen source code viewer (highlight, search, copy)
│   │   ├── DirectoryTree.jsx    Expandable directory tree with counts + search
│   │   ├── DirTreemap.jsx       D3 treemap of directory file distribution
│   │   ├── ArchitectureMap.jsx  D3 architecture graph
│   │   ├── DependencyGraph.jsx  D3 dependency graph
│   │   ├── KnowledgeGraph.jsx   D3 knowledge graph
│   │   └── views/
│   │       ├── Overview.jsx     Clickable stats + repository explorer + entry points
│   │       ├── DetailView.jsx   Per-statistic detail views (files/classes/functions/…)
│   │       ├── RepoExplorer.jsx File browser with symbol details
│   │       ├── ArchView.jsx     Graph viewer with node detail panel
│   │       ├── AIAssistant.jsx  Chat interface for AI questions
│   │       ├── ChangeImpact.jsx Impact analysis UI
│   │       └── CodeHealth.jsx   Health dashboard
│   └── utils/
│       ├── graphHelpers.js      D3 utilities (colors, zoom, tooltip, drag)
│       └── highlight.js         Dependency-free syntax highlighter
└── tests/
    ├── test_c_cpp.py           C/C++ parsing, includes, impact, navigation
    ├── test_languages.py       Multi-language parser registry checks
    ├── test_files_api.py       File index + source endpoints
    ├── test_navigation.py      Symbol location endpoints
    ├── test_security.py
    └── test_hardening.py
```

---

## Notes on the AI Assistant

The AI assistant sends the repository's static analysis summary to the OpenAI
chat-completions API. It does **not** upload your source code — only the extracted
metadata (file names, class names, function names, relationships).

If you do not have an OpenAI key, you can run a local model using
[Ollama](https://ollama.com) and set `OPENAI_BASE_URL=http://localhost:11434/v1`
with `OPENAI_MODEL=llama3` (or any model you have pulled).

---

## License

See `LICENSE`.
