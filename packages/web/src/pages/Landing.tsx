import "./landing.css";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Link, useLocation } from "react-router-dom";
import { useReducedMotion } from "@mantine/hooks";
import { useAuth } from "../auth";
import { Ribbon } from "../site/Ribbon";
import { SiteHeader, type SectionId } from "../site/SiteHeader";

/**
 * Owner: account 3. The front page. Paper, ink and one crimson tape that runs through the page
 * like a trust boundary across a drawing. Every figure on it is real output of the rule engine
 * for a small sample shop. Anything that moves by itself can be paused, and nothing moves for
 * people who ask for less motion.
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

/** Engine output for the sample shop: the risk left after its controls, before and after TLS is added to the web app. */
export const DEMO_FINDINGS: ReadonlyArray<{ id: string; letter: Letter; title: string; before: [number, Severity]; after?: [number, Severity]; where: "f1" | "f3" | "web" }> = [
  { id: "i-f3", letter: "I", title: "Unencrypted flow f3 crosses a trust boundary", before: [16, "High"], after: [12, "High"], where: "f3" },
  { id: "t-f3", letter: "T", title: "Flow f3 can be modified in transit", before: [8, "Medium"], after: [4, "Low"], where: "f3" },
  { id: "r-f1", letter: "R", title: "Actions behind flow f1 cannot be traced", before: [12, "High"], where: "f1" },
  { id: "r-web", letter: "R", title: "Process Web app handles confidential data without audit logging", before: [12, "High"], where: "web" },
  { id: "d-web", letter: "D", title: "Process Web app is exposed to external traffic without rate limiting", before: [12, "High"], where: "web" },
];

const DEFENCES: ReadonlyArray<[Letter, string, string]> = [
  ["S", "Spoofing", "Passwords are hashed with Argon2id, and sign-in has a bot check and a limit on attempts from one address."],
  ["T", "Tampering", "Every change needs a CSRF token from this site, and every model is checked against a strict schema before it is saved."],
  ["R", "Repudiation", "Sign-ins, changes, reviews and administrator actions go into a chained audit log that records who did what, and when."],
  ["I", "Information disclosure", "Sessions live on the server behind an HttpOnly cookie, and a strict Content Security Policy limits what a page may load."],
  ["D", "Denial of service", "Rate limits on the API, on sign-in and on sign-up stop one client from wearing the service down."],
  ["E", "Elevation of privilege", "Viewer, analyst and administrator roles are checked by the server on every request, never only in the browser."],
];

const SEVERITY_CLASS: Record<Severity, string> = { Low: "sev-low", Medium: "sev-medium", High: "sev-high", Critical: "sev-critical" };
const indexVar = (i: number) => ({ "--i": i }) as CSSProperties;

/** True while the element is on screen (always true where the browser cannot tell). */
function useInView(ref: RefObject<Element | null>, threshold = 0.15): boolean {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting ?? true), { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, threshold]);
  return inView;
}

type Tone = "light" | "dark" | "crimson";

/** Which section sits under the top bar, so the bar can match its colour and mark its link. */
function useSectionUnderBar(): { tone: Tone; active: SectionId | null } {
  const [state, setState] = useState<{ tone: Tone; active: SectionId | null }>({ tone: "light", active: null });
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      let tone: Tone = "light";
      let active: SectionId | null = null;
      for (const s of document.querySelectorAll<HTMLElement>("[data-tone]")) {
        if (s.classList.contains("site-top")) continue;
        const r = s.getBoundingClientRect();
        if (r.top <= 64 && r.bottom > 64) {
          tone = (s.dataset.tone as Tone | undefined) ?? "light";
          active = (s.dataset.section as SectionId | undefined) ?? null;
        }
      }
      setState((prev) => (prev.tone === tone && prev.active === active ? prev : { tone, active }));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return state;
}

/* ---------- small pieces ---------- */

type IconName = "check" | "lock" | "shield" | "alert";
const ICONS: Record<IconName, ReactNode> = {
  check: <path d="M5 12.5l4.2 4.2L19 7" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="1.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.5l7 3v5.2c0 4.3-3 7.7-7 8.8-4-1.1-7-4.5-7-8.8V6.5z" />
      <path d="M9 12l2.2 2.2L15.5 10" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4.5M12 17.2v.3" />
    </>
  ),
};

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

function SeverityPill({ score, severity, was }: { score: number; severity: Severity; was?: number }) {
  return (
    <span className="lp-score">
      {was !== undefined && <s className="lp-was" aria-label={`was ${was}`}>{was}</s>}
      <span className={`lp-sev ${SEVERITY_CLASS[severity]}`}>{score} {severity}</span>
    </span>
  );
}

/** A word whose letters rise into place one after another. */
function KineticWord({ text }: { text: string }) {
  let n = 0;
  return (
    <span className="lp-kinetic" aria-hidden="true">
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
  );
}

/* ---------- hero: the six letters ---------- */

function StrideMonument({ paused, still }: { paused: boolean; still: boolean }) {
  const [active, setActive] = useState(0);
  // True while the pointer is over a letter or a letter has keyboard focus: the person is choosing, so the letters hold still.
  const [holding, setHolding] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);

  useEffect(() => {
    if (holding || paused || still || !inView) return;
    const id = window.setInterval(() => setActive((a) => (a + 1) % STRIDE.length), 3400);
    return () => window.clearInterval(id);
  }, [holding, paused, still, inView]);

  const show = (i: number) => {
    setActive(i);
    setHolding(true);
  };
  const item = STRIDE[active]!;
  const moving = !paused && !still;

  return (
    <div ref={ref} className="lp-stride">
      <Ribbon className="lp-stride-tape" moving={moving} points={[[-0.2, 1.02], [0.3, 0.62], [1.3, 0.02]]} />
      <div
        className="lp-letters"
        role="group"
        aria-label="The six STRIDE questions"
        onMouseLeave={() => setHolding(false)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHolding(false);
        }}
      >
        {STRIDE.map((s, i) => (
          <button
            key={s.letter}
            type="button"
            className="lp-letter"
            aria-pressed={i === active}
            aria-label={s.word}
            onMouseEnter={() => show(i)}
            onFocus={() => show(i)}
            style={indexVar(i)}
          >
            <span className="lp-glyph">{s.letter}</span>
          </button>
        ))}
      </div>
      <Ribbon className="lp-stride-tape lp-stride-tape-front" moving={moving} reverse words={["SIX QUESTIONS", "EVERY FLOW"]} points={[[-0.3, 0.12], [0.45, 0.42], [1.3, 0.5]]} />
      <div className="site-card lp-stride-card">
        <div className="site-card-head">
          <span className="lp-stride-word" key={active}>
            <KineticWord text={item.word} />
          </span>
          <span className="site-pill">{active + 1} of 6</span>
        </div>
        <p className="lp-sr" aria-live={holding ? "polite" : "off"}>{item.word}</p>
        <p className="lp-stride-question">{item.question}</p>
        <div className="site-row lp-stride-finding">
          <span className="site-row-label">A finding it raises</span>
          <span>{item.finding}</span>
        </div>
      </div>
    </div>
  );
}

/* ---------- the sample shop diagram ---------- */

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

function ShopDiagram({ shown, tls, moving, label = true }: { shown: number; tls: boolean; moving: boolean; label?: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    if (moving && typeof svg.unpauseAnimations === "function") svg.unpauseAnimations();
    if (!moving && typeof svg.pauseAnimations === "function") svg.pauseAnimations();
  }, [moving]);

  const arrow = label ? "lp-arrow" : "lp-arrow-s";
  const used = { f1: 0, f3: 0, web: 0 };
  const a11y = label
    ? {
        role: "img",
        "aria-label":
          "Data flow diagram of a small shop. A customer on the internet sends a checkout to the web app over HTTPS (flow f1). The web app stores orders in the Orders DB (flow f2), and sends card charges to an outside Payment API over plain HTTP (flow f3). The web app and the database sit inside the internal network trust boundary.",
      }
    : { "aria-hidden": true };
  return (
    <svg ref={svgRef} className="lp-diagram" viewBox="0 0 640 390" {...a11y}>
      <defs>
        <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10z" fill="#464a50" />
        </marker>
        <marker id={`${arrow}-bad`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10z" fill="#9c1220" />
        </marker>
      </defs>
      <text x="30" y="58" className="d-zone">Internet</text>
      <rect x="208" y="36" width="254" height="330" rx="14" className="d-boundary" />
      <text x="222" y="60" className="d-zone d-zone-in">Internal network</text>

      <path d={FLOW_PATHS.f1} className="d-flow" markerEnd={`url(#${arrow})`} />
      <path d={FLOW_PATHS.f2} className="d-flow" markerEnd={`url(#${arrow})`} />
      <path d={FLOW_PATHS.f3} className="d-flow d-flow-bad" markerEnd={`url(#${arrow}-bad)`} />
      <text x="30" y="160" className="d-label">f1 Checkout, HTTPS</text>
      <text x="345" y="244" className="d-label">f2 Orders</text>
      <text x="476" y="244" className="d-label d-label-bad">f3 Card charge, HTTP</text>

      {moving && (
        <g aria-hidden="true">
          <circle r="4.5" className="d-packet"><animateMotion dur="2.4s" repeatCount="indefinite" path={FLOW_PATHS.f1} /></circle>
          <circle r="4.5" className="d-packet"><animateMotion dur="1.8s" begin="0.6s" repeatCount="indefinite" path={FLOW_PATHS.f2} /></circle>
          <circle r="4.5" className="d-packet d-packet-bad"><animateMotion dur="2.8s" begin="0.3s" repeatCount="indefinite" path={FLOW_PATHS.f3} /></circle>
        </g>
      )}

      <rect x="30" y="80" width="130" height="56" rx="6" className="d-external" />
      <text x="95" y="113" className="d-name">Customer</text>
      <circle cx="335" cy="140" r="52" className="d-process" />
      <text x="335" y="145" className="d-name d-name-on-ink">Web app</text>
      <line x1="272" y1="286" x2="398" y2="286" className="d-store" />
      <line x1="272" y1="332" x2="398" y2="332" className="d-store" />
      <text x="335" y="314" className="d-name">Orders DB</text>
      <rect x="490" y="262" width="130" height="56" rx="6" className="d-external" />
      <text x="555" y="295" className="d-name">Payment API</text>

      <g className="d-control" data-on={tls}>
        <rect x="232" y="176" width="48" height="24" rx="12" />
        <text x="256" y="192">TLS</text>
      </g>

      {DEMO_FINDINGS.map((f, i) => {
        const [x, y] = BADGE_AT[f.where][used[f.where]++]!;
        const sev = tls && f.after ? f.after[1] : f.before[1];
        return (
          <g key={f.id} className={`d-badge ${SEVERITY_CLASS[sev]}`} data-shown={i < shown} aria-hidden="true">
            <circle cx={x} cy={y} r="12" />
            <text x={x} y={y + 4.5}>{f.letter}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- the five steps ---------- */

function DrawCard() {
  return (
    <div className="site-card lp-card">
      <div className="site-card-head">
        <span>Sample shop</span>
        <span className="site-pill site-pill-ok">Well formed</span>
      </div>
      <div className="lp-card-figure">
        <ShopDiagram shown={0} tls={false} moving={false} label={false} />
      </div>
      <dl className="site-rows">
        <div className="site-row"><dt>Components</dt><dd>4</dd></div>
        <div className="site-row"><dt>Data flows</dt><dd>3</dd></div>
        <div className="site-row"><dt>Trust boundaries</dt><dd>2</dd></div>
      </dl>
    </div>
  );
}

function ThreatsCard() {
  return (
    <div className="site-card lp-card">
      <div className="site-card-head">
        <span>Threats</span>
        <span className="site-pill">5 found</span>
      </div>
      <ul className="site-rows">
        {DEMO_FINDINGS.map((f) => (
          <li key={f.id} className="site-row lp-threat-row">
            <span className="lp-letter-chip" title={STRIDE.find((s) => s.letter === f.letter)!.word}>{f.letter}</span>
            <span className="lp-threat-title">{f.title}</span>
            <SeverityPill score={f.before[0]} severity={f.before[1]} />
          </li>
        ))}
      </ul>
      <div className="lp-evidence">
        <span className="lp-evidence-label">Evidence for the first finding</span>
        <span>
          Rule <span className="lp-code">STRIDE-ID-001</span>, ruleset 1.1.0: the flow crosses a trust boundary without encryption.
        </span>
      </div>
    </div>
  );
}

/** Counts of the sample shop's findings by likelihood and impact, before controls. */
const MATRIX: Record<string, number> = { "4-4": 1, "3-4": 4 };
const band = (score: number): Severity => (score >= 20 ? "Critical" : score >= 12 ? "High" : score >= 6 ? "Medium" : "Low");

function RiskCard() {
  return (
    <div className="site-card lp-card">
      <div className="site-card-head">
        <span>Risk matrix</span>
        <span className="site-pill">Before controls</span>
      </div>
      <div className="lp-matrix-wrap">
        <span className="lp-axis lp-axis-y" aria-hidden="true">Likelihood</span>
        <div className="lp-matrix" role="img" aria-label="Risk matrix: one threat at likelihood 4 and impact 4, four threats at likelihood 3 and impact 4.">
          {[5, 4, 3, 2, 1].map((l) =>
            [1, 2, 3, 4, 5].map((i) => {
              const n = MATRIX[`${l}-${i}`] ?? 0;
              return (
                <span key={`${l}-${i}`} className={`lp-cell ${SEVERITY_CLASS[band(l * i)]}`} data-filled={n > 0}>
                  {n > 0 ? n : ""}
                </span>
              );
            }),
          )}
        </div>
        <span className="lp-axis lp-axis-x" aria-hidden="true">Impact</span>
      </div>
      <div className="site-note">
        <Icon name="alert" />
        <div>
          <strong>Highest risk, 16 of 25</strong>
          Unencrypted flow f3 crosses a trust boundary.
        </div>
      </div>
    </div>
  );
}

function ReviewCard() {
  return (
    <div className="site-card lp-card">
      <div className="site-card-head">
        <span>Sample shop, version 3</span>
        <span className="site-pill site-pill-ok">Approved</span>
      </div>
      <dl className="site-rows">
        <div className="site-row"><dt>Submitted by</dt><dd>kim.lee, analyst</dd></div>
        <div className="site-row"><dt>Decided by</dt><dd>sara.ali, administrator</dd></div>
        <div className="site-row"><dt>Comment</dt><dd>TLS on the card flow. Approved.</dd></div>
      </dl>
      <div className="site-note">
        <Icon name="lock" />
        <div>
          <strong>Nobody reviews their own work</strong>
          kim.lee submitted this version, so kim.lee cannot approve it.
        </div>
      </div>
    </div>
  );
}

/** The top of the Markdown report the app exports, as it is written for the sample shop. */
const REPORT_PREVIEW = [
  ["h", "# Security report: Sample shop (version 3)"],
  ["", "- Status: approved"],
  ["", "- Content hash: `9f2c41d0…e07b` (sample)"],
  ["", ""],
  ["h", "## Summary"],
  ["", "- Threats: 5 (critical 0, high 5, medium 0, low 0)"],
  ["", "- Structural issues: 0"],
  ["", "- Conflicting controls: 0"],
  ["", ""],
  ["h", "## Reproducibility"],
  ["", "- Rule set version: 1.1.0"],
  ["", "- Thresholds: medium 6, high 12, critical 20"],
] as const;

function ReportCard() {
  return (
    <div className="site-card lp-card">
      <div className="site-card-head">
        <span>sample-shop-v3.md</span>
        <span className="site-pill site-pill-ok">Approved</span>
      </div>
      <pre className="lp-report" aria-label="The start of a PolicyTwin report in Markdown">
        {REPORT_PREVIEW.map(([kind, line], i) => (
          <span key={i} className={kind === "h" ? "lp-report-h" : undefined}>
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
      <div className="lp-card-foot lp-card-foot-split">
        <span>Also as JSON</span>
        <span className="site-pill site-pill-ok">
          <Icon name="shield" size={16} /> Hash matches
        </span>
      </div>
    </div>
  );
}

const STEPS: ReadonlyArray<{ title: [string, string]; text: string; card: ReactNode }> = [
  {
    title: ["Start from", "a drawing."],
    text: "Draw processes, data stores and outside parties, join them with data flows and wrap them in trust boundaries. Or begin from one of six sample models, or import a JSON file. A structure check catches flows to nowhere before anything is analysed.",
    card: <DrawCard />,
  },
  {
    title: ["Every flow,", "six questions."],
    text: "The rule engine walks each component and flow through STRIDE. Every finding comes with its evidence: the rule that fired, its version, and the reason.",
    card: <ThreatsCard />,
  },
  {
    title: ["Risk, before", "and after."],
    text: "Each finding scores likelihood times impact, from 1 to 25. Pick controls from a catalogue of 27, each with its NIST or OWASP reference, and watch the score fall. Controls that contradict each other are flagged.",
    card: <RiskCard />,
  },
  {
    title: ["A second", "pair of eyes."],
    text: "Submit a version for review. Another person approves or rejects it with a comment, nobody can approve their own work, and both sides can be told by email.",
    card: <ReviewCard />,
  },
  {
    title: ["Reports you", "can rerun."],
    text: "Download any version as Markdown or JSON. Each report records the rule set, the score bands and a hash of the model, so the same model always gives the same answer, and its own hash shows if the file was changed.",
    card: <ReportCard />,
  },
];

/**
 * The tape in "How it works" runs from card to card and passes behind each one, so it never crosses
 * the writing: it enters from the top, goes through the middle of every card, and leaves at the bottom.
 */
function throughCards(box: HTMLElement): ReadonlyArray<readonly [number, number]> {
  const b = box.getBoundingClientRect();
  if (!b.width || !b.height) return [];
  const centres = [...box.querySelectorAll<HTMLElement>(".lp-step-card")].map((card) => {
    const r = card.getBoundingClientRect();
    return [(r.left + r.width / 2 - b.left) / b.width, (r.top + r.height / 2 - b.top) / b.height] as const;
  });
  if (!centres.length) return [];
  const first = centres[0]!;
  const last = centres[centres.length - 1]!;
  return [[first[0] - 0.05, -0.02], ...centres, [last[0] < 0.5 ? 1.08 : -0.08, 1.0]];
}

/* ---------- the rest of the toolkit ---------- */

const TOOLKIT: ReadonlyArray<[string, string]> = [
  ["Compare versions", "See what changed between two versions of a model: components, flows, and how the risk moved."],
  ["Threat table", "Filter the findings by severity, category or text, and download them as CSV."],
  ["Catalogue", "Every component with its zone, how sensitive its data is and the controls it already has."],
  ["Score bands", "Administrators decide where Medium, High and Critical begin, and every analysis says which bands it used."],
  ["Sample models", "Six models to learn from: three sound designs and three with known flaws."],
  ["Import and export", "Models travel as JSON files, so they can live next to your code."],
  ["Email notices", "Optional emails when a review is requested or decided, and when an account is opened."],
  ["Accounts", "Open an account at once with the access code you were given. It starts read-only, and an administrator can widen it."],
];

/* ---------- the audit chain ---------- */

const CHAIN_SIZE = 48;
const CHANGED = 27;

function AuditChain({ paused, still }: { paused: boolean; still: boolean }) {
  const [checked, setChecked] = useState(still ? CHANGED + 1 : 0);
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);

  useEffect(() => {
    if (paused || still || !inView) return;
    const id = window.setInterval(() => setChecked((c) => (c > CHANGED + 16 ? 0 : c + 1)), 110);
    return () => window.clearInterval(id);
  }, [paused, still, inView]);

  const found = checked > CHANGED;
  return (
    <div ref={ref} className="lp-chain-box">
      <div className="lp-chain" aria-hidden="true">
        {Array.from({ length: CHAIN_SIZE }, (_, i) => (
          <span key={i} className="lp-event" data-state={i === CHANGED && found ? "changed" : i < Math.min(checked, CHANGED) ? "checked" : "waiting"}>
            <i />
            <i />
            <i />
            <i />
          </span>
        ))}
      </div>
      <p className="lp-chain-status" role="status">
        {found ? `Event ${CHANGED + 1} was changed after it was written. The check stops there and names it.` : `Checking event ${Math.max(1, checked)} of ${CHAIN_SIZE} against the one before it.`}
      </p>
    </div>
  );
}

/* ---------- try it ---------- */

function TryIt({ paused, still }: { paused: boolean; still: boolean }) {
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
    <div ref={ref} className="lp-try">
      <div className="site-card lp-try-figure">
        <div className="site-card-head">
          <span>Sample shop</span>
          <span className="site-pill">{tls ? "TLS on Web app" : "As drawn"}</span>
        </div>
        <ShopDiagram shown={shown} tls={tls} moving={!paused && !still} />
      </div>
      <div className="site-card lp-try-side">
        <div className="site-card-head">
          <span role="status" className="lp-try-status">{status}</span>
        </div>
        <ul className="site-rows">
          {DEMO_FINDINGS.map((f, i) => {
            const changed = tls && f.after;
            const [score, sev] = changed ? f.after! : f.before;
            return (
              <li key={f.id} className="site-row lp-threat-row lp-finding" data-shown={i < shown}>
                <span className="lp-letter-chip" aria-label={STRIDE.find((s) => s.letter === f.letter)!.word}>{f.letter}</span>
                <span className="lp-threat-title">{f.title}</span>
                <SeverityPill score={score} severity={sev} was={changed ? f.before[0] : undefined} />
              </li>
            );
          })}
        </ul>
        <div className="lp-try-actions">
          <button type="button" className="site-btn" aria-pressed={tls} onClick={() => setManualTls(!tls)}>
            {tls ? "Remove TLS from Web app" : "Add TLS to Web app"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- page ---------- */

export function Landing() {
  const { signupEnabled, status } = useAuth();
  const reduced = useReducedMotion() ?? false;
  const [paused, setPaused] = useState(false);
  const { tone, active } = useSectionUnderBar();
  const { hash } = useLocation();
  const moving = !paused && !reduced;

  useEffect(() => {
    document.title = "PolicyTwin: threat modeling for the systems you build";
  }, []);

  // Arriving from another page with #how, #try or #security: go straight to that section.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  const signedIn = status === "signedIn";
  const primary = signedIn ? (
    <Link to="/" className="site-btn">Open PolicyTwin</Link>
  ) : signupEnabled ? (
    <Link to="/register" className="site-btn">Get access</Link>
  ) : null;
  const secondary = signedIn ? null : <Link to="/login" className="site-link">Sign in</Link>;

  const motionToggle = reduced ? null : (
    <button type="button" className="lp-motion" aria-pressed={paused} aria-label={paused ? "Play motion" : "Pause motion"} title={paused ? "Play motion" : "Pause motion"} onClick={() => setPaused((p) => !p)}>
      <span className="lp-motion-icon" data-paused={paused} aria-hidden="true" />
    </button>
  );

  return (
    <div className="site lp" data-motion={paused ? "paused" : "running"}>
      <a className="skip-link" href="#lp-main">Skip to content</a>
      <SiteHeader tone={tone} active={active} tools={motionToggle} />

      <main id="lp-main">
        <section className="lp-hero" data-tone="light" aria-labelledby="lp-title">
          <div className="lp-hero-copy">
            <h1 id="lp-title" className="site-h1 lp-hero-title">Find the weak flow before it ships.</h1>
            <p className="site-lede">
              PolicyTwin asks the six STRIDE questions of every part of your architecture, scores what it finds, and keeps a signed-off record of what you decided.
            </p>
            <div className="lp-ctas">
              {primary}
              {secondary}
            </div>
          </div>
          <StrideMonument paused={paused} still={reduced} />
        </section>

        <section id="how" className="lp-how" data-tone="light" data-section="how" aria-label="How it works">
          <Ribbon
            className="lp-how-tape"
            moving={moving}
            words={["TRUST BOUNDARY", "DO NOT CROSS UNVERIFIED"]}
            pointsFrom={throughCards}
          />
          {STEPS.map((s, i) => (
            <article key={s.title.join(" ")} className="lp-step" data-flip={i % 2 === 1}>
              <div className="lp-step-copy">
                <h2 className="site-h2">
                  {s.title[0]}
                  <br />
                  {s.title[1]}
                </h2>
                <p className="site-lede">{s.text}</p>
              </div>
              <div className="lp-step-card">{s.card}</div>
            </article>
          ))}
        </section>

        <section className="lp-kit" data-tone="light" data-section="how" aria-labelledby="lp-kit-title">
          <div className="lp-wrap">
            <div className="lp-kit-head">
              <h2 id="lp-kit-title" className="site-h2">Around the model.</h2>
              <p className="site-lede">The smaller tools that turn a threat model into something a team can keep up to date.</p>
            </div>
            <dl className="lp-kit-list">
              {TOOLKIT.map(([name, text]) => (
                <div key={name} className="lp-kit-item">
                  <dt>{name}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="security" className="lp-dark" data-tone="dark" data-section="security" aria-labelledby="lp-sec-title">
          <div className="lp-wrap">
            <h2 id="lp-sec-title" className="site-h2">Nothing changes unseen.</h2>
            <p className="site-lede lp-dark-lede">
              Every event in the audit log is chained to the one before it. Change or delete one, and the tamper check names the first event that no longer fits.
            </p>
            <AuditChain paused={paused} still={reduced} />
            <h3 className="site-h3 lp-def-title">PolicyTwin answers the six questions about itself.</h3>
            <ul className="lp-defences">
              {DEFENCES.map(([letter, word, text]) => (
                <li key={letter} className="lp-defence">
                  <span className="lp-defence-letter" aria-hidden="true">{letter}</span>
                  <div>
                    <h4 className="lp-defence-word">{word}</h4>
                    <p className="lp-defence-text">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="try" className="lp-crimson" data-tone="crimson" data-section="try" aria-labelledby="lp-try-title">
          <div className="lp-wrap">
            <h2 id="lp-try-title" className="site-h2">Run the rules yourself.</h2>
            <p className="site-lede lp-crimson-lede">
              A sample shop with four components and three flows. Watch the engine find the weak spots, then add TLS to the web app and see the risk that is left.
            </p>
            <TryIt paused={paused} still={reduced} />
            <p className="lp-crimson-note">Real output of the PolicyTwin rule engine for this model. Scores are the risk left after the controls in place.</p>
          </div>
        </section>

        <section className="lp-end" data-tone="light" aria-labelledby="lp-end-title">
          <div className="lp-wrap">
            <h2 id="lp-end-title" className="site-h2">Draw your system. See what breaks.</h2>
            <p className="site-lede">Start from a blank model or one of the six samples, and keep a reviewed record of every decision.</p>
            <div className="lp-ctas">
              {primary}
              {secondary}
            </div>
            {!signupEnabled && !signedIn && <p className="lp-small">Accounts are given out by an administrator.</p>}
          </div>
        </section>
      </main>

      <footer className="lp-foot" data-tone="dark">
        <div className="lp-wordmark" aria-hidden="true">
          <span className="lp-wordmark-text">PolicyTwin</span>
          <Ribbon className="lp-foot-tape" moving={moving} points={[[-0.1, 0.8], [0.5, 0.66], [1.1, 0.46]]} />
          <Ribbon className="lp-foot-tape" moving={moving} reverse words={["SIX QUESTIONS", "EVERY FLOW"]} points={[[-0.1, 0.56], [0.5, 0.72], [1.1, 0.84]]} />
        </div>
        <div className="lp-foot-row">
          <nav className="lp-foot-links" aria-label="Footer">
            <a href="#how">How it works</a>
            <a href="#security">Security</a>
            <a href="#try">Try it</a>
            {signedIn ? <Link to="/">Open PolicyTwin</Link> : <Link to="/login">Sign in</Link>}
          </nav>
          <p className="lp-foot-note">
            PolicyTwin, a threat modeling tool built for the Information Security course, 2026.{" "}
            <a href="https://github.com/Slothdemon22/info-sec-project" target="_blank" rel="noopener noreferrer">
              Source code on GitHub
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
