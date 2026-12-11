import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { BrandMark } from '../BrandMark';
import { ClipboardIcon, ClockIcon, LayersIcon, PlugIcon, ShieldIcon, SparkIcon, TrendIcon, WandIcon } from '../icons';
import { CONTACT_EMAIL } from '../../config/contact';
import { ThemeToggle } from '../theme/ThemeToggle';

export const SIGN_IN_HASH = '#/signin';
export const LINKEDIN_URL = 'https://www.linkedin.com/in/daniel-morales-yusty/';
const SCANNERS = ['Aikido', 'Snyk', 'Wiz Code', 'SonarQube Cloud', 'Dependabot'] as const;
const SCANNER_CLASS: Record<(typeof SCANNERS)[number], string> = {
  Aikido: 'aikido',
  Snyk: 'snyk',
  'Wiz Code': 'wiz',
  'SonarQube Cloud': 'sonarqube',
  Dependabot: 'dependabot',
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

/** Cycles through the scanner names in the hero headline. */
function RotatingScanner() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reduceMotion()) return;
    const t = window.setInterval(() => setI((n) => (n + 1) % SCANNERS.length), 2200);
    return () => window.clearInterval(t);
  }, []);
  const name = SCANNERS[i];
  return (
    <span className="rotator" aria-live="off">
      <span key={name} className={`rotator-word tool-${SCANNER_CLASS[name]}`}>{name}</span>
    </span>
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

/** Animated story of one finding: scanner comment, developer reply, AI label, resolved. */
function FindingStory() {
  return (
    <div className="story" aria-hidden="true">
      <div className="story-card story-bot">
        <span className="story-avatar story-avatar-bot">A</span>
        <div>
          <p className="story-who">aikido-pr-checks[bot] <span className="story-sev">Critical</span></p>
          <p className="story-text">SQL injection: user input reaches <code>db.query()</code> without parameters.</p>
        </div>
      </div>
      <div className="story-card story-dev">
        <span className="story-avatar story-avatar-dev">M</span>
        <div>
          <p className="story-who">marta</p>
          <p className="story-text">Fixed in 4f2c1e: switched to a prepared statement.</p>
        </div>
      </div>
      <div className="story-row">
        <span className="story-chip story-ai">
          <SparkIcon size={13} /> AI label: fixed · 0.94
        </span>
        <span className="story-chip story-ok">Resolved in 6.5 h</span>
      </div>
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
    alt: 'Thread explorer with severity KPIs, filters and finding cards from five scanners',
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
  { icon: <LayersIcon size={20} />, title: 'Five scanners, one model', text: 'Aikido, Snyk, Wiz Code, SonarQube Cloud and Dependabot comments are parsed into one severity scale and one finding type list.' },
  { icon: <ClockIcon size={20} />, title: 'Accountability without blame', text: 'See who answers findings, how fast, and which pull requests were merged with findings still open.' },
  { icon: <SparkIcon size={20} />, title: 'AI that explains, not guesses', text: 'Amazon Bedrock classifies developer replies as fixed, false positive, accepted risk or question, and writes a scanner comparison grounded in your numbers.' },
  { icon: <WandIcon size={20} />, title: 'Dashboards on request', text: 'Describe the view you need. The assistant drafts the widgets; you decide what to save and what to publish.' },
  { icon: <ClipboardIcon size={20} />, title: 'Audit evidence on demand', text: 'Export filtered threads to CSV and show auditors the full trail from finding to decision for SOC 2 or ISO 27001.' },
  { icon: <PlugIcon size={20} />, title: 'Connect in minutes', text: 'Install the GitHub App, choose repositories, run the backfill. Webhooks keep every thread current after that.' },
];

const SECURITY: { title: string; text: string }[] = [
  { title: 'Bedrock Guardrails on every call', text: 'Prompt attacks, denied topics and harmful content are blocked, and every block is explained in the admin view.' },
  { title: 'Row level security', text: 'PostgreSQL policies decide what each user can read. The assistant uses the caller’s own session, never a service key.' },
  { title: 'MFA and read-only roles', text: 'TOTP for every account, and an auditor role that can see the admin area without changing anything.' },
  { title: 'Secrets masked at ingest', text: 'Known credential formats are replaced with [REDACTED] before they are stored or sent to a model.' },
  { title: 'Strict browser policy', text: 'A Content-Security-Policy limits the app to its own backend, and it refuses to run inside another site’s frame.' },
  { title: 'Least-privilege GitHub access', text: 'Nothing is read from a repository until an admin includes it. App credentials live in AWS SSM, not in code.' },
];

const STACK = ['AWS Amplify Gen 3', 'Amazon Bedrock', 'Bedrock Guardrails', 'AWS Lambda', 'PostgreSQL + RLS', 'GitHub App'];

function scrollTo(e: MouseEvent, id: string) {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
}

/** Public product page shown at the site root to anyone who is not signed in. */
export function Landing({ onSignIn, onDemo, onSignUp }: { onSignIn: () => void; onDemo: () => void; onSignUp?: () => void }) {
  useReveal();
  const [menu, setMenu] = useState(false);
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
            <h1>
              Know what your team did with every <RotatingScanner /> finding.
            </h1>
            <p className="hero-lead">
              Scanner bots post findings on pull requests, developers answer in the thread, and the decision gets lost.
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
                  {' '}Hackathon judges can{' '}
                  <a href="#/signup" onClick={(e) => { e.preventDefault(); onSignUp(); }}>create an account</a> with an @amazon.com email.
                </>
              ) : null}
            </p>
            <ul className="hero-scanners" aria-label="Supported scanners">
              {SCANNERS.map((s) => (
                <li key={s} className={`scanner-chip tool-${SCANNER_CLASS[s]}`}><span aria-hidden="true" />{s}</li>
              ))}
            </ul>
          </div>
          <div className="hero-visual reveal">
            <div className="browser hero-shot">
              <div className="browser-bar" aria-hidden="true"><span /><span /><span /><em>findingtrail.amplify.app</em></div>
              <img src="/landing/explorer.webp" alt="FindingTrail thread explorer with live data from five scanners" width={1800} height={834} decoding="async" />
            </div>
            <FindingStory />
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

        <section className="section" id="features" aria-labelledby="features-title">
          <div className="section-head reveal">
            <p className="eyebrow">Features</p>
            <h2 id="features-title">Built for AppSec teams that live in pull requests</h2>
          </div>
          <div className="feature-grid">
            {FEATURES.map((f, i) => (
              <article key={f.title} className="feature reveal" style={{ transitionDelay: `${i * 60}ms` }} onMouseMove={glow}>
                <span className="feature-icon">{f.icon}</span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="section" id="how" aria-labelledby="how-title">
          <div className="section-head reveal">
            <p className="eyebrow">How it works</p>
            <h2 id="how-title">Three steps, no changes to your pipeline</h2>
          </div>
          <ol className="steps">
            {[
              { n: '1', title: 'Install the GitHub App', text: 'Grant read access to pull requests and pick the repositories to include. Public repositories can be added too.' },
              { n: '2', title: 'Sync and parse', text: 'A backfill reads past comments; webhooks keep them current. Each scanner comment becomes a finding with tool, type and severity.' },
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
              Hackathon judge?{' '}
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
