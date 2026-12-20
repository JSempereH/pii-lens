import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Opened } from "../core/open-file";
import { useDocumentSession } from "./useDocumentSession";

const pending = new Map<string, (o: Opened) => void>();
vi.mock("../core/open-file", () => ({
  openFile: (file: File) =>
    new Promise<Opened>((resolve) => {
      pending.set(file.name, resolve);
    }),
}));

describe("useDocumentSession", () => {
  it("a file opened while another is still read replaces it, and the older one is ignored", async () => {
    const onText = vi.fn();
    const { result } = renderHook(() => useDocumentSession({ onText, onOpened: vi.fn() }));
    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.open(new File(["a"], "first.txt"));
    });
    act(() => {
      second = result.current.open(new File(["b"], "second.txt"));
    });
    await act(async () => {
      pending.get("second.txt")?.({ kind: "text", name: "second.txt", text: "second" });
      await second;
    });
    expect(result.current.busy).toBe(false);
    await act(async () => {
      pending.get("first.txt")?.({ kind: "text", name: "first.txt", text: "first" });
      await first;
    });
    expect(onText.mock.calls.map((c) => c[0] as string)).toEqual(["second"]);
    expect(result.current.busy).toBe(false);
  });
});
