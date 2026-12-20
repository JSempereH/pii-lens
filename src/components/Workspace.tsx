import { useCallback, useMemo, useRef, useState, type DragEvent } from "react";
import { buildAuditReport } from "../core/audit";
import type { Detector } from "../core/detector";
import { DEFAULT_MASK_CONFIG } from "../core/mask/config";
import { buildMapping } from "../core/mask/mapping";
import { applyMask, type MaskConfig } from "../core/mask/operators";
import type { NerClient } from "../core/ner/client";
import { PREVIEW_STEP, previewWindow } from "../core/preview";
import { applyReview, reviewKey } from "../core/review";
import { OcrRulesDetector } from "../core/ocr/tolerant";
import { LayoutRulesDetector } from "../core/rules/wrapped";
import { RulesDetector } from "../core/rules";
import { SAMPLE_TEXT } from "../core/sample";
import { TermsDetector, type Term } from "../core/terms";
import { applyAllowlist, type ParsedAllowlist } from "../core/allowlist";
import type { EntityType, Span } from "../core/types";
import { APP_VERSION, RULES_VERSION } from "../core/version";
import { useDetection } from "../hooks/useDetection";
import { useCopy } from "../hooks/useCopy";
import { useDocumentSession } from "../hooks/useDocumentSession";
import { where } from "../core/desktop";
import { useExtended } from "../hooks/useExtended";
import { getNerClient, useNer } from "../hooks/useNer";
import { BitsLoader } from "./BitsLoader";
import { saveFile, saveText } from "./download";
import { DocumentPanel } from "./DocumentPanel";
import { FindingsList } from "./FindingsList";
import { HighlightedText } from "./HighlightedText";
import { MaskControls } from "./MaskControls";
import { MaskedPreview } from "./MaskedPreview";
import { ExtendedPanel } from "./ExtendedPanel";
import { ModelPanel } from "./ModelPanel";
import { RestorePanel } from "./RestorePanel";
import { RiskPanel } from "./RiskPanel";
import type { Sensitivity } from "../core/ner/profiles";
import { assessRisk } from "../core/risk";
import { classifyCasing } from "../core/casing";
import { ReviewPanel } from "./ReviewPanel";
import { PdfReview } from "./PdfReview";
import { applySpanEdits, editsTouching, type SpanEdit } from "../core/pdf/span-edits";

const RULES = new RulesDetector();
/** For text that OCR read: the same rules plus repairs for typical OCR mistakes. */
const OCR_RULES = new OcrRulesDetector();
// PDF text keeps the page's line breaks, and values can be broken by them.
const LAYOUT_RULES = new LayoutRulesDetector();

function Panel({
  title,
  actions,
  children,
  testId,
  scrollRef,
  onScroll,
  busy,
}: {
  readonly title: string;
  readonly actions?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly testId?: string;
  readonly scrollRef?: React.RefObject<HTMLDivElement | null>;
  readonly onScroll?: () => void;
  /** Shows the bits animation: the output is not final yet. */
  readonly busy?: boolean;
}) {
  return (
    <section className="glass flex min-h-64 flex-col p-5" aria-label={title}>
      <header className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
          {title}
          {busy && <BitsLoader />}
        </h3>
        {actions}
      </header>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="max-h-96 flex-1 overflow-auto font-mono text-sm leading-7 break-words whitespace-pre-wrap text-slate-300"
        data-testid={testId}
      >
        {children}
      </div>
    </section>
  );
}

/**
 * Keeps two scroll areas at the same relative position, so the original and the masked text
 * can be compared line by line. Only moves the other one when the position really differs,
 * so the echo of its own scroll event is ignored.
 */
function useLinkedScroll() {
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const echo = useRef(false);
  // Refs are only read inside event handlers, never while rendering.
  const follow = useCallback((from: HTMLDivElement | null, to: HTMLDivElement | null): void => {
    if (echo.current) {
      echo.current = false;
      return;
    }
    if (!from || !to) return;
    const range = from.scrollHeight - from.clientHeight;
    const target = range > 0 ? (from.scrollTop / range) * (to.scrollHeight - to.clientHeight) : 0;
    if (Math.abs(to.scrollTop - target) < 1) return;
    echo.current = true;
    to.scrollTop = target;
  }, []);
  const onLeft = useCallback(() => {
    follow(left.current, right.current);
  }, [follow]);
  const onRight = useCallback(() => {
    follow(right.current, left.current);
  }, [follow]);
  return { left, right, onLeft, onRight };
}

function randomSeed(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function Workspace({ nerClient }: { readonly nerClient?: NerClient } = {}) {
  const client = nerClient ?? getNerClient();
  const ner = useNer(client);
  const extended = useExtended();
  const extendedOn = extended.detector !== null;
  // Either model counts: the risk checklist only needs to know whether names were looked for.
  const modelOn = ner.status.state === "ready" || extendedOn;

  const [typed, setTyped] = useState("");
  const [dragging, setDragging] = useState(false);
  const [config, setConfig] = useState<MaskConfig>(DEFAULT_MASK_CONFIG);
  const { copied, copy } = useCopy();
  const [previewExtra, setPreviewExtra] = useState(0);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const [spanEdits, setSpanEdits] = useState<readonly SpanEdit[]>([]);
  const [userTerms, setUserTerms] = useState<readonly Term[]>([]);
  const [manualTerms, setManualTerms] = useState<readonly Term[]>([]);
  const [allow, setAllow] = useState<ParsedAllowlist>({ entries: [], errors: [] });
  const [selection, setSelection] = useState("");
  const [seed, setSeed] = useState(() => randomSeed());
  const [sensitivity, setSensitivity] = useState<Sensitivity>("balanced");
  const fileRef = useRef<HTMLInputElement>(null);
  const linked = useLinkedScroll();
  const session = useDocumentSession({
    onText: setTyped,
    onOpened: () => {
      setIgnored(new Set());
      setSpanEdits([]);
    },
  });
  const { doc, keepPages } = session;

  // In document mode the text comes from the file and is read-only, so offsets stay exact.
  const text = doc?.text ?? typed;

  const detectors = useMemo<readonly Detector[]>(() => {
    const list: Detector[] = [doc?.ocr ? OCR_RULES : doc?.kind === "pdf" ? LAYOUT_RULES : RULES];
    if (ner.status.state === "ready") list.push(client.detectorFor(sensitivity));
    if (extended.detector) list.push(extended.detector);
    if (userTerms.length > 0) list.push(new TermsDetector("user", userTerms));
    if (manualTerms.length > 0) list.push(new TermsDetector("manual", manualTerms));
    return list;
  }, [
    ner.status.state,
    extended.detector,
    client,
    sensitivity,
    userTerms,
    manualTerms,
    doc?.ocr,
    doc?.kind,
  ]);
  const { analysis, pending, working, error } = useDetection(text, detectors);

  const allowed = useMemo(
    () => applyAllowlist(analysis.text, analysis.spans, allow.entries),
    [analysis, allow],
  );
  const reviewedByValue = useMemo(
    () => applyReview(analysis.text, allowed, ignored),
    [analysis.text, allowed, ignored],
  );
  // Boxes moved, resized, added or removed by hand in the PDF view come last and win.
  const reviewed = useMemo(
    () => applySpanEdits(reviewedByValue, spanEdits),
    [reviewedByValue, spanEdits],
  );
  const masked = useMemo(
    () => applyMask(analysis.text, reviewed, config, { seed }),
    [analysis.text, reviewed, config, seed],
  );

  const mapping = useMemo(() => buildMapping(masked.segments, config), [masked, config]);
  const view = useMemo(
    () => previewWindow(analysis.text, reviewed, masked.segments, PREVIEW_STEP + previewExtra),
    [analysis.text, reviewed, masked.segments, previewExtra],
  );

  const casing = useMemo(() => classifyCasing(analysis.text), [analysis.text]);
  const risk = useMemo(
    () => assessRisk({ spans: reviewed, config, segments: masked.segments, modelOn, casing }),
    [reviewed, config, masked.segments, modelOn, casing],
  );

  const counts = useMemo(() => {
    const out: Partial<Record<EntityType, number>> = {};
    for (const s of reviewed) if (s.status !== "rejected") out[s.type] = (out[s.type] ?? 0) + 1;
    return out;
  }, [reviewed]);

  const toggle = useCallback(
    (span: Span): void => {
      const key = reviewKey(analysis.text, span);
      setIgnored((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    },
    [analysis.text],
  );

  const usesSubstitutes = Object.values(config).some((s) => s.kind === "substitute");
  const hasText = text !== "";
  const total = reviewed.filter((s) => s.status !== "rejected").length;
  // A redaction result belongs to the decisions it was made with: show it only while they match.
  const resultKey = `${masked.output}\u0000${keepPages ? "keep" : "images"}`;
  const visibleResult = session.resultFor(resultKey);

  const closeDocument = (): void => {
    setPreviewExtra(0);
    session.close();
    setIgnored(new Set());
    setSpanEdits([]);
  };

  // What each finding turns into, by where it starts, for the labels in the PDF view.
  const labels = useMemo(() => {
    const out = new Map<number, string>();
    let cursor = 0;
    for (const seg of masked.segments) {
      if (seg.kind === "masked") out.set(cursor, seg.output);
      cursor += seg.original.length;
    }
    return out;
  }, [masked.segments]);

  const resetBoxes = (range: { start: number; end: number }): void => {
    const drop = new Set(editsTouching(spanEdits, range));
    setSpanEdits((prev) => prev.filter((e) => !drop.has(e)));
    // A finding ignored by value (from the findings list) is masked again too.
    const keys = reviewed
      .filter((s) => s.start < range.end && range.start < s.end)
      .map((s) => reviewKey(analysis.text, s));
    setIgnored((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => next.delete(k));
      return next;
    });
  };

  const openChosen = (file: File | undefined): void => {
    void session.open(file).finally(() => {
      if (fileRef.current) fileRef.current.value = "";
    });
  };

  const exportDocument = (): void => {
    void session.exportDocument(masked.segments, resultKey);
  };

  const downloadResult = (): void => {
    if (!visibleResult?.verification.ok) return;
    saveFile(visibleResult.filename, visibleResult.bytes, visibleResult.mime);
  };

  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    setDragging(false);
    openChosen(e.dataTransfer.files[0]);
  };

  const exportAudit = (): void => {
    const report = buildAuditReport({
      text: analysis.text,
      spans: reviewed,
      config,
      segments: masked.segments,
      versions: {
        app: APP_VERSION,
        rules: RULES_VERSION,
        model: ner.status.state === "ready" ? client.detectorFor(sensitivity).version : undefined,
        extended: extended.detector?.version,
      },
      userTerms: userTerms.length,
      manualTerms: manualTerms.length,
      allowlist: {
        entries: allow.entries.length,
        suppressed: analysis.spans.length - allowed.length,
      },
      substituteSeedUsed: usesSubstitutes,
      risk,
      sensitivity: ner.status.state === "ready" ? sensitivity : undefined,
    });
    saveText("pii-lens-audit.json", JSON.stringify(report, null, 2), "application/json");
  };

  return (
    <section id="workspace" aria-labelledby="workspace-title" className="scroll-mt-6 space-y-5">
      <ModelPanel ner={ner} sensitivity={sensitivity} onSensitivity={setSensitivity} />
      {extended.status.state !== "unavailable" && <ExtendedPanel extended={extended} />}

      <div
        className={`glass p-5 ${dragging ? "outline-2 outline-azure-400 outline-dashed" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={onDrop}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="workspace-title" className="text-lg font-semibold text-white">
            Workspace
          </h2>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              id="open-file"
              type="file"
              className="sr-only"
              accept=".txt,.md,.docx,.pdf,.png,.jpg,.jpeg,.webp,.bmp,text/plain"
              aria-label="Open a file"
              onChange={(e) => {
                openChosen(e.target.files?.[0]);
              }}
            />
            <button
              type="button"
              className="btn-ghost !px-4 !py-2"
              disabled={session.busy}
              onClick={() => fileRef.current?.click()}
            >
              Open file
            </button>
            <button
              type="button"
              className="btn-ghost !px-4 !py-2"
              onClick={() => {
                closeDocument();
                setTyped(SAMPLE_TEXT);
              }}
            >
              Load sample
            </button>
            <button
              type="button"
              className="btn-ghost !px-4 !py-2"
              disabled={!hasText}
              onClick={() => {
                closeDocument();
                setTyped("");
              }}
            >
              Clear
            </button>
          </div>
        </div>

        <label htmlFor="input-text" className="sr-only">
          Text to analyze
        </label>
        <textarea
          id="input-text"
          className="field min-h-44 w-full resize-y p-4 font-mono text-sm leading-6"
          placeholder={`Paste or type text here, or open a .txt, .docx, .pdf or image file. It never leaves ${where().place}.`}
          spellCheck={false}
          readOnly={doc !== null}
          value={text}
          onSelect={(e) => {
            const t = e.currentTarget;
            setSelection(t.value.slice(t.selectionStart, t.selectionEnd));
          }}
          onChange={(e) => {
            setTyped(e.target.value);
          }}
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span aria-live="polite" data-testid="status">
            {session.busy && session.note !== null ? (
              <>
                {session.note}{" "}
                <button
                  type="button"
                  className="underline hover:text-slate-300"
                  onClick={() => {
                    session.cancel();
                  }}
                >
                  Cancel
                </button>
              </>
            ) : !hasText ? (
              "Waiting for text"
            ) : pending ? (
              <>
                <BitsLoader /> Analyzing…
              </>
            ) : working ? (
              <>
                <BitsLoader />{" "}
                {`${String(total)} ${total === 1 ? "finding" : "findings"} so far, model still analyzing…`}
              </>
            ) : (
              `${String(total)} ${total === 1 ? "finding" : "findings"}`
            )}
          </span>
          <span>{text.length.toLocaleString("en")} characters, processed locally</span>
        </div>
        {error !== null && (
          <p role="alert" className="mt-2 text-sm text-red-300">
            Detection failed: {error}
          </p>
        )}
        {doc === null && session.error !== null && (
          <p role="alert" className="mt-2 text-sm text-red-300" data-testid="open-error">
            {session.error}
          </p>
        )}
      </div>

      {doc?.pdf && (
        <PdfReview
          layout={doc.pdf}
          text={analysis.text}
          spans={reviewed}
          labels={labels}
          edits={spanEdits}
          onEdit={(edit) => {
            setSpanEdits((prev) => [...prev, edit]);
          }}
          onReset={resetBoxes}
        />
      )}

      {hasText && (
        <div className="space-y-5" data-testid="live-view">
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel
              title="Original, highlighted"
              testId="original"
              scrollRef={linked.left}
              onScroll={linked.onLeft}
            >
              <HighlightedText text={view.text} spans={view.spans} />
            </Panel>
            <Panel
              title="Masked preview"
              busy={pending || working}
              testId="masked-output"
              scrollRef={linked.right}
              onScroll={linked.onRight}
              actions={
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    onClick={() => {
                      copy(masked.output);
                    }}
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    onClick={() => {
                      saveText("masked.txt", masked.output);
                    }}
                  >
                    Download .txt
                  </button>
                </div>
              }
            >
              <MaskedPreview segments={view.segments} />
            </Panel>
          </div>
          {view.shown < view.total && (
            <p
              className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs leading-5 text-slate-400"
              data-testid="preview-more"
            >
              <span>
                Drawing the first {view.shown.toLocaleString("en-US")} of{" "}
                {view.total.toLocaleString("en-US")} characters, to keep the page fast. The whole
                text is analysed and masked, and Copy and the downloads include all of it.
              </span>
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 !text-xs"
                onClick={() => {
                  setPreviewExtra((n) => n + PREVIEW_STEP);
                }}
              >
                Show {PREVIEW_STEP.toLocaleString("en-US")} more
              </button>
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 !text-xs"
                onClick={() => {
                  setPreviewExtra(view.total);
                }}
              >
                Show the whole text
              </button>
            </p>
          )}
        </div>
      )}

      {doc && (
        <DocumentPanel
          document={doc}
          busy={session.busy}
          result={visibleResult}
          error={session.error}
          onExport={exportDocument}
          keepPages={keepPages}
          onKeepPages={session.setKeepPages}
          onClose={closeDocument}
          onDownload={downloadResult}
        />
      )}

      <p className="px-1 text-xs leading-5 text-slate-500" data-testid="coverage-notice">
        {modelOn ? (
          <>
            <strong className="font-medium text-slate-400">Rules and language model.</strong> A
            clean result does <em>not</em> mean the text is free of personal data.
          </>
        ) : (
          <>
            <strong className="font-medium text-slate-400">Rules layer only.</strong> Names,
            organizations and places need the language model. A clean result does <em>not</em> mean
            the text is free of personal data.
          </>
        )}
      </p>

      {hasText && risk.level !== "low" && <RiskPanel report={risk} />}

      {hasText && mapping.length > 0 && doc === null && <RestorePanel mapping={mapping} />}

      {hasText && (
        <details className="glass group p-5" data-testid="options">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-white">
            <span>
              Options and review
              <span className="ml-2 font-normal text-slate-400">
                masking style, findings, add what was missed
              </span>
            </span>
            <span aria-hidden className="text-slate-400 transition group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="mt-5 space-y-5">
            {risk.level === "low" && <RiskPanel report={risk} />}
            <ReviewPanel
              selection={selection}
              manualTerms={manualTerms}
              userTerms={userTerms}
              onMark={(t, type) => {
                setManualTerms((prev) =>
                  prev.some((x) => x.type === type && x.text.toLowerCase() === t.toLowerCase())
                    ? prev
                    : [...prev, { text: t, type }],
                );
                setSelection("");
              }}
              onRemoveManual={(term) => {
                setManualTerms((prev) => prev.filter((x) => x !== term));
              }}
              onSetUserTerms={(terms) => {
                setUserTerms(terms);
              }}
              allowErrors={allow.errors}
              onSetAllowlist={setAllow}
            />
            <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
              <section className="glass p-5" aria-label="Masking options">
                <h3 className="mb-3 text-sm font-semibold text-white">Masking</h3>
                <MaskControls config={config} counts={counts} onChange={setConfig} />
                {usesSubstitutes && (
                  <div className="mt-3 space-y-2 text-xs leading-5 text-slate-500">
                    <button
                      type="button"
                      className="btn-ghost !px-3 !py-1.5 !text-xs"
                      onClick={() => {
                        setSeed(randomSeed());
                      }}
                    >
                      New substitutes
                    </button>
                    <p>
                      Fake values are consistent within this session (the same value always gets the
                      same fake) and are never stored. Substituted text can still identify people
                      through what remains, so it is not anonymous.
                    </p>
                  </div>
                )}
              </section>
              <section className="glass p-5" aria-label="Findings">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-white">Findings</h3>
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    onClick={exportAudit}
                  >
                    Export audit (JSON)
                  </button>
                </div>
                <FindingsList text={analysis.text} spans={reviewed} onToggle={toggle} />
              </section>
            </div>
          </div>
        </details>
      )}
    </section>
  );
}
