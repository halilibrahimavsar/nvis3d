// Web Worker: ana iş parçacığını dondurmadan grafik kurar.
// Vite `?worker` syntax ile yüklenir.
import { buildGraph } from "./lifter.ts";

interface WorkerInputFile {
  relPath: string;
  lang: string;
  text: string;
}
interface WorkerRequest {
  rootName: string;
  files: WorkerInputFile[];
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { rootName, files } = ev.data;
  try {
    const total = files.length;
    let parsed = 0;
    const wrapped = files.map(f => ({
      relPath: f.relPath,
      lang: f.lang,
      readText: async () => {
        parsed++;
        if (parsed % 25 === 0 || parsed === total) {
          (self as any).postMessage({ kind: "progress", parsed, total });
        }
        return f.text;
      }
    }));
    const graph = await buildGraph(rootName, wrapped);
    (self as any).postMessage({ kind: "done", graph });
  } catch (err: any) {
    (self as any).postMessage({ kind: "error", message: err?.message ?? String(err) });
  }
};
