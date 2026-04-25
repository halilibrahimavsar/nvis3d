import type { SourceFile } from "./adapter.ts";

const IGNORE = new Set([".git", ".dart_tool", "build", ".idea", ".vscode", "node_modules", ".pub-cache"]);

/**
 * File System Access API ile seçilen klasörü tarayıp .dart dosyalarını döndürür.
 * Projenin kökünde `lib/` varsa oraya iner (Flutter yapısı), yoksa seçilen kök kullanılır.
 */
export async function pickAndScan(): Promise<{ root: string; files: SourceFile[] } | null> {
  // @ts-ignore — File System Access API
  if (!("showDirectoryPicker" in window)) {
    throw new Error("Tarayıcınız klasör seçmeyi desteklemiyor (Chromium tabanlı bir tarayıcı gerekli).");
  }
  // @ts-ignore
  const dirHandle: FileSystemDirectoryHandle = await window.showDirectoryPicker({ mode: "read" });

  let root = dirHandle;
  let rootName = dirHandle.name;
  // lib/ varsa oraya in
  try {
    const lib = await (dirHandle as any).getDirectoryHandle("lib", { create: false });
    root = lib;
    rootName = dirHandle.name + "/lib";
  } catch {}

  const files: SourceFile[] = [];
  await walk(root, "", files);
  return { root: rootName, files };
}

async function walk(dir: any, prefix: string, out: SourceFile[]): Promise<void> {
  for await (const [name, handle] of (dir as any).entries()) {
    if (IGNORE.has(name)) continue;
    const relPath = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === "directory") {
      await walk(handle, relPath, out);
    } else if (handle.kind === "file" && name.endsWith(".dart")) {
      out.push({
        relPath,
        lang: "dart",
        readText: async () => {
          const f: File = await handle.getFile();
          return await f.text();
        }
      });
    }
  }
}
