import React, { useState } from "react";
import Overview from "./views/Overview";
import RepoExplorer from "./views/RepoExplorer";
import ArchView from "./views/ArchView";
import AIAssistant from "./views/AIAssistant";
import ChangeImpact from "./views/ChangeImpact";
import CodeHealth from "./views/CodeHealth";
import Logo from "./Logo";

const NAV_ITEMS = [
  { id: "overview",    icon: "⬡",  label: "Overview" },
  { id: "explorer",   icon: "🗂",  label: "Repository Explorer" },
  { id: "graph",      icon: "◎",  label: "Architecture Graph" },
  { id: "ai",         icon: "✦",  label: "AI Assistant" },
  { id: "impact",     icon: "⚡",  label: "Change Impact" },
  { id: "health",     icon: "♥",  label: "Code Health" },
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
  },
};

export default function MainLayout({ data, sessionId, onReset }) {
  const [activeView, setActiveView] = useState("overview");

  // Safety guard — should never be null here, but prevents blank white screen
  if (!data) {
    return (
      <div style={{ minHeight: "100vh", background: "#080d16", color: "#f87171",
        display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "monospace" }}>
        No analysis data available.
      </div>
    );
  }

  const viewProps = { data, sessionId };

  return (
    <div style={css.root}>
      {/* Sidebar */}
      <aside style={css.sidebar}>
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
              onClick={() => setActiveView(item.id)}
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
        {activeView === "overview"  && <Overview  {...viewProps} onNavigate={setActiveView} />}
        {activeView === "explorer"  && <RepoExplorer {...viewProps} />}
        {activeView === "graph"     && <ArchView  {...viewProps} />}
        {activeView === "ai"        && <AIAssistant {...viewProps} />}
        {activeView === "impact"    && <ChangeImpact {...viewProps} />}
        {activeView === "health"    && <CodeHealth {...viewProps} />}
      </main>
    </div>
  );
}
