import { useT } from "../i18n";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { PdfLayout } from "../core/documents";
import { explainSpan } from "../core/explain";
import { toCanvasRect, type Rect } from "../core/pdf/geometry";
import type { PdfDocument, PdfPage } from "../core/pdf/index";
import {
  boxesForRange,
  fromCanvasRect,
  mergeLineBoxes,
  rangeUnderRect,
  unionRange,
  type Range,
} from "../core/pdf/overlay";
import type { SpanEdit } from "../core/pdf/span-edits";
import { ENTITY_TYPES, type EntityType, type Span } from "../core/types";
import { CONFIDENCE_LABEL, confidenceOf, ENTITY_META } from "./entity";

/** What the review view needs from the session. Edits are reported, never applied here. */
interface Props {
  readonly layout: PdfLayout;
  readonly text: string;
  /** Findings after review and manual edits, rejected ones included. */
  readonly spans: readonly Span[];
  /** What each finding turns into in the output (`[EMAIL_1]`, bars, ...), by start offset. */
  readonly labels: ReadonlyMap<number, string>;
  readonly edits: readonly SpanEdit[];
  readonly onEdit: (edit: SpanEdit) => void;
  /** Drops every manual edit that concerns this range. */
  readonly onReset: (range: Range) => void;
  /** A finding to select and scroll to. A new object asks again, even for the same one. */
  readonly focus?: Range | null;
}

/** One box on a page: a finding's boxes after joining the ones on a line. */
interface PageBox {
  readonly span: Span;
  readonly index: number;
  readonly rect: Rect;
}

type Mode = "move" | "draw" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const HANDLES: readonly Exclude<Mode, "move" | "draw">[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];
const HANDLE_POSITION: Record<(typeof HANDLES)[number], string> = {
  nw: "-left-1.5 -top-1.5 cursor-nwse-resize",
  n: "left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize",
  ne: "-right-1.5 -top-1.5 cursor-nesw-resize",
  e: "-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
  se: "-right-1.5 -bottom-1.5 cursor-nwse-resize",
  s: "left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize",
  sw: "-left-1.5 -bottom-1.5 cursor-nesw-resize",
  w: "-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
};

interface Css {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_SIZE = 6;
const spanKey = (s: { start: number; end: number }): string =>
  `${String(s.start)}:${String(s.end)}`;

interface PageInfo {
  /** Width and height in PDF points. */
  readonly width: number;
  readonly height: number;
  /** Viewport transform at scale 1 (PDF user space to CSS pixels). */
  readonly transform: readonly number[];
}

/** Moves or resizes a box in CSS pixels. */
function transformBox(orig: Css, mode: Mode, dx: number, dy: number): Css {
  if (mode === "move") return { ...orig, x: orig.x + dx, y: orig.y + dy };
  let { x, y, w, h } = orig;
  if (mode.includes("e")) w = Math.max(MIN_SIZE, orig.w + dx);
  if (mode.includes("s")) h = Math.max(MIN_SIZE, orig.h + dy);
  if (mode.includes("w")) {
    w = Math.max(MIN_SIZE, orig.w - dx);
    x = orig.x + orig.w - w;
  }
  if (mode.includes("n")) {
    h = Math.max(MIN_SIZE, orig.h - dy);
    y = orig.y + orig.h - h;
  }
  return { x, y, w, h };
}

const scaled = (m: readonly number[], s: number): number[] => m.map((v) => v * s);

interface PageViewProps {
  readonly doc: PdfDocument;
  readonly pageIndex: number;
  readonly info: PageInfo;
  readonly scale: number;
  readonly boxes: readonly PageBox[];
  readonly selected: string | null;
  readonly labels: ReadonlyMap<number, string>;
  readonly layout: PdfLayout;
  readonly onSelect: (span: Span | null) => void;
  readonly onLive: (range: Range | null) => void;
  /** A box was moved or resized: all boxes of the finding, with the changed one replaced. */
  readonly onChangeBox: (box: PageBox, rect: Rect) => void;
  readonly onDraw: (rect: Rect) => void;
}

function PdfPageView({
  doc,
  pageIndex,
  info,
  scale,
  boxes,
  selected,
  labels,
  layout,
  onSelect,
  onLive,
  onChangeBox,
  onDraw,
}: PageViewProps) {
  const t = useT();
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [drag, setDrag] = useState<{
    mode: Mode;
    box: PageBox | null;
    origin: { x: number; y: number };
    orig: Css;
    now: Css;
  } | null>(null);
  const matrix = useMemo(() => scaled(info.transform, scale), [info, scale]);
  const width = Math.floor(info.width * scale);
  const height = Math.floor(info.height * scale);

  // Draw only pages near the screen: a long document would otherwise hold hundreds of bitmaps.
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        setVisible(entries.some((e) => e.isIntersecting));
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    if (!visible) {
      c.width = 0;
      c.height = 0;
      return;
    }
    const live = { cancelled: false };
    let task: { promise: Promise<void>; cancel?: () => void } | undefined;
    let page: PdfPage | undefined;
    void (async () => {
      page = await doc.getPage(pageIndex + 1);
      if (live.cancelled) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: scale * dpr });
      c.width = Math.ceil(viewport.width);
      c.height = Math.ceil(viewport.height);
      task = page.render({ canvas: c, viewport });
      try {
        await task.promise;
      } catch {
        // A cancelled render is expected when the page scrolls away or the width changes.
      }
    })();
    return () => {
      live.cancelled = true;
      task?.cancel?.();
      page?.cleanup();
    };
  }, [doc, pageIndex, scale, visible]);

  const toCss = useCallback((rect: Rect): Css => toCanvasRect(rect, matrix), [matrix]);
  const toPdf = useCallback(
    (box: Css): Rect => fromCanvasRect(pageIndex, box, matrix),
    [matrix, pageIndex],
  );

  const point = (e: PointerEvent): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const start = (e: PointerEvent, mode: Mode, box: PageBox | null): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // Events are tracked on the page layer, whichever element was pressed.
    const layer = holder.current?.querySelector<HTMLElement>("[data-layer]");
    layer?.setPointerCapture(e.pointerId);
    const layerRect = layer?.getBoundingClientRect();
    const origin = layerRect
      ? { x: e.clientX - layerRect.left, y: e.clientY - layerRect.top }
      : { x: 0, y: 0 };
    const orig = box ? toCss(box.rect) : { x: origin.x, y: origin.y, w: 0, h: 0 };
    if (box) onSelect(box.span);
    else onSelect(null);
    setDrag({ mode, box, origin, orig, now: orig });
  };

  const rectOf = (d: NonNullable<typeof drag>, p: { x: number; y: number }): Css =>
    d.mode === "draw"
      ? {
          x: Math.min(d.origin.x, p.x),
          y: Math.min(d.origin.y, p.y),
          w: Math.abs(p.x - d.origin.x),
          h: Math.abs(p.y - d.origin.y),
        }
      : transformBox(d.orig, d.mode, p.x - d.origin.x, p.y - d.origin.y);

  /** Range a drag would hide, joining the other boxes of the same finding. */
  const rangeFor = (d: NonNullable<typeof drag>, css: Css): Range | null => {
    const rect = toPdf(css);
    if (d.mode === "draw") return rangeUnderRect(layout, rect, false);
    const others = boxes.filter((b) => b.index === d.box?.index && b !== d.box);
    return unionRange([
      rangeUnderRect(layout, rect, true),
      ...others.map((b) => rangeUnderRect(layout, b.rect, true)),
    ]);
  };

  const move = (e: PointerEvent): void => {
    if (!drag) return;
    const now = rectOf(drag, point(e));
    setDrag({ ...drag, now });
    onLive(now.w + now.h > MIN_SIZE ? rangeFor(drag, now) : null);
  };

  const end = (e: PointerEvent): void => {
    if (!drag) return;
    const now = rectOf(drag, point(e));
    const moved =
      Math.hypot(now.x - drag.orig.x, now.y - drag.orig.y) +
      Math.abs(now.w - drag.orig.w) +
      Math.abs(now.h - drag.orig.h);
    setDrag(null);
    onLive(null);
    if (moved < 3) return;
    if (drag.mode === "draw") {
      if (now.w >= MIN_SIZE && now.h >= MIN_SIZE) onDraw(toPdf(now));
    } else if (drag.box) {
      onChangeBox(drag.box, toPdf(now));
    }
  };

  return (
    <div
      ref={holder}
      className="relative mx-auto mb-4 bg-white shadow-lg ring-1 ring-white/10"
      style={{ width, height }}
      data-testid="pdf-page"
      data-page={pageIndex + 1}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
      <div
        data-layer
        className="absolute inset-0 cursor-crosshair touch-none select-none"
        onPointerDown={(e) => {
          start(e, "draw", null);
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => {
          setDrag(null);
          onLive(null);
        }}
      >
        {boxes.map((b) => {
          const key = spanKey(b.span);
          const isSelected = key === selected;
          const dragging = drag?.box === b;
          const css = dragging ? drag.now : toCss(b.rect);
          const off = b.span.status === "rejected";
          const meta = ENTITY_META[b.span.type];
          const tag = labels.get(b.span.start) ?? meta.label;
          return (
            <div
              key={`${key}-${String(b.rect.x0)}-${String(b.rect.y0)}`}
              role="button"
              tabIndex={0}
              aria-label={`${off ? t("Not masked") : t("Masked")}: ${t(meta.label)}. ${tag}`}
              aria-pressed={isSelected}
              data-testid="pdf-box"
              data-key={key}
              data-type={b.span.type}
              data-status={b.span.status}
              data-selected={isSelected}
              className={`absolute ${
                off
                  ? "border border-dashed border-slate-500 bg-slate-500/10"
                  : `${meta.className} border-2 border-azure-500/80`
              } ${isSelected ? "z-10 ring-2 ring-white" : "z-0"} ${off ? "cursor-pointer" : "cursor-move"}`}
              style={{ left: css.x, top: css.y, width: css.w, height: css.h }}
              onPointerDown={(e) => {
                start(e, off ? "draw" : "move", off ? null : b);
                if (off) onSelect(b.span);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(b.span);
                }
              }}
            >
              {isSelected && (
                <span className="pointer-events-none absolute bottom-full left-0 mb-1 max-w-72 truncate rounded bg-ink-900 px-1.5 py-0.5 font-mono text-[11px] text-white shadow">
                  {tag}
                </span>
              )}
              {isSelected &&
                !off &&
                HANDLES.map((h) => (
                  <span
                    key={h}
                    data-handle={h}
                    className={`absolute size-3 rounded-sm border border-azure-600 bg-white ${HANDLE_POSITION[h]}`}
                    onPointerDown={(e) => {
                      start(e, h, b);
                    }}
                  />
                ))}
            </div>
          );
        })}
        {drag?.mode === "draw" && drag.now.w + drag.now.h > 0 && (
          <div
            className="pointer-events-none absolute border-2 border-dashed border-azure-400 bg-azure-400/15"
            style={{ left: drag.now.x, top: drag.now.y, width: drag.now.w, height: drag.now.h }}
          />
        )}
      </div>
    </div>
  );
}

function Inspector({
  text,
  span,
  tag,
  live,
  edited,
  notice,
  onType,
  onReject,
  onRestore,
  onReset,
}: {
  readonly text: string;
  readonly span: Span | null;
  readonly tag: string | undefined;
  readonly live: Range | null;
  readonly edited: boolean;
  readonly notice: string | null;
  readonly onType: (type: EntityType) => void;
  readonly onReject: () => void;
  readonly onRestore: () => void;
  readonly onReset: () => void;
}) {
  const t = useT();
  const hidden = (range: Range): string => text.slice(range.start, range.end).replace(/\s+/g, " ");
  return (
    <aside
      className="glass space-y-4 p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-auto"
      aria-label={t("Box details")}
      data-testid="pdf-inspector"
    >
      {live ? (
        <div>
          <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
            {t("This box would hide")}
          </p>
          <p className="mt-1 font-mono text-sm break-words text-white" data-testid="pdf-live-text">
            {hidden(live)}
          </p>
        </div>
      ) : span === null ? (
        <div className="space-y-2 text-sm leading-6 text-slate-400">
          <p className="font-medium text-slate-200">{t("Click a box to see why it is there.")}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("Drag a box to move it, drag its handles to resize it.")}</li>
            <li>{t("Drag on an empty part of the page to hide something that was missed.")}</li>
            <li>{t("The text a box hides is always shown here while you drag.")}</li>
          </ul>
        </div>
      ) : (
        <SpanDetails
          text={text}
          span={span}
          tag={tag}
          edited={edited}
          onType={onType}
          onReject={onReject}
          onRestore={onRestore}
          onReset={onReset}
        />
      )}
      {notice !== null && (
        <p role="status" className="text-xs leading-5 text-amber-200" data-testid="pdf-notice">
          {notice}
        </p>
      )}
    </aside>
  );
}

function SpanDetails({
  text,
  span,
  tag,
  edited,
  onType,
  onReject,
  onRestore,
  onReset,
}: {
  readonly text: string;
  readonly span: Span;
  readonly tag: string | undefined;
  readonly edited: boolean;
  readonly onType: (type: EntityType) => void;
  readonly onReject: () => void;
  readonly onRestore: () => void;
  readonly onReset: () => void;
}) {
  const t = useT();
  const why = explainSpan(span);
  const value = text.slice(span.start, span.end).replace(/\s+/g, " ");
  const off = span.status === "rejected";
  const confidence =
    span.adjustedFrom || span.detector === "manual" || span.detector === "user"
      ? null
      : confidenceOf(span.score);
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">{t("Hides")}</p>
        <p className="mt-1 font-mono text-sm break-words text-white" data-testid="pdf-value">
          {value}
        </p>
        <p className="mt-1 text-xs text-slate-400">
          {off ? t("Not masked. It stays visible in the output.") : t("Becomes")}{" "}
          {!off && <span className="font-mono text-slate-200">{tag}</span>}
        </p>
      </div>
      <div>
        <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">{t("Why")}</p>
        <p className="mt-1 text-sm font-medium text-slate-100" data-testid="pdf-why-source">
          {t(why.source)}
        </p>
        <p className="mt-1 text-sm leading-6 text-slate-300">{t(why.detail)}</p>
        <p className="mt-1 text-xs leading-5 text-slate-400">
          {t(why.confidence)}
          {confidence !== null &&
            ` (${t(CONFIDENCE_LABEL[confidence])}, ${String(Math.round(span.score * 100))}%)`}
        </p>
      </div>
      <label className="block text-xs text-slate-400">
        {t("Type")}
        <select
          className="field mt-1 w-full"
          value={span.type}
          disabled={off}
          onChange={(e) => {
            onType(e.target.value as EntityType);
          }}
        >
          {ENTITY_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(ENTITY_META[type].label)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        {off ? (
          <button type="button" className="btn-primary !px-3 !py-1.5 !text-xs" onClick={onRestore}>
            {t("Mask again")}
          </button>
        ) : (
          <button type="button" className="btn-ghost !px-3 !py-1.5 !text-xs" onClick={onReject}>
            {t("Don’t mask this")}
          </button>
        )}
        {edited && (
          <button type="button" className="btn-ghost !px-3 !py-1.5 !text-xs" onClick={onReset}>
            {t("Undo my changes")}
          </button>
        )}
      </div>
    </div>
  );
}

export function PdfReview({
  layout,
  text,
  spans,
  labels,
  edits,
  onEdit,
  onReset,
  focus = null,
}: Props) {
  const t = useT();
  const [loaded, setLoaded] = useState<{ doc: PdfDocument; pages: PageInfo[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [live, setLive] = useState<Range | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newType, setNewType] = useState<EntityType>("CUSTOM");
  const [width, setWidth] = useState(720);
  const column = useRef<HTMLDivElement>(null);
  const [lastFocus, setLastFocus] = useState<Range | null>(null);
  if (focus !== lastFocus) {
    setLastFocus(focus);
    if (focus) setSelected(spanKey(focus));
  }
  useEffect(() => {
    if (!focus) return;
    column.current
      ?.querySelector(`[data-key="${spanKey(focus)}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [focus]);

  useEffect(() => {
    let close: (() => Promise<void>) | undefined;
    const life = { gone: false };
    void (async () => {
      try {
        const { openPdfForViewing } = await import("../core/pdf/browser");
        const opened = await openPdfForViewing(layout.bytes);
        close = opened.close;
        const pages: PageInfo[] = [];
        for (let n = 1; n <= opened.doc.numPages; n++) {
          const page = await opened.doc.getPage(n);
          const v = page.getViewport({ scale: 1 });
          pages.push({ width: v.width, height: v.height, transform: [...v.transform] });
          page.cleanup();
        }
        if (life.gone) {
          await opened.close();
          return;
        }
        setLoaded({ doc: opened.doc, pages });
      } catch (e: unknown) {
        if (!life.gone) setFailed(e instanceof Error ? e.message : "Could not show the pages.");
      }
    })();
    return () => {
      life.gone = true;
      void close?.();
    };
  }, [layout.bytes]);

  useEffect(() => {
    const el = column.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(Math.max(280, el.clientWidth));
    });
    ro.observe(el);
    setWidth(Math.max(280, el.clientWidth));
    return () => {
      ro.disconnect();
    };
  }, []);

  const boxes = useMemo(() => {
    const byPage = new Map<number, PageBox[]>();
    spans.forEach((span, index) => {
      for (const rect of mergeLineBoxes(boxesForRange(layout, span))) {
        const list = byPage.get(rect.page) ?? [];
        list.push({ span, index, rect });
        byPage.set(rect.page, list);
      }
    });
    return byPage;
  }, [spans, layout]);

  const selectedSpan = useMemo(
    () => (selected === null ? null : (spans.find((s) => spanKey(s) === selected) ?? null)),
    [spans, selected],
  );
  const touched = useMemo(
    () =>
      selectedSpan !== null &&
      edits.some(
        (e) =>
          (e.start < selectedSpan.end && selectedSpan.start < e.end) ||
          (e.kind === "set" && e.to.start < selectedSpan.end && selectedSpan.start < e.to.end),
      ),
    [edits, selectedSpan],
  );

  const select = useCallback((span: Span | null): void => {
    setSelected(span === null ? null : spanKey(span));
    setNotice(null);
  }, []);

  const commit = (from: Span | null, range: Range | null, type: EntityType): void => {
    if (range === null) {
      setNotice("There is no text under that area, so nothing was changed.");
      return;
    }
    setNotice(null);
    if (from === null) onEdit({ kind: "add", ...range, type });
    else onEdit({ kind: "set", start: from.start, end: from.end, to: range, type });
    setSelected(spanKey(range));
  };

  const rejectSelected = useCallback((): void => {
    if (!selectedSpan) return;
    onEdit({ kind: "reject", start: selectedSpan.start, end: selectedSpan.end });
  }, [onEdit, selectedSpan]);

  // Delete removes the selected box from the output, Escape lets go of it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.key === "Escape") setSelected(null);
      if ((e.key === "Delete" || e.key === "Backspace") && selectedSpan?.status !== "rejected") {
        if (selectedSpan) {
          e.preventDefault();
          rejectSelected();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [selectedSpan, rejectSelected]);

  const active = spans.filter((s) => s.status !== "rejected").length;

  return (
    <section className="glass p-5" aria-label={t("Review boxes")} data-testid="pdf-review">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            {t("Review the boxes on the document")}
          </h3>
          <p className="text-xs text-slate-400">
            {active} {active === 1 ? t("area") : t("areas")}
            {t(
              " will be covered. The black boxes appear in the export; here they are shown see-through so you can check what is under them.",
            )}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-400">
          {t("Type of boxes you draw")}
          <select
            className="field !py-1"
            value={newType}
            onChange={(e) => {
              setNewType(e.target.value as EntityType);
            }}
          >
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {ENTITY_META[t].label}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div
          ref={column}
          className="max-h-[75vh] min-w-0 overflow-auto rounded-lg bg-ink-800/60 p-3"
        >
          {failed !== null && (
            <p role="alert" className="text-sm text-red-300">
              {failed}
            </p>
          )}
          {failed === null && loaded === null && (
            <p className="text-sm text-slate-400">{t("Loading pages…")}</p>
          )}
          {loaded?.pages.map((info, i) => (
            <PdfPageView
              key={i}
              doc={loaded.doc}
              pageIndex={i}
              info={info}
              scale={Math.min(2, (width - 24) / info.width)}
              boxes={boxes.get(i) ?? []}
              selected={selected}
              labels={labels}
              layout={layout}
              onSelect={select}
              onLive={setLive}
              onChangeBox={(box, rect) => {
                if (box.span.status === "rejected") return;
                const others = (boxes.get(i) ?? []).filter(
                  (b) => b.index === box.index && b !== box,
                );
                // Boxes of the same finding on other pages keep what they cover.
                const rest = [...boxes.entries()]
                  .filter(([page]) => page !== i)
                  .flatMap(([, list]) => list.filter((b) => b.index === box.index));
                commit(
                  box.span,
                  unionRange([
                    rangeUnderRect(layout, rect, true),
                    ...others.map((b) => rangeUnderRect(layout, b.rect, true)),
                    ...rest.map((b) => rangeUnderRect(layout, b.rect, true)),
                  ]),
                  box.span.type,
                );
              }}
              onDraw={(rect) => {
                commit(null, rangeUnderRect(layout, { ...rect, page: i }, false), newType);
              }}
            />
          ))}
        </div>
        <Inspector
          text={text}
          span={selectedSpan}
          tag={selectedSpan ? labels.get(selectedSpan.start) : undefined}
          live={live}
          edited={touched}
          notice={notice}
          onType={(type) => {
            if (!selectedSpan) return;
            onEdit({
              kind: "set",
              start: selectedSpan.start,
              end: selectedSpan.end,
              to: { start: selectedSpan.start, end: selectedSpan.end },
              type,
            });
          }}
          onReject={rejectSelected}
          onRestore={() => {
            if (selectedSpan) onReset(selectedSpan);
          }}
          onReset={() => {
            if (!selectedSpan) return;
            // Back to the finding as it was detected, so keep it selected.
            const original = edits.find(
              (e) =>
                e.kind === "set" && e.to.start < selectedSpan.end && selectedSpan.start < e.to.end,
            );
            onReset(selectedSpan);
            if (original) setSelected(spanKey(original));
          }}
        />
      </div>
    </section>
  );
}
