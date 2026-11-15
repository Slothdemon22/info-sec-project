import { describe, expect, it } from "vitest";
import { DIAGRAM_COLOR, SEVERITY_COLOR, SEVERITY_LABEL, STATUS_COLOR, STATUS_LABEL, theme, tokens } from "../src/theme";

const SEVERITIES = ["low", "medium", "high", "critical"] as const;
const STATUSES = ["draft", "submitted", "approved", "rejected"] as const;

describe("design tokens", () => {
  it("give every severity a colour and a label, each colour different", () => {
    expect(Object.keys(SEVERITY_COLOR).sort()).toEqual([...SEVERITIES].sort());
    expect(Object.keys(SEVERITY_LABEL).sort()).toEqual([...SEVERITIES].sort());
    expect(new Set(Object.values(SEVERITY_COLOR)).size).toBe(SEVERITIES.length);
  });

  it("run severity from calm to alarming", () => {
    expect(SEVERITIES.map((s) => SEVERITY_COLOR[s])).toEqual(["teal", "yellow", "orange", "red"]);
  });

  it("give every review status a colour and a plain-language label", () => {
    expect(Object.keys(STATUS_COLOR).sort()).toEqual([...STATUSES].sort());
    expect(STATUS_LABEL.submitted).toBe("In review");
    expect(new Set(Object.values(STATUS_COLOR)).size).toBe(STATUSES.length);
  });

  it("list diagram colours as hex values", () => {
    for (const value of Object.values(DIAGRAM_COLOR)) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("keep touch targets at least 24 pixels, the WCAG minimum", () => {
    expect(tokens.touchTarget).toBeGreaterThanOrEqual(24);
  });

  it("configure the shared theme", () => {
    expect(theme.primaryColor).toBe("indigo");
    expect(theme.other).toBe(tokens);
    expect(theme.components?.Paper?.defaultProps).toMatchObject({ withBorder: true });
  });
});
