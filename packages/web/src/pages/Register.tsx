import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { Alert, Anchor, Button, List, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { PASSWORD_ISSUE_TEXT, checkPassword } from "@policytwin/shared";
import { ApiRequestError, formatDuration, friendlyMessage } from "../api";
import { useAuth } from "../auth";
import { AuthLayout } from "../site/AuthLayout";
import { BotCheck } from "../components/BotCheck";
import { FullPageLoader } from "../components/guards";
import { checkEmail } from "../lib/email";
import { documentTitle } from "../lib/pageTitle";
import { botCheckMessage } from "../lib/turnstile";
import { USERNAME_PATTERN } from "../lib/admin";

/** What a refused sign-up request says, in words a person can act on. */
export function registerErrorMessage(err: unknown): string {
  if (err instanceof ApiRequestError) {
    const bot = err.code === "FORBIDDEN" ? botCheckMessage(err.details) : null;
    if (bot) return bot;
    if (err.code === "FORBIDDEN" && err.details.includes("invalid_code")) return "That access code is not right. Check it and try again.";
    if (err.code === "FORBIDDEN" && err.details.includes("code_required")) return "Enter the access code you were given.";
    if (err.code === "CONFLICT" && err.details.some((d) => d.startsWith("username"))) return "That username is already taken. Choose another.";
    if (err.code === "CONFLICT" && err.details.some((d) => d.startsWith("email"))) return "That email address is already used by another account.";
    if (err.code === "VALIDATION_FAILED" && err.details.some((d) => d.startsWith("email"))) return "Enter a valid email address, like name@example.com.";
    if (err.code === "RATE_LIMITED" && err.details.includes("code_locked")) {
      const wait = err.retryAfter ? ` Try again in ${formatDuration(err.retryAfter)}.` : " Try again later.";
      return `Too many wrong access codes were tried on this site, so codes are paused for a while.${wait}`;
    }
    if (err.code === "RATE_LIMITED") return err.retryAfter ? `Too many requests from this connection. Try again in ${formatDuration(err.retryAfter)}.` : "Too many requests from this connection. Please try again later.";
    if (err.code === "NOT_FOUND") return "Sign-up is closed.";
  }
  return friendlyMessage(err);
}

/** Ask for an account. It starts closed and read-only, and an administrator opens it. */
export function Register() {
  const { status, signupEnabled, signupMode, botCheck, register } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [resets, setResets] = useState(0);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    document.title = documentTitle("/register");
  }, []);

  if (status === "loading" || !botCheck.ready) return <FullPageLoader />;
  if (status === "signedIn") return <Navigate to="/" replace />;

  const nameProblem = USERNAME_PATTERN.test(username) ? null : "Use 3 to 40 letters, digits, dots, dashes or underscores.";
  const issues = checkPassword(password, { username });
  const passwordProblem = issues.length > 0 ? issues.map((i) => PASSWORD_ISSUE_TEXT[i]).join(" ") : null;
  const matchProblem = again !== password ? "The two passwords are not the same." : null;
  // Required: the welcome, the approval and the review notices are sent to this address.
  const emailProblem = email.trim() === "" ? "Enter your email address." : checkEmail(email);
  const needsCode = signupMode === "code";
  const codeProblem = needsCode && code.trim() === "" ? "Enter the access code you were given." : null;
  const ready = !codeProblem && !nameProblem && !passwordProblem && !matchProblem && !emailProblem && (botCheck.siteKey === null || token !== null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const result = await register({
        username, password,
        email: email.trim(),
        ...(code.trim() ? { code: code.trim() } : {}),
        ...(token ? { turnstileToken: token } : {}),
      });
      if (result === "pending") setDone(true); // with a right code the person is signed in and this page sends them on
    } catch (err) {
      setError(registerErrorMessage(err));
      if (botCheck.siteKey) {
        setToken(null); // a token works once
        setResets((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Get access."
      lede={signupMode === "code" || signupMode === "both" ? "Have an access code? Your account opens the moment you create it." : "Ask for an account. An administrator opens it, and you start with read-only access."}
    >
      <Paper p="xl" w="100%">
        {!signupEnabled ? (
          <Stack>
            <Title order={1} fz={28}>Sign-up is closed</Title>
            <Text size="sm" c="dimmed">New accounts are created by an administrator. Ask one to add you.</Text>
            <Anchor component={Link} to="/login" size="sm">Back to sign in</Anchor>
          </Stack>
        ) : done ? (
          <Stack>
            <Title order={1} fz={28}>Request sent</Title>
            <Alert color="teal" role="status" title="Waiting for approval">
              An administrator will look at your request. You can sign in once it is approved.
 You will get an email when that happens.
            </Alert>
            <Anchor component={Link} to="/login" size="sm">Back to sign in</Anchor>
          </Stack>
        ) : (
          <form onSubmit={submit} noValidate autoComplete="off">
            <Stack>
              <div>
                <Title order={1} fz={28}>{signupMode === "code" ? "Create your account" : "Ask for an account"}</Title>
                <Text c="dimmed" size="sm">
                  {signupMode === "code"
                    ? "Enter the access code you were given and your account opens straight away."
                    : signupMode === "both"
                      ? "With an access code your account opens straight away. Without one, an administrator has to approve it before you can sign in."
                      : "It starts with read-only access, and an administrator has to approve it before you can sign in."}
                </Text>
              </div>
              {error && <Alert color="red" role="alert">{error}</Alert>}
              {(signupMode === "code" || signupMode === "both") && (
                <TextInput label={signupMode === "both" ? "Access code (optional)" : "Access code"} description={signupMode === "both" ? "Leave empty to ask an administrator instead." : "The code you were given, exactly as written."} value={code} onChange={(e) => setCode(e.currentTarget.value)} error={touched ? codeProblem : null} autoComplete="off" required={signupMode === "code"} maxLength={128} />
              )}
              <TextInput label="Username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} error={touched ? nameProblem : null} autoComplete="username" autoFocus required maxLength={64} />
              <PasswordInput label="Password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} error={touched ? passwordProblem : null} autoComplete="new-password" required maxLength={128} />
              {password.length > 0 && issues.length > 0 && (
                <List size="xs" c="dimmed" aria-label="What the password still needs">
                  {issues.map((i) => <List.Item key={i}>{PASSWORD_ISSUE_TEXT[i]}</List.Item>)}
                </List>
              )}
              <PasswordInput label="Password again" value={again} onChange={(e) => setAgain(e.currentTarget.value)} error={touched ? matchProblem : null} autoComplete="new-password" required maxLength={128} />
              <TextInput label="Email address" description="Your welcome email and notices about reviews are sent here." type="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)} error={touched ? emailProblem : null} autoComplete="email" required maxLength={254} />
              {botCheck.siteKey && <BotCheck siteKey={botCheck.siteKey} onToken={setToken} resetKey={resets} />}
              <Button type="submit" loading={busy} disabled={!username.trim() || !password || (botCheck.siteKey !== null && token === null)}>{code.trim() ? "Create my account" : signupMode === "code" ? "Create my account" : "Ask for an account"}</Button>
              <Text size="sm" ta="center">Already have one? <Anchor component={Link} to="/login">Sign in</Anchor></Text>
            </Stack>
          </form>
        )}
      </Paper>
    </AuthLayout>
  );
}
