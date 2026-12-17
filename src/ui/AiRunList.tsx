import { DEMO_MODEL_ID, parseGuardrailStats, type GuardrailStats, type InsightsRun } from '@findingtrail/domain';
import { runErrorLabel } from './guardrailLabels';
import { threadHref } from './router';

const KIND_LABEL: Record<InsightsRun['kind'], string> = { classify: 'Classify replies', insights: 'Insights report', test: 'Model test' };
const KIND_GLYPH: Record<InsightsRun['kind'], string> = { classify: 'C', insights: 'I', test: 'T' };

/** Plain-language reason for each guardrail policy. */
export const POLICY_REASON: Record<string, { title: string; text: string }> = {
  prompt_attack: {
    title: 'Prompt attack',
    text: 'The text reads like an instruction aimed at the model (prompt injection or jailbreak). Security findings often quote attack payloads, so a reply that pastes one can trip this filter.',
  },
  denied_topic: { title: 'Denied topic', text: 'The text matched a topic the guardrail is configured to refuse.' },
  content_filter: { title: 'Harmful content', text: 'The text was flagged as hate, insults, sexual content, violence or misconduct.' },
  sensitive_information: { title: 'Sensitive information', text: 'The text contained data the guardrail blocks, such as credentials or personal data.' },
  word: { title: 'Blocked word', text: 'The text contained a word or phrase on the guardrail block list.' },
  grounding: { title: 'Grounding check', text: 'The answer was not supported by the source data.' },
  unknown: { title: 'Unspecified policy', text: 'The guardrail did not report which policy matched.' },
};

interface BlockedThread {
  thread: string;
  direction: 'input' | 'output';
  policies: string[];
}
/** Blocked threads recorded by the Lambda (ids and policy names only). Anything malformed is dropped. */
export function parseBlocked(stats: Record<string, unknown>): BlockedThread[] {
  const raw = stats.blocked;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((b) => {
    if (typeof b !== 'object' || b === null) return [];
    const r = b as Record<string, unknown>;
    if (typeof r.thread !== 'string' || r.thread === '') return [];
    const policies = Array.isArray(r.policies) ? r.policies.filter((p): p is string => typeof p === 'string') : [];
    return [{ thread: r.thread, direction: r.direction === 'output' ? 'output' : 'input', policies: policies.length > 0 ? policies : ['unknown'] }];
  });
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fmt = (n: number) => n.toLocaleString('en-US');
const compact = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : fmt(n));

export function relativeTime(iso: string, now = Date.now()): string {
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
function duration(r: InsightsRun): string | null {
  if (!r.finishedAt) return null;
  const s = Math.round((Date.parse(r.finishedAt) - Date.parse(r.createdAt)) / 1000);
  if (!Number.isFinite(s) || s < 0) return null;
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
const blockedCount = (g: GuardrailStats | null) => (g ? g.blockedInput + g.blockedOutput : 0);

function StatusPill({ run }: { run: InsightsRun }) {
  return (
    <span className={`run-pill run-pill-${run.status}`}>
      <span className="run-pill-dot" aria-hidden="true" />
      {run.status}
    </span>
  );
}

function BlockedNotes({ run, guardrail }: { run: InsightsRun; guardrail: GuardrailStats | null }) {
  const threads = parseBlocked(run.stats);
  const policies = guardrail ? Object.entries(guardrail.policies).filter(([, n]) => n > 0) : [];
  const blocked = blockedCount(guardrail);
  const extra = [
    ...(guardrail && guardrail.masked > 0 ? [`${guardrail.masked} answer${guardrail.masked === 1 ? ' was' : 's were'} masked`] : []),
    ...(guardrail && guardrail.toolResultsWithheld > 0 ? [`${guardrail.toolResultsWithheld} tool result${guardrail.toolResultsWithheld === 1 ? ' was' : 's were'} withheld`] : []),
  ];
  const isClassify = run.kind === 'classify';
  const leftOut = run.stats.samplesLeftOut;
  const summary =
    blocked === 0
      ? 'Guardrail details'
      : isClassify
        ? `Why ${blocked === 1 ? 'was 1 thread' : `were ${blocked} threads`} blocked?`
        : 'Why did the guardrail step in?';
  return (
    <details className="run-notes">
      <summary>{summary}</summary>
      <div className="run-notes-body">
        {policies.length > 0 ? (
          <ul className="run-reasons">
            {policies.map(([p, n]) => {
              const reason = POLICY_REASON[p] ?? POLICY_REASON.unknown;
              return (
                <li key={p}>
                  <span className="run-reason-count">{n}×</span>
                  <span>
                    <strong>{reason.title}.</strong> {reason.text}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {extra.length > 0 ? <p className="panel-note">{extra.join('; ')}.</p> : null}
        {!isClassify && run.kind === 'insights' ? (
          <p className="panel-note">
            {leftOut === 'refused'
              ? `The report was written without the ${threads.length === 1 ? 'comment sample' : `${threads.length} comment samples`} the guardrail refused; every number still counts all findings.`
              : leftOut === 'all'
                ? 'The report was written from the aggregate numbers only, without comment samples, because the samples could not be checked one by one.'
                : run.status === 'failed'
                  ? 'The guardrail refused the data sent to the model, so no report was written. Newer runs leave the refused comment samples out and still write the report.'
                  : null}
          </p>
        ) : null}
        {threads.length > 0 ? (
          <>
            <p className="run-notes-label">{isClassify ? 'Blocked threads' : 'Comment samples left out'}</p>
            <ul className="run-threads">
              {threads.map((t) => (
                <li key={t.thread}>
                  <a href={threadHref(t.thread)}>{t.thread}</a>
                  <span className="panel-note">
                    {t.policies.map((p) => (POLICY_REASON[p] ?? POLICY_REASON.unknown).title).join(', ')}, in the {t.direction === 'input' ? 'thread text sent to the model' : "model's answer"}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : blocked > 0 && isClassify ? (
          <p className="panel-note">This run is older than thread-level notes, so the blocked threads are not listed.</p>
        ) : null}
        {run.kind === 'classify' && blocked > 0 ? (
          <p className="panel-note">Blocked threads stay unclassified and are checked again on the next run. An admin can set their label by hand on the thread page.</p>
        ) : null}
      </div>
    </details>
  );
}

function RunItem({ run, maxTokens }: { run: InsightsRun; maxTokens: number }) {
  const guardrail = parseGuardrailStats(run.stats.guardrail);
  const blocked = blockedCount(guardrail);
  const tin = run.inputTokens ?? 0;
  const tout = run.outputTokens ?? 0;
  const dur = duration(run);
  const classified = num(run.stats.classified);
  const remaining = num(run.stats.remaining);
  const demo = run.modelId === DEMO_MODEL_ID;
  return (
    <li className={`run-item run-item-${run.status}`}>
      <span className={`run-glyph run-glyph-${run.kind}`} aria-hidden="true">{KIND_GLYPH[run.kind]}</span>
      <div className="run-main">
        <div className="run-head">
          <strong>{KIND_LABEL[run.kind]}</strong>
          <StatusPill run={run} />
          {run.errorCode ? <span className="run-error">{runErrorLabel(run.errorCode)}</span> : null}
          {blocked > 0 ? <span className="run-blocked">{blocked} blocked</span> : null}
          {run.trigger === 'schedule' ? <span className="pill pill-muted">Scheduled</span> : null}
        </div>
        <div className="run-meta">
          <time dateTime={run.createdAt} title={new Date(run.createdAt).toLocaleString('en-US')}>{relativeTime(run.createdAt)}</time>
          <span>{demo ? 'Sample data (no model called)' : run.modelId}</span>
          {dur ? <span>{dur}</span> : null}
          {run.kind === 'classify' && classified !== null ? (
            <span>
              {fmt(classified)} classified{remaining ? `, ${fmt(remaining)} left` : ''}
            </span>
          ) : null}
        </div>
        {guardrail ? <BlockedNotes run={run} guardrail={guardrail} /> : null}
      </div>
      <div className="run-tokens" aria-label={`${fmt(tin)} tokens in, ${fmt(tout)} tokens out`}>
        <div className="run-token-bar" aria-hidden="true">
          <span className="run-token-in" style={{ width: `${maxTokens ? (tin / maxTokens) * 100 : 0}%` }} />
          <span className="run-token-out" style={{ width: `${maxTokens ? (tout / maxTokens) * 100 : 0}%` }} />
        </div>
        <span className="run-token-text">
          {run.inputTokens === null && run.outputTokens === null ? (run.status === 'running' ? 'Running…' : '-') : `${compact(tin)} in · ${compact(tout)} out`}
        </span>
      </div>
    </li>
  );
}

/** Recent AI runs as a list of cards with a summary strip. */
export function AiRunList({ runs }: { runs: InsightsRun[] }) {
  const recent = runs.slice(0, 10);
  const finished = recent.filter((r) => r.status !== 'running');
  const ok = finished.filter((r) => r.status === 'succeeded').length;
  const tokens = recent.reduce((s, r) => s + (r.inputTokens ?? 0) + (r.outputTokens ?? 0), 0);
  const blocked = recent.reduce((s, r) => s + blockedCount(parseGuardrailStats(r.stats.guardrail)), 0);
  const classified = recent.reduce((s, r) => s + (r.kind === 'classify' ? num(r.stats.classified) ?? 0 : 0), 0);
  const maxTokens = Math.max(1, ...recent.map((r) => (r.inputTokens ?? 0) + (r.outputTokens ?? 0)));
  const rate = finished.length > 0 ? Math.round((ok / finished.length) * 100) : null;
  return (
    <section className="ai-runs" aria-label="Recent AI runs">
      <div className="run-summary">
        <div className="run-stat">
          <span className="run-ring" style={{ ['--p' as string]: `${rate ?? 0}` }} aria-hidden="true" />
          <div>
            <span className="run-stat-value">{rate === null ? '-' : `${rate}%`}</span>
            <span className="run-stat-label">succeeded ({ok} of {finished.length})</span>
          </div>
        </div>
        <div className="run-stat">
          <div>
            <span className="run-stat-value">{compact(tokens)}</span>
            <span className="run-stat-label">tokens used</span>
          </div>
        </div>
        <div className="run-stat">
          <div>
            <span className="run-stat-value">{fmt(classified)}</span>
            <span className="run-stat-label">threads classified</span>
          </div>
        </div>
        <div className={`run-stat${blocked > 0 ? ' run-stat-warn' : ''}`}>
          <div>
            <span className="run-stat-value">{fmt(blocked)}</span>
            <span className="run-stat-label">guardrail blocks (all runs)</span>
          </div>
        </div>
      </div>
      <p className="panel-note run-legend">
        <span className="run-key run-key-in" aria-hidden="true" /> tokens in <span className="run-key run-key-out" aria-hidden="true" /> tokens out · last {recent.length} runs
      </p>
      <ul className="run-list">
        {recent.map((r) => <RunItem key={r.id} run={r} maxTokens={maxTokens} />)}
      </ul>
    </section>
  );
}
