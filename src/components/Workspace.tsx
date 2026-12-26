import { locale, useLang, useT } from "../i18n";
import { useCallback, useMemo, useRef, useState, type DragEvent } from "react";
import { buildAuditReport } from "../core/audit";
import type { Detector } from "../core/detector";
import { DEFAULT_MASK_CONFIG } from "../core/mask/config";
import { buildMapping } from "../core/mask/mapping";
import { applyMask, type MaskConfig } from "../core/mask/operators";
import type { NerClient } from "../core/ner/client";
import { WEB_EXTENDED_MODEL } from "../core/ner/extended";
import { PREVIEW_STEP, previewWindow } from "../core/preview";
import { addRepeats } from "../core/repeats";
import { applyReview, reviewKey } from "../core/review";
import { applyLeave, BUILTIN_PROFILES, type BuiltinId, type Profile } from "../core/profiles";
import { rulesForDocument } from "../core/pipeline";
import { buildCertificate } from "../core/certificate";
import { safeFilename, sha256 } from "../core/batch";
import { SAMPLE_TEXT } from "../core/sample";
import { TermsDetector, type Term } from "../core/terms";
import { applyAllowlist, parseAllowlist, type ParsedAllowlist } from "../core/allowlist";
import type { EntityType, Span } from "../core/types";
import { APP_VERSION, RULES_VERSION } from "../core/version";
import { useDetection } from "../hooks/useDetection";
import { useCopy } from "../hooks/useCopy";
import { useDocumentSession } from "../hooks/useDocumentSession";
import { buildCandidates, type Candidate } from "../core/candidates";
import { isDesktop, where } from "../core/desktop";
import { useExtended } from "../hooks/useExtended";
import { getLargeClient, getNerClient, largeDetector, useNer } from "../hooks/useNer";
import { BitsLoader } from "./BitsLoader";
import { saveFile, saveText } from "./download";
import { BatchPanel } from "./BatchPanel";
import { ProfilePanel } from "./ProfilePanel";
import { CandidateReview, type Decision } from "./CandidateReview";
import { DocumentPanel } from "./DocumentPanel";
import { FindingsList } from "./FindingsList";
import { HighlightedText } from "./HighlightedText";
import { MaskControls } from "./MaskControls";
import { MaskedPreview } from "./MaskedPreview";
import { ExtendedPanel } from "./ExtendedPanel";
import { LargeModelPanel } from "./LargeModelPanel";
import { ModelPanel } from "./ModelPanel";
import { NamesWarning } from "./NamesWarning";
import { RestorePanel } from "./RestorePanel";
import { RiskPanel } from "./RiskPanel";
import type { Sensitivity } from "../core/ner/profiles";
import { assessRisk } from "../core/risk";
import { classifyCasing } from "../core/casing";
import { ReviewPanel } from "./ReviewPanel";
import { PdfReview } from "./PdfReview";
import { applySpanEdits, editsTouching, type SpanEdit } from "../core/pdf/span-edits";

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

/** What the user decided about the findings: the part of the state that Undo restores. */
interface Decisions {
  /** Values that stay readable, by `reviewKey`. */
  readonly ignored: ReadonlySet<string>;
  /** Values a person confirmed as personal data. Masked either way; this is about what is left to review. */
  readonly confirmed: ReadonlySet<string>;
  readonly spanEdits: readonly SpanEdit[];
}
const MAX_UNDO = 50;

function randomSeed(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function Workspace({
  nerClient,
  largeClient: givenLarge,
}: { readonly nerClient?: NerClient; readonly largeClient?: NerClient } = {}) {
  const t = useT();
  const client = nerClient ?? getNerClient();
  const ner = useNer(client);
  // The larger model: native in the desktop app, in a worker (and slow) in the browser.
  const extended = useExtended();
  const largeClient = givenLarge ?? getLargeClient();
  const large = useNer(largeClient, WEB_EXTENDED_MODEL, false);
  const extendedDetector =
    extended.detector ?? (large.status.state === "ready" ? largeDetector(largeClient) : null);
  const extendedOn = extendedDetector !== null;
  // Either model counts: the risk checklist only needs to know whether names were looked for.
  const modelOn = ner.status.state === "ready" || extendedOn;

  const [typed, setTyped] = useState("");
  const [dragging, setDragging] = useState(false);
  const lang = useLang();
  const [config, setConfig] = useState<MaskConfig>(DEFAULT_MASK_CONFIG);
  /** Types the profile leaves readable. */
  const [leave, setLeave] = useState<ReadonlySet<EntityType>>(new Set());
  // Null when the settings were changed by hand or came from a file.
  const [builtin, setBuiltin] = useState<BuiltinId | null>("default");
  const [profileName, setProfileName] = useState("");
  const [listsVersion, setListsVersion] = useState(0);
  const { copied, copy } = useCopy();
  const [previewExtra, setPreviewExtra] = useState(0);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const [spanEdits, setSpanEdits] = useState<readonly SpanEdit[]>([]);
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const [undo, setUndo] = useState<readonly Decisions[]>([]);
  const [focus, setFocus] = useState<{ start: number; end: number } | null>(null);
  const forgetDecisions = useCallback((): void => {
    setIgnored(new Set());
    setSpanEdits([]);
    setConfirmed(new Set());
    setUndo([]);
    setFocus(null);
  }, []);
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
    onOpened: forgetDecisions,
  });
  const { doc, keepPages } = session;

  // In document mode the text comes from the file and is read-only, so offsets stay exact.
  const text = doc?.text ?? typed;

  const docKind = doc?.kind;
  const docOcr = doc?.ocr === true;
  // The models and the user's lists: the same for every document, also in a batch.
  const layers = useMemo<readonly Detector[]>(() => {
    const list: Detector[] = [];
    if (ner.status.state === "ready") list.push(client.detectorFor(sensitivity));
    if (extendedDetector) list.push(extendedDetector);
    if (userTerms.length > 0) list.push(new TermsDetector("user", userTerms));
    if (manualTerms.length > 0) list.push(new TermsDetector("manual", manualTerms));
    return list;
  }, [ner.status.state, extendedDetector, client, sensitivity, userTerms, manualTerms]);
  const detectors = useMemo(
    () => [...rulesForDocument(docKind, docOcr), ...layers],
    [docKind, docOcr, layers],
  );
  const batchWork = useMemo(
    () => ({ detectors: layers, allow: allow.entries }),
    [layers, allow.entries],
  );
  const { analysis, pending, working, error } = useDetection(text, detectors);

  const allowed = useMemo(
    () => applyAllowlist(analysis.text, analysis.spans, allow.entries),
    [analysis, allow],
  );
  // Every other mention of a value that was found once.
  const repeated = useMemo(() => addRepeats(analysis.text, allowed), [analysis.text, allowed]);
  const reviewedByValue = useMemo(
    () =>
      applyReview(analysis.text, applyLeave(analysis.text, repeated, leave, confirmed), ignored),
    [analysis.text, repeated, leave, confirmed, ignored],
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
    for (const s of reviewed)
      if (s.status !== "rejected" || leave.has(s.type)) out[s.type] = (out[s.type] ?? 0) + 1;
    return out;
  }, [reviewed, leave]);

  // Every change a person makes is remembered, wherever it was made, so Undo takes back the last one
  // and never a later one along with it.
  const remember = useCallback((): void => {
    setUndo((prev) => [...prev.slice(1 - MAX_UNDO), { ignored, confirmed, spanEdits }]);
  }, [ignored, confirmed, spanEdits]);
  const toggle = useCallback(
    (span: Span): void => {
      remember();
      const key = reviewKey(analysis.text, span);
      const masking = span.status === "rejected";
      const flip = (prev: ReadonlySet<string>, on: boolean): ReadonlySet<string> => {
        const next = new Set(prev);
        if (on) next.add(key);
        else next.delete(key);
        return next;
      };
      setIgnored((prev) => flip(prev, !masking));
      // Masking again a value of a type the profile leaves readable is a decision about that value.
      setConfirmed((prev) => flip(prev, masking && leave.has(span.type)));
    },
    [analysis.text, remember, leave],
  );

  // A copy made while a model is still reading would leave in it what that model has yet to find.
  const unfinished = pending || working;
  const usesSubstitutes = Object.values(config).some((s) => s.kind === "substitute");
  const hasText = text !== "";
  const total = reviewed.filter((s) => s.status !== "rejected").length;
  // A redaction result belongs to the decisions it was made with: show it only while they match.
  const resultKey = `${masked.output}\u0000${keepPages ? "keep" : "images"}`;
  const visibleResult = session.resultFor(resultKey);

  const closeDocument = (): void => {
    setPreviewExtra(0);
    session.close();
    forgetDecisions();
  };

  const desktop = isDesktop();
  const candidates = useMemo(
    () => (desktop ? buildCandidates(analysis.text, reviewed, confirmed, doc?.pdf) : []),
    [desktop, analysis.text, reviewed, confirmed, doc?.pdf],
  );
  const decide = (chosen: readonly Candidate[], decision: Decision): void => {
    remember();
    const keys = chosen.map((c) => c.key);
    const mentions = chosen.flatMap((c) => c.mentions);
    const nextIgnored = new Set(ignored);
    const nextConfirmed = new Set(confirmed);
    for (const key of keys) {
      if (decision === "mask") {
        nextIgnored.delete(key);
        nextConfirmed.add(key);
      } else {
        nextIgnored.add(key);
        nextConfirmed.delete(key);
      }
    }
    setIgnored(nextIgnored);
    setConfirmed(nextConfirmed);
    if (decision === "mask") {
      // Mentions whose box was removed on the page are masked again too.
      const drop = new Set<SpanEdit>(
        mentions.flatMap((m) => editsTouching(spanEdits, m)).filter((e) => e.kind === "reject"),
      );
      setSpanEdits(spanEdits.filter((e) => !drop.has(e)));
    } else {
      // Boxes drawn or moved by hand come after the decisions by value, so they need their own.
      const drawn = mentions.filter((m) =>
        editsTouching(spanEdits, m).some((e) => e.kind !== "reject"),
      );
      setSpanEdits([
        ...spanEdits,
        ...drawn.map((m) => ({ kind: "reject", start: m.start, end: m.end }) as const),
      ]);
    }
  };
  const undoLast = (): void => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setIgnored(last.ignored);
    setConfirmed(last.confirmed);
    setSpanEdits(last.spanEdits);
    setUndo(undo.slice(0, -1));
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
    remember();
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

  const profile: Profile = {
    name: builtin === null ? profileName : BUILTIN_PROFILES[builtin].name,
    config,
    leave: [...leave],
    terms: userTerms,
    allow: allow.entries.map((e) => e.source),
  };
  const applyProfile = (next: Profile, id: BuiltinId | null): void => {
    setConfig(next.config);
    setLeave(new Set(next.leave));
    setBuiltin(id);
    setProfileName(id === null ? next.name : "");
    // A profile without lists leaves the ones in use alone.
    if (next.terms) setUserTerms(next.terms);
    if (next.allow) setAllow(parseAllowlist(next.allow.join("\n")));
    if (next.terms || next.allow) setListsVersion((n) => n + 1);
  };
  const versions = {
    app: APP_VERSION,
    rules: RULES_VERSION,
    model: ner.status.state === "ready" ? client.detectorFor(sensitivity).version : undefined,
    extended: extendedDetector?.version,
  };
  const auditBase = {
    versions,
    userTerms: userTerms.length,
    manualTerms: manualTerms.length,
    substituteSeedUsed: usesSubstitutes,
    sensitivity: ner.status.state === "ready" ? sensitivity : undefined,
  };

  const saveCertificate = async (): Promise<void> => {
    if (!doc || !visibleResult?.verification.ok) return;
    const hidden = masked.segments.flatMap((s) => (s.kind === "masked" ? [s.original] : []));
    const page = buildCertificate(
      {
        files: [
          {
            name: safeFilename(visibleResult.filename, hidden, 1, new Set()),
            kind: doc.kind,
            sourceSha256: await session.sourceHash(),
            outputSha256: await sha256(visibleResult.bytes),
            candidates: buildCandidates(analysis.text, reviewed, confirmed, doc.pdf),
            ignored,
            leave,
            verification: visibleResult.verification,
            notices: [...doc.notices, ...visibleResult.notices],
          },
        ],
        config,
        profile: profile.name || "Own settings",
        versions,
      },
      lang,
      t,
    );
    saveText("pii-lens-certificate.html", page, "text/html");
  };

  const exportAudit = (): void => {
    const report = buildAuditReport({
      ...auditBase,
      text: analysis.text,
      spans: reviewed,
      config,
      segments: masked.segments,
      allowlist: {
        entries: allow.entries.length,
        suppressed: analysis.spans.length - allowed.length,
      },
      risk,
    });
    saveText("pii-lens-audit.json", JSON.stringify(report, null, 2), "application/json");
  };

  return (
    <section id="workspace" aria-labelledby="workspace-title" className="scroll-mt-6 space-y-5">
      <ModelPanel ner={ner} sensitivity={sensitivity} onSensitivity={setSensitivity} />
      {extended.status.state !== "unavailable" && <ExtendedPanel extended={extended} />}
      {!desktop && <LargeModelPanel ner={large} />}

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
            {t("Workspace")}
          </h2>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              id="open-file"
              type="file"
              className="sr-only"
              accept=".txt,.md,.docx,.pdf,.png,.jpg,.jpeg,.webp,.bmp,text/plain"
              aria-label={t("Open a file")}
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
              {t("Open file")}
            </button>
            <button
              type="button"
              className="btn-ghost !px-4 !py-2"
              onClick={() => {
                closeDocument();
                setTyped(SAMPLE_TEXT);
              }}
            >
              {t("Load sample")}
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
              {t("Clear")}
            </button>
          </div>
        </div>

        <label htmlFor="input-text" className="sr-only">
          {t("Text to analyze")}
        </label>
        <textarea
          id="input-text"
          className="field min-h-44 w-full resize-y p-4 font-mono text-sm leading-6"
          placeholder={t(
            "Paste or type text here, or open a .txt, .docx, .pdf or image file. It never leaves {0}.",
            t(where().place),
          )}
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
                {t(session.note)}{" "}
                <button
                  type="button"
                  className="underline hover:text-slate-300"
                  onClick={() => {
                    session.cancel();
                  }}
                >
                  {t("Cancel")}
                </button>
              </>
            ) : !hasText ? (
              t("Waiting for text")
            ) : pending ? (
              <>
                <BitsLoader />
                {t(" Analyzing…")}
              </>
            ) : working ? (
              <>
                <BitsLoader />{" "}
                {t(
                  "{0} {1} so far, model still analyzing…",
                  total,
                  total === 1 ? t("finding") : t("findings"),
                )}
              </>
            ) : (
              `${String(total)} ${total === 1 ? t("finding") : t("findings")}`
            )}
          </span>
          <span>
            {text.length.toLocaleString(locale(lang))}
            {t(" characters, processed locally")}
          </span>
        </div>
        {error !== null && (
          <p role="alert" className="mt-2 text-sm text-red-300">
            {t("Detection failed: ")}
            {t(error)}
          </p>
        )}
        {doc === null && session.error !== null && (
          <p role="alert" className="mt-2 text-sm text-red-300" data-testid="open-error">
            {t(session.error)}
          </p>
        )}
      </div>

      {hasText && !modelOn && extended.status.state !== "loading" && <NamesWarning ner={ner} />}

      <ProfilePanel current={profile} builtin={builtin} onApply={applyProfile} />

      {desktop && (
        <BatchPanel
          work={batchWork}
          paused={ner.status.state === "loading" || extended.status.state === "loading"}
          config={config}
          leave={leave}
          profile={profile.name || "Own settings"}
          seed={seed}
          audit={auditBase}
        />
      )}

      {desktop && hasText && (
        <CandidateReview
          text={analysis.text}
          candidates={candidates}
          working={pending || working}
          onDecide={decide}
          onUndo={undo.length > 0 ? undoLast : undefined}
          onShow={
            doc?.pdf
              ? (c, mention) => {
                  const m = c.mentions[mention];
                  // A new object every time, so asking for the same mention scrolls again.
                  if (m) setFocus({ start: m.start, end: m.end });
                }
              : undefined
          }
        />
      )}

      {doc?.pdf && (
        <PdfReview
          layout={doc.pdf}
          text={analysis.text}
          spans={reviewed}
          labels={labels}
          edits={spanEdits}
          onEdit={(edit) => {
            remember();
            setSpanEdits((prev) => [...prev, edit]);
          }}
          onReset={resetBoxes}
          focus={focus}
        />
      )}

      {hasText && (
        <div className="space-y-5" data-testid="live-view">
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel
              title={t("Original, highlighted")}
              testId="original"
              scrollRef={linked.left}
              onScroll={linked.onLeft}
            >
              <HighlightedText text={view.text} spans={view.spans} />
            </Panel>
            <Panel
              title={t("Masked preview")}
              busy={pending || working}
              testId="masked-output"
              scrollRef={linked.right}
              onScroll={linked.onRight}
              actions={
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    disabled={unfinished}
                    onClick={() => {
                      copy(masked.output);
                    }}
                  >
                    {copied ? t("Copied") : t("Copy")}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    disabled={unfinished}
                    onClick={() => {
                      saveText("masked.txt", masked.output);
                    }}
                  >
                    {t("Download .txt")}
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
                {t("Drawing the first ")}
                {view.shown.toLocaleString(locale(lang))}
                {t(" of")} {view.total.toLocaleString(locale(lang))}
                {t(
                  " characters, to keep the page fast. The whole text is analysed and masked, and Copy and the downloads include all of it.",
                )}
              </span>
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 !text-xs"
                onClick={() => {
                  setPreviewExtra((n) => n + PREVIEW_STEP);
                }}
              >
                {t("Show ")}
                {PREVIEW_STEP.toLocaleString(locale(lang))}
                {t(" more")}
              </button>
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 !text-xs"
                onClick={() => {
                  setPreviewExtra(view.total);
                }}
              >
                {t("Show the whole text")}
              </button>
            </p>
          )}
        </div>
      )}

      {doc && (
        <DocumentPanel
          document={doc}
          busy={session.busy}
          waiting={unfinished}
          result={visibleResult}
          error={session.error}
          onExport={exportDocument}
          keepPages={keepPages}
          onKeepPages={session.setKeepPages}
          onClose={closeDocument}
          onDownload={downloadResult}
          onCertificate={() => void saveCertificate()}
        />
      )}

      <p className="px-1 text-xs leading-5 text-slate-500" data-testid="coverage-notice">
        {modelOn ? (
          <>
            <strong className="font-medium text-slate-400">{t("Rules and language model.")}</strong>
            {t(" A clean result does ")}
            <em>{t("not")}</em>
            {t(" mean the text is free of personal data.")}
          </>
        ) : (
          <>
            <strong className="font-medium text-slate-400">{t("Rules layer only.")}</strong>
            {t(" Names, organizations and places need the language model. A clean result does ")}
            <em>{t("not")}</em>
            {t(" mean the text is free of personal data.")}
          </>
        )}
      </p>

      {hasText && risk.level !== "low" && <RiskPanel report={risk} />}

      {hasText && mapping.length > 0 && doc === null && <RestorePanel mapping={mapping} />}

      {hasText && (
        <details className="glass group p-5" data-testid="options">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-white">
            <span>
              {t("Options and review")}
              <span className="ml-2 font-normal text-slate-400">
                {t("masking style, findings, add what was missed")}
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
              key={listsVersion}
              allowErrors={allow.errors}
              allowSource={allow.entries.map((e) => e.source).join("\n")}
              onSetAllowlist={setAllow}
            />
            <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
              <section className="glass p-5" aria-label={t("Masking options")}>
                <h3 className="mb-3 text-sm font-semibold text-white">{t("Masking")}</h3>
                <MaskControls
                  config={config}
                  counts={counts}
                  leave={leave}
                  onChange={(next, left) => {
                    setConfig(next);
                    setLeave(left);
                    setBuiltin(null);
                  }}
                />
                {usesSubstitutes && (
                  <div className="mt-3 space-y-2 text-xs leading-5 text-slate-500">
                    <button
                      type="button"
                      className="btn-ghost !px-3 !py-1.5 !text-xs"
                      onClick={() => {
                        setSeed(randomSeed());
                      }}
                    >
                      {t("New substitutes")}
                    </button>
                    <p>
                      {t(
                        "Fake values are consistent within this session (the same value always gets the same fake) and are never stored. Substituted text can still identify people through what remains, so it is not anonymous.",
                      )}
                    </p>
                  </div>
                )}
              </section>
              <section className="glass p-5" aria-label={t("Findings")}>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-white">{t("Findings")}</h3>
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    onClick={exportAudit}
                  >
                    {t("Export audit (JSON)")}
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
