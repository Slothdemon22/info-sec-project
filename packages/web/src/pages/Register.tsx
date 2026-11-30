import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { Alert, Anchor, Button, Center, List, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { PASSWORD_ISSUE_TEXT, checkPassword } from "@policytwin/shared";
import { ApiRequestError, friendlyMessage } from "../api";
import { useApi } from "../api/context";
import { useAuth } from "../auth";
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
    if (err.code === "CONFLICT" && err.details.some((d) => d.startsWith("username"))) return "That username is already taken. Choose another.";
    if (err.code === "CONFLICT" && err.details.some((d) => d.startsWith("email"))) return "That email address is already used by another account.";
    if (err.code === "RATE_LIMITED") return "Too many requests from this connection. Please try again later.";
    if (err.code === "NOT_FOUND") return "Sign-up is closed.";
  }
  return friendlyMessage(err);
}

/** Ask for an account. It starts closed and read-only, and an administrator opens it. */
export function Register() {
  const { status, signupEnabled, botCheck } = useAuth();
  const { api } = useApi();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [email, setEmail] = useState("");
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
  const emailProblem = checkEmail(email);
  const ready = !nameProblem && !passwordProblem && !matchProblem && !emailProblem && (botCheck.siteKey === null || token !== null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api.auth.register({ username, password, ...(email.trim() ? { email: email.trim() } : {}), ...(token ? { turnstileToken: token } : {}) });
      setDone(true);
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
    <Center mih="100vh" p="md">
      <Paper shadow="sm" p="xl" w={440} maw="100%" component="main">
        {!signupEnabled ? (
          <Stack>
            <Title order={2}>Sign-up is closed</Title>
            <Text size="sm" c="dimmed">New accounts are created by an administrator. Ask one to add you.</Text>
            <Anchor component={Link} to="/login" size="sm">Back to sign in</Anchor>
          </Stack>
        ) : done ? (
          <Stack>
            <Title order={2}>Request sent</Title>
            <Alert color="teal" role="status" title="Waiting for approval">
              An administrator will look at your request. You can sign in once it is approved.
              {email.trim() ? " You will get an email when that happens." : ""}
            </Alert>
            <Anchor component={Link} to="/login" size="sm">Back to sign in</Anchor>
          </Stack>
        ) : (
          <form onSubmit={submit} noValidate autoComplete="off">
            <Stack>
              <div>
                <Title order={2}>Ask for an account</Title>
                <Text c="dimmed" size="sm">It starts with read-only access, and an administrator has to approve it before you can sign in.</Text>
              </div>
              {error && <Alert color="red" role="alert">{error}</Alert>}
              <TextInput label="Username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} error={touched ? nameProblem : null} autoComplete="username" autoFocus required maxLength={64} />
              <PasswordInput label="Password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} error={touched ? passwordProblem : null} autoComplete="new-password" required maxLength={128} />
              {password.length > 0 && issues.length > 0 && (
                <List size="xs" c="dimmed" aria-label="What the password still needs">
                  {issues.map((i) => <List.Item key={i}>{PASSWORD_ISSUE_TEXT[i]}</List.Item>)}
                </List>
              )}
              <PasswordInput label="Password again" value={again} onChange={(e) => setAgain(e.currentTarget.value)} error={touched ? matchProblem : null} autoComplete="new-password" required maxLength={128} />
              <TextInput label="Email address (optional)" description="So you get an email when your account is approved, and about reviews." type="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)} error={touched ? emailProblem : null} autoComplete="email" maxLength={254} />
              {botCheck.siteKey && <BotCheck siteKey={botCheck.siteKey} onToken={setToken} resetKey={resets} />}
              <Button type="submit" loading={busy} disabled={!username.trim() || !password || (botCheck.siteKey !== null && token === null)}>Ask for an account</Button>
              <Text size="sm" ta="center">Already have one? <Anchor component={Link} to="/login">Sign in</Anchor></Text>
            </Stack>
          </form>
        )}
      </Paper>
    </Center>
  );
}
