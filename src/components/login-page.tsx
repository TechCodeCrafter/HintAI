"use client";

import { Link, Navigate } from "@tanstack/react-router";
import { Eye, EyeOff, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { MeetHintMark } from "@/components/meethint-mark";
import { AuthLoading } from "@/components/require-auth";
import { LOGIN_PAUSED } from "@/lib/auth/login-paused";
import { authClient, authEnabled, signIn, signInWithGoogle } from "@/lib/auth/client";
import { GROK_PROVIDERS } from "@/lib/auth/providers";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useClientMounted } from "@/lib/use-client-mounted";

const E2E_EMAIL_AUTH = import.meta.env?.VITE_E2E === "true";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Mode = "sign-in" | "sign-up" | "reset";

function customerAuthError(raw: string, intent: Mode | "new-password"): string {
  const text = raw.toLowerCase();
  if (/client_id|client_secret|vercel|sandbox|database_url|better_auth|process\.env|\.env|grok_preview/.test(text)) {
    return "Sign-in didn't go through. Try again in a moment.";
  }
  if (text.includes("too many") || text.includes("rate limit") || text.includes("429")) {
    return "Too many attempts. Wait a moment and try again.";
  }
  if (intent === "reset" || intent === "new-password") {
    if (text.includes("isn't enabled") || text.includes("disabled") || text.includes("reset_password")) {
      return "Password reset isn't available yet.";
    }
    if (text.includes("token") || text.includes("expired")) return "That reset link is no longer valid.";
    return "We couldn't update the password. Try again in a moment.";
  }
  if (text.includes("already")) return "An account with that email already exists. Sign in instead.";
  if (text.includes("short") || text.includes("too long")) return "Use a password between 8 and 128 characters.";
  if (text.includes("invalid") || text.includes("credential") || text.includes("unauthorized")) {
    return intent === "sign-up"
      ? "We couldn't create that account. Check the email and password."
      : "That email or password doesn't match.";
  }
  return intent === "sign-up" ? "We couldn't create that account. Try again." : "Sign-in didn't go through. Try again.";
}

function MeetingPanel() {
  return (
    <article className="login2-stage" aria-label="Illustrative meeting">
      <div className="login2-stage-grid">
        <figure>
          <img src="/landing/customer-call.jpg" alt="A customer on a video call" />
          <figcaption>
            <strong>Customer</strong>
            <span>&ldquo;Do you support Canadian data residency?&rdquo;</span>
          </figcaption>
        </figure>
        <figure className="login2-stage-you">
          <img src="/landing/engineer-call.jpg" alt="A solutions engineer on the same call" />
          <figcaption>
            <strong>Solutions Engineer</strong>
          </figcaption>
          <div className="login2-float">
            <div className="login2-card">
              <span className="login2-card-brand">
                <Sparkles aria-hidden />
                MeetHint
              </span>
              <p>Yes, when regional deployment is enabled.</p>
              <p className="login2-cite">Security Architecture.pdf · Page 14</p>
            </div>
          </div>
        </figure>
      </div>
      <p className="login2-stage-foot">Illustrative conversation</p>
    </article>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 18 18" className="login-google-icon" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.96 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.47.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

export function LoginPage() {
  const mounted = useClientMounted();
  const { user, isPending } = useCurrentUserState();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Mode>("sign-in");
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [googleDirect, setGoogleDirect] = useState(false);
  const [oauthReady, setOauthReady] = useState(false);
  const [emailAuth, setEmailAuth] = useState(E2E_EMAIL_AUTH);
  const [gate, setGate] = useState<"checking" | "open" | "closed">(LOGIN_PAUSED ? "checking" : "open");

  useEffect(() => {
    if (!LOGIN_PAUSED) return;
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const key = params.get("key");
    const denied = params.get("denied") === "1";
    void fetch("/api/auth/admin-gate", {
      method: key ? "POST" : "GET",
      credentials: "include",
      headers: key ? { "content-type": "application/json" } : undefined,
      body: key ? JSON.stringify({ key }) : undefined,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { open?: boolean } | null) => {
        if (cancelled) return;
        if (data?.open === true) {
          setGate("open");
          if (denied) setError("That Google account can't sign in.");
          if (key) {
            params.delete("key");
            const next = params.toString();
            window.history.replaceState(null, "", next ? `/login?${next}` : "/login");
          }
          return;
        }
        setGate("closed");
      })
      .catch(() => {
        if (!cancelled) setGate("closed");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const prev = root.dataset.theme;
    root.dataset.theme = "light";
    root.style.colorScheme = "light";
    const token = new URLSearchParams(window.location.search).get("token");
    if (token) setResetToken(token);
    return () => {
      root.dataset.theme = prev ?? "";
      root.style.colorScheme = prev ?? "";
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/status")
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            oauthReady?: boolean;
            googleDirect?: boolean;
            emailPasswordEnabled?: boolean;
          } | null,
        ) => {
          if (cancelled || !data) return;
          setGoogleDirect(Boolean(data.googleDirect));
          setOauthReady(data.oauthReady === true);
          setEmailAuth(E2E_EMAIL_AUTH || Boolean(data.emailPasswordEnabled));
          if (data.oauthReady || data.emailPasswordEnabled || E2E_EMAIL_AUTH) return;
          setError("Google sign-in isn’t available right now.");
        },
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (LOGIN_PAUSED && gate !== "open") {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#fafafa] p-6">
        <p className="text-sm text-muted">
          Sign-in is paused. <a href="/">Back home</a>
        </p>
      </main>
    );
  }

  if (!authEnabled) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#fafafa] p-6">
        <p className="text-sm text-muted">Sign-in is disabled in this environment.</p>
      </main>
    );
  }

  if (!mounted || isPending) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#fafafa] p-6">
        <AuthLoading />
      </main>
    );
  }

  if (user) {
    return <Navigate to="/home" />;
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
    setShowPassword(false);
  }

  async function submitEmail(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError("Enter a work email.");
      return;
    }
    if (mode !== "reset" && (password.length < 8 || password.length > 128)) {
      setError("Use a password between 8 and 128 characters.");
      return;
    }
    if (mode === "sign-up" && name.trim().length < 1) {
      setError("Enter your name.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "reset") {
        const res = await fetch("/api/auth/request-password-reset", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: email.trim(), redirectTo: `${window.location.origin}/login` }),
        });
        if (res.status === 429) {
          setError("Too many attempts. Wait a moment and try again.");
          return;
        }
        const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
        if (!res.ok) throw new Error(body?.message || body?.code || "reset failed");
        setNotice("If an account exists for that email, check it for a reset link.");
        return;
      }
      if (mode === "sign-up") {
        const { error: signUpError } = await authClient.signUp.email({
          email: email.trim(),
          password,
          name: name.trim(),
        });
        if (signUpError) throw new Error(signUpError.message ?? "Sign-up failed");
      }
      const { error: signInError } = await authClient.signIn.email({ email: email.trim(), password });
      if (signInError) throw new Error(signInError.message ?? "Sign-in failed");
      window.location.href = "/home";
    } catch (err) {
      setError(customerAuthError(err instanceof Error ? err.message : String(err), mode));
    } finally {
      setBusy(false);
    }
  }

  async function submitNewPassword(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!resetToken) return;
    if (password.length < 8 || password.length > 128) {
      setError("Use a password between 8 and 128 characters.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ newPassword: password, token: resetToken }),
      });
      if (res.status === 429) {
        setError("Too many attempts. Wait a moment and try again.");
        return;
      }
      const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
      if (!res.ok) throw new Error(body?.message || body?.code || "reset failed");
      setResetToken(null);
      setPassword("");
      setMode("sign-in");
      setNotice("Password updated. Sign in with the new one.");
      window.history.replaceState(null, "", "/login");
    } catch (err) {
      setError(customerAuthError(err instanceof Error ? err.message : String(err), "new-password"));
    } finally {
      setBusy(false);
    }
  }

  const showGoogle = oauthReady && googleDirect;
  const showBroker = oauthReady && !googleDirect;
  const showOauth = showGoogle || showBroker;

  const oauthButtons = showGoogle ? (
    <button
      type="button"
      className="login-oauth"
      data-testid="login-oauth-google"
      disabled={busy}
      onClick={() => {
        setError(null);
        setBusy(true);
        void signInWithGoogle({ callbackURL: "/home" }).catch((err) => {
          setError(customerAuthError(err instanceof Error ? err.message : String(err), "sign-in"));
          setBusy(false);
        });
      }}
    >
      <GoogleIcon />
      <span>{busy ? "Redirecting…" : "Continue with Google"}</span>
    </button>
  ) : showBroker ? (
    GROK_PROVIDERS.map((provider) => (
      <button
        key={provider.providerId}
        type="button"
        className="login-oauth"
        data-testid={`login-oauth-${provider.providerId}`}
        disabled={busy}
        onClick={() => {
          setError(null);
          setBusy(true);
          void signIn(provider.providerId, { callbackURL: "/home" }).catch((err) => {
            setError(customerAuthError(err instanceof Error ? err.message : String(err), "sign-in"));
            setBusy(false);
          });
        }}
      >
        <span>{busy ? "Redirecting…" : `Continue with ${provider.label}`}</span>
      </button>
    ))
  ) : null;

  const heading = resetToken
    ? "Choose a new password"
    : mode === "sign-up"
      ? "Create your account"
      : mode === "reset"
        ? "Reset your password"
        : "Welcome back.";
  const subheading = resetToken
    ? "This replaces the password on the account."
    : mode === "sign-up"
      ? "Use the email you'll sign in with."
      : mode === "reset"
        ? "Enter the email on the account."
        : "Sign in to your MeetHint workspace.";

  return (
    <main className="login2" data-testid="login-page">
      <div className="login2-frame">
        <section className="login2-brand">
          <div className="login2-wordmark">
            <MeetHintMark className="login2-mark" decorative />
            <span className="login2-name">MeetHint</span>
          </div>
          <div className="login2-hero">
            <h1 className="login2-headline">Confidence in every conversation.</h1>
            <p className="login2-sub">The right answer, backed by your knowledge.</p>
          </div>
          <MeetingPanel />
        </section>

        <section className="login2-auth">
          <div className="login2-auth-inner">
            <div className="login2-mobile-brand">
              <div className="login2-wordmark">
                <MeetHintMark className="login2-mark" decorative />
                <span className="login2-name">MeetHint</span>
              </div>
            </div>

            <div className="login2-auth-head">
              <h2 className="login2-auth-title">{heading}</h2>
              <p className="login2-auth-sub">{subheading}</p>
            </div>

            {showOauth && mode === "sign-in" && !resetToken ? <div className="login2-auth-actions">{oauthButtons}</div> : null}

            {emailAuth && !resetToken ? (
              <form className="login2-email" onSubmit={submitEmail} data-testid="login-email-form" noValidate>
                {showOauth && mode === "sign-in" ? <p className="login2-or">or</p> : null}
                {mode === "sign-up" ? (
                  <label className="login2-field">
                    <span>Name</span>
                    <input
                      id="login-name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      data-testid="login-name"
                    />
                  </label>
                ) : null}
                <label className="login2-field">
                  <span>Work email</span>
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      placeholder="you@company.com"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      data-testid="login-email"
                    />
                  </label>
                {mode !== "reset" ? (
                  <div className="login2-field">
                    <span className="login2-label-row">
                      <label htmlFor="login-password">Password</label>
                      {mode === "sign-in" ? (
                        <button type="button" className="login2-forgot" aria-label="Forgot password?" onClick={() => switchMode("reset")}>
                          Forgot?
                        </button>
                      ) : null}
                    </span>
                    <span className="login2-password">
                      <input
                        id="login-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        data-testid="login-password"
                      />
                      <button
                        type="button"
                        className="login2-eye"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword((value) => !value)}
                      >
                        {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                      </button>
                    </span>
                  </div>
                ) : null}
                <button type="submit" className="login2-email-submit" disabled={busy} data-testid="login-email-submit" aria-busy={busy}>
                  {busy
                    ? "Working…"
                    : mode === "sign-up"
                      ? "Create account"
                      : mode === "reset"
                        ? "Send reset link"
                        : "Sign in"}
                </button>
                <button
                  type="button"
                  className="login2-email-toggle"
                  onClick={() => switchMode(mode === "sign-in" ? "sign-up" : "sign-in")}
                >
                  {mode === "sign-in" ? (
                    <>
                      New to MeetHint? <span>Create an account</span>
                    </>
                  ) : (
                    "Already have an account? Sign in"
                  )}
                </button>
              </form>
            ) : null}

            {resetToken ? (
              <form className="login2-email" onSubmit={submitNewPassword} noValidate>
                <label className="login2-field">
                  <span className="login2-label-row">New password</span>
                  <span className="login2-password">
                    <input
                      id="login-new-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                    <button
                      type="button"
                      className="login2-eye"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((value) => !value)}
                    >
                      {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                    </button>
                  </span>
                </label>
                <button type="submit" className="login2-email-submit" disabled={busy} aria-busy={busy}>
                  {busy ? "Working…" : "Update password"}
                </button>
              </form>
            ) : null}

            {notice ? (
              <p className="login2-notice" role="status">
                {notice}
              </p>
            ) : null}
            {error ? (
              <p className="login2-error" role="alert" data-testid="login-error">
                {error}
              </p>
            ) : null}

            <p className="login2-legal">
              <Link to="/terms" className="login2-legal-link">
                Terms of Service
              </Link>
              <span aria-hidden>·</span>
              <Link to="/privacy" className="login2-legal-link">
                Privacy Policy
              </Link>
            </p>

            <div className="login2-mobile-demo">
              <MeetingPanel />
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
