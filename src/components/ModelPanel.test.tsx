import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NerClient, type WorkerLike } from "../core/ner/client";
import type { WorkerRequest, WorkerResponse } from "../core/ner/protocol";
import type { Span } from "../core/types";
import { Workspace } from "./Workspace";

class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: WorkerRequest[] = [];
  terminated = false;
  /** Spans returned for every detect request. */
  answer: readonly Span[] = [];
  postMessage(message: WorkerRequest): void {
    this.sent.push(message);
    if (message.kind === "detect") {
      const id = message.id;
      queueMicrotask(() => {
        this.reply({ kind: "result", id, spans: this.answer });
      });
    }
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(message: WorkerResponse): void {
    act(() => {
      this.onmessage?.({ data: message } as MessageEvent<WorkerResponse>);
    });
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = new NerClient(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  render(<Workspace nerClient={client} />);
  return { client, workers };
}

describe("language model panel", () => {
  it("is optional and offline until the user opts in", () => {
    const { workers } = setup();
    const panel = screen.getByTestId("model-panel");
    expect(panel).toHaveTextContent(/downloads about 138 MB once from huggingface\.co/i);
    expect(panel).toHaveTextContent(/your text is never sent anywhere/i);
    expect(screen.getByRole("button", { name: /download and turn on/i })).toBeEnabled();
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent("Rules layer only");
    expect(workers).toHaveLength(0);
  });

  it("states the model, license and its limits", () => {
    setup();
    const panel = screen.getByTestId("model-panel");
    expect(panel).toHaveTextContent("AFL-3.0");
    expect(panel).toHaveTextContent(/probabilistic/i);
    expect(panel).toHaveTextContent(/SHA-256/);
  });

  it("shows download progress, then turns on and updates the coverage notice", () => {
    const { workers } = setup();
    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    expect(workers[0]?.sent).toEqual([{ kind: "load" }]);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();

    workers[0]?.reply({ kind: "progress", loaded: 69_000_000, total: 138_000_000 });
    expect(screen.getByRole("status")).toHaveTextContent("69 / 138 MB");

    workers[0]?.reply({ kind: "ready" });
    expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent("Rules and language model");
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent(/not mean the text is free/i);
  });

  it("merges model findings with rules findings once on", async () => {
    const { workers } = setup();
    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    workers[0]?.reply({ kind: "ready" });
    if (workers[0])
      workers[0].answer = [
        { start: 8, end: 17, type: "PERSON", detector: "model", score: 0.97, status: "pending" },
      ];

    fireEvent.change(screen.getByLabelText(/text to analyze/i), {
      target: { value: "Contact Ana Ruiz at ana@example.org" },
    });
    const highlights = await screen.findAllByTestId("highlight");
    await waitFor(() => {
      expect(screen.getAllByTestId("highlight")).toHaveLength(2);
    });
    expect(highlights.length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("highlight").map((h) => h.dataset.type)).toEqual([
      "PERSON",
      "EMAIL",
    ]);
    expect(screen.getByTestId("masked-output")).toHaveTextContent("[PERSON_1]");
  });

  it("turning it off stops the worker and returns to the rules-only notice", () => {
    const { workers } = setup();
    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    workers[0]?.reply({ kind: "ready" });
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(workers[0]?.terminated).toBe(true);
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent("Rules layer only");
  });

  it("explains an integrity failure distinctly and offers a retry", () => {
    const { workers } = setup();
    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    workers[0]?.reply({
      kind: "load-error",
      message: "Checksum mismatch for tokenizer.json",
      integrity: true,
    });
    const alert = screen.getByTestId("model-error");
    expect(alert).toHaveTextContent(/did not match their expected checksums/i);
    expect(alert).toHaveTextContent("tokenizer.json");
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent("Rules layer only");
  });

  it("reports an ordinary load failure without claiming a checksum problem", () => {
    const { workers } = setup();
    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    workers[0]?.reply({ kind: "load-error", message: "Failed to fetch", integrity: false });
    const alert = screen.getByTestId("model-error");
    expect(alert).toHaveTextContent(/could not be loaded/i);
    expect(alert).not.toHaveTextContent(/checksums/i);
  });
});

describe("sensitivity", () => {
  it("appears only when the model is on, and sends the profile's thresholds to the worker", async () => {
    const { workers } = setup();
    expect(screen.queryByLabelText(/sensitivity/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    workers[0]?.reply({ kind: "ready" });

    const select = screen.getByLabelText(/sensitivity/i);
    expect(screen.getByTestId("sensitivity-help")).toHaveTextContent(
      /calibrated on synthetic, properly cased text/i,
    );
    fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: "Ana Ruiz" } });
    await waitFor(() => {
      expect(workers[0]?.sent.some((m) => m.kind === "detect")).toBe(true);
    });
    const before = workers[0]?.sent.filter((m) => m.kind === "detect").length ?? 0;

    fireEvent.change(select, { target: { value: "high-recall" } });
    await waitFor(() => {
      expect((workers[0]?.sent.filter((m) => m.kind === "detect").length ?? 0) > before).toBe(true);
    });
    const last = workers[0]?.sent.filter((m) => m.kind === "detect").at(-1);
    const thresholds = last && "thresholds" in last ? last.thresholds : undefined;
    expect(typeof thresholds?.PER).toBe("number");
  });
});

describe("lowercase text", () => {
  const lower = "hello my name is maria lopez and i live in madrid with my family and my cat";

  it("shows no separate warning, and notes it in the checklist only when the model is on", async () => {
    const { workers } = setup();
    fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: lower } });
    await screen.findByTestId("masked-output");
    expect(screen.queryByTestId("casing-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("risk-panel")).not.toHaveTextContent(/title case/i);

    fireEvent.click(screen.getByRole("button", { name: /download and turn on/i }));
    workers[0]?.reply({ kind: "ready" });
    await waitFor(() => {
      expect(screen.getByTestId("risk-panel")).toHaveTextContent(/read in title case/i);
    });
    // It is a note, not an alarm: the level stays low and nothing pops out of the options.
    expect(screen.getByTestId("risk-level")).toHaveAttribute("data-level", "low");
  });
});

describe("stored model", () => {
  async function renderStored() {
    vi.resetModules();
    vi.doMock("../core/ner/model-cache", async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      storedModelState: () => Promise.resolve("stored"),
    }));
    const { Workspace: Fresh } = await import("./Workspace");
    const workers: FakeWorker[] = [];
    const client = new NerClient(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
    render(<Fresh nerClient={client} />);
    return { workers };
  }

  it("turns itself on when the files are already stored, without downloading", async () => {
    const { workers } = await renderStored();
    // No click: the stored, verified files cost no network, so the model starts by itself.
    await waitFor(() => {
      expect(workers).toHaveLength(1);
    });
    expect(screen.queryByRole("button", { name: /download and turn on/i })).not.toBeInTheDocument();
    expect(screen.getByTestId("model-panel")).toHaveTextContent(/nothing is downloaded/i);
    vi.doUnmock("../core/ner/model-cache");
  });

  it("stays off after the user turns it off", async () => {
    const { workers } = await renderStored();
    await waitFor(() => {
      expect(workers).toHaveLength(1);
    });
    workers[0]?.reply({ kind: "ready" });
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(await screen.findByRole("button", { name: "Turn on" })).toBeInTheDocument();
    expect(workers).toHaveLength(1);
    vi.doUnmock("../core/ner/model-cache");
  });
});
