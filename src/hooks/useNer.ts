import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Detector } from "../core/detector";
import { NerClient, type NerStatus } from "../core/ner/client";
import { WEB_EXTENDED_MODEL } from "../core/ner/extended";
import { NER_MODEL, type PinnedModel } from "../core/ner/model";
import {
  deleteStoredModel,
  requestPersistentStorage,
  storedModelState,
  type StoredModel,
} from "../core/ner/model-cache";

let shared: NerClient | null = null;

/** One client per page. The worker is only created when the user enables the model. */
export function getNerClient(): NerClient {
  shared ??= new NerClient(
    () =>
      new Worker(new URL("../core/ner/worker.ts", import.meta.url), {
        type: "module",
        name: "pii-lens-ner",
      }),
  );
  return shared;
}

let sharedLarge: NerClient | null = null;

/** The larger model in the browser. In the desktop app the native one is used instead. */
export function getLargeClient(): NerClient {
  sharedLarge ??= new NerClient(
    () =>
      new Worker(new URL("../core/ner/extended-worker.ts", import.meta.url), {
        type: "module",
        name: "pii-lens-extended",
      }),
  );
  return sharedLarge;
}

const largeDetectors = new WeakMap<NerClient, Detector>();

/** One stable object per client, so a new render does not restart the analysis. */
export function largeDetector(client: NerClient): Detector {
  let d = largeDetectors.get(client);
  if (!d) {
    d = {
      id: "model.extended",
      kind: "model",
      version: `${WEB_EXTENDED_MODEL.repo}@${WEB_EXTENDED_MODEL.revision.slice(0, 7)}`,
      detect: (text, options) => client.detector.detect(text, options),
    };
    largeDetectors.set(client, d);
  }
  return d;
}

export interface NerControls {
  readonly status: NerStatus;
  readonly stored: StoredModel | "checking";
  readonly enable: () => void;
  readonly disable: () => void;
  readonly deleteModel: () => void;
}

/** `auto`: a model that is already stored turns itself on when the page opens. */
export function useNer(
  client: NerClient = getNerClient(),
  model: PinnedModel = NER_MODEL,
  auto = true,
): NerControls {
  const status = useSyncExternalStore(client.subscribe, client.getStatus);
  const [stored, setStored] = useState<StoredModel | "checking">("checking");

  // Re-check after every status change: a finished download becomes "stored".
  useEffect(() => {
    let live = true;
    void storedModelState(model).then((s) => {
      if (live) setStored(s);
    });
    return () => {
      live = false;
    };
  }, [status.state, model]);

  // A model the user already downloaded and verified turns itself on: it costs no network.
  // Turning it off by hand is respected until the page is reloaded.
  const optedOut = useRef(false);
  useEffect(() => {
    if (auto && stored === "stored" && status.state === "off" && !optedOut.current) client.enable();
  }, [auto, stored, status.state, client]);

  const enable = useCallback(() => {
    optedOut.current = false;
    void requestPersistentStorage();
    client.enable();
  }, [client]);

  const deleteModel = useCallback(() => {
    optedOut.current = true;
    client.disable();
    void deleteStoredModel(model).then(() => {
      setStored("absent");
    });
  }, [client, model]);

  return {
    status,
    stored,
    enable,
    disable: () => {
      optedOut.current = true;
      client.disable();
    },
    deleteModel,
  };
}
