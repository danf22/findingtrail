import { isReplyLabel, type Effectiveness, type InsightsReport, type ReplyLabel, type ToolInsight } from './types';

const MAX_STR = 600;
const MAX_ITEMS = 8;

/** Finds the first balanced JSON object in text (fenced or wrapped in prose) and parses it. Never throws. */
export function extractJson(text: unknown): unknown {
  if (typeof text !== 'string') return null;
  const src = text.replace(/```(?:json)?/gi, '');
  for (let start = src.indexOf('{'); start !== -1; start = src.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try {
          const v = JSON.parse(src.slice(start, i + 1));
          if (v && typeof v === 'object' && !Array.isArray(v)) return v;
        } catch {
          /* try the next opening brace */
        }
        break;
      }
    }
  }
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clip = (v: unknown, max = MAX_STR): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => clip(x)).filter(Boolean).slice(0, MAX_ITEMS) : [];

/** Output of the classify prompt: `{"classifications":[{"id","label","confidence"}]}`. Unknown ids and labels are dropped. */
export function parseClassificationOutput(
  text: unknown,
  validIds: Iterable<string>,
): Map<string, { label: ReplyLabel; confidence: number }> {
  const out = new Map<string, { label: ReplyLabel; confidence: number }>();
  const obj = extractJson(text);
  if (!isObj(obj) || !Array.isArray(obj.classifications)) return out;
  const ids = new Set(validIds);
  for (const item of obj.classifications) {
    if (!isObj(item) || typeof item.id !== 'string' || !ids.has(item.id) || !isReplyLabel(item.label)) continue;
    const c = typeof item.confidence === 'number' ? item.confidence : Number(item.confidence);
    out.set(item.id, { label: item.label, confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0 });
  }
  return out;
}

const EFFECTIVENESS: Effectiveness[] = ['high', 'medium', 'low', 'insufficient_data'];

/** Validates the insights output. Returns null when nothing usable remains. */
export function parseInsightsOutput(
  text: unknown,
  allowed: { tools: Iterable<string>; logins: Iterable<string> },
): Omit<InsightsReport, 'metrics'> | null {
  const obj = extractJson(text);
  if (!isObj(obj)) return null;
  const tools = new Set(allowed.tools);
  const logins = new Set(allowed.logins);

  const toolInsights: ToolInsight[] = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(obj.tools) ? obj.tools : []) {
    if (!isObj(t) || typeof t.tool !== 'string' || !tools.has(t.tool) || seen.has(t.tool)) continue;
    seen.add(t.tool);
    const eff = EFFECTIVENESS.includes(t.effectiveness as Effectiveness) ? (t.effectiveness as Effectiveness) : 'insufficient_data';
    const accept = clip(t.autofixAcceptance);
    toolInsights.push({
      tool: t.tool,
      effectiveness: eff,
      noise: clip(t.noise),
      falsePositiveSignals: strList(t.falsePositiveSignals),
      autofixAcceptance: accept || null,
      strengths: strList(t.strengths),
      weaknesses: strList(t.weaknesses),
      recommendations: strList(t.recommendations),
    });
  }

  const cmp = isObj(obj.comparison) ? obj.comparison : {};
  const ranking: { tool: string; rationale: string }[] = [];
  const ranked = new Set<string>();
  for (const r of Array.isArray(cmp.ranking) ? cmp.ranking : []) {
    if (!isObj(r) || typeof r.tool !== 'string' || !tools.has(r.tool) || ranked.has(r.tool)) continue;
    ranked.add(r.tool);
    ranking.push({ tool: r.tool, rationale: clip(r.rationale) });
  }

  const developers: { login: string; summary: string }[] = [];
  for (const d of Array.isArray(obj.developers) ? obj.developers : []) {
    if (!isObj(d) || typeof d.login !== 'string' || !logins.has(d.login)) continue;
    developers.push({ login: d.login, summary: clip(d.summary) });
    if (developers.length >= 30) break;
  }

  const summary = clip(obj.summary, 1500);
  const recommendations = strList(obj.recommendations);
  if (!summary && toolInsights.length === 0 && recommendations.length === 0) return null;
  return {
    summary,
    tools: toolInsights.slice(0, 20),
    comparison: { ranking: ranking.slice(0, 20), notes: clip(cmp.notes, 1000) },
    recommendations,
    developers,
  };
}
