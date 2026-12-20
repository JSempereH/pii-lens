import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ExtendedState } from "../core/ner/extended";
import { useExtended } from "../hooks/useExtended";
import { ExtendedPanel } from "./ExtendedPanel";

const noDetect = vi.fn().mockResolvedValue([]);

describe("extended detection in the desktop app", () => {
  it("is unavailable in a browser", async () => {
    const { result } = renderHook(() => useExtended());
    await waitFor(() => {
      expect(result.current.status.state).toBe("unavailable");
    });
    expect(result.current.detector).toBeNull();
  });

  it("polls while the model loads, then offers a detector that the switch turns off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const states: ExtendedState[] = [{ state: "loading" }, { state: "ready" }];
    const status = vi.fn(() => Promise.resolve(states.shift() ?? { state: "ready" as const }));
    const { result } = renderHook(() => useExtended(status, noDetect));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(result.current.status.state).toBe("ready");
    expect(result.current.enabled).toBe(true);
    expect(result.current.detector?.id).toBe("model.extended");
    act(() => {
      result.current.setEnabled(false);
    });
    expect(result.current.detector).toBeNull();
    expect(window.localStorage.getItem("pii-lens.extended")).toBe("off");
    window.localStorage.removeItem("pii-lens.extended");
    vi.useRealTimers();
  });

  it("says where the model files go when they are missing", () => {
    render(
      <ExtendedPanel
        extended={{
          status: { state: "missing", dir: "/home/u/.local/share/x/models/g" },
          enabled: true,
          setEnabled: vi.fn(),
          detector: null,
        }}
      />,
    );
    expect(screen.getByTestId("extended-missing")).toHaveTextContent(
      "make desktop-model in the PII Lens folder; it puts them in /home/u/.local/share/x/models/g",
    );
    expect(screen.queryByTestId("extended-switch")).toBeNull();
  });

  it("shows the switch once the model is ready", () => {
    const setEnabled = vi.fn();
    render(
      <ExtendedPanel
        extended={{ status: { state: "ready" }, enabled: true, setEnabled, detector: null }}
      />,
    );
    fireEvent.click(screen.getByTestId("extended-switch"));
    expect(setEnabled).toHaveBeenCalledWith(false);
  });

  it("reports a failed load", () => {
    render(
      <ExtendedPanel
        extended={{
          status: { state: "failed", message: "does not match the pinned SHA-256" },
          enabled: true,
          setEnabled: vi.fn(),
          detector: null,
        }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("does not match the pinned SHA-256");
  });
});
