import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Center, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { ApiRequestError, friendlyMessage } from "../api";
import { useAuth } from "../auth";
import { FullPageLoader } from "../components/guards";
import { documentTitle } from "../lib/pageTitle";
import { safeReturnPath } from "../lib/returnPath";

/** What a failed sign-in says. It is the same for a wrong password and an unknown user. */
export function loginErrorMessage(err: unknown): string {
  if (err instanceof ApiRequestError && err.code === "UNAUTHENTICATED") return "Sign-in failed. Check your username and password.";
  if (err instanceof ApiRequestError && err.code === "VALIDATION_FAILED") return "Enter your username and password.";
  return friendlyMessage(err);
}

export function Login() {
  const { status, login, notice, clearNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      await login(username.trim(), password);
      navigate(returnTo, { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
      setPassword(""); // never keep a rejected password in the field
    } finally {
      setBusy(false);
    }
  }

  return (
    <Center mih="100vh" p="md">
      <Paper shadow="sm" p="xl" w={400} maw="100%" component="main">
        <form onSubmit={submit} noValidate>
          <Stack>
            <div>
              <Title order={2}>PolicyTwin</Title>
              <Text c="dimmed" size="sm">Security architecture threat modeler</Text>
            </div>
            {notice && <Alert color="blue" role="status">{notice}</Alert>}
            {error && <Alert color="red" role="alert">{error}</Alert>}
            <TextInput label="Username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoComplete="username" autoFocus required maxLength={64} />
            <PasswordInput label="Password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" required maxLength={128} />
            <Button type="submit" loading={busy} disabled={!username.trim() || !password}>Sign in</Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
