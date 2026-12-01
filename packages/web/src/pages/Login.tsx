import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { Alert, Anchor, Button, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { ApiRequestError, friendlyMessage } from "../api";
import { useAuth } from "../auth";
import { AuthLayout } from "../site/AuthLayout";
import { BotCheck } from "../components/BotCheck";
import { FullPageLoader } from "../components/guards";
import { documentTitle } from "../lib/pageTitle";
import { botCheckMessage } from "../lib/turnstile";
import { safeReturnPath } from "../lib/returnPath";

/** What a failed sign-in says. It is the same for a wrong password and an unknown user. */
export function loginErrorMessage(err: unknown): string {
  if (err instanceof ApiRequestError && err.code === "FORBIDDEN") {
    if (err.details.includes("account_pending")) return "Your account is waiting for an administrator to approve it. You will be able to sign in after that.";
    const bot = botCheckMessage(err.details);
    if (bot) return bot;
  }
  if (err instanceof ApiRequestError && err.code === "UNAUTHENTICATED") return "Sign-in failed. Check your username and password.";
  if (err instanceof ApiRequestError && err.code === "VALIDATION_FAILED") return "Enter your username and password.";
  return friendlyMessage(err);
}

export function Login() {
  const { status, login, notice, clearNotice, botCheck, signupEnabled } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resets, setResets] = useState(0);

  useEffect(() => {
    document.title = documentTitle("/login");
  }, []);

  const returnTo = safeReturnPath((location.state as { from?: unknown } | null)?.from);

  if (status === "loading") return <FullPageLoader />;
  if (status === "signedIn") return <Navigate to={returnTo} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    clearNotice();
    try {
      await login(username.trim(), password, token ?? undefined);
      navigate(returnTo, { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
      setPassword(""); // never keep a rejected password in the field
      if (botCheck.siteKey) {
        setToken(null); // a token works once, so a new check is needed for the next try
        setResets((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Sign in." lede="Your models, their threats and the reviews waiting for you are where you left them.">
      <Paper p="xl" w="100%">
        <form onSubmit={submit} noValidate>
          <Stack>
            <div>
              <Title order={1} fz={28}>Sign in to PolicyTwin</Title>
              <Text c="dimmed" size="sm">Security architecture threat modeler</Text>
            </div>
            {notice && <Alert color="blue" role="status">{notice}</Alert>}
            {error && <Alert color="red" role="alert">{error}</Alert>}
            <TextInput label="Username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoComplete="username" autoFocus required maxLength={64} />
            <PasswordInput label="Password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" required maxLength={128} />
            {botCheck.siteKey && <BotCheck siteKey={botCheck.siteKey} onToken={setToken} resetKey={resets} />}
            <Button type="submit" loading={busy} disabled={!botCheck.ready || !username.trim() || !password || (botCheck.siteKey !== null && token === null)}>Sign in</Button>
            {signupEnabled && <Text size="sm" ta="center">No account yet? <Anchor component={Link} to="/register" fw={600}>Get access</Anchor></Text>}
          </Stack>
        </form>
      </Paper>
    </AuthLayout>
  );
}
