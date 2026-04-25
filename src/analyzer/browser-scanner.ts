import type { SourceFile } from "./adapter.ts";

const IGNORE = new Set([".git", ".dart_tool", "build", ".idea", ".vscode", "node_modules", ".pub-cache"]);

/**
 * File System Access API ile seçilen klasörü tarayıp .dart dosyalarını döndürür.
 * Projenin kökünde `lib/` varsa oraya iner (Flutter yapısı), yoksa seçilen kök kullanılır.
 */
export async function pickAndScan(): Promise<{ root: string; files: SourceFile[] } | null> {
  // --- Modern API (showDirectoryPicker) ---
  if ("showDirectoryPicker" in window) {
    try {
      // @ts-ignore
      const dirHandle: FileSystemDirectoryHandle = await window.showDirectoryPicker({ mode: "read" });
      let root = dirHandle;
      let rootName = dirHandle.name;
      try {
        const lib = await (dirHandle as any).getDirectoryHandle("lib", { create: false });
        root = lib;
        rootName = dirHandle.name + "/lib";
      } catch {}

      const files: SourceFile[] = [];
      await walk(root, "", files);
      return { root: rootName, files };
    } catch (e: any) {
      if (e.name === "AbortError") return null;
      console.warn("[picker] showDirectoryPicker failed, falling back...", e);
    }
  }

  // --- Fallback API (<input webkitdirectory>) ---
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    // @ts-ignore
    input.webkitdirectory = true;
    input.onchange = async () => {
      const inputFiles = Array.from(input.files || []);
      if (inputFiles.length === 0) { resolve(null); return; }
      
      const firstPath = (inputFiles[0] as any).webkitRelativePath || "";
      const rootName = firstPath.split("/")[0] || "seçilen-klasör";
      
      const files: SourceFile[] = inputFiles
        .filter(f => f.name.endsWith(".dart"))
        .map(f => ({
          relPath: (f as any).webkitRelativePath.replace(/^[^/]+\//, ""),
          lang: "dart",
          readText: () => f.text()
        }));
      
      resolve({ root: rootName, files });
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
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
