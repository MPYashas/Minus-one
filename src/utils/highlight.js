// Lightweight, dependency-free syntax highlighter.
// Produces per-line token arrays: Array<Array<{ text, cls }>>.
// Content is rendered as React text nodes, so no HTML escaping is needed.

const PY_KEYWORDS =
  "def|class|return|yield|if|elif|else|for|while|break|continue|pass|import|from|as|with|try|except|finally|raise|lambda|global|nonlocal|assert|del|in|is|not|and|or|None|True|False|async|await|match|case|self|cls";

const JS_KEYWORDS =
  "function|return|if|else|for|while|do|switch|case|default|break|continue|const|let|var|class|extends|new|this|typeof|instanceof|in|of|delete|void|throw|try|catch|finally|async|await|yield|static|get|set|super|export|import|from|as|default|null|undefined|true|false|interface|type|enum|implements|private|public|protected|readonly|namespace|declare|abstract|keyof|satisfies";

const JAVA_KEYWORDS =
  "package|import|public|private|protected|class|interface|enum|record|extends|implements|permits|sealed|non-sealed|void|boolean|byte|short|int|long|float|double|char|var|static|final|abstract|synchronized|volatile|transient|native|strictfp|default|new|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|throws|this|super|instanceof|assert|true|false|null";

const C_KEYWORDS =
  "auto|break|case|char|const|continue|default|do|double|else|enum|extern|float|for|goto|if|inline|int|long|register|restrict|return|short|signed|sizeof|static|struct|switch|typedef|union|unsigned|void|volatile|while|_Alignas|_Alignof|_Atomic|_Bool|_Complex|_Generic|_Imaginary|_Noreturn|_Static_assert|_Thread_local|NULL|true|false|size_t|ssize_t|ptrdiff_t|int8_t|int16_t|int32_t|int64_t|uint8_t|uint16_t|uint32_t|uint64_t";

const CPP_KEYWORDS =
  `${C_KEYWORDS}|alignas|alignof|and|and_eq|asm|bitand|bitor|bool|catch|class|compl|concept|consteval|constexpr|constinit|const_cast|co_await|co_return|co_yield|decltype|delete|dynamic_cast|explicit|export|final|friend|mutable|namespace|new|noexcept|not|not_eq|nullptr|operator|or|or_eq|override|private|protected|public|reinterpret_cast|requires|static_assert|static_cast|template|this|thread_local|throw|try|typeid|typename|using|virtual|wchar_t|char8_t|char16_t|char32_t|xor|xor_eq`;

const GO_KEYWORDS =
  "break|case|chan|const|continue|default|defer|else|fallthrough|for|func|go|goto|if|import|interface|map|package|range|return|select|struct|switch|type|var|true|false|nil|iota|any|bool|byte|complex64|complex128|error|float32|float64|int|int8|int16|int32|int64|rune|string|uint|uint8|uint16|uint32|uint64|uintptr|make|new|len|cap|append|copy|close|delete|panic|recover";

const RUST_KEYWORDS =
  "as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while|bool|char|str|u8|u16|u32|u64|u128|usize|i8|i16|i32|i64|i128|isize|f32|f64|Option|Some|None|Result|Ok|Err|String|Vec|Box|Rc|Arc";

const CSHARP_KEYWORDS =
  "abstract|as|async|await|base|bool|break|byte|case|catch|char|checked|class|const|continue|decimal|default|delegate|do|double|else|enum|event|explicit|extern|false|finally|fixed|float|for|foreach|goto|if|implicit|in|init|int|interface|internal|is|lock|long|namespace|new|null|object|operator|out|override|params|partial|private|protected|public|readonly|record|ref|required|return|sbyte|sealed|short|sizeof|stackalloc|static|string|struct|switch|this|throw|true|try|typeof|uint|ulong|unchecked|unsafe|ushort|using|var|virtual|void|volatile|where|while|yield|from|select|orderby|group|join";

const C_STRING = `"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'`;

const PY_STRING = `(?:[frbuFRBU]{0,2})(?:"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')`;

const JS_STRING =
  "`(?:\\\\.|[^`\\\\])*`|\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'";

const NUM = "\\b0x[0-9a-fA-F_]+\\b|\\b\\d[\\d_]*(?:\\.[\\d_]+)?(?:[eE][-+]?\\d+)?\\b";

const COBOL_KEYWORDS =
  "IDENTIFICATION|ENVIRONMENT|DATA|PROCEDURE|DIVISION|SECTION|PROGRAM-ID|WORKING-STORAGE|LINKAGE|FILE|FD|COPY|REPLACING|PERFORM|THRU|UNTIL|VARYING|CALL|USING|RETURNING|GO|TO|IF|ELSE|END-IF|EVALUATE|WHEN|END-EVALUATE|MOVE|COMPUTE|ADD|SUBTRACT|MULTIPLY|DIVIDE|READ|WRITE|OPEN|CLOSE|STOP|RUN|EXIT|EXEC|SQL|CICS|INCLUDE|END-EXEC|PIC|PICTURE|VALUE|REDEFINES|COMP|USAGE";

const COBOL_EXT_OR_IDS = new Set(["cobol", "cob", "cbl", "cpy", "pco"]);

const COBOL_SOURCE_DIRECTIVE_RE =
  /^\s*>>\s*SOURCE\s+(?:FORMAT\s+(?:IS\s+)?)?(FREE|FIXED)\b/i;

const COBOL_FREE_HINT_RE =
  /^(?:\*>|>>|IDENTIFICATION\s+DIVISION|PROGRAM-ID\b|DATA\s+DIVISION|PROCEDURE\s+DIVISION|0[1-9]\s+|77\s+|88\s+|COPY\s+|EXEC\s+)/i;

const COBOL_TOKEN_RE = new RegExp(
  [
    `"(?:""|\\\\.|[^"\\n])*"|'(?:''|\\\\.|[^'\\n])*'`,
    `\\*>[^\\n]*`,
    `\\b(?:0[1-9]|[1-4][0-9]|66|77|88)\\b|\\b\\d+(?:\\.\\d+)?\\b`,
    `(?<![A-Za-z0-9_-])(?:${COBOL_KEYWORDS})(?![A-Za-z0-9_-])`,
  ]
    .map((src) => `(${src})`)
    .join("|"),
  "gi"
);

function detectCobolFormat(lines) {
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const line = lines[i];
    const dir = COBOL_SOURCE_DIRECTIVE_RE.exec(line);
    if (dir) return dir[1].toUpperCase();
    if (!line.trim()) continue;
    if (COBOL_FREE_HINT_RE.test(line)) return "FREE";
    if (line.length >= 7 && (line[6] === "*" || line[6] === "/" || line[6] === "-" || line[6] === " ")) {
      return "FIXED";
    }
  }
  return "FIXED";
}

function highlightCobolLine(line) {
  const tokens = [];
  let last = 0;
  COBOL_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = COBOL_TOKEN_RE.exec(line)) !== null) {
    if (m[0].length === 0) {
      COBOL_TOKEN_RE.lastIndex++;
      continue;
    }
    if (m.index > last) {
      tokens.push({ text: line.slice(last, m.index), cls: null });
    }
    let cls = null;
    if (m[1] !== undefined) cls = "str";
    else if (m[2] !== undefined) cls = "cmt";
    else if (m[3] !== undefined) cls = "num";
    else if (m[4] !== undefined) cls = "kw";
    tokens.push({ text: m[0], cls });
    last = COBOL_TOKEN_RE.lastIndex;
  }
  if (last < line.length) {
    tokens.push({ text: line.slice(last), cls: null });
  }
  return tokens.length ? tokens : [{ text: line, cls: null }];
}

function highlightCobol(code) {
  const rawLines = code.split("\n");
  let format = detectCobolFormat(rawLines);
  return rawLines.map((line) => {
    const dir = COBOL_SOURCE_DIRECTIVE_RE.exec(line);
    if (dir) {
      format = dir[1].toUpperCase();
      return [{ text: line, cls: "dec" }];
    }
    if (format === "FIXED" && line.length >= 7 && (line[6] === "*" || line[6] === "/")) {
      return [{ text: line, cls: "cmt" }];
    }
    return highlightCobolLine(line);
  });
}

const FORTRAN_KEYWORDS =
  "PROGRAM|MODULE|SUBMODULE|BLOCK|DATA|END|CONTAINS|USE|ONLY|INTRINSIC|IMPLICIT|NONE|SUBROUTINE|FUNCTION|PURE|ELEMENTAL|RECURSIVE|RESULT|TYPE|EXTENDS|INTERFACE|PROCEDURE|INTEGER|REAL|DOUBLE|PRECISION|COMPLEX|LOGICAL|CHARACTER|PARAMETER|COMMON|SAVE|DIMENSION|ALLOCATABLE|POINTER|TARGET|INTENT|IN|OUT|INOUT|CALL|RETURN|STOP|IF|THEN|ELSE|ELSEIF|ENDIF|DO|WHILE|CYCLE|EXIT|SELECT|CASE|DEFAULT|READ|WRITE|PRINT|OPEN|CLOSE|ALLOCATE|DEALLOCATE|INCLUDE";

const FORTRAN_EXT_OR_IDS = new Set(["fortran", "f", "for", "f77", "f90", "f95", "f03", "f08", "pf"]);

const FORTRAN_TOKEN_RE = new RegExp(
  [
    `"(?:""|\\\\.|[^"\\n])*"|'(?:''|\\\\.|[^'\\n])*'`,
    `![^\\n]*`,
    `\\b\\d+(?:\\.\\d*)?(?:[dDeE][+-]?\\d+)?\\b|\\b\\.\\d+(?:[dDeE][+-]?\\d+)?\\b`,
    `\\b(?:${FORTRAN_KEYWORDS})\\b`,
  ]
    .map((src) => `(${src})`)
    .join("|"),
  "gi"
);

function highlightFortranLine(line) {
  const tokens = [];
  let last = 0;
  FORTRAN_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = FORTRAN_TOKEN_RE.exec(line)) !== null) {
    if (m[0].length === 0) {
      FORTRAN_TOKEN_RE.lastIndex++;
      continue;
    }
    if (m.index > last) {
      tokens.push({ text: line.slice(last, m.index), cls: null });
    }
    let cls = null;
    if (m[1] !== undefined) cls = "str";
    else if (m[2] !== undefined) cls = "cmt";
    else if (m[3] !== undefined) cls = "num";
    else if (m[4] !== undefined) cls = "kw";
    tokens.push({ text: m[0], cls });
    last = FORTRAN_TOKEN_RE.lastIndex;
  }
  if (last < line.length) {
    tokens.push({ text: line.slice(last), cls: null });
  }
  return tokens.length ? tokens : [{ text: line, cls: null }];
}

function highlightFortran(code) {
  return code.split("\n").map((line) => {
    if (line.length > 0 && (line[0] === "C" || line[0] === "c" || line[0] === "*" || line[0] === "!")) {
      return [{ text: line, cls: "cmt" }];
    }
    return highlightFortranLine(line);
  });
}

function familyFor(language) {
  const norm = String(language || "").toLowerCase().replace(/^\./, "");
  if (COBOL_EXT_OR_IDS.has(norm)) return "cobol";
  if (FORTRAN_EXT_OR_IDS.has(norm)) return "fortran";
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
    case "c":
      return "c";
    case "cpp":
      return "cpp";
    case "go":
      return "go";
    case "rust":
      return "rust";
    case "csharp":
      return "csharp";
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
    case "c":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        ["^[ \\t]*#[ \\t]*[a-zA-Z_][\\w]*[^\\n]*", "dec"],
        [C_STRING, "str"],
        [NUM, "num"],
        [`\\b(?:${C_KEYWORDS})\\b`, "kw"],
        ["\\b[a-z_]\\w*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "cpp":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        ["^[ \\t]*#[ \\t]*[a-zA-Z_][\\w]*[^\\n]*", "dec"],
        [C_STRING, "str"],
        [NUM, "num"],
        [`\\b(?:${CPP_KEYWORDS})\\b`, "kw"],
        ["\\b[a-z_]\\w*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "go":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        [JS_STRING, "str"],
        [NUM, "num"],
        [`\\b(?:${GO_KEYWORDS})\\b`, "kw"],
        ["\\b[a-zA-Z_]\\w*(?=\\s*\\()", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "rust":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        ["#!?\\[[^\\]]*\\]", "dec"],
        [C_STRING, "str"],
        ["'[a-zA-Z_][\\w]*\\b", "dec"],
        [NUM, "num"],
        [`\\b(?:${RUST_KEYWORDS})\\b`, "kw"],
        ["\\b[a-z_]\\w*!?(?=\\s*[!(])", "fn"],
        ["\\b[A-Z][A-Za-z0-9_]*\\b", "type"],
      ];
    case "csharp":
      return [
        ["/\\*[\\s\\S]*?\\*/", "cmt"],
        ["//[^\\n]*", "cmt"],
        ["^[ \\t]*#[ \\t]*[a-zA-Z_][\\w]*[^\\n]*", "dec"],
        ['"""[\\s\\S]*?"""|@"(?:""|[^"])*"|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', "str"],
        [NUM, "num"],
        [`\\b(?:${CSHARP_KEYWORDS})\\b`, "kw"],
        ["\\b[a-zA-Z_]\\w*(?=\\s*\\()", "fn"],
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
  if (familyFor(language) === "cobol") {
    return highlightCobol(code);
  }
  if (familyFor(language) === "fortran") {
    return highlightFortran(code);
  }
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
  "python", "javascript", "jsx", "typescript", "tsx", "java", "c", "cpp",
  "go", "rust", "csharp", "json",
  "css", "scss", "less", "html", "xml", "markdown", "yaml",
  "ini", "toml", "env", "bash", "batch", "powershell", "sql", "cobol", "fortran",
]);
