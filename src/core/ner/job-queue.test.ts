import { describe, expect, it } from "vitest";
import { JobQueue } from "./job-queue";

describe("JobQueue", () => {
  it("runs jobs in order, one at a time", async () => {
    const queue = new JobQueue();
    const log: string[] = [];
    let release: () => void = () => undefined;
    queue.add(1, async () => {
      log.push("1 start");
      await new Promise<void>((r) => {
        release = r;
      });
      log.push("1 end");
    });
    queue.add(2, () => {
      log.push("2");
      return Promise.resolve();
    });
    await Promise.resolve();
    expect(log).toEqual(["1 start"]);
    release();
    await queue.idle();
    expect(log).toEqual(["1 start", "1 end", "2"]);
  });

  it("never starts a job cancelled while it was waiting", async () => {
    const queue = new JobQueue();
    let release: () => void = () => undefined;
    const ran: number[] = [];
    queue.add(1, async () => {
      ran.push(1);
      await new Promise<void>((r) => {
        release = r;
      });
    });
    queue.add(2, () => {
      ran.push(2);
      return Promise.resolve();
    });
    queue.add(3, () => {
      ran.push(3);
      return Promise.resolve();
    });
    queue.cancel(2);
    await new Promise((r) => setTimeout(r, 0));
    release();
    await queue.idle();
    expect(ran).toEqual([1, 3]);
  });

  it("aborts the signal of a job that is running", async () => {
    const queue = new JobQueue();
    let aborted = false;
    queue.add(1, async (signal) => {
      await new Promise<void>((r) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          r();
        });
        queue.cancel(1);
      });
    });
    await queue.idle();
    expect(aborted).toBe(true);
  });

  it("keeps going after a job fails", async () => {
    const queue = new JobQueue();
    const ran: number[] = [];
    queue.add(1, () => Promise.reject(new Error("boom")));
    queue.add(2, () => {
      ran.push(2);
      return Promise.resolve();
    });
    await queue.idle();
    expect(ran).toEqual([2]);
  });
});
