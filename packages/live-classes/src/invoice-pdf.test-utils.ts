/**
 * Test-only helpers for inspecting invoice PDFs.
 *
 * The renderer embeds subset TrueType fonts, so page content holds glyph ids,
 * not text. `extractPdfPageTexts` decodes them through each font's ToUnicode
 * CMap — the same path a PDF viewer uses for copy/paste and search — which
 * makes it a genuine check that the text is selectable and searchable.
 */

import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
} from "pdf-lib";

function streamText(stream: PDFRawStream): string {
  return Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
}

function utf16beFromHex(hex: string): string {
  let out = "";
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
  return out;
}

/** Parses bfchar / bfrange sections of a ToUnicode CMap into glyph-id -> text. */
function parseToUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of (block[1] ?? "").matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(Number.parseInt(m[1]!, 16), utf16beFromHex(m[2]!));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of (block[1] ?? "").matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
      const lo = Number.parseInt(m[1]!, 16);
      const hi = Number.parseInt(m[2]!, 16);
      if (m[3]) {
        const base = utf16beFromHex(m[3]);
        for (let g = lo; g <= hi; g++) {
          map.set(g, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (g - lo)));
        }
      } else if (m[4]) {
        const items = [...m[4].matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => utf16beFromHex(x[1]!));
        items.forEach((t, k) => map.set(lo + k, t));
      }
    }
  }
  return map;
}

/** Returns the decoded text of every page, one string per page (lines joined by newlines). */
export async function extractPdfPageTexts(pdf: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(pdf);
  const texts: string[] = [];

  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    const fontDict = resources?.lookupMaybe(PDFName.of("Font"), PDFDict);
    const fontMaps = new Map<string, Map<number, string>>();
    for (const [name] of fontDict?.entries() ?? []) {
      const font = fontDict!.lookup(name, PDFDict);
      const toUnicode = font.lookup(PDFName.of("ToUnicode"));
      if (toUnicode instanceof PDFRawStream) fontMaps.set(name.decodeText(), parseToUnicode(streamText(toUnicode)));
    }

    const contents = page.node.Contents();
    const parts: PDFRawStream[] = [];
    if (contents instanceof PDFRawStream) parts.push(contents);
    else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const entry = contents.lookup(i);
        if (entry instanceof PDFRawStream) parts.push(entry);
      }
    }

    let out = "";
    let current: Map<number, string> | undefined;
    for (const part of parts) {
      for (const m of streamText(part).matchAll(/\/(\S+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>\s*Tj|ET/g)) {
        if (m[1]) current = fontMaps.get(m[1]);
        else if (m[2] && current) {
          for (let i = 0; i + 4 <= m[2].length; i += 4) out += current.get(Number.parseInt(m[2].slice(i, i + 4), 16)) ?? "�";
        } else out += "\n";
      }
    }
    texts.push(out);
  }
  return texts;
}

export async function extractPdfText(pdf: Buffer): Promise<string> {
  return (await extractPdfPageTexts(pdf)).join("\n");
}
