// Hafif Dart sözdizim renklendirici — bağımsız, regex tabanlı.
// HTML-escape edilmiş kaynağı alır ve <span class="tok-..."> ile sarar.

const KEYWORDS = new Set([
  "abstract","as","assert","async","await","break","case","catch","class","const",
  "continue","covariant","default","deferred","do","dynamic","else","enum","export",
  "extends","extension","external","factory","false","final","finally","for","Function",
  "get","hide","if","implements","import","in","interface","is","late","library",
  "mixin","new","null","on","operator","part","required","rethrow","return","sealed",
  "set","show","static","super","switch","sync","this","throw","true","try","typedef",
  "var","void","while","with","yield","record","when"
]);
const TYPES = new Set([
  "int","double","num","bool","String","List","Map","Set","Iterable","Future","Stream",
  "Object","Never","Symbol","Type","Runes","BigInt","Duration","DateTime","Uri","Widget",
  "BuildContext","StatelessWidget","StatefulWidget","State","Key","Color"
]);

const RX = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|&quot;[^&]*?&quot;|&#39;[^&]*?&#39;|`[^`]*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b|@[A-Za-z_][\w]*)/g;

export function highlightDart(escaped: string): string {
  return escaped.replace(RX, (m) => {
    if (m.startsWith("//") || m.startsWith("/*")) return `<span class="tok-com">${m}</span>`;
    if (m.startsWith("&quot;") || m.startsWith("&#39;") || m.startsWith("`")) return `<span class="tok-str">${m}</span>`;
    if (m.startsWith("@")) return `<span class="tok-ann">${m}</span>`;
    if (/^\d/.test(m)) return `<span class="tok-num">${m}</span>`;
    if (KEYWORDS.has(m)) return `<span class="tok-kw">${m}</span>`;
    if (TYPES.has(m) || /^[A-Z][A-Za-z0-9_]*$/.test(m)) return `<span class="tok-typ">${m}</span>`;
    return m;
  });
}
