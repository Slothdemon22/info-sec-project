import { useState, type FormEvent } from "react";
import { Alert, Button, Center, Divider, Group, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { ROLES } from "@policytwin/shared";
import { useAuth } from "../auth";

export function Login() {
  const { login, previewAs } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch {
      // Same message for every failure so the UI never reveals whether a username exists.
      setError("Sign-in failed. Check your details and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder shadow="sm" p="xl" w={380} maw="100%">
        <form onSubmit={submit}>
          <Stack>
            <div>
              <Title order={3}>PolicyTwin</Title>
              <Text c="dimmed" size="sm">Security architecture threat modeler</Text>
            </div>
            {error && <Alert color="red" role="alert">{error}</Alert>}
            <TextInput label="Username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoComplete="username" required />
            <PasswordInput label="Password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" required />
            <Button type="submit" loading={busy}>Sign in</Button>
          </Stack>
        </form>
        {import.meta.env.DEV && (
          <>
            <Divider my="lg" label="Dev only" labelPosition="center" />
            <Text size="xs" c="dimmed" mb="xs">
              Preview the UI as a role without a server session (hidden in production builds).
            </Text>
            <Group gap="xs">
              {ROLES.map((r) => (
                <Button key={r} size="xs" variant="light" onClick={() => previewAs(r)}>{r}</Button>
              ))}
            </Group>
          </>
        )}
      </Paper>
    </Center>
  );
}
