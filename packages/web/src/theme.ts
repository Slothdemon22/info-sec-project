import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from "@mantine/core";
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

/**
 * The look shared with the front page: warm paper, ink text and one crimson accent. Severity and
 * status keep their own colours so a finding reads the same everywhere.
 */
export const PALETTE = {
  paper: "#f4f4f2",
  card: "#ffffff",
  ink: "#111214",
  ink2: "#464a50",
  muted: "#5f5f65",
  crimson: "#9c1220",
  blush: "#ffd9dc",
  green: "#1b7030",
  grey: "#8a8d93",
} as const;

const CRIMSON: MantineColorsTuple = ["#fff0f1", "#ffd9dc", "#f8b4ba", "#ef8a93", "#e0606c", "#c73a48", "#9c1220", "#82101b", "#690d16", "#4f0a10"];

/** Colours for the diagram canvas (Cytoscape cannot read CSS variables, so they are listed here). */
export const DIAGRAM_COLOR = {
  process: PALETTE.ink,
  datastore: PALETTE.green,
  external: PALETTE.grey,
  boundary: PALETTE.crimson,
  flowSecure: PALETTE.ink2,
  flowInsecure: "#d9480f",
  selected: "#f59f00",
} as const;

export const tokens = {
  radius: "sm",
  /** Widest comfortable reading width for forms and prose. */
  formWidth: 520,
  navbarWidth: 232,
  headerHeight: 64,
  /** Minimum touch target in pixels (WCAG 2.5.8 asks for 24, platforms recommend 44). */
  touchTarget: 36,
} as const;

/** The page is warm paper rather than white, so white cards stand out on it as they do on the front page. */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-body": PALETTE.paper,
    "--mantine-color-text": PALETTE.ink,
    "--mantine-color-dimmed": PALETTE.muted,
    "--mantine-color-default-border": "rgba(0, 0, 0, 0.12)",
    "--mantine-color-placeholder": "#8a8d93",
  },
  dark: {},
});

export const theme = createTheme({
  colors: { crimson: CRIMSON },
  primaryColor: "crimson",
  primaryShade: 6,
  black: PALETTE.ink,
  autoContrast: true,
  defaultRadius: tokens.radius,
  radius: { xs: "2px", sm: "4px", md: "8px", lg: "14px", xl: "999px" },
  fontFamily: 'Switzer, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  headings: { fontFamily: 'Switzer, ui-sans-serif, system-ui, sans-serif', fontWeight: "600" },
  components: {
    Paper: { defaultProps: { withBorder: true, radius: "lg" } },
    Badge: { defaultProps: { radius: "xl", variant: "light" } },
    // Square buttons and fields, as on the front page.
    Button: { defaultProps: { radius: 0 } },
    ActionIcon: { defaultProps: { radius: 0 } },
    TextInput: { defaultProps: { size: "sm", radius: 0 } },
    PasswordInput: { defaultProps: { radius: 0 } },
    Textarea: { defaultProps: { radius: 0 } },
    NumberInput: { defaultProps: { radius: 0 } },
    Select: { defaultProps: { size: "sm", allowDeselect: false, radius: 0 } },
    SegmentedControl: { defaultProps: { radius: 0 } },
    Modal: { defaultProps: { centered: true, radius: "lg", overlayProps: { backgroundOpacity: 0.4, blur: 3 } } },
    Menu: { defaultProps: { radius: "md", shadow: "lg" } },
    Table: { defaultProps: { verticalSpacing: "sm", highlightOnHover: true } },
    Alert: { defaultProps: { radius: 0 } },
    Tabs: { defaultProps: { color: "crimson" } },
  },
  other: tokens,
});
