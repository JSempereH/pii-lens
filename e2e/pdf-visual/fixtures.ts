/**
 * Synthetic PDFs for the visual redaction tests. Every value that must be hidden is drawn in pure
 * red and every other piece of text in blue, so a rendered page can be checked pixel by pixel:
 * after redaction no red may survive, and blue that turned black was hidden without need.
 * The colour does not change what the app reads (text extraction ignores it), only what a test sees.
 *
 * Two producers:
 * - `handPdf`: content streams written by hand, to reach layouts that office tools rarely make on
 *   purpose (character and word spacing, horizontal scaling, kerning arrays, rotated text, a
 *   rotated page, a crop box with an offset, a scaled coordinate system).
 * - `htmlFixtures`: HTML printed to PDF by Chromium (Skia), a real producer with embedded subset
 *   fonts, per-glyph positioning, justified text and tables.
 *
 * All values are invented (example.org addresses, test IBANs, test card numbers).
 */

export interface HandFixture {
  readonly name: string;
  readonly description: string;
  readonly pages: readonly HandPage[];
}

export interface HtmlFixture {
  readonly name: string;
  readonly description: string;
  /** Body HTML. Wrap every value that must be hidden in <s-> (rendered red). */
  readonly body: string;
  readonly css?: string;
  readonly landscape?: boolean;
  /** Set when the case is known to fail: the test is then expected to fail, and says why. */
  readonly knownIssue?: string;
}

interface HandPage {
  readonly media?: readonly [number, number, number, number];
  readonly crop?: readonly [number, number, number, number];
  readonly rotate?: 0 | 90 | 180 | 270;
  readonly content: string;
  /**
   * Filled-in form fields (or a free-text annotation), each showing a value to hide. Their text
   * is drawn by an appearance stream, not by the page content.
   */
  readonly fields?: readonly HandField[];
  /** A picture drawn under the content: `matrix` places its unit square on the page. */
  readonly image?: {
    readonly jpeg: Uint8Array;
    readonly px: readonly [number, number];
    readonly matrix: readonly [number, number, number, number, number, number];
  };
}

/**
 * A scan: lines drawn as a picture (by the browser, so the test makes the image), with ordinary
 * digital text on top or none at all.
 */
export interface ScanFixture {
  readonly name: string;
  readonly description: string;
  readonly lines: readonly (readonly Seg[])[];
  readonly page: Omit<HandPage, "image">;
  readonly matrix: readonly [number, number, number, number, number, number];
}

interface HandField {
  readonly rect: readonly [number, number, number, number];
  readonly value: string;
  readonly kind?: "text-field" | "free-text";
}

/** A piece of a line: plain text, or a value that must be hidden. */
type Seg = string | { readonly secret: string };
const S = (secret: string): Seg => ({ secret });

const RED = "1 0 0 rg";
const BLUE = "0 0 0.75 rg";

const esc = (s: string): string => s.replace(/[\\()]/g, (c) => `\\${c}`);

/** Values used in more than one fixture. */
export const V = {
  email: "maria.example@example.org",
  email2: "j.doe@example.net",
  iban: "ES91 2100 0418 4502 0005 1332",
  ibanDe: "DE89 3704 0044 0532 0130 00",
  phone: "+34 612 345 678",
  dni: "12345678Z",
  card: "4111 1111 1111 1111",
  ip: "203.0.113.42",
} as const;

interface LineOpts {
  readonly font?: string;
  readonly size?: number;
  /** Character spacing (Tc), word spacing (Tw), horizontal scaling in percent (Tz). */
  readonly tc?: number;
  readonly tw?: number;
  readonly tz?: number;
  /** Write each segment as a TJ array with small kerning adjustments, like many producers do. */
  readonly kern?: boolean;
  /** Full text matrix instead of a plain position. */
  readonly tm?: readonly [number, number, number, number];
}

function segOps(seg: Seg, kern: boolean): string {
  const text = typeof seg === "string" ? seg : seg.secret;
  const colour = typeof seg === "string" ? BLUE : RED;
  if (!kern) return `${colour} (${esc(text)}) Tj`;
  // Pairs of characters with alternating small adjustments (thousandths of an em).
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += 2) {
    parts.push(`(${esc(text.slice(i, i + 2))})`);
    if (i + 2 < text.length) parts.push(i % 4 === 0 ? "-18" : "12");
  }
  return `${colour} [${parts.join(" ")}] TJ`;
}

function line(x: number, y: number, segs: readonly Seg[], o: LineOpts = {}): string {
  const head = [
    `BT /${o.font ?? "F1"} ${String(o.size ?? 12)} Tf`,
    o.tc !== undefined ? `${String(o.tc)} Tc` : "",
    o.tw !== undefined ? `${String(o.tw)} Tw` : "",
    o.tz !== undefined ? `${String(o.tz)} Tz` : "",
    o.tm ? `${o.tm.join(" ")} ${String(x)} ${String(y)} Tm` : `${String(x)} ${String(y)} Td`,
  ].filter((s) => s !== "");
  return `${head.join(" ")} ${segs.map((s) => segOps(s, o.kern === true)).join(" ")} ET`;
}

/** A block of lines, one baseline every `lead` points going down. */
function block(
  x: number,
  top: number,
  lines: readonly (readonly Seg[])[],
  o: LineOpts & { readonly lead?: number } = {},
): string {
  const lead = o.lead ?? (o.size ?? 12) * 1.6;
  return lines.map((l, i) => line(x, top - i * lead, l, o)).join("\n");
}

const STANDARD: readonly Seg[][] = [
  ["Contact ", S(V.email), " for the invoice."],
  ["Transfer to IBAN ", S(V.iban), " before Friday."],
  ["Call ", S(V.phone), " if anything is unclear."],
  ["Customer ID card ", S(V.dni), ", account in good standing."],
];

export const HAND_FIXTURES: readonly HandFixture[] = [
  {
    name: "helvetica-12",
    description: "Helvetica 12 pt, one Tj per segment",
    pages: [{ content: block(72, 720, STANDARD) }],
  },
  {
    name: "times-9",
    description: "Times 9 pt, small print",
    pages: [{ content: block(72, 720, STANDARD, { font: "F2", size: 9 }) }],
  },
  {
    name: "courier-14",
    description: "Courier 14 pt, monospace",
    pages: [{ content: block(60, 720, STANDARD, { font: "F3", size: 14 }) }],
  },
  {
    name: "bold-20",
    description: "Helvetica Bold 20 pt, large",
    pages: [{ content: block(40, 720, STANDARD, { font: "F4", size: 20 }) }],
  },
  {
    name: "spacing",
    description: "Character spacing 1.2 and word spacing 5 (stretched text)",
    pages: [{ content: block(60, 720, STANDARD, { tc: 1.2, tw: 5 }) }],
  },
  {
    name: "condensed",
    description: "Horizontal scaling 70% (condensed text)",
    pages: [{ content: block(72, 720, STANDARD, { tz: 70 }) }],
  },
  {
    name: "kerned",
    description: "TJ arrays with kerning between every pair of characters",
    pages: [{ content: block(72, 720, STANDARD, { font: "F2", size: 11, kern: true }) }],
  },
  {
    name: "split-value",
    description: "One value written as several Tj operators, and as two items far apart",
    pages: [
      {
        content: [
          line(72, 720, ["IBAN ", S("ES91 2100 "), S("0418 4502 "), S("0005 1332"), " (main)"]),
          line(72, 690, ["Mail: ", S("maria.example"), S("@example.org")]),
          // Two columns on the same baseline.
          line(72, 640, ["Left column: ", S(V.email2)]),
          line(340, 640, ["Right column ", S(V.phone)]),
        ].join("\n"),
      },
    ],
  },
  {
    name: "rotated-text",
    description: "Text rotated 90 degrees and 30 degrees on an upright page",
    pages: [
      {
        content: [
          line(72, 720, ["Upright: ", S(V.email)]),
          line(120, 200, ["Vertical: ", S(V.iban)], { tm: [0, 1, -1, 0] }),
          line(220, 300, ["Slanted: ", S(V.phone)], { tm: [0.866, 0.5, -0.5, 0.866] }),
        ].join("\n"),
      },
    ],
  },
  {
    name: "rotated-page",
    description: "A page with /Rotate 90 (shown landscape)",
    pages: [{ rotate: 90, content: block(72, 720, STANDARD) }],
  },
  {
    name: "cropbox",
    description: "Landscape media box with a crop box offset from the origin",
    pages: [
      {
        media: [0, 0, 842, 595],
        crop: [40, 30, 800, 560],
        content: block(90, 500, STANDARD, { font: "F2", size: 13 }),
      },
    ],
  },
  {
    name: "scaled-ctm",
    description: "Text drawn under a scaled and translated coordinate system (cm)",
    pages: [{ content: `q 1.4 0 0 1.4 -30 -260 cm\n${block(72, 720, STANDARD)}\nQ` }],
  },
  {
    name: "odd-separators",
    description: "Identifiers with dots, and words close to the values on both sides",
    pages: [
      {
        content: block(72, 720, [
          ["DNI ", S("12.345.678-Z"), " in the register."],
          ["Mail ", S(V.email), " il"],
          ["Bank ", S(V.iban), " fi"],
        ]),
      },
    ],
  },
  {
    name: "multipage",
    description: "Three pages: values on pages 1 and 3, page 2 has none",
    pages: [
      { content: block(72, 720, STANDARD.slice(0, 2)) },
      {
        content: block(72, 720, [
          ["Nothing personal on this page."],
          ["Quarterly numbers look fine and the office plants are alive."],
        ]),
      },
      { content: block(72, 720, STANDARD.slice(2)) },
    ],
  },
  {
    name: "dense",
    description: "A dense 9 pt contract paragraph with values in the middle of lines",
    pages: [
      {
        content: block(
          54,
          740,
          [
            [
              "This agreement is made between the parties named below and takes effect on signature.",
            ],
            ["The tenant, reachable at ", S(V.email2), ", pays the rent monthly into"],
            ["the account ", S(V.ibanDe), " held at a bank in Germany, no later than"],
            ["the fifth working day. Notices go by email or by phone to ", S(V.phone), "."],
            ["Card payments use the card ending as printed, full number ", S(V.card), ","],
            ["and the login came from ", S(V.ip), " according to the server records."],
            ["The parties agree that this document contains no other personal information at all."],
          ],
          { font: "F2", size: 9, lead: 12 },
        ),
      },
    ],
  },
  {
    name: "form-fields",
    description:
      "A filled-in form: values in text fields and a free-text annotation, not in the page text",
    pages: [
      {
        content: block(72, 720, [
          ["Application form"],
          ["Email"],
          ["IBAN"],
          ["Phone"],
          ["Notes from the reviewer, written as an annotation:"],
        ]),
        fields: [
          { rect: [180, 686, 420, 704], value: V.email },
          { rect: [180, 667, 420, 685], value: V.iban },
          { rect: [180, 648, 420, 666], value: V.phone },
          { rect: [72, 590, 320, 612], value: V.email2, kind: "free-text" },
        ],
      },
    ],
  },
];

/** Builds the PDF bytes of a hand fixture. Standard 14 fonts, WinAnsi encoding. */
export function handPdf(fx: HandFixture): Uint8Array<ArrayBuffer> {
  const objs: string[] = [];
  const kids: string[] = [];
  const font = (base: string): string =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`;
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = font("Helvetica");
  objs[4] = font("Times-Roman");
  objs[5] = font("Courier");
  objs[6] = font("Helvetica-Bold");
  const fonts = "<< /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >>";
  let next = 7 + fx.pages.length * 2;
  const formFields: string[] = [];
  fx.pages.forEach((p, i) => {
    const pageId = 7 + i * 2;
    const contentId = pageId + 1;
    kids.push(`${String(pageId)} 0 R`);
    const annots = (p.fields ?? []).map((f, k) => {
      const [x0, y0, x1, y1] = f.rect;
      const ap = `/Tx BMC BT /Helv 10 Tf ${RED} 3 ${String((y1 - y0 - 7) / 2)} Td (${esc(f.value)}) Tj ET EMC`;
      const apId = next++;
      const id = next++;
      objs[apId] =
        `<< /Type /XObject /Subtype /Form /BBox [0 0 ${String(x1 - x0)} ${String(y1 - y0)}] ` +
        `/Resources << /Font << /Helv 3 0 R >> >> /Length ${String(ap.length)} >>\nstream\n${ap}\nendstream`;
      const common = `/Type /Annot /Rect [${f.rect.join(" ")}] /F 4 /P ${String(pageId)} 0 R /AP << /N ${String(apId)} 0 R >> /DA (/Helv 10 Tf 1 0 0 rg)`;
      objs[id] =
        f.kind === "free-text"
          ? `<< ${common} /Subtype /FreeText /Contents (${esc(f.value)}) >>`
          : `<< ${common} /Subtype /Widget /FT /Tx /T (field${String(i)}_${String(k)}) /V (${esc(f.value)}) >>`;
      if (f.kind !== "free-text") formFields.push(`${String(id)} 0 R`);
      return `${String(id)} 0 R`;
    });
    const extra = [
      // The picture's bytes are written in hexadecimal, so that the file stays plain text.
      p.crop ? `/CropBox [${p.crop.join(" ")}]` : "",
      p.rotate ? `/Rotate ${String(p.rotate)}` : "",
      annots.length > 0 ? `/Annots [${annots.join(" ")}]` : "",
    ].join(" ");
    let content = p.content;
    let images = "";
    if (p.image) {
      const id = next++;
      const hex = Array.from(p.image.jpeg, (b) => b.toString(16).padStart(2, "0")).join("") + ">";
      objs[id] =
        `<< /Type /XObject /Subtype /Image /Width ${String(p.image.px[0])} /Height ${String(p.image.px[1])} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] ` +
        `/Length ${String(hex.length)} >>\nstream\n${hex}\nendstream`;
      images = `/XObject << /Im ${String(id)} 0 R >>`;
      content = `q ${p.image.matrix.join(" ")} cm /Im Do Q\n${content}`;
    }
    objs[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [${(p.media ?? [0, 0, 612, 792]).join(" ")}] ${extra} ` +
      `/Resources << /Font ${fonts} ${images} >> /Contents ${String(contentId)} 0 R >>`;
    objs[contentId] = `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${String(fx.pages.length)} >>`;
  if (formFields.length > 0)
    objs[1] =
      `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${formFields.join(" ")}] ` +
      `/DA (/Helv 10 Tf 0 g) /DR << /Font << /Helv 3 0 R >> >> >> >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = out.length;
    out += `${String(id)} 0 obj\n${objs[id] ?? ""}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${String(objs.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objs.length; id++)
    out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${String(objs.length)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new Uint8Array(new TextEncoder().encode(out));
}

const STAMP = line(40, 24, ["Signed electronically. Copy checked at the registry office."], {
  size: 8,
});

/** The scanned page is 612 x 792 points once displayed. */
export const SCAN_FIXTURES: readonly ScanFixture[] = [
  {
    name: "scan-stamped",
    description: "Scan of a whole page with one line of digital text on it (a registry stamp)",
    lines: STANDARD,
    page: { content: STAMP },
    matrix: [612, 0, 0, 792, 0, 0],
  },
  {
    name: "scan-in-report",
    description: "Digital page with a value of its own and a picture of a document in the middle",
    lines: STANDARD,
    page: { content: block(72, 740, [["Annex to the report. Contact ", S(V.email2), " for it."]]) },
    matrix: [400, 0, 0, 518, 106, 150],
  },
  {
    name: "scan-rotated",
    description: "Scanner output with /Rotate 90 and no text layer",
    lines: STANDARD,
    page: { media: [0, 0, 792, 612], rotate: 90, content: "" },
    matrix: [0, 612, -792, 0, 792, 0],
  },
  {
    name: "scan-cropbox",
    description: "Scan on a page whose crop box does not start at the origin",
    lines: STANDARD,
    page: { media: [0, 0, 712, 892], crop: [60, 80, 672, 872], content: "" },
    matrix: [612, 0, 0, 792, 60, 80],
  },
];

/** The scanned page as HTML of 1224 x 1584 CSS pixels, to be turned into a picture. */
export function scanHtml(fx: ScanFixture): string {
  const rows = fx.lines.map(
    (l) => `<p>${l.map((s) => (typeof s === "string" ? s : `<s->${s.secret}</s->`)).join("")}</p>`,
  );
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 140px 110px; background: #fff; color: #0000c0;
           font: 30px "DejaVu Sans", "Liberation Sans", Arial, sans-serif; }
    p { margin: 0 0 44px; } s- { color: #f00; }</style>${rows.join("")}`;
}

export function scanPdf(fx: ScanFixture, jpeg: Uint8Array): Uint8Array<ArrayBuffer> {
  const image = { jpeg, px: [1224, 1584], matrix: fx.matrix } as const;
  return handPdf({ ...fx, pages: [{ ...fx.page, image }] });
}

export function scanSecrets(fx: ScanFixture): string[] {
  return [
    ...fx.lines.flatMap((l) => l.flatMap((s) => (typeof s === "string" ? [] : [s.secret]))),
    ...handSecrets({ ...fx, pages: [fx.page] }),
  ];
}

/** The values a hand fixture must hide, as they read in the document text. */
export function handSecrets(fx: HandFixture): string[] {
  const strings = (op: string): string =>
    [...op.matchAll(/\(((?:[^()\\]|\\.)*)\)/g)]
      .map((m) => (m[1] ?? "").replace(/\\(.)/g, "$1"))
      .join("");
  const out: string[] = [];
  for (const p of fx.pages) {
    // Consecutive red segments inside one text object form one value.
    for (const textObject of p.content.split(" ET")) {
      let current = "";
      for (const m of textObject.matchAll(
        /(1 0 0|0 0 0\.75) rg (\((?:[^()\\]|\\.)*\) Tj|\[[^\]]*\] TJ)/g,
      )) {
        if (m[1] === "1 0 0") current += strings(m[2] ?? "");
        else if (current !== "") {
          out.push(current);
          current = "";
        }
      }
      if (current !== "") out.push(current);
    }
    for (const f of p.fields ?? []) out.push(f.value);
  }
  return out.map((s) => s.trim());
}

const HTML_BASE = `
  body { margin: 0; font-family: "DejaVu Sans", "Liberation Sans", Arial, sans-serif; color: #0000c0; }
  s- { color: #ff0000; text-decoration: none; }
  main { padding: 48px 56px; }
`;

export const HTML_FIXTURES: readonly HtmlFixture[] = [
  {
    name: "html-letter",
    description: "Chromium print: a justified letter in a serif font",
    css: `main { font-family: "DejaVu Serif", "Liberation Serif", serif; font-size: 11.5pt; text-align: justify; line-height: 1.45; }`,
    body: `
      <p>Dear Ms Example,</p>
      <p>Thank you for your message of last week. As agreed on the phone, we will transfer the
      remaining amount to the account <s->${V.iban}</s-> within ten working days, and we will send
      the confirmation to <s->${V.email}</s-> as soon as the bank has processed the order. Should
      anything be unclear, our office can be reached on <s->${V.phone}</s-> from Monday to Friday.</p>
      <p>For our records we kept the identity document number you gave us, <s->${V.dni}</s->, and we
      will delete it once the contract ends, as described in the privacy notice attached to this
      letter. This paragraph exists only to make the lines long enough to be justified properly.</p>
      <p>Kind regards,<br>The accounts team</p>`,
  },
  {
    name: "html-invoice",
    description: "Chromium print: an invoice with a table, small print and a coloured header",
    css: `
      main { font-size: 10pt; }
      h1 { font-size: 22pt; margin: 0 0 12px; color: #0000c0; }
      table { border-collapse: collapse; width: 100%; margin: 16px 0; }
      td, th { border: 1px solid #99a; padding: 6px 8px; text-align: left; }
      th { background: #eef; }
      .small { font-size: 7.5pt; }`,
    body: `
      <h1>Invoice 2026-0042</h1>
      <table>
        <tr><th>Field</th><th>Value</th><th>Notes</th></tr>
        <tr><td>Customer email</td><td><s->${V.email2}</s-></td><td>primary contact</td></tr>
        <tr><td>Bank account</td><td><s->${V.ibanDe}</s-></td><td>direct debit</td></tr>
        <tr><td>Card on file</td><td><s->${V.card}</s-></td><td>expires soon</td></tr>
        <tr><td>Phone</td><td><s->${V.phone}</s-></td><td>office hours only</td></tr>
      </table>
      <p class="small">Small print: payments made from <s->${V.ip}</s-> were logged for fraud
      prevention. Contact <s->${V.email}</s-> to object.</p>`,
  },
  {
    name: "html-columns",
    description:
      "Chromium print: two newspaper columns, a bold run and a value wrapped over two lines",
    css: `
      main { columns: 2; column-gap: 28px; font-size: 10.5pt; line-height: 1.4; }
      b { font-weight: 700; }`,
    body: `
      <p>The committee met on Tuesday and reviewed the applications received so far. Applicants
      were asked to write to <s->${V.email2}</s-> with any question about the procedure.</p>
      <p>Refunds go to <b><s->${V.iban}</s-></b> unless the applicant names another account.
      The rest of this column is filler text so the second column starts with a new paragraph
      and the layout looks like a real newsletter with several paragraphs of ordinary prose.</p>
      <p>In the second column, a value appears at the very end of a line so it may wrap:
      identity document <s->${V.dni}</s->, and the address of the server <s->${V.ip}</s->.</p>
      <p>Closing remarks without anything personal in them, to fill the page a little.</p>`,
  },
  {
    name: "html-letterspaced",
    description: "Chromium print: letter-spaced text (CSS letter-spacing 0.12em)",
    css: `main { font-size: 11pt; } .wide { letter-spacing: 0.12em; }`,
    body: `
      <p>Ordinary text first, so the font has a few normal lines to learn from.</p>
      <p class="wide">Hotline <s->${V.phone}</s-> all week.</p>
      <p class="wide">Write to <s->${V.email}</s-> for the forms.</p>
      <p>And ordinary text after it, with nothing personal in it at all.</p>`,
  },
  {
    name: "html-break-all",
    description:
      "Chromium print: narrow cells that break values in the middle (word-break: break-all)",
    css: `main { font-size: 11pt; } td { width: 95px; vertical-align: top; padding: 4px 8px; border: 1px solid #99a; word-break: break-all; } table { border-collapse: collapse; }`,
    body: `
      <p>A narrow form where long values wrap wherever the cell ends.</p>
      <table>
        <tr><td>Email</td><td><s->${V.email}</s-></td><td>Phone</td><td><s->${V.phone}</s-></td></tr>
        <tr><td>ID</td><td><s->${V.dni}</s-> checked</td><td>Server</td><td><s->${V.ip}</s-></td></tr>
        <tr><td>Copy</td><td><s->${V.email2}</s-></td><td>Note</td><td>Nothing personal here.</td></tr>
      </table>`,
  },
  {
    name: "html-landscape",
    description: "Chromium print: landscape page with large and rotated headings",
    landscape: true,
    css: `
      main { font-size: 14pt; }
      .big { font-size: 28pt; }
      .tilt { display: inline-block; transform: rotate(-12deg); margin: 30px 0; }`,
    body: `
      <p class="big">Ticket for <s->${V.email}</s-></p>
      <p><span class="tilt">Seat booked by <s->${V.phone}</s-></span></p>
      <p>Paid with IBAN <s->${V.ibanDe}</s-> on arrival.</p>`,
  },
];

/** The full HTML document of an HTML fixture. */
export function htmlDocument(fx: HtmlFixture): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${HTML_BASE}${fx.css ?? ""}</style></head><body><main>${fx.body}</main></body></html>`;
}

/** The values an HTML fixture must hide. */
export function htmlSecrets(fx: HtmlFixture): string[] {
  return [...fx.body.matchAll(/<s->(.*?)<\/s->/g)].map((m) => m[1] ?? "");
}
