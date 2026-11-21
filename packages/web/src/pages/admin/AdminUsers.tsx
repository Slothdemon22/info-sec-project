import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, Group, Modal, NativeSelect, Paper, PasswordInput, Skeleton, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { PASSWORD_ISSUE_TEXT, ROLES, checkPassword, type Role } from "@policytwin/shared";
import { friendlyMessage } from "../../api";
import { useApi } from "../../api/context";
import type { PublicUser } from "../../api/types";
import { useAuth } from "../../auth";
import { ErrorState } from "../../components/ErrorState";
import { formatWhen } from "../../lib/format";
import { newUserProblems } from "../../lib/admin";
import { useAsync } from "../../lib/useAsync";

function NewUserModal({ opened, onClose, onDone }: { opened: boolean; onClose: () => void; onDone: () => void }) {
  const { api } = useApi();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("analyst");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problems = newUserProblems(username, password);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (problems.username || problems.password) return;
    setBusy(true);
    setError(null);
    try {
      await api.users.create(username, password, role);
      notifications.show({ message: `User ${username} created.`, color: "teal" });
      setUsername(""); setPassword(""); setTouched(false);
      onDone();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal opened={opened} onClose={onClose} title="Add user">
      <form onSubmit={submit} noValidate autoComplete="off">
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <TextInput label="Username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} error={touched ? problems.username : null} data-autofocus autoComplete="off" />
          <PasswordInput label="Temporary password" description="Share it through a safe channel. The person should change it after signing in." value={password} onChange={(e) => setPassword(e.currentTarget.value)} error={touched ? problems.password : null} autoComplete="new-password" />
          <NativeSelect label="Role" value={role} onChange={(e) => setRole(e.currentTarget.value as Role)} data={ROLES.map((r) => ({ value: r, label: r }))} />
          <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Add user</Button></Group>
        </Stack>
      </form>
    </Modal>
  );
}

function PasswordModal({ user, onClose, onDone }: { user: PublicUser | null; onClose: () => void; onDone: () => void }) {
  const { api } = useApi();
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const issues = user ? checkPassword(password, { username: user.username }) : [];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!user || issues.length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await api.users.resetPassword(user.id, password);
      notifications.show({ message: `Password reset. ${user.username} was signed out everywhere.`, color: "teal" });
      setPassword(""); setTouched(false);
      onDone();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal opened={user !== null} onClose={onClose} title={user ? `Reset password for ${user.username}` : ""}>
      <form onSubmit={submit} noValidate>
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <PasswordInput label="New password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} error={touched && issues.length > 0 ? issues.map((i) => PASSWORD_ISSUE_TEXT[i]).join(" ") : null} autoComplete="new-password" data-autofocus />
          <Text size="xs" c="dimmed">All of this person's sessions end immediately.</Text>
          <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Reset password</Button></Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function AdminUsers() {
  const { api } = useApi();
  const { user: me } = useAuth();
  const state = useAsync(() => api.users.list(), []);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<PublicUser | null>(null);
  const [confirm, setConfirm] = useState<{ user: PublicUser; change: { role?: Role; disabled?: boolean }; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function apply() {
    if (!confirm) return;
    setBusy(true);
    setError(null);
    try {
      await api.users.update(confirm.user.id, confirm.change);
      notifications.show({ message: "Saved.", color: "teal" });
      setConfirm(null);
      state.reload();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (state.loading && !state.data && state.error == null) return <Skeleton h={200} aria-label="Loading users" />;
  if (!state.data) return <ErrorState error={state.error} onRetry={state.reload} />;
  const users = state.data.users;

  return (
    <Stack>
      <Group justify="space-between"><Title order={4}>Users</Title><Button onClick={() => setAdding(true)}>Add user</Button></Group>
      {error && !confirm && <Alert color="red" role="alert">{error}</Alert>}
      <Paper p="md">
        <Table.ScrollContainer minWidth={640}>
          <Table withTableBorder striped>
            <Table.Thead><Table.Tr><Table.Th>User</Table.Th><Table.Th>Role</Table.Th><Table.Th>Status</Table.Th><Table.Th>Created</Table.Th><Table.Th>Actions</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {users.map((u) => {
                const self = u.username === me?.username;
                return (
                  <Table.Tr key={u.id}>
                    <Table.Td>{u.username}{self && <Badge ml="xs" variant="outline" size="sm">You</Badge>}</Table.Td>
                    <Table.Td>
                      <NativeSelect size="xs" aria-label={`Role of ${u.username}`} value={u.role} disabled={self} title={self ? "You cannot change your own role" : undefined}
                        onChange={(e) => { const role = e.currentTarget.value as Role; setError(null); setConfirm({ user: u, change: { role }, text: `Change ${u.username} from ${u.role} to ${role}?` }); }}
                        data={ROLES.map((r) => ({ value: r, label: r }))} />
                    </Table.Td>
                    <Table.Td>{u.disabled ? <Badge color="gray">Disabled</Badge> : <Badge color="teal" variant="light">Active</Badge>}</Table.Td>
                    <Table.Td>{formatWhen(u.createdAt)}</Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        <Button size="xs" variant="default" onClick={() => setResetting(u)} aria-label={`Reset password of ${u.username}`}>Reset password</Button>
                        <Button size="xs" variant="light" color={u.disabled ? "teal" : "red"} disabled={self} title={self ? "You cannot disable yourself" : undefined} aria-label={`${u.disabled ? "Enable" : "Disable"} ${u.username}`}
                          onClick={() => { setError(null); setConfirm({ user: u, change: { disabled: !u.disabled }, text: u.disabled ? `Let ${u.username} sign in again?` : `Disable ${u.username}? They are signed out at once and cannot sign in.` }); }}>
                          {u.disabled ? "Enable" : "Disable"}
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>

      <NewUserModal opened={adding} onClose={() => setAdding(false)} onDone={() => { setAdding(false); state.reload(); }} />
      <PasswordModal user={resetting} onClose={() => setResetting(null)} onDone={() => setResetting(null)} />
      <Modal opened={confirm !== null} onClose={() => setConfirm(null)} title="Are you sure?">
        <Stack>
          {error && <Alert color="red" role="alert">{error}</Alert>}
          <Text size="sm">{confirm?.text}</Text>
          <Text size="xs" c="dimmed">This is recorded in the audit log.</Text>
          <Group justify="flex-end"><Button variant="default" onClick={() => setConfirm(null)}>Cancel</Button><Button loading={busy} onClick={() => void apply()}>Confirm</Button></Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
