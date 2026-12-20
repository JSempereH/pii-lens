import { useCallback, useEffect, useMemo, useState } from "react";
import { extendedDetect, extendedStatus } from "../core/desktop";
import { ExtendedDetector, type ExtendedState } from "../core/ner/extended";

const KEY = "pii-lens.extended";

function readEnabled(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

function writeEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // A convenience only: without storage the switch resets to on at the next start.
  }
}

export interface ExtendedControls {
  readonly status: ExtendedState;
  /** The user's switch, on by default and remembered. */
  readonly enabled: boolean;
  readonly setEnabled: (on: boolean) => void;
  /** The detector to run, when the model is ready and switched on. */
  readonly detector: ExtendedDetector | null;
}

/**
 * The desktop app's extended detection. In a browser the status is "unavailable" and nothing else
 * happens. In the desktop app the native side verifies and loads the model at start; this polls
 * until it is ready or has failed.
 */
export function useExtended(
  status_: () => Promise<ExtendedState> = extendedStatus,
  detect = extendedDetect,
): ExtendedControls {
  const [status, setStatus] = useState<ExtendedState>({ state: "unavailable" });
  const [enabled, setEnabledState] = useState(readEnabled);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (): void => {
      status_()
        .then((s) => {
          if (!live) return;
          setStatus(s);
          if (s.state === "loading") timer = setTimeout(poll, 500);
        })
        .catch((e: unknown) => {
          if (live) setStatus({ state: "failed", message: String(e) });
        });
    };
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [status_]);

  const setEnabled = useCallback((on: boolean) => {
    writeEnabled(on);
    setEnabledState(on);
  }, []);

  const detector = useMemo(
    () => (status.state === "ready" && enabled ? new ExtendedDetector(detect) : null),
    [status.state, enabled, detect],
  );

  return { status, enabled, setEnabled, detector };
}
