import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { BrandMark } from '../BrandMark';
import { BellIcon, ClipboardIcon, ClockIcon, LayersIcon, PlugIcon, ShieldIcon, SparkIcon, TrendIcon, WandIcon } from '../icons';
import { CONTACT_EMAIL } from '../../config/contact';
import { ThemeToggle } from '../theme/ThemeToggle';

export const SIGN_IN_HASH = '#/signin';
export const LINKEDIN_URL = 'https://www.linkedin.com/in/daniel-morales-yusty/';
const SCANNERS = ['Aikido', 'Snyk', 'Wiz Code', 'SonarQube Cloud', 'Dependabot', 'AWS Continuum'] as const;
const SCANNER_CLASS: Record<(typeof SCANNERS)[number], string> = {
  Aikido: 'aikido',
  Snyk: 'snyk',
  'Wiz Code': 'wiz',
  'SonarQube Cloud': 'sonarqube',
  Dependabot: 'dependabot',
  'AWS Continuum': 'continuum',
};

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Adds `is-visible` to `.reveal` elements once they scroll into view. */
function useReveal() {
  useEffect(() => {
    const items = [...document.querySelectorAll<HTMLElement>('.landing .reveal')];
    if (typeof IntersectionObserver === 'undefined' || reduceMotion()) {
      items.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible');
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' },
    );
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

/**
 * Hero headline whose scanner name follows the finding story. Every variant is laid out in the same grid cell and
 * only the active one is visible, so the headline keeps the height of its longest variant and the page never jumps.
 */
function HeroTitle({ index }: { index: number }) {
  const active = STORIES[index].tool;
  return (
    <h1 className="hero-title">
      <span className="sr-only">Know what your team did with every scanner finding.</span>
      <span className="hero-title-stack" aria-hidden="true">
        {SCANNERS.map((name) => (
          <span key={name} className={`hero-title-line${name === active ? ' is-active' : ''}`}>
            Know what your team did with every <span className={`rotator-word tool-${SCANNER_CLASS[name]}`}>{name}</span> finding.
          </span>
        ))}
      </span>
    </h1>
  );
}

/** Counts up to `to` the first time it becomes visible. */
function CountUp({ to, suffix = '' }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(reduceMotion() ? to : 0);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduceMotion() || typeof IntersectionObserver === 'undefined') {
      setN(to);
      return;
    }
    let frame = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const step = (t: number) => {
        const p = Math.min(1, (t - start) / 1200);
        setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [to]);
  return (
    <span ref={ref}>
      {n.toLocaleString('en-US')}
      {suffix}
    </span>
  );
}

type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
interface Story {
  tool: (typeof SCANNERS)[number];
  bot: string;
  severity: Severity;
  severityLabel: string;
  finding: ReactNode;
  dev: string;
  reply: string;
  label: string;
  confidence: string;
  outcome: string;
  outcomeTone: 'ok' | 'warn' | 'muted' | 'info';
}
/** One example thread per scanner: different developers, replies and outcomes. Synthetic, like the live demo. */
const STORIES: Story[] = [
  {
    tool: 'Aikido', bot: 'aikido-pr-checks[bot]', severity: 'critical', severityLabel: 'Critical',
    finding: <>SQL injection: user input reaches <code>db.query()</code> without parameters.</>,
    dev: 'marta', reply: 'Fixed in 4f2c1e: switched to a prepared statement.',
    label: 'fixed', confidence: '0.94', outcome: 'Resolved in 6.5 h', outcomeTone: 'ok',
  },
  {
    tool: 'Snyk', bot: 'snyk-io[bot]', severity: 'high', severityLabel: 'High',
    finding: <>Prototype pollution in <code>lodash@4.17.20</code>. Upgrade to 4.17.21.</>,
    dev: 'luis', reply: 'Bumped lodash to 4.17.21 and reran the tests.',
    label: 'fixed', confidence: '0.91', outcome: 'Resolved in 1.2 d', outcomeTone: 'ok',
  },
  {
    tool: 'Wiz Code', bot: 'wiz-code[bot]', severity: 'medium', severityLabel: 'Medium',
    finding: <>S3 bucket allows public read: <code>block_public_acls = false</code>.</>,
    dev: 'ana', reply: 'False positive: this bucket only serves the public docs site.',
    label: 'false positive', confidence: '0.88', outcome: 'Merged with reviewer sign-off', outcomeTone: 'muted',
  },
  {
    tool: 'SonarQube Cloud', bot: 'sonarqubecloud[bot]', severity: 'high', severityLabel: 'Quality Gate failed',
    finding: <>2 Security Hotspots: hard-coded credential in <code>config.test.ts</code>.</>,
    dev: 'pablo', reply: 'Test fixture only. Accepting the risk until the Q3 cleanup.',
    label: 'risk accepted', confidence: '0.86', outcome: 'Decision recorded', outcomeTone: 'warn',
  },
  {
    tool: 'Dependabot', bot: 'dependabot[bot]', severity: 'unknown', severityLabel: 'Dependency',
    finding: <>Bump <code>axios</code> from 1.6.0 to 1.7.4 to fix a CSRF advisory.</>,
    dev: 'sofia', reply: 'Will this break the interceptor we patched in auth.ts?',
    label: 'question', confidence: '0.82', outcome: 'Waiting on an answer · 2 d', outcomeTone: 'info',
  },
  {
    tool: 'AWS Continuum', bot: 'aws-continuum[bot]', severity: 'high', severityLabel: 'High',
    finding: <>Fix PR: <code>GET /orders/:id</code> returns another tenant's order. Adds an ownership check.</>,
    dev: 'marta', reply: 'Reviewed the check and merged.',
    label: 'fixed', confidence: '0.90', outcome: 'Merged in 1.5 d', outcomeTone: 'ok',
  },
];
const STORY_MS = 4000;

/** Cycles through STORIES; pauses while `paused`. Never moves on its own with reduced motion. */
function useStoryIndex(paused: boolean): [number, (i: number) => void] {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (paused || reduceMotion()) return;
    const t = window.setTimeout(() => setI((n) => (n + 1) % STORIES.length), STORY_MS);
    return () => window.clearTimeout(t);
  }, [i, paused]);
  return [i, setI];
}

/** Animated story of one finding: scanner comment, developer reply, AI label and outcome. */
function FindingStory({ index, onPick }: { index: number; onPick: (i: number) => void }) {
  const st = STORIES[index];
  const tool = SCANNER_CLASS[st.tool];
  return (
    <div className="story">
      <div className="story-play" key={index} aria-hidden="true" style={{ animationDuration: `${STORY_MS}ms` }}>
        <div className="story-card story-bot">
          <span className={`story-avatar story-avatar-bot tool-${tool}`}>{st.tool[0]}</span>
          <div>
            <p className="story-who">{st.bot} <span className={`story-sev story-sev-${st.severity}`}>{st.severityLabel}</span></p>
            <p className="story-text">{st.finding}</p>
          </div>
        </div>
        <div className="story-card story-dev">
          <span className={`story-avatar story-avatar-dev story-dev-${index}`}>{st.dev[0].toUpperCase()}</span>
          <div>
            <p className="story-who">{st.dev}</p>
            <p className="story-text">{st.reply}</p>
          </div>
        </div>
        <div className="story-row">
          <span className="story-chip story-ai">
            <SparkIcon size={13} /> AI label: {st.label} · {st.confidence}
          </span>
          <span className={`story-chip story-out story-out-${st.outcomeTone}`}>{st.outcome}</span>
        </div>
      </div>
      <div className="story-dots" role="group" aria-label="Example findings">
        {STORIES.map((x, i) => (
          <button
            key={x.tool}
            type="button"
            className={`story-dot tool-${SCANNER_CLASS[x.tool]}${i === index ? ' is-active' : ''}`}
            aria-label={`Show the ${x.tool} example`}
            aria-pressed={i === index}
            onClick={() => onPick(i)}
          />
        ))}
      </div>
      <p className="muted">Example threads, synthetic data</p>
    </div>
  );
}

const SHOWCASE: { id: string; label: string; title: string; text: string; image: string; alt: string }[] = [
  {
    id: 'explorer',
    label: 'Thread explorer',
    title: 'Every finding, in one searchable timeline',
    text: 'Filter thousands of scanner threads by severity, tool, status and reply. Open any thread to see the bot comment, every developer answer and the outcome.',
    image: '/landing/explorer.webp',
    alt: 'Thread explorer with severity KPIs, filters and finding cards from several scanners',
  },
  {
    id: 'metrics',
    label: 'Metrics',
    title: 'Response and resolution times you can defend',
    text: 'Median time to first reply and to resolution, weekly trends and breakdowns by tool, type, severity and repository. Every number drills down to the threads behind it.',
    image: '/landing/metrics.webp',
    alt: 'Metrics overview with trend sparkline and breakdowns by tool, finding type and severity',
  },
  {
    id: 'insights',
    label: 'Insights',
    title: 'Compare your scanners side by side',
    text: 'Severity mix, reply rate, false positive signals and merged pull requests that still carry open findings, per tool. An AI report on Amazon Bedrock explains what the numbers mean.',
    image: '/landing/insights.webp',
    alt: 'Insights tool comparison table with stacked severity bars per scanner',
  },
  {
    id: 'assistant',
    label: 'AI assistant',
    title: 'Ask questions in plain English',
    text: 'The assistant reads only the data you are allowed to see, answers with tables and links, and stays behind an Amazon Bedrock Guardrail.',
    image: '/landing/assistant-risk.webp',
    alt: 'Assistant panel answering which repositories carry the most open risk, with a table',
  },
  {
    id: 'dashboards',
    label: 'Dashboards',
    title: 'Turn an answer into a dashboard',
    text: 'Ask for a view and the assistant drafts it. You review it, save it to your dashboards and publish the ones the team should share.',
    image: '/landing/dashboard-saved.webp',
    alt: 'Saved dashboard with response and resolution times by scanner and repository',
  },
];
const SHOWCASE_MS = 6500;

function Showcase() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || reduceMotion()) return;
    const t = window.setTimeout(() => setActive((a) => (a + 1) % SHOWCASE.length), SHOWCASE_MS);
    return () => window.clearTimeout(t);
  }, [active, paused]);
  const item = SHOWCASE[active];
  return (
    <div className="showcase reveal" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div className="showcase-tabs" role="tablist" aria-label="Product tour">
        {SHOWCASE.map((s, i) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`tour-tab-${s.id}`}
            aria-selected={i === active}
            aria-controls="tour-panel"
            className={i === active ? 'is-active' : undefined}
            onClick={() => setActive(i)}
          >
            {s.label}
            {i === active && !paused ? <span className="showcase-progress" style={{ animationDuration: `${SHOWCASE_MS}ms` }} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
      <div className="showcase-body" id="tour-panel" role="tabpanel" aria-labelledby={`tour-tab-${item.id}`}>
        <div className="showcase-copy" key={`copy-${item.id}`}>
          <h3>{item.title}</h3>
          <p>{item.text}</p>
        </div>
        <div className="browser showcase-shot">
          <div className="browser-bar" aria-hidden="true"><span /><span /><span /><em>findingtrail.amplify.app</em></div>
          <div className="showcase-frame">
            {SHOWCASE.map((s, i) => (
              <img key={s.id} src={s.image} alt={i === active ? s.alt : ''} aria-hidden={i !== active} className={i === active ? 'is-active' : undefined} loading={i === 0 ? 'eager' : 'lazy'} decoding="async" width={1800} height={834} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const FEATURES: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <LayersIcon size={20} />, title: 'Six scanners, one model', text: 'Aikido, Snyk, Wiz Code, SonarQube Cloud and Dependabot comments are parsed into one severity scale and one finding type list. AWS Continuum fix pull requests are tracked too: you see whether each one is merged, closed or left open.' },
  { icon: <ClockIcon size={20} />, title: 'Accountability without blame', text: 'See who answers findings, how fast, and which pull requests were merged with findings still open.' },
  { icon: <SparkIcon size={20} />, title: 'AI that explains, not guesses', text: 'Amazon Bedrock classifies developer replies as fixed, false positive, accepted risk or question, and writes a scanner comparison grounded in your numbers.' },
  { icon: <WandIcon size={20} />, title: 'Dashboards on request', text: 'Describe the view you need. The assistant drafts the widgets; you decide what to save and what to publish.' },
  { icon: <ClipboardIcon size={20} />, title: 'Audit evidence on demand', text: 'Export filtered threads to CSV and show auditors the full trail from finding to decision for SOC 2 or ISO 27001.' },
  { icon: <PlugIcon size={20} />, title: 'GitHub and GitLab', text: 'Install the read-only GitHub App, or connect gitlab.com or your own GitLab with a read-only token. Pull and merge request comments land in the same threads, metrics and dashboards.' },
  { icon: <BellIcon size={20} />, title: 'Slack alerts', text: 'Post an alert to a Slack channel through an Incoming Webhook when a critical or high finding appears, when a pull request is merged with one still open, or when a critical finding has no developer reply after a set time. Rules run after every sync, which is every 6 hours and not in real time. Off by default and configured by an admin; messages carry structured fields, never the scanner comment text.' },
];
const SLACK_EXAMPLE: [string, string][] = [
  ['Scanner', 'SonarQube Cloud'],
  ['Repository', 'demo-org/payments-api'],
  ['Pull request', '#42'],
  ['Severity', 'Critical'],
  ['Type', 'SAST'],
  ['Rule', 'New finding'],
];
function SlackAlertExample({ onMouseMove }: { onMouseMove: (e: MouseEvent<HTMLElement>) => void }) {
  return (
    <figure className="feature slack-example reveal" aria-label="Example Slack alert with synthetic data" onMouseMove={onMouseMove}>
      <span className="slack-example-tag">Example alert, synthetic data</span>
      <p className="slack-example-title">CRITICAL finding in demo-org/payments-api #42</p>
      <dl className="slack-example-fields">
        {SLACK_EXAMPLE.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <span className="slack-example-button" aria-hidden="true">Open in FindingTrail</span>
    </figure>
  );
}

const SECURITY: { title: string; text: string }[] = [
  { title: 'Bedrock Guardrails on every call', text: 'Prompt attacks, denied topics and harmful content are blocked, and every block is explained in the admin view.' },
  { title: 'Row level security', text: 'PostgreSQL policies decide what each user can read. The assistant uses the caller’s own session, never a service key.' },
  { title: 'MFA and read-only roles', text: 'TOTP for every account, and an auditor role that can see the admin area without changing anything.' },
  { title: 'Secrets masked at ingest', text: 'Known credential formats are replaced with [REDACTED] before they are stored or sent to a model.' },
  { title: 'Strict browser policy', text: 'A Content-Security-Policy limits the app to its own backend, and it refuses to run inside another site’s frame.' },
  { title: 'Read-only code host access', text: 'A read-only GitHub App and a GitLab token limited to read_api; a token that can write is refused. Nothing is read until an admin includes a repository, and credentials live in AWS SSM, not in code.' },
];

/** Moments of the assistant recording (seconds into the 2x web cut) that each step points at. */
const ASSISTANT_STEPS: { at: number; title: string; text: string }[] = [
  { at: 0, title: 'Ask in plain English', text: 'Pick a starter question or type your own: “How often do developers accept AutoFix suggestions?”' },
  { at: 3, title: 'It reads your data with tools', text: 'Thread search, metrics and app help run over the rows you are allowed to see. You watch each step.' },
  { at: 14, title: 'Answers with numbers and links', text: 'Every figure comes from a tool result, with caveats when the sample is small and a link to the threads behind it.' },
  { at: 22, title: 'Drafts a dashboard', text: 'Ask for a view and it designs the widgets: KPIs, a weekly trend, breakdowns by severity and repository.' },
  { at: 29, title: 'You decide what to save', text: 'Nothing is stored until you click Save to Metrics. Refine it in the same conversation.' },
  { at: 35, title: 'Keep the conversation going', text: 'Follow-up questions explain each widget and suggest the next one to ask.' },
];

/** The assistant recording with steps that follow the video and seek it when clicked. */
function AssistantShowcase() {
  const ref = useRef<HTMLVideoElement>(null);
  const [step, setStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const play = () => {
    const v = ref.current;
    if (!v || typeof v.play !== 'function') return;
    v.play().then(() => setPlaying(true), () => setPlaying(false));
  };
  const pause = () => {
    ref.current?.pause?.();
    setPlaying(false);
  };
  // Load and play only while the frame is on screen; never on its own when the visitor asked for reduced motion.
  useEffect(() => {
    const v = ref.current;
    if (!v || reduceMotion() || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => (e.isIntersecting ? play() : pause()), { threshold: 0.35 });
    io.observe(v);
    return () => io.disconnect();
  }, []);
  const onTime = () => {
    const v = ref.current;
    if (!v || !v.duration) return;
    setProgress(v.currentTime / v.duration);
    let i = 0;
    ASSISTANT_STEPS.forEach((s, n) => {
      if (v.currentTime >= s.at) i = n;
    });
    setStep(i);
  };
  const seek = (i: number) => {
    const v = ref.current;
    setStep(i);
    if (!v) return;
    try {
      v.currentTime = ASSISTANT_STEPS[i].at;
    } catch {
      /* not loaded yet: the step still shows */
    }
    play();
  };
  return (
    <div className="assistant-show">
      <ol className="assistant-steps reveal">
        {ASSISTANT_STEPS.map((s, i) => (
          <li key={s.title} className={i === step ? 'is-active' : undefined}>
            <button type="button" onClick={() => seek(i)} aria-current={i === step ? 'step' : undefined}>
              <span className="assistant-step-n" aria-hidden="true">{i + 1}</span>
              <span>
                <strong>{s.title}</strong>
                <span className="assistant-step-text">{s.text}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <div className="assistant-frame-wrap reveal">
        <div className="assistant-frame">
          <video
            ref={ref}
            muted
            loop
            playsInline
            preload="none"
            poster="/landing/assistant-demo-poster.webp"
            width={600}
            height={1186}
            aria-label="Recording of the FindingTrail assistant answering a question about AutoFix and building a dashboard"
            onTimeUpdate={onTime}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          >
            <source src="/landing/assistant-demo.webm" type="video/webm" />
            <source src="/landing/assistant-demo.mp4" type="video/mp4" />
          </video>
          <span className="assistant-progress" aria-hidden="true"><span style={{ transform: `scaleX(${progress})` }} /></span>
        </div>
        <button type="button" className="assistant-toggle" onClick={() => (playing ? pause() : play())} aria-label={playing ? 'Pause the assistant recording' : 'Play the assistant recording'}>
          {playing ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" /></svg>
          )}
          {playing ? 'Pause' : 'Play'}
        </button>
        <p className="assistant-caption">Real recording, sped up 2×. Amazon Bedrock with a guardrail on every call.</p>
      </div>
    </div>
  );
}

const STACK = ['AWS Amplify Gen 3', 'Amazon Bedrock', 'Bedrock Guardrails', 'AWS Lambda', 'PostgreSQL + RLS', 'GitHub App', 'GitLab API', 'Slack webhook'];
function GithubMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}
function GitlabMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#e24329" d="m12 21.4 3.9-12h-7.8z" />
      <path fill="#fc6d26" d="M12 21.4 8.1 9.4H2.6z" />
      <path fill="#fca326" d="M2.6 9.4 1.4 13a.8.8 0 0 0 .3.9L12 21.4z" />
      <path fill="#e24329" d="M2.6 9.4h5.5L5.7 2.1a.4.4 0 0 0-.8 0z" />
      <path fill="#fc6d26" d="m12 21.4 3.9-12h5.5z" />
      <path fill="#fca326" d="m21.4 9.4 1.2 3.6a.8.8 0 0 1-.3.9L12 21.4z" />
      <path fill="#e24329" d="M21.4 9.4h-5.5l2.4-7.3a.4.4 0 0 1 .8 0z" />
    </svg>
  );
}

function scrollTo(e: MouseEvent, id: string) {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
}

/** Public product page shown at the site root to anyone who is not signed in. */
export function Landing({ onSignIn, onDemo, onSignUp }: { onSignIn: () => void; onDemo: () => void; onSignUp?: () => void }) {
  useReveal();
  const [menu, setMenu] = useState(false);
  const [storyPaused, setStoryPaused] = useState(false);
  const [story, setStory] = useStoryIndex(storyPaused);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const glow = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  const nav = [
    { id: 'tour', label: 'Product' },
    { id: 'assistant', label: 'Assistant' },
    { id: 'features', label: 'Features' },
    { id: 'how', label: 'How it works' },
    { id: 'security', label: 'Security' },
  ];
  return (
    <div className="landing">
      <div className="landing-bg" aria-hidden="true">
        <span className="blob blob-a" />
        <span className="blob blob-b" />
        <span className="blob blob-c" />
      </div>
      <header className={`landing-nav${scrolled ? ' is-scrolled' : ''}`}>
        <a className="landing-brand" href="#/" onClick={(e) => scrollTo(e, 'top')}>
          <BrandMark />
          <span>FindingTrail</span>
        </a>
        <nav aria-label="Product" className={menu ? 'is-open' : undefined} id="landing-menu">
          {nav.map((n) => (
            <a key={n.id} href={`#${n.id}`} onClick={(e) => { setMenu(false); scrollTo(e, n.id); }}>{n.label}</a>
          ))}
        </nav>
        <div className="landing-nav-actions">
          <ThemeToggle />
          <button type="button" className="btn-ghost" onClick={onSignIn}>Sign in</button>
          <button type="button" className="btn-primary landing-nav-demo" onClick={onDemo}>Live demo</button>
          <button type="button" className="landing-menu-btn" aria-expanded={menu} aria-controls="landing-menu" aria-label="Menu" onClick={() => setMenu((m) => !m)}>
            <span /><span /><span />
          </button>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero-copy reveal">
            <p className="eyebrow"><ShieldIcon size={14} /> Security findings, from comment to decision</p>
            <HeroTitle index={story} />
            <p className="hero-lead">
              Scanner bots post findings on GitHub pull requests and GitLab merge requests, developers answer in the thread, and the decision gets lost.
              FindingTrail collects those comments and replies into one place, measures how fast findings are handled,
              and uses Amazon Bedrock to explain what it all means.
            </p>
            <div className="hero-cta">
              <button type="button" className="btn-primary btn-lg" onClick={onDemo}>Explore the live demo</button>
              <button type="button" className="btn-ghost btn-lg" onClick={onSignIn}>Sign in</button>
            </div>
            <p className="hero-note">
              The demo runs in your browser with synthetic data. No account needed.
              {onSignUp ? (
                <>
                  {' '}Amplify Your Ideas judges can{' '}
                  <a href="#/signup" onClick={(e) => { e.preventDefault(); onSignUp(); }}>create an account</a> with an @amazon.com email.
                </>
              ) : null}
            </p>
            <ul className="hero-scanners" aria-label="Supported scanners">
              {SCANNERS.map((s) => (
                <li key={s} className={`scanner-chip tool-${SCANNER_CLASS[s]}`}><span aria-hidden="true" />{s}</li>
              ))}
            </ul>
            <ul className="hero-hosts" aria-label="Code hosts">
              <li><GithubMark /> GitHub</li>
              <li><GitlabMark /> GitLab <span className="muted">gitlab.com or self-managed</span></li>
            </ul>
            <ul className="hero-hosts" aria-label="Notifications">
              <li><BellIcon size={16} /> Slack alerts <span className="muted">optional, via Incoming Webhook</span></li>
            </ul>
          </div>
          <div className="hero-visual reveal" onFocus={() => setStoryPaused(true)} onBlur={() => setStoryPaused(false)}>
            <div className="browser hero-shot">
              <div className="browser-bar" aria-hidden="true"><span /><span /><span /><em>findingtrail.amplify.app</em></div>
              <img src="/landing/explorer.webp" alt="FindingTrail thread explorer with live data from several scanners" width={1800} height={834} decoding="async" />
            </div>
            <FindingStory index={story} onPick={setStory} />
          </div>
        </section>

        <section className="stats reveal" aria-label="At a glance">
          <div><strong><CountUp to={5} /></strong><span>scanners parsed into one model</span></div>
          <div><strong><CountUp to={6} /></strong><span>severity levels, normalized</span></div>
          <div><strong><CountUp to={5} /></strong><span>reply labels from Amazon Bedrock</span></div>
          <div><strong><CountUp to={30} suffix=" days" /></strong><span>of assistant history per user</span></div>
        </section>

        <section className="section" id="tour" aria-labelledby="tour-title">
          <div className="section-head reveal">
            <p className="eyebrow">Product tour</p>
            <h2 id="tour-title">From a bot comment to a decision you can prove</h2>
          </div>
          <Showcase />
        </section>

        <section className="section" id="assistant" aria-labelledby="assistant-title">
          <div className="section-head reveal">
            <p className="eyebrow"><SparkIcon size={14} /> AI assistant</p>
            <h2 id="assistant-title">Ask a question, get an answer and a dashboard</h2>
          </div>
          <AssistantShowcase />
        </section>

        <section className="section" id="features" aria-labelledby="features-title">
          <div className="section-head reveal">
            <p className="eyebrow">Features</p>
            <h2 id="features-title">Built for AppSec teams that live in pull and merge requests</h2>
          </div>
          <div className="feature-grid">
            {FEATURES.map((f, i) => (
              <article key={f.title} className="feature reveal" style={{ transitionDelay: `${i * 60}ms` }} onMouseMove={glow}>
                <span className="feature-icon">{f.icon}</span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
            <SlackAlertExample onMouseMove={glow} />
          </div>
        </section>

        <section className="section" id="how" aria-labelledby="how-title">
          <div className="section-head reveal">
            <p className="eyebrow">How it works</p>
            <h2 id="how-title">Three steps, no changes to your pipeline</h2>
          </div>
          <ol className="steps">
            {[
              { n: '1', title: 'Connect GitHub or GitLab', text: 'Install the read-only GitHub App, or add a GitLab token with only read_api. Pick the repositories and projects to include; public repositories can be added too.' },
              { n: '2', title: 'Sync and parse', text: 'A backfill reads past comments; GitHub webhooks and a sync every 6 hours keep them current. Each scanner comment becomes a finding with tool, type and severity.' },
              { n: '3', title: 'Measure and act', text: 'Track reply and resolution times, let Bedrock classify the replies, and ask the assistant what to fix first.' },
            ].map((s, i) => (
              <li key={s.n} className="step reveal" style={{ transitionDelay: `${i * 120}ms` }}>
                <span className="step-n">{s.n}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
          <div className="trend-band reveal" aria-hidden="true">
            <TrendIcon size={18} />
            <span>Findings answered faster, decisions recorded, nothing lost in a closed PR.</span>
          </div>
        </section>

        <section className="section security" id="security" aria-labelledby="security-title">
          <div className="section-head reveal">
            <p className="eyebrow">Security and trust</p>
            <h2 id="security-title">A security tool that is secure by default</h2>
          </div>
          <div className="security-grid">
            {SECURITY.map((s, i) => (
              <div key={s.title} className="security-item reveal" style={{ transitionDelay: `${i * 50}ms` }}>
                <span className="security-check" aria-hidden="true"><ShieldIcon size={16} /></span>
                <div>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </div>
            ))}
          </div>
          <ul className="stack reveal" aria-label="Built with">
            {STACK.map((s) => <li key={s}>{s}</li>)}
          </ul>
        </section>

        <section className="cta reveal" aria-labelledby="cta-title">
          <h2 id="cta-title">See your findings the way your auditors will.</h2>
          <p>Explore the demo with synthetic data, or sign in to your workspace.</p>
          <div className="hero-cta">
            <button type="button" className="btn-primary btn-lg" onClick={onDemo}>Explore the live demo</button>
            <button type="button" className="btn-ghost btn-lg" onClick={onSignIn}>Sign in</button>
          </div>
          {onSignUp ? (
            <p className="hero-note">
              Amplify Your Ideas judge?{' '}
              <a className="cta-link" href="#/signup" onClick={(e) => { e.preventDefault(); onSignUp(); }}>
                Create an account with your @amazon.com email
              </a>{' '}
              and explore the full workspace, AI assistant included.
            </p>
          ) : null}
        </section>
      </main>

      <footer className="landing-footer">
        <span className="landing-brand"><BrandMark size={20} /> FindingTrail</span>
        <span>Built on AWS Amplify Gen 3 and Amazon Bedrock.</span>
        <nav className="landing-footer-links" aria-label="Contact">
          <span>Created by Daniel Morales</span>
          <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4v11H3v-11Zm7 0h3.8v1.5h.05c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.78 2.65 4.78 6.1v5.45h-4v-4.83c0-1.15-.02-2.63-1.6-2.63-1.6 0-1.85 1.25-1.85 2.55v4.91h-4v-11Z" /></svg>
            LinkedIn
          </a>
          {CONTACT_EMAIL ? <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a> : null}
        </nav>
      </footer>
    </div>
  );
}
