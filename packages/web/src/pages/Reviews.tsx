import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert, Anchor, Badge, Button, Group, Modal, NativeSelect, Paper, SimpleGrid, Skeleton, Stack, Table, Text, Textarea } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { friendlyMessage } from "../api";
import { useApi } from "../api/context";
import type { ReviewInfo } from "../api/types";
import { useAuth } from "../auth";
import { ErrorState } from "../components/ErrorState";
import { EmptyState, PageHeader, StatCard, StatusBadge } from "../components/ui";
import { formatWhen, plural } from "../lib/format";
import { COMMENT_MAX, canDecide, commentProblem } from "../lib/review";
import { useAsync } from "../lib/useAsync";
import { SEVERITY_LABEL } from "../theme";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

function DecisionModal({ review, decision, onClose, onDone }: { review: ReviewInfo | null; decision: "approve" | "reject"; onClose: () => void; onDone: () => void }) {
  const { api } = useApi();
  const detail = useAsync(() => (review ? api.reviews.get(review.id) : Promise.resolve(null)), [review?.id]);
  const [comment, setComment] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = commentProblem(decision, comment);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!review || problem) return;
    setBusy(true);
    setError(null);
    try {
      await api.reviews.decide(review.id, decision, comment.trim() || undefined);
      notifications.show({ message: decision === "approve" ? "Approved." : "Rejected.", color: decision === "approve" ? "teal" : "orange" });
      setComment(""); setTouched(false);
      onDone();
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const a = detail.data?.analysis;
  return (
    <Modal opened={review !== null} onClose={onClose} title={decision === "approve" ? "Approve this version?" : "Reject this version?"}>
      {review && (
        <form onSubmit={submit} noValidate>
          <Stack>
            {error && <Alert color="red" role="alert">{error}</Alert>}
            <Text size="sm">{review.modelName}, version {review.version}, submitted by {review.submittedBy}.</Text>
            {detail.loading && !a && <Skeleton h={40} aria-label="Loading analysis" />}
            {a && (
              <Text size="sm" c="dimmed">
                Analysis: {plural(a.summary.threats, "threat")} ({SEVERITIES.map((s) => `${a.summary.bySeverity[s] ?? 0} ${SEVERITY_LABEL[s].toLowerCase()}`).join(", ")}).
              </Text>
            )}
            <Textarea
              label={decision === "reject" ? "Reason (required)" : "Comment (optional)"} value={comment} maxLength={COMMENT_MAX} rows={4}
              onChange={(e) => setComment(e.currentTarget.value)} error={touched ? problem : null}
            />
            <Text size="xs" c="dimmed">This decision is recorded in the audit log and cannot be changed.</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>Cancel</Button>
              <Button type="submit" loading={busy} color={decision === "approve" ? "teal" : "red"}>{decision === "approve" ? "Approve" : "Reject"}</Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}

/** The review queue. Everyone can read it; only administrators can decide, and never their own submissions. */
export function Reviews() {
  const { api } = useApi();
  const { user, has } = useAuth();
  const [status, setStatus] = useState("submitted");
  const state = useAsync(() => api.reviews.list({ status: status || undefined, limit: 100 }), [status]);
  const [deciding, setDeciding] = useState<{ review: ReviewInfo; decision: "approve" | "reject" } | null>(null);
  const reviews = state.data?.reviews ?? [];

  return (
    <Stack>
      <PageHeader title="Reviews" subtitle="Versions waiting for a decision, and the decisions made." />
      <Group>
        <NativeSelect label="Show" value={status} onChange={(e) => setStatus(e.currentTarget.value)} data={[{ value: "submitted", label: "Waiting for review" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }, { value: "", label: "All" }]} />
      </Group>

      {state.loading && !state.data && state.error == null ? <Skeleton h={160} aria-label="Loading reviews" /> : state.error != null && !state.data ? (
        <ErrorState error={state.error} onRetry={state.reload} />
      ) : reviews.length === 0 ? (
        <EmptyState title={status === "submitted" ? "Nothing is waiting for review" : "No reviews here"} text="Analysts submit versions from the Review tab of a model." />
      ) : (
        <Paper p="md">
          <SimpleGrid cols={{ base: 1, sm: 3 }} mb="sm"><StatCard label="Shown" value={reviews.length} /></SimpleGrid>
          <Table.ScrollContainer minWidth={760}>
            <Table withTableBorder striped>
              <Table.Thead><Table.Tr><Table.Th>Model</Table.Th><Table.Th>Version</Table.Th><Table.Th>Status</Table.Th><Table.Th>Submitted</Table.Th><Table.Th>Decision</Table.Th><Table.Th>Actions</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {reviews.map((r) => {
                  const verdict = canDecide(user, has("review:decide"), r);
                  return (
                    <Table.Tr key={r.id}>
                      <Table.Td><Anchor component={Link} to={`/models/${r.modelId}/review`}>{r.modelName}</Anchor></Table.Td>
                      <Table.Td>{r.version}</Table.Td>
                      <Table.Td><StatusBadge status={r.status} /></Table.Td>
                      <Table.Td>{r.submittedBy}<Text size="xs" c="dimmed">{formatWhen(r.submittedAt)}</Text></Table.Td>
                      <Table.Td>{r.decidedBy ? <>{r.decidedBy}<Text size="xs" c="dimmed">{r.decidedAt ? formatWhen(r.decidedAt) : ""}</Text>{r.comment && <Text size="xs">{r.comment}</Text>}</> : "–"}</Table.Td>
                      <Table.Td>
                        {r.status !== "submitted" ? null : has("review:decide") ? (
                          verdict.allowed ? (
                            <Group gap="xs" wrap="nowrap">
                              <Button size="xs" color="teal" aria-label={`Approve ${r.modelName} version ${r.version}`} onClick={() => setDeciding({ review: r, decision: "approve" })}>Approve</Button>
                              <Button size="xs" color="red" variant="light" aria-label={`Reject ${r.modelName} version ${r.version}`} onClick={() => setDeciding({ review: r, decision: "reject" })}>Reject</Button>
                            </Group>
                          ) : <Badge variant="outline" color="gray" title={verdict.reason}>Your own submission</Badge>
                        ) : <Text size="xs" c="dimmed">{verdict.reason}</Text>}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Paper>
      )}
      <DecisionModal key={deciding?.review.id ?? "none"} review={deciding?.review ?? null} decision={deciding?.decision ?? "approve"} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); state.reload(); }} />
    </Stack>
  );
}
