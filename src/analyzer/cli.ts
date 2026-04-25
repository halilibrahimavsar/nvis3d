import { promises as fs } from "node:fs";
import * as path from "node:path";
import { scan } from "./scanner.ts";
import { buildGraph } from "./lifter.ts";

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("kullanım: npm run scan -- <flutter-proje-dizini> [--out public/graph.json]");
    process.exit(1);
  }
  const target = path.resolve(args[0]);
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.resolve("public/graph.json");

  // lib/ varsa oraya in, yoksa proje kökü
  const libDir = path.join(target, "lib");
  let root = target;
  try {
    const st = await fs.stat(libDir);
    if (st.isDirectory()) root = libDir;
  } catch {}

  console.log(`[scan] kök: ${root}`);
  const files = await scan(root);
  console.log(`[scan] ${files.length} .dart dosyası bulundu`);

  const graph = await buildGraph(root, files);
  const nodeCount = Object.keys(graph.nodes).length;
  console.log(`[lift] ${nodeCount} düğüm, ${graph.edges.length} kenar`);

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(graph));
  console.log(`[write] ${outPath}`);
}

main().catch(e => { console.error(e); process.exit(1); });
