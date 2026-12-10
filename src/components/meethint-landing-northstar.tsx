import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, FileText, Loader2, Sparkles } from "lucide-react";
import { MeetHintMark } from "@/components/meethint-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { MEETHINT_CONTRACT, MEETHINT_DOMAIN, MEETHINT_NAME } from "@/lib/brand";
import { useClientMounted } from "@/lib/use-client-mounted";
import { joinWaitlist } from "@/lib/waitlist";
import "@/styles/landing-northstar.css";

const SAMPLES = [
  {
    question: "Does the platform support SAML-based SSO?",
    answer: "Yes. The platform supports SAML 2.0 authentication with enterprise identity providers.",
    cite: "docs/authentication/sso.md",
  },
  {
    question: "How does retry backoff work?",
    answer: "The retry logic uses exponential backoff with jitter. The initial delay is 100ms, capped at 5s, for up to 6 attempts.",
    cite: "utils/retry.go:42",
  },
] as const;

const PRIVACY = [
  {
    title: "Indexed in the browser",
    body: "Folders, documents, and meeting audio are not uploaded for indexing. Contexts and chunks stay in your browser.",
  },
  {
    title: "Only the passages needed",
    body: "When an answer needs a model, MeetHint sends the retrieved excerpts for that answer, not the whole library.",
  },
  {
    title: "Silence is the fallback",
    body: "If your material cannot support an answer, MeetHint does not invent one.",
  },
] as const;

const CITE = "docs/authentication/sso.md";
const WEATHER = "What's the weather in Tokyo?";

type FormState = "idle" | "sending" | "done" | "error";
type Phase = "hear" | "retrieve" | "answer";

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function BetaForm() {
  const mounted = useClientMounted();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<FormState>("idle");
  const valid = useMemo(() => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()), [email]);

  useEffect(() => {
    if (window.localStorage.getItem("meethint.waitlist")) setState("done");
  }, []);

  useEffect(() => {
    if (!mounted || state === "done") return;
    const focusEmail = () => {
      if (window.location.hash !== "#beta") return;
      document.getElementById("hero-email")?.focus();
    };
    focusEmail();
    window.addEventListener("hashchange", focusEmail);
    return () => window.removeEventListener("hashchange", focusEmail);
  }, [mounted, state]);

  if (!mounted) return null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || state === "sending") return;
    setState("sending");
    try {
      const result = await joinWaitlist({ data: { email: email.trim(), source: "hero-email" } });
      if (!result.ok) throw new Error(result.reason);
      window.localStorage.setItem("meethint.waitlist", email.trim());
      setState("done");
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <p className="ns-close-note" data-testid="waitlist-done" role="status">
        You're on the list. We'll write when the beta opens.
      </p>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="ns-form ns-close-form">
        <label className="sr-only" htmlFor="hero-email">
          Email address
        </label>
        <input
          id="hero-email"
          type="email"
          inputMode="email"
          autoComplete="off"
          data-testid="hero-email-input"
          placeholder="Work email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            if (state === "error") setState("idle");
          }}
        />
        <button type="submit" className="ns-btn ns-btn-primary ns-close-btn" data-testid="hero-email-submit" disabled={!valid || state === "sending"}>
          {state === "sending" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          Join the private beta
          {state === "sending" ? null : <ArrowRight aria-hidden />}
        </button>
      </div>
      {state === "error" ? (
        <p className="ns-close-note ns-error" role="alert">
          That didn't go through. Try again in a moment.
        </p>
      ) : (
        <p className="ns-close-note">Early access. No spam.</p>
      )}
    </form>
  );
}

function MeetingDemo() {
  const [phase, setPhase] = useState<Phase>(() =>
    typeof window !== "undefined" && prefersReducedMotion() ? "answer" : "hear",
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      setPhase("answer");
      return;
    }
    const retrieve = window.setTimeout(() => setPhase("retrieve"), 2600);
    const answer = window.setTimeout(() => setPhase("answer"), 5600);
    return () => {
      window.clearTimeout(retrieve);
      window.clearTimeout(answer);
    };
  }, []);

  return (
    <article id="live-demo" className="ns-stage" aria-label="Live meeting example">
      <header className="ns-stage-bar">
        <span className="ns-stage-title">Technical discovery call</span>
        <span className="ns-live-dot">Live meeting</span>
      </header>
      <div className="ns-stage-grid">
        <figure className={phase === "hear" ? undefined : "is-heard"}>
          <img src="/landing/customer-call.jpg" alt="A customer on a video call, seated in front of monitors" />
          <figcaption>
            <strong>Customer</strong>
            <span>&ldquo;Does your platform support SAML-based SSO?&rdquo;</span>
          </figcaption>
        </figure>
        <figure className="ns-stage-you">
          <img src="/landing/engineer-call.jpg" alt="A solutions engineer on the same call, with a laptop open" />
          <figcaption>
            <strong>Solutions Engineer · You</strong>
            <span className="ns-listening">
              <span className="ns-waves" aria-hidden>
                <i />
                <i />
                <i />
                <i />
              </span>
              Listening
            </span>
          </figcaption>
          <p className={`ns-phase ${phase === "answer" ? "is-done" : "is-on"}`} aria-hidden>
            {phase === "retrieve" ? `Retrieving ${CITE}` : "Question detected"}
          </p>
          <div className={`ns-float ${phase === "answer" ? "is-in" : ""}`}>
            <div className="ns-stage-answer">
              <div className="ns-stage-answer-bar">
                <span className="ns-answer-brand">
                  <Sparkles aria-hidden />
                  {MEETHINT_NAME}
                </span>
                <span className="ns-verified">Source verified</span>
              </div>
              <p>Yes. The platform supports SAML 2.0 authentication with enterprise identity providers.</p>
              <div className="ns-stage-cite">
                <FileText aria-hidden />
                <code>{CITE}</code>
              </div>
            </div>
          </div>
        </figure>
      </div>
      <p className="ns-stage-foot">Illustrative answer from connected knowledge</p>
    </article>
  );
}

function SampleAsk() {
  const [query, setQuery] = useState<string>(SAMPLES[0].question);
  const [asked, setAsked] = useState<string>(SAMPLES[0].question);
  const [looking, setLooking] = useState(false);
  const match = SAMPLES.find((sample) => sample.question.toLowerCase() === asked.trim().toLowerCase());

  useEffect(() => {
    if (!looking) return;
    const id = window.setTimeout(() => setLooking(false), 700);
    return () => window.clearTimeout(id);
  }, [looking, asked]);

  function ask(next: string) {
    setQuery(next);
    setAsked(next);
    setLooking(!prefersReducedMotion());
  }

  return (
    <div className="ns-ask">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          ask(query);
        }}
      >
        <label className="sr-only" htmlFor="sample-question">
          Ask a sample question
        </label>
        <input
          id="sample-question"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Ask a sample question"
        />
        <button type="submit" className="ns-btn ns-btn-primary">
          Ask
        </button>
      </form>
      <div className="ns-ask-chips">
        {SAMPLES.map((sample) => (
          <button key={sample.question} type="button" className={asked === sample.question ? "is-on" : undefined} onClick={() => ask(sample.question)}>
            {sample.question}
          </button>
        ))}
        <button type="button" className={asked === WEATHER ? "is-on" : undefined} onClick={() => ask(WEATHER)}>
          {WEATHER}
        </button>
      </div>
      <div aria-live="polite">
        {looking ? (
          <article className="ns-stage-answer ns-ask-looking">
            <p>Looking for a cited passage…</p>
          </article>
        ) : match ? (
          <article className="ns-stage-answer">
            <div className="ns-stage-answer-bar">
              <span className="ns-answer-brand">
                <Sparkles aria-hidden />
                {MEETHINT_NAME}
              </span>
              <span className="ns-verified">Found a cited answer</span>
            </div>
            <p>{match.answer}</p>
            <div className="ns-stage-cite">
              <FileText aria-hidden />
              <code>{match.cite}</code>
            </div>
            <p className="ns-stage-foot">Sample from a demo pack. Your own files are separate.</p>
          </article>
        ) : (
          <article className="ns-stage-answer ns-ask-silent">
            <p>No cited answer in the sample. MeetHint stays silent.</p>
          </article>
        )}
      </div>
    </div>
  );
}

export function MeetHintLandingNorthstar() {
  return (
    <div className="ns" data-testid="landing">
      <header className="ns-nav">
        <div className="ns-wrap ns-nav-inner">
          <a href="/" className="ns-brand" aria-label="MeetHint home">
            <MeetHintMark className="ns-logo" decorative />
            <span>{MEETHINT_NAME}</span>
          </a>
          <div className="ns-nav-right">
            <nav className="ns-links" aria-label="Primary">
              <a href="#demo">Playground</a>
              <a href="#evidence">Evidence</a>
              <a href="#privacy">Privacy</a>
            </nav>
            <div className="ns-nav-actions">
              <ThemeToggle />
              <a
                href="#beta"
                className="ns-btn ns-btn-primary"
                onClick={() => {
                  window.setTimeout(() => document.getElementById("hero-email")?.focus(), 0);
                }}
              >
                Join the private beta
              </a>
            </div>
          </div>
        </div>
      </header>

      <main>
        <section className="ns-wrap ns-hero ns-hero-stack">
          <div className="ns-hero-copy">
            <h1>
              Know the answer while
              <br />
              they&apos;re <em>still</em> asking.
            </h1>
            <p className="ns-lede">
              {MEETHINT_NAME} listens during technical meetings, searches your repos and docs, and shows a cited answer. If your files do not support it, {MEETHINT_NAME} stays silent.
            </p>
          </div>
          <MeetingDemo />
        </section>

        <section id="demo" className="ns-wrap ns-section">
          <h2>See a cited answer.</h2>
          <p className="ns-section-lede">Two questions in this demo pack have a source. Every other question stays silent.</p>
          <SampleAsk />
        </section>

        <section id="evidence" className="ns-wrap ns-section">
          <h2>No evidence. No answer.</h2>
          <p className="ns-section-lede">{MEETHINT_CONTRACT} {MEETHINT_NAME} answers only when a passage in your files supports it.</p>
          <div className="ns-proof">
            <article>
              <p className="ns-proof-q">Does the platform support SAML-based SSO?</p>
              <div className="ns-proof-src">
                <code>{CITE}</code>
                <p>The platform supports SAML 2.0 authentication with enterprise identity providers.</p>
              </div>
              <p className="ns-proof-out">
                <Check aria-hidden />
                Yes. The platform supports SAML 2.0 authentication with enterprise identity providers.
              </p>
            </article>
            <article className="ns-proof-silent">
              <p className="ns-proof-q">{WEATHER}</p>
              <div className="ns-proof-src">
                <code>Indexed files</code>
                <p>No passage supports this question.</p>
              </div>
              <p className="ns-proof-out">No evidence. No answer.</p>
            </article>
          </div>
        </section>

        <section id="privacy" className="ns-privacy">
          <div className="ns-wrap">
            <h2>Privacy and security</h2>
            <p className="ns-section-lede">What leaves the machine, and what does not.</p>
            <ol className="ns-privacy-flow">
              {PRIVACY.map((item, index) => (
                <li key={item.title}>
                  <span>0{index + 1}</span>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </li>
              ))}
            </ol>
            <p className="ns-privacy-links">
              <a href="/privacy">Read the privacy policy</a>
              <a href="/security">Read the security notes</a>
            </p>
          </div>
        </section>

        <section id="beta" className="ns-wrap ns-section ns-section-last">
          <div className="ns-close">
            <Sparkles className="ns-close-mark" aria-hidden />
            <h2>Walk into every meeting prepared.</h2>
            <p>Bring your knowledge. Ask the hard questions. Let the evidence do the talking.</p>
            <BetaForm />
          </div>
        </section>
      </main>

      <footer className="ns-foot">
        <div className="ns-wrap ns-foot-inner">
          <div>
            <p className="ns-foot-name">
              <MeetHintMark className="ns-foot-mark" decorative />
              {MEETHINT_NAME}
            </p>
            <p>{MEETHINT_DOMAIN}</p>
          </div>
          <nav className="ns-foot-nav" data-testid="landing-footer-trust-nav" aria-label="Footer">
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="/security">Security</a>
            <a href="/contact">Contact</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
