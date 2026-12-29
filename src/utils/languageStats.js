/**
 * Computes normalized language distribution segments from backend summary telemetry.
 */

export const LANGUAGE_RAMP = [
  "#2EA09E",
  "#3B82F6",
  "#D97706",
  "#8B949E",
  "#64748B",
  "#475569",
  "#6EA8C7",
  "#84B59A",
];

/**
 * Compute language percentages and exact-sum bar widths (summing to 100%)
 * from `summary.language_breakdown` or `summary.languages`.
 */
export function computeLanguageDistribution(summary) {
  const rawLangs =
    Array.isArray(summary?.language_breakdown) && summary.language_breakdown.length > 0
      ? summary.language_breakdown
      : (summary?.languages || []).map((lang) => ({
          id: lang,
          name: lang,
          files: null,
          supported: true,
          status: "supported",
          parse_errors: 0,
        }));

  const totalFiles = rawLangs.reduce((acc, l) => acc + Math.max(0, Number(l?.files) || 0), 0);

  if (rawLangs.length === 0) {
    return { totalFiles: 0, segments: [] };
  }

  // Sort descending by file count when counts are available
  const sorted = [...rawLangs].sort(
    (a, b) => (Number(b?.files) || 0) - (Number(a?.files) || 0)
  );

  // Compute exact percentages and normalize bar widths so they sum to 100%
  const segments = sorted.map((lang, idx) => {
    const files = lang?.files != null ? Math.max(0, Number(lang.files) || 0) : null;
    const rawPct = totalFiles > 0 && files != null ? (files / totalFiles) * 100 : 0;
    return {
      id: lang.id || lang.name || `lang-${idx}`,
      name: lang.name || lang.id || "Unknown",
      files,
      supported: lang.supported !== false,
      status: lang.status || "supported",
      pct: rawPct,
      pctLabel: `${rawPct.toFixed(1)}%`,
      barWidthPct: rawPct,
      color: LANGUAGE_RAMP[idx % LANGUAGE_RAMP.length],
    };
  });

  // Round bar segment widths to 2 decimals and assign any remainder to the final positive segment
  const positive = segments.filter((s) => (s.files || 0) > 0);
  if (positive.length > 0 && totalFiles > 0) {
    let running = 0;
    for (let i = 0; i < positive.length; i += 1) {
      if (i === positive.length - 1) {
        positive[i].barWidthPct = Number(Math.max(0, 100 - running).toFixed(2));
      } else {
        const rounded = Math.round((positive[i].files / totalFiles) * 10000) / 100;
        positive[i].barWidthPct = rounded;
        running = Number((running + rounded).toFixed(2));
      }
    }
  }

  return { totalFiles, segments };
}
