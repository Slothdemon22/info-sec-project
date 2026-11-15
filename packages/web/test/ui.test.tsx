// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { EmptyState, PageHeader, SeverityBadge, StatCard, StatusBadge } from "../src/components/ui";
import { renderUi } from "./utils";

describe("SeverityBadge", () => {
  it("shows the label and, when given, the score", () => {
    renderUi(<><SeverityBadge severity="critical" score={20} /><SeverityBadge severity="low" /></>);
    expect(screen.getByText("Critical (20)")).toBeTruthy();
    expect(screen.getByText("Low")).toBeTruthy();
  });
});

describe("StatusBadge", () => {
  it("translates known statuses and passes unknown ones through", () => {
    renderUi(<><StatusBadge status="submitted" /><StatusBadge status="approved" /><StatusBadge status="archived" /></>);
    expect(screen.getByText("In review")).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("archived")).toBeTruthy();
  });
});

describe("PageHeader", () => {
  it("renders the title as the page's main heading, with subtitle and actions", () => {
    renderUi(<PageHeader title="Models" subtitle="Everything you can see" actions={<button>New</button>} />);
    expect(screen.getByRole("heading", { level: 2, name: "Models" })).toBeTruthy();
    expect(screen.getByText("Everything you can see")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New" })).toBeTruthy();
  });

  it("works with only a title", () => {
    renderUi(<PageHeader title="Only title" />);
    expect(screen.getByRole("heading", { name: "Only title" })).toBeTruthy();
  });
});

describe("StatCard", () => {
  it("shows a label and a value", () => {
    renderUi(<StatCard label="Threats" value={7} />);
    expect(screen.getByText("Threats")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
  });
});

describe("EmptyState", () => {
  it("announces itself as a status and offers the action", () => {
    const onAction = vi.fn();
    renderUi(<EmptyState title="No models yet" text="Create one to begin." actionLabel="Create model" onAction={onAction} />);
    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create model" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("shows no button unless both a label and a handler are given", () => {
    renderUi(<EmptyState title="Nothing here" actionLabel="Go" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
