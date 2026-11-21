import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Group, NativeSelect, Paper, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { AUDIT_ACTIONS } from "@policytwin/shared";
import { friendlyMessage } from "../../api";
import { useApi } from "../../api/context";
import type { AuditEventView } from "../../api/types";
import { formatWhen } from "../../lib/format";
import { OUTCOME_COLOR, actionLabel, detailsText } from "../../lib/admin";

const PAGE = 50;

export function AdminAudit() {
  const { api } = useApi();
  const [filters, setFilters] = useState({ action: "", outcome: "", actor: "" });
  const [events, setEvents] = useState<AuditEventView[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<{ intact: boolean; brokenAt: number | null; events: number; checkedAt: string } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const load = useCallback(async (before?: number) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.audit.list({
        limit: PAGE, before,
        action: filters.action || undefined, outcome: filters.outcome || undefined, actor: filters.actor.trim() || undefined,
      });
      setEvents((old) => (before === undefined ? page.events : [...old, ...page.events]));
      setNext(page.nextBefore);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setLoading(false);
    }
  }, [api, filters]);

  useEffect(() => { void load(); }, [load]);

  async function verify() {
    setVerifying(true);
    setVerifyError(null);
    try {
      setCheck(await api.audit.verify());
    } catch (err) {
      setCheck(null);
      setVerifyError(friendlyMessage(err));
    } finally {
      setVerifying(false);
    }
  }

  return (
    <Stack>
      <Paper p="md">
        <Group justify="space-between" wrap="wrap">
          <div>
            <Title order={4}>Tamper check</Title>
            <Text size="sm" c="dimmed">Every event is chained to the one before it. This recomputes the chain and reports the first event that was changed or removed.</Text>
          </div>
          <Button loading={verifying} onClick={() => void verify()}>Verify the log</Button>
        </Group>
        {verifyError && <Alert color="red" role="alert" mt="sm">{verifyError}</Alert>}
        {check && (
          <Alert mt="sm" role="status" color={check.intact ? "teal" : "red"} title={check.intact ? "The log is intact" : "The log has been tampered with"}>
            {check.intact ? `${check.events} events checked, none changed.` : `The chain breaks at event ${check.brokenAt}. Treat everything from there on as untrusted.`} Checked {formatWhen(check.checkedAt)}.
          </Alert>
        )}
      </Paper>

      <Paper p="md">
        <Group align="end" mb="sm" wrap="wrap">
          <NativeSelect label="Action" value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.currentTarget.value })} data={[{ value: "", label: "Any" }, ...AUDIT_ACTIONS.map((a) => ({ value: a, label: actionLabel(a) }))]} />
          <NativeSelect label="Outcome" value={filters.outcome} onChange={(e) => setFilters({ ...filters, outcome: e.currentTarget.value })} data={[{ value: "", label: "Any" }, { value: "success", label: "Success" }, { value: "denied", label: "Denied" }, { value: "failure", label: "Failure" }]} />
          <TextInput label="Actor" placeholder="Username" value={filters.actor} onChange={(e) => setFilters({ ...filters, actor: e.currentTarget.value })} maxLength={64} />
        </Group>
        {error && <Alert color="red" role="alert" mb="sm">{error}</Alert>}
        <Table.ScrollContainer minWidth={760}>
          <Table withTableBorder striped>
            <Table.Thead><Table.Tr><Table.Th>#</Table.Th><Table.Th>Time</Table.Th><Table.Th>Actor</Table.Th><Table.Th>Action</Table.Th><Table.Th>Outcome</Table.Th><Table.Th>Details</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {events.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>{e.id}</Table.Td>
                  <Table.Td>{formatWhen(e.timestamp)}</Table.Td>
                  <Table.Td>{e.actor ?? "–"}</Table.Td>
                  <Table.Td>{actionLabel(e.action)}{e.target && <Text size="xs" c="dimmed">{e.target}</Text>}</Table.Td>
                  <Table.Td><Badge color={OUTCOME_COLOR[e.outcome] ?? "gray"} variant="light">{e.outcome}</Badge></Table.Td>
                  <Table.Td><Text size="xs" c="dimmed">{detailsText(e.details)}</Text></Table.Td>
                </Table.Tr>
              ))}
              {events.length === 0 && !loading && <Table.Tr><Table.Td colSpan={6}><Text size="sm" c="dimmed" role="status">No events match.</Text></Table.Td></Table.Tr>}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {next !== null && <Group justify="center" mt="sm"><Button variant="default" loading={loading} onClick={() => void load(next)}>Load older events</Button></Group>}
      </Paper>
    </Stack>
  );
}
