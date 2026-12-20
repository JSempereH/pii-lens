import { afterEach, describe, expect, it } from "vitest";
import { extendedStatus, isDesktop, where } from "./desktop";

describe("desktop or browser", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  it("is the browser by default: no native calls, the wording says tab and browser", async () => {
    expect(isDesktop()).toBe(false);
    expect(await extendedStatus()).toEqual({ state: "unavailable" });
    expect(where()).toEqual({
      place: "this tab",
      store: "this browser",
      badge: "Runs 100% in your browser",
    });
  });

  it("says window, app and computer in the desktop app", () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    expect(isDesktop()).toBe(true);
    expect(where().badge).toBe("Runs 100% on this computer");
    expect(where().place).toBe("this window");
  });
});
