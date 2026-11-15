import { useState } from "react";
import { Alert, Button, Group, Modal, Paper, Stack, Stepper, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { can } from "@policytwin/shared";
import { useAuth } from "../auth";

const STEPS = ["Draft", "Submitted", "Approved"] as const;

export function Review() {
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [confirming, setConfirming] = useState<"submit" | "approve" | null>(null);
  if (!user) return null;

  const canSubmit = can(user.role, "review:submit");
  const canDecide = can(user.role, "review:decide");

  function confirm() {
    // Local demo only: the real transition is a server call that checks the role and is audited.
    setStep((s) => Math.min(s + 1, 2));
    notifications.show({ title: "Updated", message: confirming === "submit" ? "Submitted for review." : "Approved.", color: "teal" });
    setConfirming(null);
  }

  return (
    <Stack>
      <Title order={3}>Review workflow</Title>
      <Paper withBorder p="md">
        <Stepper active={step} size="sm">
          {STEPS.map((s) => <Stepper.Step key={s} label={s} />)}
        </Stepper>
      </Paper>
      <Group>
        <Button disabled={!canSubmit || step !== 0} onClick={() => setConfirming("submit")}>Submit for review</Button>
        <Button color="green" disabled={!canDecide || step !== 1} onClick={() => setConfirming("approve")}>Approve</Button>
      </Group>
      <Text size="sm" c="dimmed">
        Analysts submit, admins approve. Buttons are disabled here for convenience; the server
        re-checks the role on every request and logs denied attempts.
      </Text>
      <Alert color="gray" title="Next phase">Connects to the review API and records each decision in the audit log.</Alert>

      <Modal opened={confirming !== null} onClose={() => setConfirming(null)} title="Please confirm">
        <Stack>
          <Text size="sm">
            {confirming === "approve" ? "Approving locks this version for reporting." : "Submitting sends this version to an administrator for review."}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirming(null)}>Cancel</Button>
            <Button onClick={confirm}>Confirm</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
