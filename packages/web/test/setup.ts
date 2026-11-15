import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

/**
 * Shared setup for component tests. Import it first in every jsdom test file, together with the
 * `// @vitest-environment jsdom` comment at the top of that file.
 * jsdom lacks a few browser APIs that Mantine uses, so they are stubbed here.
 */

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;

window.HTMLElement.prototype.scrollIntoView = () => undefined;

afterEach(() => {
  cleanup();
});
