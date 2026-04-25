import type { LanguageAdapter, RawFile, RawClass, RawMethod, RawImport } from "./adapter.ts";

/**
 * MVP Dart çıkarıcısı: string/comment'leri maskeler, süslü-parantez derinliğini
 * karakter-karakter izleyerek sınıf ve metod gövdelerini ayıklar.
 * Tree-sitter değil — ama aynı LanguageAdapter arayüzünü konuşur, sonradan swap edilebilir.
 */

function stripStringsAndComments(src: string): string {
  // Aynı uzunlukta maskelenmiş kopya döndürür → line offset'leri korunur.
  const buf = src.split("");
  let i = 0;
  const n = buf.length;
  while (i < n) {
    const c = buf[i];
    const c2 = buf[i + 1];
    if (c === "/" && c2 === "/") {
      while (i < n && buf[i] !== "\n") { buf[i] = " "; i++; }
    } else if (c === "/" && c2 === "*") {
      buf[i] = " "; buf[i + 1] = " "; i += 2;
      while (i < n && !(buf[i] === "*" && buf[i + 1] === "/")) {
        if (buf[i] !== "\n") buf[i] = " ";
        i++;
      }
      if (i < n) { buf[i] = " "; buf[i + 1] = " "; i += 2; }
    } else if (c === "r" && (c2 === '"' || c2 === "'")) {
      buf[i] = " ";
      i++;
      const q = buf[i]; buf[i] = " "; i++;
      while (i < n && buf[i] !== q) { if (buf[i] !== "\n") buf[i] = " "; i++; }
      if (i < n) { buf[i] = " "; i++; }
    } else if (c === '"' || c === "'") {
      const triple = buf[i + 1] === c && buf[i + 2] === c;
      if (triple) {
        buf[i] = buf[i + 1] = buf[i + 2] = " ";
        i += 3;
        while (i < n && !(buf[i] === c && buf[i + 1] === c && buf[i + 2] === c)) {
          if (buf[i] !== "\n") buf[i] = " ";
          i++;
        }
        if (i < n) { buf[i] = buf[i + 1] = buf[i + 2] = " "; i += 3; }
      } else {
        buf[i] = " "; i++;
        while (i < n && buf[i] !== c && buf[i] !== "\n") {
          if (buf[i] === "\\" && i + 1 < n) { buf[i] = " "; buf[i + 1] = " "; i += 2; continue; }
          buf[i] = " "; i++;
        }
        if (i < n && buf[i] === c) { buf[i] = " "; i++; }
      }
    } else {
      i++;
    }
  }
  return buf.join("");
}

function lineOf(src: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < src.length; i++) if (src[i] === "\n") line++;
  return line;
}

function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) return i; }
  }
  return -1;
}

const CLASS_RE = /\b(abstract\s+)?(class|mixin|enum|extension)\s+(\w+)(?:\s*<[^{>]*>)?(?:\s+on\s+([\w,\s<>]+?))?(?:\s+extends\s+([\w<>\.]+))?(?:\s+with\s+([\w,\s<>\.]+?))?(?:\s+implements\s+([\w,\s<>\.]+?))?\s*\{/g;

const IMPORT_RE = /\b(import|export|part)\s+['"]([^'"]+)['"]/g;

// Metod imzası: <dönüş tipi?> <isim>(<args>) <async?|sync*?|=>?> { veya =>
const METHOD_RE = /(?:^|\n)[ \t]*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:static|final|const|factory|external|abstract|late|get|set)\s+)*(?:[\w<>,?\s\.]+?\s+)?(\w+)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?:async\*?|sync\*?)?\s*(\{|=>)/g;

function splitTypes(s: string | undefined): string[] {
  if (!s) return [];
  return s.split(",").map(x => x.trim().replace(/<.*$/, "")).filter(Boolean);
}

function countCyclomatic(body: string): number {
  let c = 1;
  const patterns = [/\bif\b/g, /\belse\s+if\b/g, /\bfor\b/g, /\bwhile\b/g, /\bcase\b/g, /\bcatch\b/g, /\?\?/g, /&&/g, /\|\|/g];
  for (const p of patterns) c += (body.match(p) ?? []).length;
  return c;
}

function parseMethods(classBody: string, bodyStart: number, originalSrc: string): RawMethod[] {
  const methods: RawMethod[] = [];
  METHOD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = METHOD_RE.exec(classBody)) !== null) {
    const name = m[1];
    if (["if", "for", "while", "switch", "return", "catch", "else", "do"].includes(name)) continue;
    const sigEnd = m.index + m[0].length - 1; // '{' veya '>' konumu (classBody içi)
    const absIdx = bodyStart + sigEnd;
    let endAbs: number;
    if (m[3] === "{") {
      endAbs = findMatchingBrace(originalSrc, absIdx);
      if (endAbs < 0) continue;
    } else {
      // =>  → ';' ya da satır sonu
      endAbs = originalSrc.indexOf(";", absIdx);
      if (endAbs < 0) endAbs = originalSrc.indexOf("\n", absIdx);
      if (endAbs < 0) endAbs = absIdx + 1;
    }
    const startLine = lineOf(originalSrc, bodyStart + m.index);
    const endLine = lineOf(originalSrc, endAbs);
    const body = originalSrc.slice(absIdx, endAbs + 1);
    methods.push({ name, startLine, endLine, body });
  }
  return methods;
}

export const dartAdapter: LanguageAdapter = {
  lang: "dart",
  parseFile(source: string): RawFile {
    const masked = stripStringsAndComments(source);

    const imports: RawImport[] = [];
    IMPORT_RE.lastIndex = 0;
    let im: RegExpExecArray | null;
    // import path'leri tırnak içinde olduğundan orijinal kaynakta aranır
    while ((im = IMPORT_RE.exec(source)) !== null) {
      imports.push({ target: im[2], weight: 1 });
    }

    const classes: RawClass[] = [];
    CLASS_RE.lastIndex = 0;
    let cm: RegExpExecArray | null;
    while ((cm = CLASS_RE.exec(masked)) !== null) {
      const kind = cm[2] as RawClass["kind"];
      const name = cm[3];
      const extendsName = cm[5];
      const mixinNames = splitTypes(cm[6]);
      const implementsNames = splitTypes(cm[7]);
      const braceIdx = cm.index + cm[0].length - 1;
      const endIdx = findMatchingBrace(masked, braceIdx);
      if (endIdx < 0) continue;

      const startLine = lineOf(masked, cm.index);
      const endLine = lineOf(masked, endIdx);
      const body = source.slice(braceIdx + 1, endIdx);
      const methods = parseMethods(body, braceIdx + 1, source);

      classes.push({ name, kind, startLine, endLine, extendsName, mixinNames, implementsNames, methods });
      CLASS_RE.lastIndex = endIdx; // iç içe sınıfları atla (MVP)
    }

    const topLevelFunctions = parseTopLevelFunctions(masked, source, classes);
    return { imports, classes, topLevelFunctions };
  }
};

/** Sınıf dışındaki üst-düzey fonksiyonlar (main() dahil). */
function parseTopLevelFunctions(masked: string, originalSrc: string, classes: RawClass[]): RawMethod[] {
  // Sınıf span'larını (masked içi indeksleri) bul, onların içindeki eşleşmeleri ele
  const classSpans: [number, number][] = [];
  CLASS_RE.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = CLASS_RE.exec(masked)) !== null) {
    const braceIdx = cm.index + cm[0].length - 1;
    const endIdx = findMatchingBrace(masked, braceIdx);
    if (endIdx < 0) continue;
    classSpans.push([cm.index, endIdx]);
    CLASS_RE.lastIndex = endIdx;
  }
  const inClass = (i: number) => classSpans.some(([a, b]) => i >= a && i <= b);

  const out: RawMethod[] = [];
  METHOD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = METHOD_RE.exec(masked)) !== null) {
    if (inClass(m.index)) continue;
    const name = m[1];
    if (["if", "for", "while", "switch", "return", "catch", "else", "do", "class", "mixin", "enum"].includes(name)) continue;
    const sigEnd = m.index + m[0].length - 1;
    let endAbs: number;
    if (m[3] === "{") {
      endAbs = findMatchingBrace(originalSrc, sigEnd);
      if (endAbs < 0) continue;
    } else {
      endAbs = originalSrc.indexOf(";", sigEnd);
      if (endAbs < 0) endAbs = originalSrc.indexOf("\n", sigEnd);
      if (endAbs < 0) endAbs = sigEnd + 1;
    }
    const startLine = lineOf(originalSrc, m.index);
    const endLine = lineOf(originalSrc, endAbs);
    out.push({ name, startLine, endLine, body: originalSrc.slice(sigEnd, endAbs + 1) });
  }
  return out;
}

export const _internal = { stripStringsAndComments, countCyclomatic };
