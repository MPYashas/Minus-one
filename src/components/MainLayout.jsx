import React, { useCallback, useEffect, useMemo, useState } from "react";
import Overview from "./views/Overview";
import RepoExplorer from "./views/RepoExplorer";
import ArchView from "./views/ArchView";
import AIAssistant from "./views/AIAssistant";
import ChangeImpact from "./views/ChangeImpact";
import CodeHealth from "./views/CodeHealth";
import DetailView from "./views/DetailView";
import SourceViewer from "./SourceViewer";
import Logo from "./Logo";
import { getFileIndex } from "../api";

const NAV_ITEMS = [
  { id: "overview",  icon: "⬡", label: "Overview" },
  { id: "explorer",  icon: "🗂", label: "Repository Explorer" },
  { id: "graph",     icon: "◎", label: "Architecture Graph" },
  { id: "ai",        icon: "✦", label: "AI Assistant" },
  { id: "impact",    icon: "⚡", label: "Change Impact" },
  { id: "health",    icon: "♥", label: "Code Health" },
];

const css = {
  root: {
    display: "flex",
    height: "100vh",
    overflow: "hidden",
    background: "#080d16",
    color: "#e2e8f0",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  sidebar: {
    width: "220px",
    minWidth: "220px",
    background: "#0d1526",
    borderRight: "1px solid #1e2d45",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  sidebarHeader: {
    padding: "20px 16px 16px",
    borderBottom: "1px solid #1e2d45",
  },
  logoRow: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    marginBottom: "4px",
  },
  appName: {
    fontSize: "18px",
    fontWeight: "700",
    background: "linear-gradient(135deg, #38bdf8, #818cf8, #e879f9)",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
    letterSpacing: "-0.5px",
  },
  tagline: {
    fontSize: "11px",
    color: "#475569",
    marginTop: "2px",
  },
  nav: {
    flex: 1,
    padding: "12px 8px",
    overflowY: "auto",
  },
  navItem: (active) => ({
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "10px 10px",
    borderRadius: "8px",
    cursor: "pointer",
    fontSize: "13.5px",
    fontWeight: active ? "600" : "400",
    color: active ? "#f1f5f9" : "#64748b",
    background: active ? "rgba(56,189,248,0.08)" : "transparent",
    borderLeft: active ? "2px solid #38bdf8" : "2px solid transparent",
    transition: "all 0.15s",
    marginBottom: "2px",
    userSelect: "none",
  }),
  navIcon: {
    fontSize: "15px",
    width: "18px",
    textAlign: "center",
  },
  sidebarFooter: {
    padding: "12px 16px",
    borderTop: "1px solid #1e2d45",
  },
  resetBtn: {
    width: "100%",
    padding: "8px",
    background: "transparent",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#64748b",
    cursor: "pointer",
    fontSize: "12px",
    transition: "all 0.15s",
  },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    position: "relative",
  },
  burger: {
    position: "absolute",
    top: "12px",
    left: "12px",
    zIndex: 70,
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "8px",
    color: "#94a3b8",
    fontSize: "16px",
    padding: "6px 12px",
    cursor: "pointer",
  },
};

export default function MainLayout({ data, sessionId, onReset }) {
  const [activeView, setActiveView] = useState("overview");
  const [viewParams, setViewParams] = useState({});
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedDir, setSelectedDir] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileIndex, setFileIndex] = useState(null);
  const [fileIndexLoading, setFileIndexLoading] = useState(true);
  const [viewer, setViewer] = useState(null); // { path, line }

  // Fetch the repository file index once (with a graceful fallback)
  useEffect(() => {
    let cancelled = false;
    getFileIndex(sessionId)
      .then((res) => {
        if (!cancelled) setFileIndex(res.files || []);
      })
      .catch(() => {
        if (!cancelled) {
          // Fallback: derive a basic index from the dependency graph
          setFileIndex(
            (data.dependency_graph.nodes || [])
              .filter((n) => n.type === "file")
              .map((n) => ({
                path: n.id,
                name: n.label,
                dir: n.id.includes("/") ? n.id.slice(0, n.id.lastIndexOf("/")) : "",
                ext: n.id.includes(".") ? "." + n.id.split(".").pop() : "",
                size: 0,
                language: "text",
                is_code: true,
                is_entry_point: !!n.metadata?.is_entry_point,
                layer: n.metadata?.layer,
              }))
          );
        }
      })
      .finally(() => !cancelled && setFileIndexLoading(false));
    return () => { cancelled = true; };
  }, [sessionId, data]);

  const navigate = useCallback((view, params = {}) => {
    setActiveView(view);
    setViewParams(params);
    setSidebarOpen(false);
    if (view === "explorer" && params.dir != null) setSelectedDir(params.dir);
  }, []);

  const selectDir = useCallback((dir) => {
    setSelectedDir(dir || "");
  }, []);

  const openFile = useCallback((path, line) => {
    setViewer({ path, line: line || null });
  }, []);

  const openFileAndExplore = useCallback((path, line) => {
    // Highlight the file's directory in the explorer as well
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    setSelectedDir(dir);
    setSelectedFile(path);
    setViewer({ path, line: line || null });
  }, []);

  const relatedFor = useMemo(() => {
    if (!viewer || !fileIndex) return null;
    const dir = viewer.path.includes("/") ? viewer.path.slice(0, viewer.path.lastIndexOf("/")) : "";
    const list = fileIndex.filter((f) => (f.dir || "") === dir);
    const meta = fileIndex.find((f) => f.path === viewer.path);
    return { list: list.length ? list : null, isEntry: !!meta?.is_entry_point };
  }, [viewer, fileIndex]);

  const onSelectFromViewer = useCallback((path) => {
    setViewer({ path, line: null });
  }, []);

  if (!data) {
    return (
      <div style={{ minHeight: "100vh", background: "#080d16", color: "#f87171",
        display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "monospace" }}>
        No analysis data available.
      </div>
    );
  }

  const viewProps = {
    data,
    sessionId,
    fileIndex,
    fileIndexLoading,
    selectedDir,
    onSelectDir: selectDir,
    onNavigate: navigate,
    onOpenFile: openFileAndExplore,
  };

  return (
    <div style={css.root}>
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <div className="mo-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={`mo-sidebar${sidebarOpen ? " mo-sidebar-open" : ""}`} style={css.sidebar}>
        <div style={css.sidebarHeader}>
          <div style={css.logoRow}>
            <Logo size={28} />
            <span style={css.appName}>MinusOne</span>
          </div>
          <div style={css.tagline}>Interactive Code Intelligence</div>
        </div>

        <nav style={css.nav}>
          {NAV_ITEMS.map((item) => (
            <div
              key={item.id}
              style={css.navItem(activeView === item.id)}
              onClick={() => navigate(item.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && navigate(item.id)}
            >
              <span style={css.navIcon}>{item.icon}</span>
              {item.label}
            </div>
          ))}
        </nav>

        <div style={css.sidebarFooter}>
          <button style={css.resetBtn} onClick={onReset}>
            ← Analyze Another Repo
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main style={css.main}>
        <button className="mo-burger" style={css.burger} onClick={() => setSidebarOpen((v) => !v)}>
          ☰
        </button>

        {activeView === "overview"  && <Overview {...viewProps} />}
        {activeView === "explorer"  && <RepoExplorer {...viewProps} selectedFile={selectedFile} setSelectedFile={setSelectedFile} />}
        {activeView === "graph"     && <ArchView {...viewProps} />}
        {activeView === "ai"        && <AIAssistant {...viewProps} />}
        {activeView === "impact"    && <ChangeImpact {...viewProps} />}
        {activeView === "health"    && <CodeHealth {...viewProps} />}
        {activeView === "detail"    && (
          <DetailView
            {...viewProps}
            type={viewParams.type || "files"}
            onSelectDir={(dir) => navigate("explorer", { dir })}
          />
        )}
      </main>

      {/* Source viewer modal */}
      {viewer && (
        <SourceViewer
          sessionId={sessionId}
          path={viewer.path}
          initialLine={viewer.line}
          related={relatedFor}
          onOpenRelated={onSelectFromViewer}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
