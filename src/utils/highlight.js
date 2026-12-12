// Lightweight, dependency-free syntax highlighter.
// Produces per-line token arrays: Array<Array<{ text, cls }>>.
// Content is rendered as React text nodes, so no HTML escaping is needed.

const PY_KEYWORDS =
  "def|class|return|yield|if|elif|else|for|while|break|continue|pass|import|from|as|with|try|except|finally|raise|lambda|global|nonlocal|assert|del|in|is|not|and|or|None|True|False|async|await|match|case|self|cls";

const JS_KEYWORDS =
  "function|return|if|else|for|while|do|switch|case|default|break|continue|const|let|var|class|extends|new|this|typeof|instanceof|in|of|delete|void|throw|try|catch|finally|async|await|yield|static|get|set|super|export|import|from|as|default|null|undefined|true|false|interface|type|enum|implements|private|public|protected|readonly|namespace|declare|abstract|keyof|satisfies";

const JAVA_KEYWORDS =
  "package|import|public|private|protected|class|interface|enum|record|extends|implements|permits|sealed|non-sealed|void|boolean|byte|short|int|long|float|double|char|var|static|final|abstract|synchronized|volatile|transient|native|strictfp|default|new|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|throws|this|super|instanceof|assert|true|false|null";

const PY_STRING = `(?:[frbuFRBU]{0,2})(?:"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')`;

const JS_STRING =
  "`(?:\\\\.|[^`\\\\])*`|\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'";

const NUM = "\\b0x[0-9a-fA-F_]+\\b|\\b\\d[\\d_]*(?:\\.[\\d_]+)?(?:[eE][-+]?\\d+)?\\b";

function familyFor(language) {
  switch (language) {
    case "python":
    case "toml":
      return "python";
    case "javascript":
    case "jsx":
    case "typescript":
    case "tsx":
    case "json":
      return "clike";
    case "java":
      return "java";
    case "css":
    case "scss":
    case "less":
      return "css";
    case "html":
    case "xml":
      return "html";
    case "markdown":
      return "markdown";
    case "yaml":
    case "ini":
    case "env":
    case "bash":
    case "batch":
    case "powershell":
      return "hash";
    case "sql":
      return "sql";
    default:
      return "plain";
  }
}

function rulesFor(family) {
  switch (family) {
    case "python":
      return [
        ["#[^\\n]*", "cmt"],
        [PY_STRING, "str"],
        ["@[A-Za-z_][\\w.]*", "dec"],
        [NUM, "num"],
        [`\\b(?:${PY_KEYWORDS})\\b`, "kw"],
        ["\\b[a-z_]\\w*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "java":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        ['"""[\\s\\S]*?"""|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', "str"],
        ["@[A-Za-z_][\\w.]*", "dec"],
        [NUM, "num"],
        [`\\b(?:${JAVA_KEYWORDS})\\b`, "kw"],
        ["\\b[a-z_][\\w]*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "clike":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        [JS_STRING, "str"],
        [NUM, "num"],
        [`\\b(?:${JS_KEYWORDS})\\b`, "kw"],
        ["@[A-Za-z_][\\w.]*", "dec"],
        ["\\b[a-z_$][\\w$]*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "java":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        ['"""[\\s\\S]*?"""|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', "str"],
        ["@[A-Za-z_][\\w.]*", "dec"],
        [NUM, "num"],
        [`\\b(?:${JAVA_KEYWORDS})\\b`, "kw"],
        ["\\b[a-z_][\\w]*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "css":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        [JS_STRING, "str"],
        ["#[0-9a-fA-F]{3,8}\\b", "num"],
        [NUM, "num"],
        ["@[\\w-]+", "dec"],
        ["\\.[a-zA-Z][\\w-]*(?=[\\s,{:])", "type"],
        ["#[a-zA-Z][\\w-]*(?=[\\s,{:])", "type"],
        ["\\b[a-z-]+(?=\\s*:)", "kw"],
      ];
    case "html":
      return [
        ["<!--[\\s\\S]*?-->", "cmt"],
        ["</?[a-zA-Z][^<>]*/?>?", "kw"],
        [JS_STRING, "str"],
      ];
    case "markdown":
      return [
        ["^#{1,6}[^\\n]*", "kw"],
        ["```[\\s\\S]*?```", "str"],
        ["`[^`\\n]+`", "str"],
        ["\\*\\*[^*\\n]+\\*\\*", "type"],
        ["\\[[^\\]\\n]*\\]\\([^)\\n]*\\)", "fn"],
      ];
    case "hash":
      return [
        ["#[^\\n]*", "cmt"],
        [";[^\\n]*", "cmt"],
        [JS_STRING, "str"],
        [NUM, "num"],
        ["^[ \\t]*[\\w.\\-/]+(?=[ \\t]*[:=])", "kw"],
        ["\\$[A-Za-z_][\\w]*", "type"],
      ];
    case "sql":
      return [
        ["--[^\\n]*", "cmt"],
        [JS_STRING, "str"],
        [NUM, "num"],
        ["\\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|HAVING|LIMIT|CREATE|TABLE|PRIMARY|KEY|FOREIGN|REFERENCES|NOT|NULL|AND|OR|AS|DISTINCT|UNION|INDEX|ALTER|DROP)\\b", "kw"],
      ];
    default:
      return [];
  }
}

const compiled = new Map();

function getRegex(language) {
  const key = familyFor(language);
  if (!compiled.has(key)) {
    const rules = key === "plain" ? [] : rulesFor(key);
    if (rules.length === 0) {
      compiled.set(key, null);
    } else {
      compiled.set(
        key,
        new RegExp(rules.map(([src]) => `(${src})`).join("|"), "gm"),
      );
    }
  }
  return compiled.get(key);
}

/**
 * Tokenize source code into per-line token arrays.
 * @param {string} code
 * @param {string} language
 * @returns {Array<Array<{text: string, cls: string|null}>>}
 */
export function highlightCode(code, language) {
  if (!code) return [];
  const re = getRegex(language);
  const rules = re ? rulesFor(familyFor(language)) : [];

  const lines = [];
  let current = [];

  const pushText = (text, cls) => {
    if (!text) return;
    const parts = text.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) {
        lines.push(current);
        current = [];
      }
      if (parts[i]) current.push({ text: parts[i], cls });
    }
  };

  if (!re) {
    for (const line of code.split("\n")) lines.push([{ text: line, cls: null }]);
    return lines;
  }

  let last = 0;
  re.lastIndex = 0;
  let match;
  while ((match = re.exec(code)) !== null) {
    if (match[0].length === 0) { re.lastIndex++; continue; }
    pushText(code.slice(last, match.index), null);
    let cls = null;
    for (let g = 1; g <= rules.length; g++) {
      if (match[g] !== undefined) { cls = rules[g - 1][1]; break; }
    }
    pushText(match[0], cls);
    last = re.lastIndex;
  }
  pushText(code.slice(last), null);
  lines.push(current);
  return lines;
}

export const HIGHLIGHT_LANGS = new Set([
  "python", "javascript", "jsx", "typescript", "tsx", "java", "json",
  "css", "scss", "less", "html", "xml", "markdown", "yaml",
  "ini", "toml", "env", "bash", "batch", "powershell", "sql",
]);
