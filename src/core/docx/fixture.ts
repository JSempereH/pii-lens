import { strToU8, zipSync } from "fflate";

/**
 * Builds a small synthetic .docx for tests. Every personal looking value in it is
 * fake (example.org, documentation IBAN). It deliberately contains the hard
 * cases: values split across formatting runs, a tracked deletion, a header,
 * a comment with an author, a mailto link, metadata and a page thumbnail.
 */
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const run = (t: string, bold = false): string =>
  `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t>${t}</w:t></w:r>`;

export const FIXTURE_SECRETS = {
  splitEmail: "maria.example@example.org",
  iban: "ES91 2100 0418 4502 0005 1332",
  phone: "+34 612 345 678",
  deleted: "secret@deleted.example",
  header: "header@example.org",
  comment: "jonas@example.org",
  mailto: "link.person@example.org",
  textbox: "boxed@example.org",
  creator: "Jane Doe",
  modifier: "John Roe",
  trackAuthor: "Track Author",
} as const;

export function buildDocx(): Uint8Array<ArrayBuffer> {
  const document = `${DECL}<w:document ${W} ${R}><w:body>
<w:p>${run("Mail ")}${run("maria.exam", true)}${run("ple@example.org")}${run(" now.")}</w:p>
<w:p>${run("IBAN ")}${run(FIXTURE_SECRETS.iban)}<w:r><w:tab/></w:r>${run("Call ")}${run("+34 612")}${run(" 345 678", true)}</w:p>
<w:p>${run("Kept text ")}<w:del w:id="1" w:author="${FIXTURE_SECRETS.trackAuthor}" w:date="2020-01-01T00:00:00Z"><w:r><w:delText>${FIXTURE_SECRETS.deleted}</w:delText></w:r></w:del><w:ins w:id="2" w:author="${FIXTURE_SECRETS.trackAuthor}" w:date="2020-01-01T00:00:00Z">${run(" inserted")}</w:ins></w:p>
<w:p><w:hyperlink r:id="rId5" w:tooltip="write to link.person">${run("write here")}</w:hyperlink></w:p>
<w:p><w:r><w:pict><w:txbxContent><w:p>${run(FIXTURE_SECRETS.textbox)}</w:p></w:txbxContent></w:pict></w:r>${run("after box")}</w:p>
<w:p>${run("Same value again: maria.example@example.org")}</w:p>
</w:body></w:document>`;

  const header = `${DECL}<w:hdr ${W}><w:p>${run(`Confidential ${FIXTURE_SECRETS.header}`)}</w:p></w:hdr>`;
  const comments = `${DECL}<w:comments ${W}><w:comment w:id="0" w:author="${FIXTURE_SECRETS.creator}" w:initials="JD" w:date="2020-01-01T00:00:00Z"><w:p>${run(`ask ${FIXTURE_SECRETS.comment}`)}</w:p></w:comment></w:comments>`;
  const core = `${DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${FIXTURE_SECRETS.creator}</dc:creator><cp:lastModifiedBy>${FIXTURE_SECRETS.modifier}</cp:lastModifiedBy><dc:title>Quarterly letter</dc:title></cp:coreProperties>`;
  const app = `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>Acme Fixture Corp</Company></Properties>`;
  const custom = `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property name="Owner"><lpwstr>${FIXTURE_SECRETS.creator}</lpwstr></property></Properties>`;
  const rels = `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>`;
  const docRels = `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:${FIXTURE_SECRETS.mailto}" TargetMode="External"/></Relationships>`;
  const types = `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="jpeg" ContentType="image/jpeg"/></Types>`;

  return new Uint8Array(
    zipSync({
      "[Content_Types].xml": strToU8(types),
      "_rels/.rels": strToU8(rels),
      "word/document.xml": strToU8(document),
      "word/header1.xml": strToU8(header),
      "word/comments.xml": strToU8(comments),
      "word/_rels/document.xml.rels": strToU8(docRels),
      "docProps/core.xml": strToU8(core),
      "docProps/app.xml": strToU8(app),
      "docProps/custom.xml": strToU8(custom),
      "docProps/thumbnail.jpeg": new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      "word/media/image1.png": new Uint8Array([1, 2, 3]),
    }),
  );
}
