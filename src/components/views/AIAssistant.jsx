import React, { useState, useRef, useEffect } from "react";
import { askAI } from "../../api";

const SAMPLE_QUESTIONS = [
  "How is this project structured?",
  "Which functions are most central to this codebase?",
  "What are the main classes and what do they do?",
  "Where are the entry points for this application?",
  "Which files have the most dependencies?",
];

const css = {
  page: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    overflow: "hidden",
    background: "#080d16",
  },
  header: {
    padding: "20px 28px",
    borderBottom: "1px solid #1e2d45",
    flexShrink: 0,
  },
  title: {
    fontSize: "16px",
    fontWeight: "600",
    color: "#f1f5f9",
    marginBottom: "4px",
  },
  subtitle: {
    fontSize: "12px",
    color: "#475569",
    lineHeight: "1.5",
  },
  unconfiguredBanner: {
    margin: "20px 28px",
    padding: "16px",
    background: "rgba(251,191,36,0.07)",
    border: "1px solid rgba(251,191,36,0.25)",
    borderRadius: "10px",
    color: "#fbbf24",
    fontSize: "13px",
    lineHeight: "1.6",
  },
  messages: {
    flex: 1,
    overflowY: "auto",
    padding: "20px 28px",
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  inputRow: {
    padding: "16px 28px",
    borderTop: "1px solid #1e2d45",
    display: "flex",
    gap: "10px",
    flexShrink: 0,
  },
  textarea: {
    flex: 1,
    padding: "12px 14px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "10px",
    color: "#f1f5f9",
    fontSize: "13px",
    outline: "none",
    resize: "none",
    fontFamily: "inherit",
    minHeight: "44px",
    maxHeight: "140px",
  },
  sendBtn: (disabled) => ({
    padding: "12px 20px",
    background: disabled ? "#1e2d45" : "linear-gradient(135deg, #38bdf8, #818cf8)",
    border: "none",
    borderRadius: "10px",
    color: disabled ? "#475569" : "#fff",
    cursor: disabled ? "not-allowed" : "pointer",
    fontSize: "13px",
    fontWeight: "600",
    flexShrink: 0,
    alignSelf: "flex-end",
    transition: "all 0.15s",
  }),
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "75%",
    padding: "12px 16px",
    background: "rgba(56,189,248,0.1)",
    border: "1px solid rgba(56,189,248,0.2)",
    borderRadius: "12px 12px 4px 12px",
    fontSize: "13px",
    color: "#e2e8f0",
    lineHeight: "1.6",
  },
  aiBubble: {
    alignSelf: "flex-start",
    maxWidth: "85%",
    padding: "12px 16px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "4px 12px 12px 12px",
    fontSize: "13px",
    color: "#e2e8f0",
    lineHeight: "1.6",
  },
  errorBubble: {
    alignSelf: "flex-start",
    maxWidth: "85%",
    padding: "12px 16px",
    background: "rgba(239,68,68,0.08)",
    border: "1px solid rgba(239,68,68,0.25)",
    borderRadius: "4px 12px 12px 12px",
    fontSize: "13px",
    color: "#f87171",
    lineHeight: "1.6",
  },
  thinkingBubble: {
    alignSelf: "flex-start",
    padding: "12px 16px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "4px 12px 12px 12px",
    fontSize: "13px",
    color: "#475569",
  },
  speakerLabel: {
    fontSize: "11px",
    color: "#475569",
    marginBottom: "4px",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
  },
  suggestions: {
    display: "flex",
    flexWrap: "wrap",
    gap: "8px",
    padding: "0 28px 12px",
    flexShrink: 0,
  },
  suggestionChip: {
    padding: "6px 12px",
    background: "#0d1526",
    border: "1px solid #1e2d45",
    borderRadius: "20px",
    color: "#64748b",
    cursor: "pointer",
    fontSize: "12px",
    transition: "all 0.15s",
  },
};

// Simple markdown-ish renderer: code blocks and bullet lists
function renderMarkdown(text) {
  if (!text) return null;
  const parts = [];
  const lines = text.split("\n");
  let codeBlock = false;
  let codeLang = "";
  let codeLines = [];
  let keyCount = 0;

  const flush = () => {
    if (codeLines.length) {
      parts.push(
        <pre
          key={keyCount++}
          style={{
            background: "#080d16",
            border: "1px solid #1e2d45",
            borderRadius: "6px",
            padding: "10px 12px",
            overflowX: "auto",
            fontSize: "12px",
            margin: "8px 0",
            color: "#94a3b8",
            fontFamily: "monospace",
            whiteSpace: "pre-wrap",
          }}
        >
          {codeLines.join("\n")}
        </pre>
      );
      codeLines = [];
      codeLang = "";
    }
  };

  for (const line of lines) {
    if (line.startsWith("```")) {
      if (codeBlock) {
        flush();
        codeBlock = false;
      } else {
        codeBlock = true;
        codeLang = line.slice(3).trim();
      }
      continue;
    }
    if (codeBlock) {
      codeLines.push(line);
      continue;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      parts.push(
        <div key={keyCount++} style={{ marginLeft: "12px", marginBottom: "2px" }}>
          • {line.slice(2)}
        </div>
      );
    } else if (line.startsWith("**") && line.endsWith("**")) {
      parts.push(
        <div key={keyCount++} style={{ fontWeight: "600", color: "#f1f5f9", margin: "4px 0" }}>
          {line.slice(2, -2)}
        </div>
      );
    } else if (line.startsWith("# ")) {
      parts.push(
        <div
          key={keyCount++}
          style={{ fontWeight: "700", fontSize: "14px", color: "#f1f5f9", margin: "8px 0 4px" }}
        >
          {line.slice(2)}
        </div>
      );
    } else if (line === "") {
      parts.push(<div key={keyCount++} style={{ height: "6px" }} />);
    } else {
      parts.push(<div key={keyCount++}>{line}</div>);
    }
  }
  if (codeBlock) flush();

  return <>{parts}</>;
}

export default function AIAssistant({ sessionId }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiUnavailable, setAiUnavailable] = useState(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = async (text) => {
    const question = text.trim();
    if (!question || loading) return;

    const userMsg = { role: "user", content: question };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await askAI(sessionId, question);
      setMessages((prev) => [
        ...prev,
        { role: "ai", content: res.answer, model: res.model },
      ]);
    } catch (err) {
      const isUnconfigured = err.message?.includes("not configured");
      if (isUnconfigured) setAiUnavailable(true);
      setMessages((prev) => [
        ...prev,
        { role: "error", content: err.message },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const canSend = input.trim().length > 0 && !loading;

  return (
    <div style={css.page}>
      <div style={css.header}>
        <div style={css.title}>✦ AI Code Assistant</div>
        <div style={css.subtitle}>
          Ask questions about the uploaded repository. Answers are grounded in the
          static analysis data — no guessing.
        </div>
      </div>

      {aiUnavailable && (
        <div style={css.unconfiguredBanner}>
          <strong>AI not configured.</strong> To enable it for free:
          <ol style={{ marginTop: "8px", paddingLeft: "20px", lineHeight: "1.8" }}>
            <li>Go to <strong>https://aistudio.google.com</strong></li>
            <li>Click <strong>"Get API key"</strong> → Create API key</li>
            <li>Copy the key and set it in your terminal before starting the backend:</li>
          </ol>
          <pre style={{ marginTop: "10px", background: "#080d16", padding: "10px", borderRadius: "6px", fontSize: "12px", color: "#34d399" }}>
{`# Windows Command Prompt:
set GEMINI_API_KEY=your-key-here
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# PowerShell:
$env:GEMINI_API_KEY="your-key-here"
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload`}
          </pre>
        </div>
      )}

      <div style={css.messages}>
        {messages.length === 0 && !aiUnavailable && (
          <div style={{ color: "#475569", fontSize: "13px", textAlign: "center", marginTop: "40px" }}>
            Ask anything about your repository below.
          </div>
        )}
        {messages.map((msg, i) => {
          if (msg.role === "user") {
            return (
              <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
                <div style={css.speakerLabel}>You</div>
                <div style={css.userBubble}>{msg.content}</div>
              </div>
            );
          }
          if (msg.role === "error") {
            return (
              <div key={i} style={{ display: "flex", flexDirection: "column" }}>
                <div style={css.speakerLabel}>Error</div>
                <div style={css.errorBubble}>{msg.content}</div>
              </div>
            );
          }
          return (
            <div key={i} style={{ display: "flex", flexDirection: "column" }}>
              <div style={css.speakerLabel}>
                MinusOne AI {msg.model ? `· ${msg.model}` : ""}
              </div>
              <div style={css.aiBubble}>{renderMarkdown(msg.content)}</div>
            </div>
          );
        })}
        {loading && (
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={css.speakerLabel}>MinusOne AI</div>
            <div style={css.thinkingBubble}>Thinking…</div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Suggested questions */}
      {messages.length === 0 && (
        <div style={css.suggestions}>
          {SAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              style={css.suggestionChip}
              onClick={() => sendMessage(q)}
            >
              {q}
            </button>
          ))}
        </div>
      )}

      <div style={css.inputRow}>
        <textarea
          style={css.textarea}
          placeholder="Ask about this repository…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) sendMessage(input);
            }
          }}
          rows={1}
        />
        <button
          style={css.sendBtn(!canSend)}
          disabled={!canSend}
          onClick={() => sendMessage(input)}
        >
          Send
        </button>
      </div>
    </div>
  );
}
