import { Link, useLocation } from "react-router-dom";
import { Anchor, Group, Text } from "@mantine/core";
import { useAuth } from "../auth";

/** The slim bar above the sign-in and sign-up pages: the name, and a way between the two pages. */
export function PublicHeader() {
  const { signupEnabled } = useAuth();
  const { pathname } = useLocation();
  const onRegister = pathname === "/register";
  return (
    <header>
      <Group justify="space-between" px="md" h={56} style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
        <Text fw={700} component={Link} to="/login" style={{ textDecoration: "none", color: "inherit" }}>PolicyTwin</Text>
        <nav aria-label="Account">
          <Group gap="md">
            <Anchor component={Link} to="/login" size="sm" fw={onRegister ? 400 : 700} aria-current={onRegister ? undefined : "page"}>Sign in</Anchor>
            {signupEnabled && <Anchor component={Link} to="/register" size="sm" fw={onRegister ? 700 : 400} aria-current={onRegister ? "page" : undefined}>Get access</Anchor>}
          </Group>
        </nav>
      </Group>
    </header>
  );
}
