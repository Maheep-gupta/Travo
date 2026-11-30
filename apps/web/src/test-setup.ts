// Setup for the "dom" vitest project. Vitest globals are off, so Testing
// Library cannot register its own cleanup; do it here, and start every test
// with empty storage so stored alerts never leak between tests.
import { afterEach, beforeAll, expect } from "vitest";
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import * as axeMatchers from "vitest-axe/matchers";

// `expect(await axe(el)).toHaveNoViolations()`. vitest-axe's own type
// augmentation targets the pre-1.0 `Vi` namespace, so declare it here.
expect.extend(axeMatchers);
declare module "vitest" {
  interface Matchers<R = void | Promise<void>> {
    toHaveNoViolations(): R;
  }
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.title = "";
});

// Each file's first render and role query paid a one-time warm-up (React DOM,
// Testing Library's role and name computation) inside its first test: 25.8 s
// under load against a 15 s test ceiling (P2-7). Pay it here, under the hook
// timeout raised for this hook alone, so no test's time includes it and no
// other hook gets the extra headroom.
beforeAll(async () => {
  render(createElement("main", null, createElement("h1", null, "Warm"), createElement("button", { type: "button" }, "Go"), createElement("input", { "aria-label": "Field" })));
  await screen.findByRole("heading", { name: "Warm" });
  screen.getByRole("button", { name: "Go" });
  screen.getByRole("textbox", { name: "Field" });
  screen.queryAllByRole("region");
  cleanup();
}, 30_000);
