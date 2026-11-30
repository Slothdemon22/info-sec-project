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
import { useRemembered } from "../lib/useRemembered";
import { tokens } from "../theme";
import { RouteEffects } from "./RouteEffects";

const NAV = [
  { path: "/", label: "Models", hint: "Your architectures", match: (p: string) => p === "/" || p.startsWith("/models") },
  { path: "/reviews", label: "Reviews", hint: "Waiting for a decision", match: (p: string) => p.startsWith("/reviews") },
  {
    path: "/admin",
    label: "Admin & audit",
    hint: "Log, settings, people",
    match: (p: string) => p.startsWith("/admin"),
    adminOnly: true,
  },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const [opened, { toggle, close }] = useDisclosure();
  // On a wide screen the menu can be folded away to give the page more room. The choice is remembered.
  const [menuOpen, setMenuOpen] = useRemembered("policytwin:menu-open", true);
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
        navbar={{ width: tokens.navbarWidth, breakpoint: "md", collapsed: { mobile: !opened, desktop: !menuOpen } }}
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
              <Burger
                opened={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
                visibleFrom="md"
                size="sm"
                aria-label={menuOpen ? "Collapse navigation" : "Expand navigation"}
                aria-expanded={menuOpen}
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
              description={n.hint}
              active={n.match(pathname)}
              onClick={() => {
                navigate(n.path);
                close();
              }}
              style={{ minHeight: tokens.touchTarget }}
            />
          ))}
          <Badge variant="light" mt="auto" m="xs">
            Signed in as {user.role}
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
