import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright-core";
import { startStack, type Stack } from "./stack";

/**
 * Smoke flow in a real browser, from sign-in to export, across two people:
 * an analyst builds and submits a model, an administrator approves it, the analyst downloads the report.
 */

let s: Stack;
beforeAll(async () => {
  s = await startStack([{ username: "e2e-analyst", role: "analyst" }, { username: "e2e-admin", role: "admin" }]);
});
afterAll(async () => { await s.stop(); });

async function signIn(ctx: BrowserContext, username: string): Promise<Page> {
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  (page as Page & { errors?: string[] }).errors = errors;
  await page.goto(`${s.url}/login`);
  await page.getByRole("button", { name: "Sign in" }).waitFor();
  await page.getByLabel("Username").fill(username);
  await page.getByRole("textbox", { name: "Password" }).fill(s.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Models", exact: true }).waitFor();
  return page;
}

describe("login to export", () => {
  it("lets an analyst build, analyse and submit; an administrator approve; and the analyst export", async () => {
    const analystCtx = await s.browser.newContext({ acceptDownloads: true });
    const analyst = await signIn(analystCtx, "e2e-analyst");

    // A visitor at the root gets the front page, and its sign-in link leads to the sign-in page.
    const stranger = await (await s.browser.newContext()).newPage();
    await stranger.goto(s.url);
    await stranger.getByRole("heading", { level: 1, name: /Find the weak flow before it ships/ }).waitFor();
    await stranger.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sign in" }).click();
    await stranger.waitForURL("**/login");

    // A visitor is sent to the sign-in page from inside the app, and a wrong password is refused with a generic message.
    await stranger.goto(`${s.url}/admin`);
    await stranger.waitForURL("**/login**");
    await stranger.getByLabel("Username").fill("e2e-analyst");
    await stranger.getByRole("textbox", { name: "Password" }).fill("not the right password");
    await stranger.getByRole("button", { name: "Sign in" }).click();
    await stranger.getByRole("alert").waitFor();
    expect(await stranger.getByRole("alert").innerText()).not.toMatch(/exist|no such|unknown user/i);

    // Create a model from a flawed sample.
    await analyst.getByRole("button", { name: "New model" }).first().click();
    await analyst.getByLabel("Name").fill("E2E customer portal");
    await analyst.getByLabel("Start from").first().click();
    await analyst.getByRole("option", { name: /Customer portal/ }).click();
    await analyst.getByRole("button", { name: "Create" }).click();
    await analyst.getByRole("heading", { name: "E2E customer portal", exact: true }).waitFor();
    const modelUrl = analyst.url();

    // The diagram, catalogue and controls pages open.
    await analyst.getByRole("tab", { name: "Diagram" }).click();
    await analyst.getByRole("img", { name: /Data flow diagram/ }).waitFor();
    await analyst.getByRole("tab", { name: "Catalogue" }).click();
    await analyst.getByText(/Showing \d+ of \d+ components/).waitFor();

    // Run the analysis and look at a threat's evidence.
    await analyst.getByRole("tab", { name: "Threats" }).click();
    await analyst.getByRole("button", { name: "Run analysis" }).first().click();
    await analyst.getByText(/Showing \d+ of \d+/).waitFor();
    await analyst.getByRole("button", { name: /Show evidence for/ }).first().click();
    await analyst.getByText("Why this was raised").waitFor();
    await analyst.keyboard.press("Escape");

    // The risk matrix draws.
    await analyst.getByRole("tab", { name: "Risk" }).click();
    await analyst.getByRole("group", { name: /Risk matrix/ }).waitFor();

    // Submit for review.
    await analyst.getByRole("tab", { name: "Review" }).click();
    await analyst.getByRole("button", { name: "Submit for review" }).click();
    await analyst.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
    await analyst.getByText("In review").first().waitFor();

    // The administrator approves it in the review queue.
    const adminCtx = await s.browser.newContext();
    const admin = await signIn(adminCtx, "e2e-admin");
    await admin.getByRole("navigation").getByText("Reviews").click();
    await admin.getByRole("button", { name: /^Approve E2E customer portal/ }).click();
    await admin.getByLabel(/Comment/).fill("Looks fine for a smoke test.");
    await admin.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await admin.getByText("Nothing is waiting for review").waitFor();
    await admin.getByRole("button", { name: "Account menu" }).click();
    await admin.getByRole("menuitem", { name: "Sign out" }).click();
    await admin.waitForURL("**/login**");

    // The analyst reloads and downloads the report.
    await analyst.goto(modelUrl);
    await analyst.getByText("Approved").first().waitFor();
    await analyst.getByRole("tab", { name: "Reports" }).click();
    const [download] = await Promise.all([
      analyst.waitForEvent("download"),
      analyst.getByRole("button", { name: "Download report for version 1 as Markdown" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^[A-Za-z0-9._-]+\.md$/);
    const path = await download.path();
    const text = readFileSync(path, "utf8");
    expect(text).toContain("# Security report");
    expect(text).toContain("Status: approved");
    expect(text).toMatch(/Content hash: `[0-9a-f]{64}`/);

    // Signing out ends the session: the back button cannot bring the page back.
    await analyst.getByRole("button", { name: "Account menu" }).click();
    await analyst.getByRole("menuitem", { name: "Sign out" }).click();
    await analyst.waitForURL("**/login**");
    await analyst.goto(modelUrl);
    await analyst.waitForURL("**/login**");

    for (const page of [analyst, admin]) expect((page as Page & { errors?: string[] }).errors).toEqual([]);
  });
});
