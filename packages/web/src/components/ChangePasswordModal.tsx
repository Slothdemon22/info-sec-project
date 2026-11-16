import { useState, type FormEvent } from "react";
import { Alert, Button, Group, List, Modal, PasswordInput, Stack, Text } from "@mantine/core";
import { PASSWORD_ISSUE_TEXT, checkPassword } from "@policytwin/shared";
import { friendlyMessage } from "../api";
import { useAuth } from "../auth";

/** Self-service password change. On success the server ends every session, so the user signs in again. */
export function ChangePasswordModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { user, changePassword } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const issues = next ? checkPassword(next, { username: user?.username }) : [];
  const mismatch = again !== "" && again !== next;
  const ready = current !== "" && next !== "" && issues.length === 0 && next === again && next !== current;

  function reset() {
    setCurrent(""); setNext(""); setAgain(""); setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      reset();
      onClose();
    } catch (err) {
      // A wrong current password is reported as FORBIDDEN by the server.
      setError(friendlyMessage(err).replace("You are not allowed to do that.", "The current password is not correct."));
      setCurrent("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={opened} onClose={() => { reset(); onClose(); }} title="Change password">
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <PasswordInput label="Current password" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} autoComplete="current-password" required />
          <PasswordInput label="New password" value={next} onChange={(e) => setNext(e.currentTarget.value)} autoComplete="new-password" required error={issues.length > 0 ? " " : undefined} />
          {issues.length > 0 && (
            <List size="sm" c="red" aria-live="polite">
              {issues.map((i) => <List.Item key={i}>{PASSWORD_ISSUE_TEXT[i]}</List.Item>)}
            </List>
          )}
          <PasswordInput label="Repeat new password" value={again} onChange={(e) => setAgain(e.currentTarget.value)} autoComplete="new-password" required error={mismatch ? "The passwords do not match." : undefined} />
          {next !== "" && next === current && <Text size="sm" c="red">Choose a password different from the current one.</Text>}
          <Text size="xs" c="dimmed">After changing it you will be signed out everywhere and need to sign in again.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => { reset(); onClose(); }}>Cancel</Button>
            <Button type="submit" disabled={!ready} loading={busy}>Change password</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
