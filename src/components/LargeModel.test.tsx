import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NerClient, type WorkerLike } from "../core/ner/client";
import type { WorkerRequest, WorkerResponse } from "../core/ner/protocol";
import { Workspace } from "./Workspace";

class ManualWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: WorkerRequest[] = [];
  postMessage(message: WorkerRequest): void {
    this.sent.push(message);
  }
  terminate(): void {
    this.sent.length = 0;
  }
  reply(message: WorkerResponse): void {
    act(() => {
      this.onmessage?.({ data: message } as MessageEvent<WorkerResponse>);
    });
  }
  /** The id of the last analysis asked for. */
  get last(): number {
    const m = this.sent.findLast((x) => x.kind === "detect");
    return m?.kind === "detect" ? m.id : -1;
  }
}

function setup() {
  const small = new ManualWorker();
  const large = new ManualWorker();
  render(
    <Workspace nerClient={new NerClient(() => small)} largeClient={new NerClient(() => large)} />,
  );
  return { small, large };
}
const type = (value: string): void => {
  fireEvent.change(screen.getByLabelText("Text to analyze"), { target: { value } });
};
const TEXT = "Hola maria.";

describe("warning that names are not looked for", () => {
  it("stands by the result until the model is on, and turns it on", async () => {
    const { small } = setup();
    expect(screen.queryByTestId("names-warning")).toBeNull();
    type(TEXT);
    expect(await screen.findByTestId("names-warning")).toHaveTextContent(
      /most names are not hidden/i,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Look for names \(downloads 138 MB/ }));
    expect(small.sent).toEqual([{ kind: "load" }]);
    expect(screen.getByTestId("names-warning")).toHaveTextContent(/not hidden yet/i);
    small.reply({ kind: "ready" });
    expect(screen.queryByTestId("names-warning")).toBeNull();
  });
});

describe("larger model in the browser", () => {
  it("shows its progress, and nothing can be copied before it has finished", async () => {
    const { large } = setup();
    type(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Download the larger model (411 MB)" }));
    large.reply({ kind: "ready" });
    await waitFor(() => {
      expect(large.last).toBeGreaterThan(0);
    });
    const id = large.last;
    large.reply({ kind: "piece", id, done: 1, total: 3, secondsLeft: 12 });
    expect(screen.getByTestId("large-model-progress")).toHaveTextContent(
      "Reading the text: part 2 of 3. About 12 s left.",
    );
    const copy = screen.getByRole("button", { name: "Copy" });
    expect(copy).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download .txt" })).toBeDisabled();

    large.reply({
      kind: "result",
      id,
      spans: [
        { start: 5, end: 10, type: "PERSON", detector: "model", score: 0.9, status: "pending" },
      ],
    });
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent("Hola [PERSON_1].");
    });
    expect(copy).toBeEnabled();
    expect(screen.queryByTestId("large-model-progress")).toBeNull();
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent("Rules and language model");
  });

  it("can be turned off while it reads, which gives back what the rules found", async () => {
    const { large } = setup();
    type(TEXT);
    fireEvent.click(screen.getByRole("button", { name: /download the larger model/i }));
    large.reply({ kind: "ready" });
    await waitFor(() => {
      expect(large.last).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getByRole("button", { name: "Turn off the larger model" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
    });
    expect(screen.queryByText(/Detection failed/)).toBeNull();
    expect(screen.getByTestId("names-warning")).toBeInTheDocument();
  });
});
