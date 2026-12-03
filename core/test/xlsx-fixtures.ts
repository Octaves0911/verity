import * as XLSX from 'xlsx';

/**
 * Builds .xlsx files from raw OOXML parts, laid out the way Excel writes them (shared strings,
 * shared formulas, relationships), so tests do not depend on SheetJS's own writer.
 */

export interface FixtureSheet {
  name: string;
  /** Inner XML of <sheetData>, plus anything after it (mergeCells, dataValidations, ...). */
  sheetData: string;
  after?: string;
  state?: 'hidden' | 'veryHidden';
}

export interface FixtureOptions {
  sheets: FixtureSheet[];
  sharedStrings?: string[];
  definedNames?: Array<{ name: string; ref: string; localSheetId?: number }>;
  /** Extra parts, for example a fake chart or vbaProject.bin. */
  extraParts?: Record<string, string | Uint8Array>;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildXlsx(options: FixtureOptions): Uint8Array {
  const parts: Record<string, string | Uint8Array> = {};
  const sheetOverrides = options.sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');
  parts['[Content_Types].xml'] =
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheetOverrides +
    (options.sharedStrings
      ? '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
      : '') +
    '</Types>';
  parts['_rels/.rels'] =
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  const sheetsXml = options.sheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`,
    )
    .join('');
  const names = (options.definedNames ?? [])
    .map(
      (n) =>
        `<definedName name="${escapeXml(n.name)}"${n.localSheetId !== undefined ? ` localSheetId="${n.localSheetId}"` : ''}>${escapeXml(n.ref)}</definedName>`,
    )
    .join('');
  parts['xl/workbook.xml'] =
    `${XML}<workbook xmlns="${NS}" xmlns:r="${R}"><sheets>${sheetsXml}</sheets>` +
    (names ? `<definedNames>${names}</definedNames>` : '') +
    '</workbook>';

  const rels = options.sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('');
  const sharedRel = options.sharedStrings
    ? `<Relationship Id="rId${options.sheets.length + 1}" Type="${R}/sharedStrings" Target="sharedStrings.xml"/>`
    : '';
  parts['xl/_rels/workbook.xml.rels'] =
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}${sharedRel}</Relationships>`;

  options.sheets.forEach((sheet, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] =
      `${XML}<worksheet xmlns="${NS}" xmlns:r="${R}"><sheetData>${sheet.sheetData}</sheetData>${sheet.after ?? ''}</worksheet>`;
  });
  if (options.sharedStrings) {
    const items = options.sharedStrings
      .map((t) => `<si><t xml:space="preserve">${escapeXml(t)}</t></si>`)
      .join('');
    parts['xl/sharedStrings.xml'] =
      `${XML}<sst xmlns="${NS}" count="${options.sharedStrings.length}" uniqueCount="${options.sharedStrings.length}">${items}</sst>`;
  }
  Object.assign(parts, options.extraParts ?? {});

  const cfb = XLSX.CFB.utils.cfb_new();
  const encoder = new TextEncoder();
  for (const [path, content] of Object.entries(parts)) {
    XLSX.CFB.utils.cfb_add(
      cfb,
      path,
      typeof content === 'string' ? encoder.encode(content) : content,
    );
  }
  const out = XLSX.CFB.write(cfb, { fileType: 'zip', type: 'array', compression: true }) as
    ArrayBuffer | number[];
  return out instanceof ArrayBuffer ? new Uint8Array(out) : Uint8Array.from(out);
}

/** A cell in a <row>: number, inline string, boolean, error, or formula with a cached value. */
export const c = {
  n: (ref: string, v: number, s?: number) =>
    `<c r="${ref}"${s !== undefined ? ` s="${s}"` : ''}><v>${v}</v></c>`,
  s: (ref: string, index: number) => `<c r="${ref}" t="s"><v>${index}</v></c>`,
  str: (ref: string, text: string) =>
    `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`,
  b: (ref: string, v: boolean) => `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`,
  e: (ref: string, code: string) => `<c r="${ref}" t="e"><v>${code}</v></c>`,
  f: (ref: string, formula: string, cached: number | string, attrs = '') =>
    typeof cached === 'number'
      ? `<c r="${ref}"><f${attrs}>${escapeXml(formula)}</f><v>${cached}</v></c>`
      : `<c r="${ref}" t="str"><f${attrs}>${escapeXml(formula)}</f><v>${escapeXml(cached)}</v></c>`,
  /** Follower cell of a shared formula (Excel writes only the group index). */
  shared: (ref: string, si: number, cached: number) =>
    `<c r="${ref}"><f t="shared" si="${si}"/><v>${cached}</v></c>`,
};

export const row = (r: number, cells: string[], attrs = '') =>
  `<row r="${r}"${attrs}>${cells.join('')}</row>`;
