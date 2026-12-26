import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workspace } from "./Workspace";

/** Stands in for the native side: the model files are not installed, so only the rules run. */
function pretendDesktop(): void {
  vi.stubGlobal("__TAURI_INTERNALS__", {
    invoke: () => Promise.resolve({ state: "missing", dir: "/models" }),
  });
}

async function open(text: string): Promise<void> {
  render(<Workspace />);
  fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: text } });
  await screen.findAllByTestId("candidate");
}
const metric = (name: string) => screen.getByTestId(`metric-${name}`).textContent;
const row = (value: RegExp) => {
  const found = screen
    .getAllByTestId("candidate")
    .find((r) => value.test(r.querySelector("[title]")?.textContent ?? ""));
  if (!found) throw new Error(`no candidate ${String(value)}`);
  return found;
};
const TEXT = "Mail a@b.co, a@b.co or c@d.org. Tel +34 612 345 678.";

describe("candidate review in the desktop app", () => {
  beforeEach(pretendDesktop);
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("counts values, mentions and types", async () => {
    await open(TEXT);
    expect(metric("terms")).toBe("3");
    expect(metric("pending")).toBe("3");
    expect(screen.getByTestId("candidate-metrics")).toHaveTextContent("4 mentions");
    expect(screen.getByRole("button", { name: "Email 2" })).toBeInTheDocument();
    expect(row(/a@b\.co/)).toHaveTextContent("2 mentions");
  });

  it("leaves every mention of a value visible with one click, and undoes it", async () => {
    await open(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Leave a@b.co visible" }));
    expect(screen.getByTestId("masked-output")).toHaveTextContent("Mail a@b.co, a@b.co or [EMAIL_");
    expect(metric("visible")).toBe("1");
    expect(metric("pending")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByTestId("masked-output")).not.toHaveTextContent("a@b.co");
    expect(metric("pending")).toBe("3");
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  });

  it("undoes changes made elsewhere on the page one by one, last one first", async () => {
    await open(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Leave a@b.co visible" }));
    const phone = screen
      .getAllByTestId("finding")
      .find((f) => f.textContent.includes("+34 612 345 678"));
    if (!phone) throw new Error("no phone");
    fireEvent.click(within(phone).getByRole("button"));
    expect(metric("visible")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(metric("visible")).toBe("1");
    expect(screen.getByTestId("masked-output")).toHaveTextContent("a@b.co");
  });

  it("is quick with the keyboard: decide and go on with the next one", async () => {
    await open(TEXT);
    const first = screen.getAllByTestId("candidate")[0];
    if (!first) throw new Error("no rows");
    first.focus();
    fireEvent.keyDown(first, { key: "m" });
    expect(metric("masked")).toBe("1");
    await waitFor(() => {
      expect(screen.getAllByTestId("candidate")[0]).toHaveFocus();
    });
    const next = screen.getAllByTestId("candidate")[0];
    if (next) fireEvent.keyDown(next, { key: "l" });
    expect(metric("visible")).toBe("1");
    expect(screen.getByTestId("review-progress")).toHaveTextContent("2 of 3 reviewed");
  });

  it("filters by type and text, and decides on what is filtered", async () => {
    await open(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Email 2" }));
    expect(screen.getAllByTestId("candidate")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Leave these 2 visible" }));
    expect(screen.getByTestId("masked-output")).toHaveTextContent(
      "Mail a@b.co, a@b.co or c@d.org. Tel [PHONE_1].",
    );
    fireEvent.click(
      within(screen.getByTestId("candidates")).getByRole("button", { name: "All 3" }),
    );
    fireEvent.change(screen.getByLabelText("Search candidates"), { target: { value: "C@D" } });
    expect(screen.getAllByTestId("candidate")).toHaveLength(1);
    expect(row(/c@d\.org/)).toHaveTextContent("Left visible.");
  });
});

it("is not shown in the browser version", async () => {
  render(<Workspace />);
  fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: TEXT } });
  await screen.findAllByTestId("highlight");
  expect(screen.queryByTestId("candidates")).not.toBeInTheDocument();
});
