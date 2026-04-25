import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { SourceFile } from "./adapter.ts";

export interface FileEntry extends SourceFile {
  absPath: string;
  size: number;
}

const IGNORE = new Set([".git", ".dart_tool", "build", ".idea", ".vscode", "node_modules", ".pub-cache"]);

export async function scan(root: string): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  const absRoot = path.resolve(root);
  await walk(absRoot, absRoot, out);
  return out;
}

async function walk(dir: string, root: string, out: FileEntry[]): Promise<void> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (IGNORE.has(e.name)) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      await walk(abs, root, out);
    } else if (e.isFile() && e.name.endsWith(".dart")) {
      const st = await fs.stat(abs);
      const relPath = path.relative(root, abs).split(path.sep).join("/");
      out.push({
        absPath: abs,
        relPath,
        lang: "dart",
        size: st.size,
        readText: () => fs.readFile(abs, "utf8")
      });
    }
  }
}
