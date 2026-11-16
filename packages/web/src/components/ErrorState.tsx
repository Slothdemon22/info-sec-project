import { Alert, Button, Group, Text } from "@mantine/core";
import { ApiRequestError, friendlyMessage } from "../api";

/** What to show when loading failed: a plain sentence, any field hints, and a way to try again. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const hints = error instanceof ApiRequestError ? error.details : [];
  const retryable = !(error instanceof ApiRequestError) || !["FORBIDDEN", "NOT_FOUND", "UNAUTHENTICATED"].includes(error.code);
  return (
    <Alert color="red" title="That did not work" role="alert">
      <Text size="sm">{friendlyMessage(error)}</Text>
      {hints.length > 0 && (
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          {hints.map((h) => <li key={h}><Text span size="sm">{h}</Text></li>)}
        </ul>
      )}
      {onRetry && retryable && (
        <Group mt="sm"><Button size="xs" variant="light" color="red" onClick={onRetry}>Try again</Button></Group>
      )}
    </Alert>
  );
}
