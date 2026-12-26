import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDocx } from "../core/docx/fixture";
import { DEFAULT_MASK_CONFIG } from "../core/mask/config";
import type { Detector } from "../core/detector";
import type { EntityType } from "../core/types";
import type { BatchWork } from "../hooks/useBatch";
import { BatchPanel } from "./BatchPanel";

const SLOW = { timeout: 8000 };
const NOTHING: ReadonlySet<EntityType> = new Set();
const RULES_ONLY: BatchWork = { detectors: [], allow: [] };
let saved: Blob[] = [];

beforeEach(() => {
  saved = [];
  Object.assign(URL, {
    createObjectURL: (b: Blob) => {
      saved.push(b);
      return "blob:x";
    },
    revokeObjectURL: () => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const panel = (work = RULES_ONLY, paused = false) => (
  <BatchPanel
    work={work}
    paused={paused}
    config={DEFAULT_MASK_CONFIG}
    leave={NOTHING}
    profile="Publish"
    seed="x"
    audit={{
      versions: { app: "1", rules: "2" },
      userTerms: 0,
      manualTerms: 0,
      substituteSeedUsed: false,
    }}
  />
);
const add = (...files: File[]): void => {
  fireEvent.change(screen.getByLabelText("Add files to the batch"), { target: { files } });
};
const exportButton = () => screen.getByRole("button", { name: /documents into a ZIP/ });
const item = (name: string): HTMLElement => {
  const found = screen.getAllByTestId("batch-item").find((i) => i.textContent.includes(name));
  if (!found) throw new Error(`no ${name}`);
  return found;
};

describe("batch of documents", () => {
  it("exports only when every document was reviewed or accepted", async () => {
    render(panel());
    add(
      new File(["Correo ana.ruiz@example.org y DNI 12345678Z."], "ana ruiz.txt"),
      new File(["Nada que ver."], "vacio.txt"),
      new File([buildDocx()], "letter.docx"),
      new File(["x"], "hoja.xlsx"),
    );
    await waitFor(() => {
      expect(item("letter.docx")).toHaveTextContent(/candidates/);
    }, SLOW);
    expect(screen.getByTestId("batch-skipped")).toHaveTextContent("hoja.xlsx");
    expect(exportButton()).toBeDisabled();

    // One reviewed value by value.
    fireEvent.click(screen.getByRole("button", { name: "Review ana ruiz.txt" }));
    const review = within(screen.getByTestId("batch-review"));
    fireEvent.click(review.getByRole("button", { name: "Leave ana.ruiz@example.org visible" }));
    fireEvent.click(review.getByRole("button", { name: "Mask 12345678Z" }));
    expect(item("ana ruiz.txt")).toHaveAttribute("data-ready", "true");
    // One where nothing was found is not taken for reviewed.
    expect(item("vacio.txt")).toHaveAttribute("data-ready", "false");
    expect(exportButton()).toBeDisabled();
    fireEvent.click(within(item("vacio.txt")).getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /^Accept the 1 left/ }));
    expect(exportButton()).toBeEnabled();

    fireEvent.click(exportButton());
    expect(await screen.findByTestId("batch-outcome", {}, SLOW)).toHaveTextContent(
      "3 documents redacted",
    );
    const zip = unzipSync(new Uint8Array((await saved[0]?.arrayBuffer()) ?? new ArrayBuffer(0)));
    expect(Object.keys(zip).sort()).toEqual([
      "audit/ana ruiz.redacted.txt.json",
      "audit/letter.redacted.docx.json",
      "audit/vacio.redacted.txt.json",
      "certificate.html",
      "documents/ana ruiz.redacted.txt",
      "documents/letter.redacted.docx",
      "documents/vacio.redacted.txt",
    ]);
    const read = (name: string): string => strFromU8(zip[name] ?? new Uint8Array());
    expect(read("documents/ana ruiz.redacted.txt")).toBe(
      "Correo ana.ruiz@example.org y DNI [ID_NUMBER_1].",
    );
    const records = read("certificate.html") + read("audit/ana ruiz.redacted.txt.json");
    expect(records).not.toMatch(/12345678|ana\.ruiz@/);
  });

  it("analyses again, and asks again, when the detectors change", async () => {
    const view = render(panel());
    add(new File(["Vive en Lugo."], "a.txt"));
    await waitFor(() => {
      expect(item("a.txt")).toHaveTextContent("0 candidates");
    }, SLOW);
    fireEvent.click(within(item("a.txt")).getByRole("checkbox"));
    expect(exportButton()).toBeEnabled();

    const lugo: Detector = {
      id: "x",
      kind: "model",
      version: "1",
      detect: () =>
        Promise.resolve([
          { start: 8, end: 12, type: "ADDRESS", detector: "model", score: 0.9, status: "pending" },
        ]),
    };
    view.rerender(panel({ detectors: [lugo], allow: [] }));
    expect(exportButton()).toBeDisabled();
    await waitFor(() => {
      expect(item("a.txt")).toHaveTextContent("1 candidates, 1 to review");
    }, SLOW);
    expect(exportButton()).toBeDisabled();
  });

  it("waits for a model that is loading, and says which document failed", async () => {
    const view = render(panel(RULES_ONLY, true));
    add(new File(["not a zip"], "broken.docx"));
    expect(await screen.findByText(/Waiting for the model/)).toBeInTheDocument();
    expect(item("broken.docx")).toHaveTextContent("Waiting");
    view.rerender(panel());
    await waitFor(() => {
      expect(item("broken.docx")).toHaveTextContent(/Could not be read: This is not a valid/);
    }, SLOW);
    expect(exportButton()).toBeDisabled();
  });
});
