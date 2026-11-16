import type { ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button, Center, Loader, Stack, Text, Title } from "@mantine/core";
import type { Permission } from "@policytwin/shared";
import { useAuth } from "../auth";

/** Owner: account 3. Keeps signed-out visitors out of the app and hides screens a role cannot use. */

export function FullPageLoader() {
  return (
    <Center mih="60vh" role="status" aria-label="Loading">
      <Loader />
    </Center>
  );
}

/** Shows the page only to a signed-in user; others are sent to sign in and brought back afterwards. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullPageLoader />;
  if (status === "signedOut") return <Navigate to="/login" state={{ from: `${location.pathname}${location.search}` }} replace />;
  return <>{children}</>;
}

export function Forbidden() {
  return (
    <Center mih="50vh">
      <Stack align="center" gap="xs" role="alert">
        <Title order={3}>You do not have access to this page</Title>
        <Text c="dimmed" size="sm" ta="center" maw={420}>Your role does not include this area. If you need it, ask an administrator.</Text>
        <Button component={Link} to="/" variant="light">Back to the start</Button>
      </Stack>
    </Center>
  );
}

/** For screens that need a specific permission. This is a convenience: the server enforces it too. */
export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { has } = useAuth();
  return has(permission) ? <>{children}</> : <Forbidden />;
}
