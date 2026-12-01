import "@fontsource-variable/anybody/wdth.css";
import "@fontsource-variable/instrument-sans/wdth.css";
import "./landing.css";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Link } from "react-router-dom";
import { useReducedMotion } from "@mantine/hooks";
import { useAuth } from "../auth";

/**
 * Owner: account 3. The front page for visitors who are not signed in. It is drawn like one of the
 * product's own data flow diagrams: trust-boundary dashes between sections, the diagram legend's
 * colours, and STRIDE as the one large moving element. Everything that moves can be paused, and
 * nothing moves for people who ask for less motion.
 */

type Letter = "S" | "T" | "R" | "I" | "D" | "E";
type Severity = "Low" | "Medium" | "High" | "Critical";

/** The six STRIDE questions, each with a finding the rule engine really produces. */
export const STRIDE: ReadonlyArray<{ letter: Letter; word: string; question: string; finding: string }> = [
  { letter: "S", word: "Spoofing", question: "Can someone pretend to be a user or a service they are not?", finding: "External sender of flow f1 is not authenticated" },
  { letter: "T", word: "Tampering", question: "Can someone change data on its way, or where it is stored?", finding: "Flow f3 can be modified in transit" },
  { letter: "R", word: "Repudiation", question: "Could someone act and later deny it, with nothing to show otherwise?", finding: "Actions behind flow f1 cannot be traced" },
  { letter: "I", word: "Information disclosure", question: "Can data reach someone who should never see it?", finding: "Unencrypted flow f3 crosses a trust boundary" },
  { letter: "D", word: "Denial of service", question: "Can someone wear the system down until it stops answering?", finding: "Process Web app is exposed to external traffic without rate limiting" },
  { letter: "E", word: "Elevation of privilege", question: "Can someone do more than their role allows?", finding: "Process Web app handles confidential data without privilege limits" },
];

/** Output of the engine for the demo shop model, before and after TLS is added to the web app. */
export const DEMO_FINDINGS: ReadonlyArray<{ id: string; letter: Letter; title: string; before: [number, Severity]; after?: [number, Severity]; where: "f1" | "f3" | "web" }> = [
  { id: "i-f3", letter: "I", title: "Unencrypted flow f3 crosses a trust boundary", before: [16, "High"], after: [12, "High"], where: "f3" },
  { id: "t-f3", letter: "T", title: "Flow f3 can be modified in transit", before: [8, "Medium"], after: [4, "Low"], where: "f3" },
  { id: "r-f1", letter: "R", title: "Actions behind flow f1 cannot be traced", before: [12, "High"], where: "f1" },
  { id: "r-web", letter: "R", title: "Process Web app handles confidential data without audit logging", before: [12, "High"], where: "web" },
  { id: "d-web", letter: "D", title: "Process Web app is exposed to external traffic without rate limiting", before: [12, "High"], where: "web" },
];

const STEPS: ReadonlyArray<[string, string]> = [
  ["Draw", "Place processes, data stores and outside parties, connect them with data flows, and draw the trust boundaries. Mark how sensitive each piece of data is."],
  ["Analyse", "The rule engine takes every component and every flow through the six STRIDE questions and lists what it finds, with the reason for each finding."],
  ["Score", "Each finding gets a likelihood and an impact from 1 to 5. Their product, from 1 to 25, places it in Low, Medium, High or Critical."],
  ["Mitigate", "Pick controls from a catalogue of 27, such as TLS, rate limiting or audit logging. The risk that is left over is worked out again straight away."],
  ["Review", "Submit a version for review. Another person approves or rejects it with a comment, and nobody can approve their own work."],
  ["Report", "Download the approved version as Markdown or JSON, stamped with a content hash so any later change to it shows."],
];

const DEFENCES: ReadonlyArray<[Letter, string, string]> = [
  ["S", "Spoofing", "Passwords are hashed with Argon2id, and sign-in has a bot check and a limit on attempts from one address."],
  ["T", "Tampering", "Every change needs a CSRF token from this site, and every model is checked against a strict schema before it is saved."],
  ["R", "Repudiation", "Sign-ins, changes, reviews and administrator actions go into an audit log that records who did what, and when."],
  ["I", "Information disclosure", "Sessions live on the server behind an HttpOnly cookie, and a strict Content Security Policy limits what a page may load."],
  ["D", "Denial of service", "Rate limits on the API, on sign-in and on sign-up stop one client from wearing the service down."],
  ["E", "Elevation of privilege", "Three roles, viewer, analyst and administrator, are checked by the server on every request, never only in the browser."],
];

const MARQUEE: ReadonlyArray<[Letter, string]> = [
  ["I", "Unencrypted flow f3 crosses a trust boundary"],
  ["D", "Datastore Orders DB is a single point of failure"],
  ["E", "External party reaches datastore Customer records directly"],
  ["S", "Unauthenticated flow f7 crosses a trust boundary"],
  ["T", "Datastore Billing has no integrity protection"],
  ["R", "Actions behind flow f1 cannot be traced"],
  ["I", "Datastore Customer records does not protect restricted data at rest"],
  ["D", "Process Web app is exposed to external traffic without rate limiting"],
];

const SEVERITY_VAR: Record<Severity, string> = { Low: "var(--lp-low)", Medium: "var(--lp-medium)", High: "var(--lp-high)", Critical: "var(--lp-critical)" };

const indexVar = (i: number) => ({ "--i": i }) as CSSProperties;

/** True while the element is on screen (always true where the browser cannot tell). */
function useInView(ref: RefObject<Element | null>): boolean {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting ?? true), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return inView;
}

/** A word split into letters that each stretch into place, one after another. */
function KineticWord({ text, className }: { text: string; className: string }) {
  let n = 0;
  return (
    <span className={className} aria-hidden="true">
      <span className="lp-word-inner">
        {text.split(" ").map((word, w) => (
          <span key={w}>
            {w > 0 && " "}
            <span className="lp-kw">
              {[...word].map((ch, c) => (
                <span key={c} className="lp-ch" style={indexVar(n++)}>{ch}</span>
              ))}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

function StrideHero({ paused, still }: { paused: boolean; still: boolean }) {
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);

  useEffect(() => {
    if (!auto || paused || still || !inView) return;
    const id = window.setInterval(() => setActive((a) => (a + 1) % STRIDE.length), 3600);
    return () => window.clearInterval(id);
  }, [auto, paused, still, inView]);

  const item = STRIDE[active]!;
  const choose = (i: number) => {
    setActive(i);
    setAuto(false); // a person picked one: stop turning the letters for them
  };

  return (
    <div ref={ref} className="lp-stride">
      <div className="lp-letters" role="group" aria-label="The six STRIDE questions">
        {STRIDE.map((s, i) => (
          <button key={s.letter} type="button" className="lp-letter" aria-pressed={i === active} aria-label={s.word} onClick={() => choose(i)} style={indexVar(i)}>
            <span className="lp-letter-in">{s.letter}</span>
          </button>
        ))}
      </div>
      <div className="lp-answer">
        <KineticWord key={active} text={item.word} className="lp-word" />
        <p className="lp-sr" aria-live={auto ? "off" : "polite"}>{item.word}</p>
        <div className="lp-answer-row">
          <p className="lp-question">{item.question}</p>
          <p className="lp-example" key={`f${active}`}>
            <span className="lp-example-label">An example finding</span>
            <span className="lp-example-text">{item.finding}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

const FLOW_PATHS = {
  f1: "M160 108 C 220 108, 240 140, 283 140",
  f2: "M335 192 L 335 280",
  f3: "M382 168 C 440 192, 450 290, 490 290",
} as const;

const BADGE_AT: Record<"f1" | "f3" | "web", Array<[number, number]>> = {
  f1: [[222, 96]],
  f3: [[484, 206], [510, 206]],
  web: [[396, 92], [422, 92]],
};

function DemoDiagram({ shown, tls, moving }: { shown: number; tls: boolean; moving: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    if (moving && typeof svg.unpauseAnimations === "function") svg.unpauseAnimations();
    if (!moving && typeof svg.pauseAnimations === "function") svg.pauseAnimations();
  }, [moving]);

  const used = { f1: 0, f3: 0, web: 0 };
  return (
    <svg
      ref={svgRef}
      className="lp-diagram"
      viewBox="0 0 640 390"
      role="img"
      aria-label="Data flow diagram of a small shop. A customer on the internet sends a checkout to the web app over HTTPS (flow f1). The web app stores orders in the Orders DB (flow f2), and sends card charges to an outside Payment API over plain HTTP (flow f3). The web app and the database sit inside the internal network trust boundary."
    >
      <defs>
        <marker id="lp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10z" fill="var(--lp-blue)" />
        </marker>
        <marker id="lp-arrow-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10z" fill="var(--lp-red)" />
        </marker>
      </defs>

      <text x="30" y="58" className="lp-d-zone">Internet</text>
      <rect x="208" y="36" width="254" height="330" rx="18" className="lp-d-boundary" />
      <text x="222" y="60" className="lp-d-zone lp-d-zone-in">Internal network</text>

      <path d={FLOW_PATHS.f1} className="lp-d-flow" markerEnd="url(#lp-arrow)" />
      <path d={FLOW_PATHS.f2} className="lp-d-flow" markerEnd="url(#lp-arrow)" />
      <path d={FLOW_PATHS.f3} className="lp-d-flow lp-d-flow-bad" markerEnd="url(#lp-arrow-bad)" />
      <text x="30" y="160" className="lp-d-label">f1 Checkout, HTTPS</text>
      <text x="345" y="244" className="lp-d-label">f2 Orders</text>
      <text x="476" y="244" className="lp-d-label lp-d-label-bad">f3 Card charge, HTTP</text>

      {moving && (
        <g aria-hidden="true">
          <circle r="4" className="lp-d-packet"><animateMotion dur="2.4s" repeatCount="indefinite" path={FLOW_PATHS.f1} /></circle>
          <circle r="4" className="lp-d-packet"><animateMotion dur="1.8s" begin="0.6s" repeatCount="indefinite" path={FLOW_PATHS.f2} /></circle>
          <circle r="4" className="lp-d-packet lp-d-packet-bad"><animateMotion dur="2.8s" begin="0.3s" repeatCount="indefinite" path={FLOW_PATHS.f3} /></circle>
        </g>
      )}

      <rect x="30" y="80" width="130" height="56" rx="4" className="lp-d-external" />
      <text x="95" y="113" className="lp-d-name">Customer</text>
      <circle cx="335" cy="140" r="52" className="lp-d-process" />
      <text x="335" y="145" className="lp-d-name">Web app</text>
      <line x1="272" y1="286" x2="398" y2="286" className="lp-d-store" />
      <line x1="272" y1="332" x2="398" y2="332" className="lp-d-store" />
      <text x="335" y="314" className="lp-d-name">Orders DB</text>
      <rect x="490" y="262" width="130" height="56" rx="4" className="lp-d-external" />
      <text x="555" y="295" className="lp-d-name">Payment API</text>

      <g className="lp-d-control" data-on={tls}>
        <rect x="232" y="176" width="48" height="24" rx="12" />
        <text x="256" y="192">TLS</text>
      </g>

      {DEMO_FINDINGS.map((f, i) => {
        const [x, y] = BADGE_AT[f.where][used[f.where]++]!;
        const sev = tls && f.after ? f.after[1] : f.before[1];
        return (
          <g key={f.id} className="lp-d-badge" data-shown={i < shown} aria-hidden="true">
            <circle cx={x} cy={y} r="12" style={{ fill: SEVERITY_VAR[sev] }} />
            <text x={x} y={y + 4.5}>{f.letter}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Demo({ paused, still }: { paused: boolean; still: boolean }) {
  const [phase, setPhase] = useState(0);
  const [manualTls, setManualTls] = useState<boolean | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);
  const auto = manualTls === null && !still;

  useEffect(() => {
    if (!auto || paused || !inView) return;
    const id = window.setInterval(() => setPhase((p) => (p + 1) % 11), 1500);
    return () => window.clearInterval(id);
  }, [auto, paused, inView]);

  const shown = auto ? Math.min(phase, DEMO_FINDINGS.length) : DEMO_FINDINGS.length;
  const tls = auto ? phase >= 7 : manualTls === true;
  const status =
    shown === 0 ? "Running the STRIDE rules on 4 components and 3 flows" : tls ? "TLS added to Web app. The risk left over is worked out again." : `${shown} ${shown === 1 ? "finding" : "findings"} so far`;

  return (
    <div ref={ref} className="lp-demo">
      <DemoDiagram shown={shown} tls={tls} moving={!paused && !still} />
      <div className="lp-demo-side">
        <p className="lp-demo-status" role="status">{status}</p>
        <ul className="lp-findings">
          {DEMO_FINDINGS.map((f, i) => {
            const changed = tls && f.after;
            const [score, sev] = changed ? f.after! : f.before;
            return (
              <li key={f.id} className="lp-finding" data-shown={i < shown}>
                <span className="lp-finding-letter" aria-label={STRIDE.find((s) => s.letter === f.letter)!.word}>{f.letter}</span>
                <span className="lp-finding-title">{f.title}</span>
                <span className="lp-finding-score">
                  {changed && <s className="lp-finding-was" aria-label={`was ${f.before[0]}`}>{f.before[0]}</s>}
                  <span className="lp-sev" style={{ color: SEVERITY_VAR[sev] }}>{score} {sev}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <button type="button" className="lp-btn lp-btn-ghost lp-demo-toggle" aria-pressed={tls} onClick={() => setManualTls(!tls)}>
          {tls ? "Remove TLS from Web app" : "Add TLS to Web app"}
        </button>
        <p className="lp-note">Real output of the PolicyTwin rule engine for this model. Scores are the risk left over after the controls in place.</p>
      </div>
    </div>
  );
}

function MarqueeRow({ reverse }: { reverse?: boolean }) {
  const items = reverse ? [...MARQUEE].reverse() : MARQUEE;
  const run = (copy: number) =>
    items.map(([l, t], i) => (
      <span key={`${copy}-${i}`} className="lp-mq-item">
        <span className="lp-mq-letter">{l}</span>
        {t}
      </span>
    ));
  return (
    <div className={reverse ? "lp-mq-row lp-mq-row-rev" : "lp-mq-row"}>
      <div className="lp-mq-track">
        {run(0)}
        {run(1)}
      </div>
    </div>
  );
}

export function Landing() {
  const { signupEnabled } = useAuth();
  const reduced = useReducedMotion() ?? false;
  const [paused, setPaused] = useState(false);
  const endRef = useRef<HTMLHeadingElement>(null);
  const endInView = useInView(endRef);
  const [endSeen, setEndSeen] = useState(false);
  useEffect(() => {
    if (endInView) setEndSeen(true);
  }, [endInView]);

  useEffect(() => {
    document.title = "PolicyTwin: threat modeling for the systems you build";
  }, []);

  const getAccess = signupEnabled ? (
    <Link to="/register" className="lp-btn lp-btn-amber">Get access</Link>
  ) : null;

  return (
    <div className="lp" data-motion={paused ? "paused" : "running"}>
      <a className="skip-link" href="#lp-main">Skip to content</a>
      <header className="lp-top">
        <Link to="/" className="lp-brand" aria-label="PolicyTwin home">PolicyTwin</Link>
        <nav className="lp-nav" aria-label="Main">
          <a href="#how" className="lp-nav-anchor">How it works</a>
          <a href="#security" className="lp-nav-anchor">Security</a>
          {!reduced && (
            <button type="button" className="lp-motion" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
              <span className="lp-motion-icon" data-paused={paused} aria-hidden="true" />
              {paused ? "Play motion" : "Pause motion"}
            </button>
          )}
          <Link to="/login" className="lp-nav-link">Sign in</Link>
          {getAccess}
        </nav>
      </header>

      <main id="lp-main">
        <section className="lp-hero" aria-labelledby="lp-title">
          <h1 id="lp-title" className="lp-title">Six questions for every data flow in your system.</h1>
          <StrideHero paused={paused} still={reduced} />
          <div className="lp-hero-foot">
            <p className="lp-lede">
              Draw your architecture once. PolicyTwin asks the six STRIDE questions of every component and flow, scores each answer, and keeps a reviewed, signed-off record of what you decided.
            </p>
            <div className="lp-ctas">
              {getAccess}
              <Link to="/login" className="lp-btn lp-btn-ghost">Sign in</Link>
            </div>
          </div>
        </section>

        <hr className="lp-boundary" />

        <section className="lp-section" aria-labelledby="lp-demo-title">
          <div className="lp-section-head">
            <h2 id="lp-demo-title" className="lp-h2">One small shop, five findings, one fix.</h2>
            <p className="lp-intro">
              Four components and three flows are enough to go wrong. Watch the engine find the weak spots, then add a control and see the risk that is left.
            </p>
          </div>
          <Demo paused={paused} still={reduced} />
        </section>

        <hr className="lp-boundary" />

        <section id="how" className="lp-section" aria-labelledby="lp-how-title">
          <div className="lp-section-head">
            <h2 id="lp-how-title" className="lp-h2">From a sketch to a signed-off record.</h2>
          </div>
          <ol className="lp-steps">
            {STEPS.map(([verb, text], i) => (
              <li key={verb} className="lp-step">
                <span className="lp-step-n">{i + 1}</span>
                <h3 className="lp-verb">{verb}</h3>
                <p className="lp-step-text">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <div className="lp-mq" aria-hidden="true">
          <MarqueeRow />
          <MarqueeRow reverse />
        </div>

        <section id="security" className="lp-section" aria-labelledby="lp-sec-title">
          <div className="lp-section-head">
            <h2 id="lp-sec-title" className="lp-h2">PolicyTwin is threat-modeled too.</h2>
            <p className="lp-intro">The tool that checks your system answers the same six questions about itself.</p>
          </div>
          <ul className="lp-defences">
            {DEFENCES.map(([letter, word, text]) => (
              <li key={letter} className="lp-defence">
                <span className="lp-defence-letter" aria-hidden="true">{letter}</span>
                <div>
                  <h3 className="lp-defence-word">{word}</h3>
                  <p className="lp-defence-text">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <hr className="lp-boundary" />

        <section className="lp-end" aria-labelledby="lp-end-title">
          <h2 id="lp-end-title" ref={endRef} className="lp-end-title" data-seen={endSeen}>
            {"Find the weak flow before it ships.".split(" ").map((w, i) => (
              <span key={i} className="lp-end-word" style={indexVar(i)}>{w} </span>
            ))}
          </h2>
          <div className="lp-ctas">
            {getAccess}
            <Link to="/login" className="lp-btn lp-btn-ghost">Sign in</Link>
          </div>
          {!signupEnabled && <p className="lp-note">Accounts are given out by an administrator.</p>}
        </section>
      </main>

      <footer className="lp-foot">
        <span>PolicyTwin, an Information Security course project, 2026.</span>
        <a href="#lp-main">Back to the top</a>
      </footer>
    </div>
  );
}
