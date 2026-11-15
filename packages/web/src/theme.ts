import { createTheme } from "@mantine/core";
import type { Severity } from "@policytwin/shared";

/**
 * Owner: account 3. Design tokens: every colour, size and label scale the UI uses lives here, so
 * a screen never invents its own. Colour names are Mantine palette names.
 */

export const SEVERITY_COLOR: Record<Severity, string> = {
  low: "teal",
  medium: "yellow",
  high: "orange",
  critical: "red",
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

export type VersionStatus = "draft" | "submitted" | "approved" | "rejected";

export const STATUS_COLOR: Record<VersionStatus, string> = {
  draft: "gray",
  submitted: "blue",
  approved: "green",
  rejected: "red",
};

export const STATUS_LABEL: Record<VersionStatus, string> = {
  draft: "Draft",
  submitted: "In review",
  approved: "Approved",
  rejected: "Rejected",
};

/** Colours for the diagram canvas (Cytoscape cannot read CSS variables, so they are listed here). */
export const DIAGRAM_COLOR = {
  process: "#4c6ef5",
  datastore: "#12b886",
  external: "#868e96",
  boundary: "#f59f00",
  flowSecure: "#51cf66",
  flowInsecure: "#fa5252",
  selected: "#fab005",
} as const;

export const tokens = {
  radius: "md",
  /** Widest comfortable reading width for forms and prose. */
  formWidth: 520,
  navbarWidth: 232,
  headerHeight: 56,
  /** Minimum touch target in pixels (WCAG 2.5.8 asks for 24, platforms recommend 44). */
  touchTarget: 36,
} as const;

export const theme = createTheme({
  primaryColor: "indigo",
  defaultRadius: tokens.radius,
  fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  headings: { fontWeight: "650" },
  components: {
    Paper: { defaultProps: { withBorder: true } },
    Badge: { defaultProps: { radius: "sm" } },
    Button: { defaultProps: { radius: "md" } },
    Modal: { defaultProps: { centered: true, overlayProps: { backgroundOpacity: 0.55, blur: 2 } } },
    Table: { defaultProps: { verticalSpacing: "xs", highlightOnHover: true } },
    TextInput: { defaultProps: { size: "sm" } },
    Select: { defaultProps: { size: "sm", allowDeselect: false } },
  },
  other: tokens,
});
