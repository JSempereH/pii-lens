export interface Principle {
  readonly title: string;
  readonly body: string;
}

export const PRINCIPLES: readonly Principle[] = [
  {
    title: "Private by design",
    body: "Documents are processed on your device. No uploads, no backend, no analytics that read your data. A strict CSP enforces it.",
  },
  {
    title: "Recall first",
    body: "A missed identifier is the serious failure. Defaults lean toward catching more, and you review the false alarms.",
  },
  {
    title: "Auditable",
    body: "Every decision is recorded and exportable. Reports never contain the original text, only positions, types and hashes.",
  },
  {
    title: "Honest about limits",
    body: "A detection and redaction aid, not a guarantee of anonymization. Pseudonymized data is still personal data under the GDPR.",
  },
];

/** Shown on the page, next to the features. The long version is docs/limitations.md. */
export const LIMITS: readonly string[] = [
  "It cannot promise that everything personal was found. Detection misses things, and a clean result is not proof of a clean text.",
  "Masked, substituted or hashed data can still be personal data. It is not anonymous because a tool changed it.",
  "The language model finds names, organizations and places. It is less reliable on all-lowercase or all-uppercase text and on languages outside its ten.",
  "Scanned pages and photos are read with OCR, which misreads characters, so some values are missed. It does not read handwriting, form fields or annotations.",
  "Street addresses are only partly found, and it does not understand context, such as a rare job in a small town.",
  "PDF black boxes are placed from estimated positions, and a PDF comes out as page images (no selectable text). Check the redacted pages by eye before you share them.",
  "The accuracy numbers come from synthetic data. Real documents will behave differently.",
  "Loading the page and the model lets your host and Hugging Face see your IP address. They never see your text.",
];
