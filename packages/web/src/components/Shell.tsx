import { useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ActionIcon, AppShell, Avatar, Badge, Burger, Button, Group, Menu, NavLink, Select, Text,
  useComputedColorScheme, useMantineColorScheme,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useAuth } from "../auth";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { FIXTURES, useModel, type FixtureName } from "../model";
import { tokens } from "../theme";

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
  const { user, logout, has } = useAuth();
  const [changingPassword, setChangingPassword] = useState(false);
  const { name, setName } = useModel();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme("light");

  if (!user) return null;

  return (
    <AppShell
      header={{ height: tokens.headerHeight }}
      navbar={{ width: tokens.navbarWidth, breakpoint: "md", collapsed: { mobile: !opened } }}
      padding={{ base: "sm", sm: "md" }}
    >
      <AppShell.Header>
        <Group h="100%" px={{ base: "sm", sm: "md" }} justify="space-between" wrap="nowrap">
          <Group wrap="nowrap" gap="sm">
            <Burger opened={opened} onClick={toggle} hiddenFrom="md" size="sm" aria-label="Toggle navigation" />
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
              visibleFrom="lg"
            />
            <ActionIcon variant="default" size="lg" aria-label="Toggle color scheme" onClick={() => setColorScheme(scheme === "dark" ? "light" : "dark")}>
              {scheme === "dark" ? "☀" : "☾"}
            </ActionIcon>
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <Button variant="default" size="sm" aria-label="Account menu" leftSection={<Avatar size={20} radius="xl" color="indigo">{user.username.slice(0, 1).toUpperCase()}</Avatar>}>
                  <Text span visibleFrom="sm" size="sm">{user.username}</Text>
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>Signed in as {user.username} ({user.role})</Menu.Label>
                <Menu.Item onClick={() => setChangingPassword(true)}>Change password</Menu.Item>
                <Menu.Item onClick={() => void logout()}>Sign out</Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        {NAV.filter((n) => !("adminOnly" in n) || has("audit:read")).map((n) => (
          <NavLink
            key={n.path}
            label={n.label}
            active={pathname === n.path}
            onClick={() => { navigate(n.path); close(); }}
            style={{ minHeight: tokens.touchTarget }}
          />
        ))}
        <Badge variant="light" mt="auto" hiddenFrom="md" m="xs">{user.role}</Badge>
      </AppShell.Navbar>

      <AppShell.Main>
        {children}
        <ChangePasswordModal opened={changingPassword} onClose={() => setChangingPassword(false)} />
      </AppShell.Main>
    </AppShell>
  );
}
