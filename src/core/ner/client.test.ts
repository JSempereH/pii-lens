import { describe, expect, it } from "vitest";
import { NerClient, type NerStatus, type WorkerLike } from "./client";
import type { WorkerRequest, WorkerResponse } from "./protocol";
import type { Span } from "../types";

class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: WorkerRequest[] = [];
  terminated = false;
  postMessage(message: WorkerRequest): void {
    this.sent.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(message: WorkerResponse): void {
    this.onmessage?.({ data: message } as MessageEvent<WorkerResponse>);
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = new NerClient(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const statuses: NerStatus[] = [];
  client.subscribe(() => statuses.push(client.getStatus()));
  return { client, workers, statuses };
}

const span: Span = {
  start: 0,
  end: 3,
  type: "PERSON",
  detector: "model",
  score: 0.9,
  status: "pending",
};

describe("NerClient", () => {
  it("does nothing until enabled: no worker, no download", () => {
    const { client, workers } = setup();
    expect(workers).toHaveLength(0);
    expect(client.getStatus()).toEqual({ state: "off" });
  });

  it("enable starts one worker, asks it to load, and reports progress then ready", () => {
    const { client, workers, statuses } = setup();
    client.enable();
    client.enable(); // idempotent
    expect(workers).toHaveLength(1);
    expect(workers[0]?.sent).toEqual([{ kind: "load" }]);
    workers[0]?.reply({ kind: "progress", loaded: 50, total: 100 });
    workers[0]?.reply({ kind: "ready" });
    expect(statuses.map((s) => s.state)).toEqual(["loading", "loading", "ready"]);
    expect(statuses[1]).toEqual({ state: "loading", loaded: 50, total: 100 });
  });

  it("rejects detection before the model is ready", async () => {
    const { client } = setup();
    await expect(client.detector.detect("Ana")).rejects.toThrow(/not ready/);
    client.enable();
    await expect(client.detector.detect("Ana")).rejects.toThrow(/not ready/);
  });

  it("round-trips a detection", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const promise = client.detector.detect("Ana");
    const sent = workers[0]?.sent.at(-1);
    expect(sent).toMatchObject({ kind: "detect", text: "Ana" });
    workers[0]?.reply({ kind: "result", id: (sent as { id: number }).id, spans: [span] });
    expect(await promise).toEqual([span]);
  });

  it("matches concurrent responses to the right request", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const a = client.detector.detect("a");
    const b = client.detector.detect("b");
    const [ma, mb] = workers[0]?.sent.slice(-2) as { id: number }[];
    workers[0]?.reply({ kind: "result", id: mb?.id ?? 0, spans: [] });
    workers[0]?.reply({ kind: "result", id: ma?.id ?? 0, spans: [span] });
    expect(await b).toEqual([]);
    expect(await a).toEqual([span]);
  });

  it("aborting cancels in the worker and rejects, and a late result is ignored", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const controller = new AbortController();
    const promise = client.detector.detect("Ana", { signal: controller.signal });
    const id = (workers[0]?.sent.at(-1) as { id: number }).id;
    controller.abort();
    await expect(promise).rejects.toThrow(/abort/i);
    expect(workers[0]?.sent.at(-1)).toEqual({ kind: "cancel", id });
    expect(() => workers[0]?.reply({ kind: "result", id, spans: [span] })).not.toThrow();
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const controller = new AbortController();
    controller.abort();
    await expect(client.detector.detect("x", { signal: controller.signal })).rejects.toThrow();
    expect(workers[0]?.sent.filter((m) => m.kind === "detect")).toHaveLength(0);
  });

  it("surfaces a worker detection error", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const promise = client.detector.detect("Ana");
    const id = (workers[0]?.sent.at(-1) as { id: number }).id;
    workers[0]?.reply({ kind: "detect-error", id, message: "boom" });
    await expect(promise).rejects.toThrow("boom");
  });

  it("a load error stops the worker, flags integrity failures and allows a retry", () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "load-error", message: "Checksum mismatch", integrity: true });
    expect(workers[0]?.terminated).toBe(true);
    expect(client.getStatus()).toEqual({
      state: "error",
      message: "Checksum mismatch",
      integrity: true,
    });
    client.enable();
    expect(workers).toHaveLength(2);
    expect(client.getStatus().state).toBe("loading");
  });

  it("a worker crash is reported and pending detections fail", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const promise = client.detector.detect("Ana");
    workers[0]?.onerror?.({ message: "out of memory" } as ErrorEvent);
    await expect(promise).rejects.toThrow("out of memory");
    expect(client.getStatus()).toMatchObject({ state: "error", integrity: false });
  });

  it("disable terminates the worker, fails pending work and goes off", async () => {
    const { client, workers } = setup();
    client.enable();
    workers[0]?.reply({ kind: "ready" });
    const promise = client.detector.detect("Ana");
    client.disable();
    await expect(promise).rejects.toThrow(/turned off/);
    expect(workers[0]?.terminated).toBe(true);
    expect(client.getStatus()).toEqual({ state: "off" });
  });

  it("identifies itself as a model-layer detector with a pinned version", () => {
    const { client } = setup();
    expect(client.detector.kind).toBe("model");
    expect(client.detector.version).toMatch(/@[0-9a-f]{7}\/balanced$/);
    expect(client.detectorFor("high-recall").version).toMatch(/\/high-recall$/);
    expect(client.detectorFor("high-recall")).toBe(client.detectorFor("high-recall"));
  });
});
