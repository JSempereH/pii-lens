import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { unzipSync, strFromU8 } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDocx, FIXTURE_SECRETS } from "../core/docx/fixture";
import { Workspace } from "./Workspace";

/** The first document test also pays for the dynamic import of the docx module. */
const SLOW = { timeout: 8000 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(name: string, bytes: Uint8Array<ArrayBuffer>): void {
  const input = screen.getByLabelText<HTMLInputElement>("Open a file");
  fireEvent.change(input, { target: { files: [new File([bytes], name)] } });
}

describe("document mode (docx)", () => {
  it("opens a docx, makes the text read-only, detects across runs, and exports a verified file", async () => {
    const blobs: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: (b: Blob) => {
        blobs.push(b);
        return "blob:x";
      },
      revokeObjectURL: () => undefined,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    render(<Workspace />);
    open("letter.docx", buildDocx());
    expect(await screen.findByTestId("document-panel", {}, SLOW)).toHaveTextContent("letter.docx");
    expect(screen.getByLabelText(/text to analyze/i)).toHaveAttribute("readonly");
    expect(screen.getByTestId("document-panel")).toHaveTextContent(/tracked deletion/);
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent("Mail [EMAIL_1] now.");
    }, SLOW);

    fireEvent.click(screen.getByRole("button", { name: /redact as \.docx/i }));
    const result = await screen.findByTestId("redaction-result", {}, SLOW);
    expect(result).toHaveTextContent(/verified/i);

    fireEvent.click(screen.getByRole("button", { name: /download letter\.redacted\.docx/i }));
    expect(click).toHaveBeenCalled();
    const files = unzipSync(new Uint8Array((await blobs[0]?.arrayBuffer()) ?? new ArrayBuffer(0)));
    const all = Object.values(files)
      .map((b) => strFromU8(b))
      .join("\n");
    expect(all).not.toContain(FIXTURE_SECRETS.splitEmail);
    expect(all).not.toContain(FIXTURE_SECRETS.creator);
  });

  it("drops the export result when a review decision changes, and can be closed", async () => {
    render(<Workspace />);
    open("letter.docx", buildDocx());
    await screen.findByTestId("document-panel", {}, SLOW);
    await waitFor(() => {
      expect(screen.getAllByTestId("finding").length).toBeGreaterThan(0);
    }, SLOW);
    fireEvent.click(screen.getByRole("button", { name: /redact as \.docx/i }));
    await screen.findByTestId("redaction-result", {}, SLOW);

    const ignore = screen.getAllByRole("button", { name: /^ignore /i })[0];
    if (!ignore) throw new Error("no finding to ignore");
    fireEvent.click(ignore);
    await waitFor(() => {
      expect(screen.queryByTestId("redaction-result")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("document-panel")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/text to analyze/i)).not.toHaveAttribute("readonly");
  });

  it("explains a file that cannot be opened", async () => {
    render(<Workspace />);
    open("broken.docx", new Uint8Array([1, 2, 3]));
    expect(await screen.findByTestId("open-error", {}, SLOW)).toHaveTextContent(
      /not a valid \.docx/i,
    );
    expect(screen.queryByTestId("document-panel")).not.toBeInTheDocument();
  });

  it("rejects unsupported file types", async () => {
    render(<Workspace />);
    open("archive.zip", new Uint8Array([1]));
    expect(await screen.findByTestId("open-error", {}, SLOW)).toHaveTextContent(
      /\.txt, \.docx, \.pdf and images/,
    );
  });

  it("opens a plain text file into the editable box", async () => {
    render(<Workspace />);
    const input = screen.getByLabelText<HTMLInputElement>("Open a file");
    fireEvent.change(input, {
      target: { files: [new File(["Mail a@example.org"], "n.txt", { type: "text/plain" })] },
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/text to analyze/i)).toHaveValue("Mail a@example.org");
    });
    expect(screen.queryByTestId("document-panel")).not.toBeInTheDocument();
  });
});
