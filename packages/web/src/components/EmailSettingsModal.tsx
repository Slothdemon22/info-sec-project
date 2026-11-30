import { useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import { useAuth } from "../auth";
import { checkEmail } from "../lib/email";

/** Your own email address, whether you want notifications, and a button to prove they arrive. */
export function EmailSettingsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { user, updateEmail } = useAuth();
  const { api } = useApi();
  const saved = user?.email ?? "";
  const [email, setEmail] = useState(saved);
  const [notify, setNotify] = useState(user?.notifyEmail ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const problem = checkEmail(email);
  const unchanged = email.trim().toLowerCase() === saved && notify === (user?.notifyEmail ?? true);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (problem) return;
    setBusy("save");
    setError(null);
    try {
      const value = email.trim();
      await updateEmail({ email: value === "" ? null : value, notifyEmail: notify });
      notifications.show({ message: value === "" ? "Email address removed." : "Saved.", color: "teal" });
      onClose();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    setError(null);
    try {
      await api.auth.testEmail();
      notifications.show({ message: `A test email was sent to ${saved}.`, color: "teal" });
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Email notifications">
      <form onSubmit={save} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <Text size="sm" c="dimmed">
            Get an email when a version is waiting for your review, or when your version is approved or rejected.
            The email names the model and the outcome. It never contains a password or the model itself.
            An address is optional and is never needed to sign in.
          </Text>
          <TextInput label="Email address" description="Leave empty to have none." type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)} error={problem} data-autofocus maxLength={254} />
          <Checkbox label="Email me about reviews" checked={notify} onChange={(e) => setNotify(e.currentTarget.checked)} />
          <Group justify="space-between">
            <Button variant="default" loading={busy === "test"} disabled={saved === "" || !unchanged || busy !== null} onClick={() => void test()} title={saved === "" ? "Save an address first" : !unchanged ? "Save your changes first" : undefined}>
              Send a test email
            </Button>
            <Group gap="xs">
              <Button variant="default" onClick={onClose}>Cancel</Button>
              <Button type="submit" loading={busy === "save"} disabled={problem !== null || unchanged || busy !== null}>Save</Button>
            </Group>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
