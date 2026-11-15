import { useEffect, useRef, useState } from "react";
import cytoscape from "cytoscape";
import { Badge, Box, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { useComputedColorScheme } from "@mantine/core";
import { useModel } from "../model";

export function Diagram() {
  const { model } = useModel();
  const scheme = useComputedColorScheme("light");
  const dark = scheme === "dark";
  const container = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!container.current) return;
    const text = dark ? "#e6e6e6" : "#1f2937";
    const cy = cytoscape({
      container: container.current,
      elements: [
        ...model.boundaries.map((b) => ({ data: { id: `b-${b.id}`, label: b.name }, classes: "boundary" })),
        ...model.components.map((c) => ({
          data: { id: c.id, label: c.name, parent: c.boundaryId ? `b-${c.boundaryId}` : undefined },
          classes: c.type,
        })),
        ...model.flows.map((f) => ({
          data: { id: f.id, source: f.from, target: f.to, label: f.label ?? f.protocol },
          classes: f.encrypted ? "secure" : "plain",
        })),
      ],
      style: [
        { selector: "node", style: { label: "data(label)", color: text, "font-size": 12, "text-valign": "center", "background-color": "#4c6ef5", "text-outline-width": 0 } },
        { selector: "node.datastore", style: { shape: "barrel", "background-color": "#12b886" } },
        { selector: "node.external", style: { shape: "round-rectangle", "background-color": "#868e96" } },
        { selector: ".boundary", style: { shape: "round-rectangle", "background-opacity": 0.06, "background-color": "#f59f00", "border-style": "dashed", "border-color": "#f59f00", "border-width": 2, "text-valign": "top", "font-weight": "bold" } },
        { selector: "edge", style: { label: "data(label)", color: text, "font-size": 10, width: 2, "line-color": "#51cf66", "target-arrow-color": "#51cf66", "target-arrow-shape": "triangle", "curve-style": "bezier", "text-background-color": dark ? "#1a1b1e" : "#ffffff", "text-background-opacity": 0.8, "text-background-padding": "2px" } },
        { selector: "edge.plain", style: { "line-color": "#fa5252", "target-arrow-color": "#fa5252", "line-style": "dashed" } },
        { selector: ":selected", style: { "border-width": 3, "border-color": "#fab005" } },
      ],
      layout: { name: "cose", animate: false, padding: 30 },
      wheelSensitivity: 0.3,
    });
    cy.on("tap", (e) => {
      setSelected(e.target === cy ? null : String(e.target.id()));
    });
    return () => cy.destroy();
  }, [model, dark]);

  const component = model.components.find((c) => c.id === selected);
  const flow = model.flows.find((f) => f.id === selected);
  const boundary = model.boundaries.find((b) => `b-${b.id}` === selected);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>Diagram</Title>
        <Group gap="xs">
          <Badge color="green" variant="dot">Encrypted flow</Badge>
          <Badge color="red" variant="dot">Unencrypted flow</Badge>
          <Badge color="yellow" variant="dot">Trust boundary</Badge>
        </Group>
      </Group>
      <Group align="stretch" wrap="wrap" gap="md">
        <Box
          ref={container}
          style={{ flex: "1 1 420px", height: "min(65vh, 560px)", border: "1px solid var(--mantine-color-default-border)", borderRadius: 8 }}
          role="img"
          aria-label={`Data flow diagram of ${model.name}`}
        />
        <Paper withBorder p="md" w={{ base: "100%", md: 280 }}>
          <Title order={5} mb="xs">Properties</Title>
          {!selected && <Text size="sm" c="dimmed">Select a component, flow or boundary.</Text>}
          {component && (
            <Stack gap={4}>
              <Text fw={600}>{component.name}</Text>
              <Text size="sm">Type: {component.type}</Text>
              <Text size="sm">Boundary: {component.boundaryId ?? "none"}</Text>
              <Text size="sm">Data: {component.classification}</Text>
              <Text size="sm">Controls: {component.controls.join(", ") || "none"}</Text>
            </Stack>
          )}
          {flow && (
            <Stack gap={4}>
              <Text fw={600}>{flow.label ?? flow.id}</Text>
              <Text size="sm">{flow.from} → {flow.to}</Text>
              <Text size="sm">Protocol: {flow.protocol}</Text>
              <Text size="sm">Encrypted: {flow.encrypted ? "yes" : "no"}</Text>
              <Text size="sm">Authenticated: {flow.authenticated ? "yes" : "no"}</Text>
              <Text size="sm">Data: {flow.classification}</Text>
            </Stack>
          )}
          {boundary && <Text fw={600}>{boundary.name}</Text>}
          <Text size="xs" c="dimmed" mt="md">
            Editing (add, move, connect) is wired to the API in the next phase.
          </Text>
        </Paper>
      </Group>
    </Stack>
  );
}
