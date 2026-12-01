import type { ReactNode } from "react";
import { Badge, Button, Group, Paper, Stack, Text, Title } from "@mantine/core";
import type { Severity } from "@policytwin/shared";
import { SEVERITY_COLOR, SEVERITY_LABEL, STATUS_COLOR, STATUS_LABEL, type VersionStatus } from "../theme";

/** Owner: account 3. Small building blocks shared by every page. */

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm" mb="lg" pb="md" style={{ borderBottom: "1px solid var(--site-line)" }}>
      <div style={{ minWidth: 0 }}>
        <Title order={2} fz={{ base: 30, sm: 42 }}>{title}</Title>
        {subtitle && <Text c="dimmed" size="md" mt={6}>{subtitle}</Text>}
      </div>
      {actions && <Group gap="xs">{actions}</Group>}
    </Group>
  );
}

export function SeverityBadge({ severity, score }: { severity: Severity; score?: number }) {
  return (
    <Badge color={SEVERITY_COLOR[severity]} variant="light" style={{ whiteSpace: "nowrap" }}>
      {SEVERITY_LABEL[severity]}
      {score !== undefined ? ` (${score})` : ""}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const known = status in STATUS_COLOR;
  return (
    <Badge color={known ? STATUS_COLOR[status as VersionStatus] : "gray"} variant="light" style={{ whiteSpace: "nowrap" }}>
      {known ? STATUS_LABEL[status as VersionStatus] : status}
    </Badge>
  );
}

export function StatCard({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <Paper p="md">
      <Text size="sm" c="dimmed">{label}</Text>
      <Text fz={30} fw={800} c={tone} className="pt-figure">{value}</Text>
    </Paper>
  );
}

export function EmptyState({ title, text, actionLabel, onAction }: { title: string; text?: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <Paper p="xl" role="status">
      <Stack align="center" gap="xs">
        <Title order={4}>{title}</Title>
        {text && <Text c="dimmed" size="sm" ta="center" maw={420}>{text}</Text>}
        {actionLabel && onAction && <Button mt="xs" onClick={onAction}>{actionLabel}</Button>}
      </Stack>
    </Paper>
  );
}
