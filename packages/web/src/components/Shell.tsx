import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ActionIcon, Alert, AppShell, Badge, Burger, Button, Group, NavLink, Select, Text,
  useComputedColorScheme, useMantineColorScheme,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { can } from "@policytwin/shared";
import { useAuth } from "../auth";
import { FIXTURES, useModel, type FixtureName } from "../model";

const NAV = [
  { path: "/", label: "Overview" },
  { path: "/diagram", label: "Diagram" },
  { path: "/threats", label: "Threats (STRIDE)" },
  { path: "/risk", label: "Risk matrix" },
  { path: "/controls", label: "Controls" },
  { path: "/review", label: "Review" },
  { path: "/reports", label: "Reports" },
  { path: "/admin", label: "Admin & audit", adminOnly: true },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const [opened, { toggle, close }] = useDisclosure();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { name, setName } = useModel();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme("light");

  if (!user) return null;

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 230, breakpoint: "sm", collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group wrap="nowrap">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Toggle navigation" />
            <Text fw={700}>PolicyTwin</Text>
          </Group>
          <Group wrap="nowrap" gap="xs">
            <Select
              aria-label="Sample architecture"
              size="xs"
              w={190}
              data={Object.keys(FIXTURES)}
              value={name}
              onChange={(v) => v && setName(v as FixtureName)}
              allowDeselect={false}
              visibleFrom="xs"
            />
            <ActionIcon
              variant="default"
              aria-label="Toggle color scheme"
              onClick={() => setColorScheme(scheme === "dark" ? "light" : "dark")}
            >
              {scheme === "dark" ? "☀" : "☾"}
            </ActionIcon>
            <Badge variant="light" visibleFrom="xs">{user.username} · {user.role}</Badge>
            <Button size="xs" variant="default" onClick={logout}>Sign out</Button>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        {NAV.filter((n) => !("adminOnly" in n) || can(user.role, "audit:read")).map((n) => (
          <NavLink
            key={n.path}
            label={n.label}
            active={pathname === n.path}
            onClick={() => { navigate(n.path); close(); }}
          />
        ))}
      </AppShell.Navbar>

      <AppShell.Main>
        {user.preview && (
          <Alert color="yellow" mb="md" title="Dev preview mode">
            Not signed in to the server. Data shown is a local sample; real API calls will be refused.
          </Alert>
        )}
        {children}
      </AppShell.Main>
    </AppShell>
  );
}
