import { useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ActionIcon,
  AppShell,
  Avatar,
  Badge,
  Burger,
  Button,
  Group,
  Menu,
  NavLink,
  Text,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useAuth } from "../auth";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { EmailSettingsModal } from "./EmailSettingsModal";
import { tokens } from "../theme";
import { RouteEffects } from "./RouteEffects";

const NAV = [
  { path: "/", label: "Models", match: (p: string) => p === "/" || p.startsWith("/models") },
  { path: "/reviews", label: "Reviews", match: (p: string) => p.startsWith("/reviews") },
  {
    path: "/admin",
    label: "Admin & audit",
    match: (p: string) => p.startsWith("/admin"),
    adminOnly: true,
  },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const [opened, { toggle, close }] = useDisclosure();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout, has, emailEnabled } = useAuth();
  const [changingPassword, setChangingPassword] = useState(false);
  const [emailSettings, setEmailSettings] = useState(false);
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme("light");

  if (!user) return null;

  return (
    <>
      <a
        href="#main"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to main content
      </a>
      <RouteEffects mainId="main" />
      <AppShell
        header={{ height: tokens.headerHeight }}
        navbar={{ width: tokens.navbarWidth, breakpoint: "md", collapsed: { mobile: !opened } }}
        padding={{ base: "sm", sm: "md" }}
      >
        <AppShell.Header>
          <Group h="100%" px={{ base: "sm", sm: "md" }} justify="space-between" wrap="nowrap">
            <Group wrap="nowrap" gap="sm">
              <Burger
                opened={opened}
                onClick={toggle}
                hiddenFrom="md"
                size="sm"
                aria-label="Toggle navigation"
                aria-expanded={opened}
                aria-controls="main-nav"
              />
              <Text fw={700}>PolicyTwin</Text>
            </Group>
            <Group wrap="nowrap" gap="xs">
              <ActionIcon
                variant="default"
                size="lg"
                aria-label="Toggle color scheme"
                onClick={() => setColorScheme(scheme === "dark" ? "light" : "dark")}
              >
                {scheme === "dark" ? "☀" : "☾"}
              </ActionIcon>
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <Button
                    variant="default"
                    size="sm"
                    aria-label="Account menu"
                    leftSection={
                      <Avatar size={20} radius="xl" color="indigo">
                        {user.username.slice(0, 1).toUpperCase()}
                      </Avatar>
                    }
                  >
                    <Text span visibleFrom="sm" size="sm">
                      {user.username}
                    </Text>
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>
                    Signed in as {user.username} ({user.role})
                  </Menu.Label>
                  <Menu.Item onClick={() => setChangingPassword(true)}>Change password</Menu.Item>
                  {emailEnabled && (
                    <Menu.Item onClick={() => setEmailSettings(true)}>
                      Email notifications
                    </Menu.Item>
                  )}
                  <Menu.Item onClick={() => void logout()}>Sign out</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
          </Group>
        </AppShell.Header>

        <AppShell.Navbar p="xs" component="nav" id="main-nav" aria-label="Main">
          {NAV.filter((n) => !("adminOnly" in n) || has("audit:read")).map((n) => (
            <NavLink
              key={n.path}
              label={n.label}
              active={n.match(pathname)}
              onClick={() => {
                navigate(n.path);
                close();
              }}
              style={{ minHeight: tokens.touchTarget }}
            />
          ))}
          <Badge variant="light" mt="auto" hiddenFrom="md" m="xs">
            {user.role}
          </Badge>
        </AppShell.Navbar>

        <AppShell.Main id="main" tabIndex={-1} style={{ outline: "none" }}>
          {children}
          <ChangePasswordModal
            opened={changingPassword}
            onClose={() => setChangingPassword(false)}
          />
          {emailEnabled && (
            <EmailSettingsModal
              key={String(emailSettings)}
              opened={emailSettings}
              onClose={() => setEmailSettings(false)}
            />
          )}
        </AppShell.Main>
      </AppShell>
    </>
  );
}
