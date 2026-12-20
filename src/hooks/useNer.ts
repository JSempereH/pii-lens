import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { NerClient, type NerStatus } from "../core/ner/client";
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

export interface NerControls {
  readonly status: NerStatus;
  readonly stored: StoredModel | "checking";
  readonly enable: () => void;
  readonly disable: () => void;
  readonly deleteModel: () => void;
}

export function useNer(client: NerClient = getNerClient()): NerControls {
  const status = useSyncExternalStore(client.subscribe, client.getStatus);
  const [stored, setStored] = useState<StoredModel | "checking">("checking");

  // Re-check after every status change: a finished download becomes "stored".
  useEffect(() => {
    let live = true;
    void storedModelState().then((s) => {
      if (live) setStored(s);
    });
    return () => {
      live = false;
    };
  }, [status.state]);

  // A model the user already downloaded and verified turns itself on: it costs no network.
  // Turning it off by hand is respected until the page is reloaded.
  const optedOut = useRef(false);
  useEffect(() => {
    if (stored === "stored" && status.state === "off" && !optedOut.current) client.enable();
  }, [stored, status.state, client]);

  const enable = useCallback(() => {
    optedOut.current = false;
    void requestPersistentStorage();
    client.enable();
  }, [client]);

  const deleteModel = useCallback(() => {
    optedOut.current = true;
    client.disable();
    void deleteStoredModel().then(() => {
      setStored("absent");
    });
  }, [client]);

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
