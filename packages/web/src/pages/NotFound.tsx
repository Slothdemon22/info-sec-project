import { Link } from "react-router-dom";
import { Button, Stack } from "@mantine/core";
import { EmptyState } from "../components/ui";

/** Shown for an address the app does not have, instead of silently sending the person somewhere else. */
export function NotFound() {
  return (
    <Stack>
      <EmptyState title="Page not found" text="There is nothing at this address. It may have been moved, or the link may be wrong." />
      <Button component={Link} to="/" variant="default" style={{ alignSelf: "center" }}>Back to your models</Button>
    </Stack>
  );
}
