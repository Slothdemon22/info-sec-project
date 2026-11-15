import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { render } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { theme } from "../src/theme";

/** Renders a component inside the app theme and an in-memory router. */
export function renderUi(ui: ReactElement, route = "/") {
  return render(
    <MantineProvider theme={theme} env="test">
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </MantineProvider>,
  );
}
