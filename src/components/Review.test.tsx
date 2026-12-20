import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Workspace } from "./Workspace";

function type(text: string): void {
  fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: text } });
}

function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("expected at least one element");
  return item;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("manual review", () => {
  it("ignores a finding everywhere, leaves it unmasked, and can restore it", async () => {
    render(<Workspace />);
    type("Write to a@example.org or A@example.org or b@example.org");
    await screen.findAllByTestId("highlight");
    expect(screen.getByTestId("masked-output")).toHaveTextContent(
      "Write to [EMAIL_1] or [EMAIL_1] or [EMAIL_2]",
    );

    fireEvent.click(first(screen.getAllByRole("button", { name: /^ignore a@example\.org/i })));
    expect(screen.getByTestId("masked-output")).toHaveTextContent(
      "Write to a@example.org or A@example.org or [EMAIL_1]",
    );
    expect(screen.getByTestId("status")).toHaveTextContent("1 finding");
    const ignoredRows = screen
      .getAllByTestId("finding")
      .filter((r) => r.dataset.status === "rejected");
    expect(ignoredRows).toHaveLength(2);
    expect(
      screen.getAllByTestId("highlight").filter((h) => h.dataset.status === "rejected"),
    ).toHaveLength(2);

    fireEvent.click(within(first(ignoredRows)).getByRole("button", { name: /mask again/i }));
    expect(screen.getByTestId("masked-output")).toHaveTextContent(
      "Write to [EMAIL_1] or [EMAIL_1] or [EMAIL_2]",
    );
  });

  it("marks a selection as a term that is masked everywhere", async () => {
    render(<Workspace />);
    type("Project Falcon is secret. Ask about project falcon.");
    await screen.findByTestId("masked-output");
    const box = screen.getByLabelText<HTMLTextAreaElement>(/text to analyze/i);
    box.setSelectionRange(0, 14);
    fireEvent.select(box);

    fireEvent.click(screen.getByRole("button", { name: /mark “project falcon”/i }));
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent(
        "[CUSTOM_1] is secret. Ask about [CUSTOM_1].",
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /remove project falcon/i }));
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent("Project Falcon is secret");
    });
  });

  it("applies a list of terms", async () => {
    render(<Workspace />);
    type("Acme Retail hired Kowalski.");
    await screen.findByTestId("masked-output");
    fireEvent.change(screen.getByLabelText(/always mask these terms/i), {
      target: { value: "Acme Retail\nKowalski" },
    });
    fireEvent.click(screen.getByRole("button", { name: /apply list \(2\)/i }));
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent("[CUSTOM_1] hired [CUSTOM_2].");
    });
  });

  it("substitutes consistently and never outputs the original", async () => {
    render(<Workspace />);
    type("Mail a@example.org and a@example.org then b@example.org");
    await screen.findAllByTestId("highlight");
    fireEvent.change(screen.getByLabelText(/masking for email/i), {
      target: { value: "substitute" },
    });
    const out = screen.getByTestId("masked-output").textContent;
    const fakes = out.match(/[a-z.]+\d*@example\.org/g) ?? [];
    expect(fakes).toHaveLength(3);
    expect(fakes[0]).toBe(fakes[1]);
    expect(fakes[2]).not.toBe(fakes[0]);
    expect(out).not.toContain("a@example.org and");
    expect(screen.getByText(/never stored/i)).toBeInTheDocument();
  });

  it("exports an audit report without any original value", async () => {
    const blobs: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: (b: Blob) => {
        blobs.push(b);
        return "blob:x";
      },
      revokeObjectURL: () => undefined,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    render(<Workspace />);
    type("Call +34 612 345 678 or mail maria@example.org");
    await screen.findAllByTestId("highlight");
    fireEvent.click(screen.getByRole("button", { name: /export audit/i }));
    expect(blobs).toHaveLength(1);
    const json = await blobs[0]?.text();
    const report = JSON.parse(json ?? "{}") as { summary: { findings: number }; schema: string };
    expect(report.schema).toBe("pii-lens.audit.v1");
    expect(report.summary.findings).toBe(2);
    expect(json).not.toContain("maria");
    expect(json).not.toContain("612");
  });

  it("shows a re-identification check that reacts to review decisions", async () => {
    render(<Workspace />);
    type("Mail a@example.org please");
    await screen.findAllByTestId("highlight");
    expect(screen.getByTestId("risk-level")).toHaveAttribute("data-level", "low");
    expect(screen.getByTestId("risk-level")).toHaveTextContent(/names not checked/i);
    expect(screen.getByTestId("risk-panel")).toHaveTextContent(/not a probability/i);

    fireEvent.click(first(screen.getAllByRole("button", { name: /^ignore a@example\.org/i })));
    expect(screen.getByTestId("risk-level")).toHaveAttribute("data-level", "high");
    expect(screen.getByTestId("risk-panel")).toHaveTextContent(/direct identifier/i);
  });
});
