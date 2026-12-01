import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Alert,
  AppShell,
  Avatar,
  Badge,
  Burger,
  Button,
  Group,
  Menu,
  NavLink,
  Text,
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
  // Viewers are told once what read-only means here, and can put the note away.
  const [viewerNoteHidden, setViewerNoteHidden] = useRemembered("policytwin:viewer-note-hidden", false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout, has, emailEnabled } = useAuth();
  const [changingPassword, setChangingPassword] = useState(false);
  const [emailSettings, setEmailSettings] = useState(false);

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
              <Link to="/" className="pt-brand">PolicyTwin</Link>
            </Group>
            <Group wrap="nowrap" gap="xs">
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <Button
                    variant="default"
                    size="sm"
                    aria-label="Account menu"
                    leftSection={
                      <Avatar size={20} radius="xl" color="crimson" variant="filled">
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
                  <Menu.Item onClick={() => navigate("/welcome")}>About PolicyTwin</Menu.Item>
                  <Menu.Divider />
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
          {user.role === "viewer" && !viewerNoteHidden && (
            <Alert
              color="gray"
              variant="light"
              mb="md"
              title="You can read, but not change"
              withCloseButton
              closeButtonLabel="Hide this note"
              onClose={() => setViewerNoteHidden(true)}
            >
              As a viewer you can open every model, its diagram, threats, risk and reports, and follow the reviews. To draw models,
              run the analysis or submit them for review, an administrator can make you an analyst under Admin &amp; audit, Users.
            </Alert>
          )}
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
