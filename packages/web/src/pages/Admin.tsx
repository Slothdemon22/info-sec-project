import { Tabs, Stack } from "@mantine/core";
import { PageHeader } from "../components/ui";
import { AdminAudit } from "./admin/AdminAudit";
import { AdminSettings } from "./admin/AdminSettings";
import { AdminUsers } from "./admin/AdminUsers";

/** Administrator screens. The server checks the permission on every request behind them. */
export function Admin() {
  return (
    <Stack>
      <PageHeader title="Admin & audit" subtitle="Who did what, how risk is scored, and who has access." />
      <Tabs defaultValue="audit" keepMounted={false}>
        <Tabs.List style={{ flexWrap: "nowrap", overflowX: "auto" }}>
          <Tabs.Tab value="audit">Audit log</Tabs.Tab>
          <Tabs.Tab value="settings">Risk settings</Tabs.Tab>
          <Tabs.Tab value="users">Users</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="audit" pt="md"><AdminAudit /></Tabs.Panel>
        <Tabs.Panel value="settings" pt="md"><AdminSettings /></Tabs.Panel>
        <Tabs.Panel value="users" pt="md"><AdminUsers /></Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
