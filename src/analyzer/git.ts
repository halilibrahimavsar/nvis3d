let execSync: any = null;
let initialized = false;

async function initGit() {
  if (initialized) return;
  if (typeof window !== "undefined") {
    initialized = true;
    return;
  }
  try {
    if (typeof process !== "undefined" && process.versions && process.versions.node) {
      const cp = await import(/* @vite-ignore */ "node:child_process");
      execSync = cp.execSync;
    }
  } catch (e) {}
  initialized = true;
}


export interface GitFileMetrics {
  churn: number;
  lastModified: number;
}

export async function getGitMetrics(root: string): Promise<Record<string, GitFileMetrics>> {
  await initGit();
  const metrics: Record<string, GitFileMetrics> = {};
  
  if (!execSync) return metrics;

  try {
    // 1. Get churn for all files: count occurrences in log
    // format: "  count filename"
    const churnRaw = execSync(
      `git log --name-only --format= | grep -v '^$' | sort | uniq -c`,
      { cwd: root, maxBuffer: 10 * 1024 * 1024 }
    ).toString();
    
    churnRaw.split("\n").forEach((line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) return;
      const count = parseInt(parts[0]);
      const path = parts.slice(1).join(" ");
      metrics[path] = { churn: count, lastModified: 0 };
    });

    // 2. Get last modified for all files
    // format: "timestamp filename"
    const lastModRaw = execSync(
      `git ls-files | xargs -n 1 -I {} git log -1 --format="%at {}" -- {}`,
      { cwd: root, maxBuffer: 10 * 1024 * 1024 }
    ).toString();

    lastModRaw.split("\n").forEach((line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const parts = trimmed.split(" ");
      if (parts.length < 2) return;
      const ts = parseInt(parts[0]);
      const path = parts.slice(1).join(" ");
      if (metrics[path]) {
        metrics[path].lastModified = ts;
      } else {
        metrics[path] = { churn: 1, lastModified: ts };
      }
    });

  } catch (e) {
    console.warn("[git] Git verisi alınamadı veya bu bir git deposu değil.");
  }

  return metrics;
}
