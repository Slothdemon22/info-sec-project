// Owner: account 4. Usage: npm run screenshots
// Starts the whole product on a throwaway database with the demo data, drives a real browser
// through the main screens and saves a screenshot of each into docs/report/screenshots.
import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { startStack } from "../tests/e2e/stack";
import { seedDemo } from "./seed-demo";

const OUT = resolve(import.meta.dirname, "../docs/report/screenshots");
const stack = await startStack([]);
try {
  await seedDemo(stack.t.db, stack.password);

  const open = async (username: string, width = 1280, height = 800): Promise<Page> => {
    const ctx = await stack.browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: "light" });
    const page = await ctx.newPage();
    await page.goto(`${stack.url}/login`); // the root is the front page for signed-out visitors
    await page.getByRole("button", { name: "Sign in" }).waitFor();
    return page;
  };
  const signIn = async (page: Page, username: string) => {
    await page.getByLabel("Username").fill(username);
    await page.getByRole("textbox", { name: "Password" }).fill(stack.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("heading", { name: "Models", exact: true }).waitFor();
  };
  const shot = async (page: Page, name: string) => {
    await page.waitForTimeout(400); // let animations settle
    await page.screenshot({ path: resolve(OUT, `${name}.png`) });
    console.log(`saved ${name}.png`);
  };

  // Sign-in page, then the analyst's tour of one model.
  const analyst = await open("seed-analyst");
  await shot(analyst, "01-sign-in");
  await signIn(analyst, "seed-analyst");
  await shot(analyst, "02-models");

  await analyst.getByRole("row", { name: /customer portal/i }).getByRole("link", { name: "Open" }).click();
  await analyst.getByRole("heading", { name: /customer portal/i }).first().waitFor();
  await shot(analyst, "03-overview");

  await analyst.getByRole("tab", { name: "Diagram" }).click();
  await analyst.getByRole("img", { name: /Data flow diagram/ }).waitFor();
  await analyst.waitForTimeout(1500);
  await shot(analyst, "04-diagram");

  await analyst.getByRole("tab", { name: "Threats" }).click();
  await analyst.getByText(/Showing \d+ of \d+/).waitFor();
  await shot(analyst, "05-threats");
  await analyst.getByRole("button", { name: /Show evidence for/ }).first().click();
  await analyst.getByText("Evidence, step by step").waitFor();
  await shot(analyst, "06-evidence");
  await analyst.keyboard.press("Escape");

  await analyst.getByRole("tab", { name: "Risk" }).click();
  await analyst.getByRole("group", { name: /Risk matrix/ }).waitFor();
  await analyst.getByText("Risk after controls").first().waitFor();
  await shot(analyst, "07-risk-matrix");

  await analyst.getByRole("tab", { name: "Controls" }).click();
  await analyst.getByText(/Controls of /).waitFor();
  await shot(analyst, "08-controls");

  await analyst.getByRole("tab", { name: "Review" }).click();
  await analyst.getByRole("button", { name: "Submit for review" }).click();
  await analyst.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
  await analyst.getByText("In review").first().waitFor();
  await shot(analyst, "09-review-submitted");

  // The administrator's view.
  const admin = await open("seed-admin");
  await signIn(admin, "seed-admin");
  await admin.getByRole("navigation").getByText("Reviews").click();
  await admin.getByRole("button", { name: /^Approve/ }).first().waitFor();
  await shot(admin, "10-review-queue");

  await admin.getByRole("navigation").getByText("Admin & audit").click();
  await admin.getByRole("button", { name: "Verify the log" }).click();
  await admin.getByText("The log is intact").waitFor();
  await shot(admin, "11-audit-log");

  // A phone-sized view of the same product.
  const phone = await open("seed-viewer", 390, 800);
  await signIn(phone, "seed-viewer");
  await shot(phone, "12-phone");
} finally {
  await stack.stop();
}
