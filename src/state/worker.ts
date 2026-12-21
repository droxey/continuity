interface Pending {
  resolve: (result: unknown) => void;
  reject: (reason: Error) => void;
  progress?: Progress;
  stageProgress?: StageProgress;
}

/** Percent done, with bytes read and the total when the worker knows them. */
export type Progress = (percent: number, size?: {read: number; total: number}) => void;

/** One stage update from the worker, for example a count of finished import files. */
export type StageProgress = (update: {stage: string; completed: number; total: number | null}) => void;

export class AnalysisClient {
  private worker?: Worker;
  private serial = 0;
  private pending = new Map<number, Pending>();

  private start() {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("../workers/analysis.worker.ts", import.meta.url), {type:"module"});
    worker.addEventListener("message", event => {
      const {id, ok, error, data, progress, read, total, stage, completed} = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      if (typeof stage === "string" && Number.isSafeInteger(completed)) {
        entry.stageProgress?.({stage, completed, total: typeof total === "number" ? total : null});
        return;
      }
      if (typeof progress === "number") {
        const size = Number.isSafeInteger(read) && Number.isSafeInteger(total) && total > 0 ? {read: Math.min(read, total), total} : undefined;
        entry.progress?.(Math.max(0, Math.min(100, progress)), size);
        return;
      }
      if (typeof ok !== "boolean") return;
      this.pending.delete(id);
      if (ok) {
        entry.resolve(data);
      } else {
        entry.reject(new Error(typeof error === "string" ? error : "Analysis failed."));
      }
    });
    worker.addEventListener("error", () => this.reset("The local analysis stopped. Choose your export again."));
    this.worker = worker;
    return worker;
  }

  call<T>(op: string, fields: Record<string, unknown> = {}, progress?: Progress, stageProgress?: StageProgress): Promise<T> {
    return new Promise((resolve, reject) => {
      const worker = this.start();
      const id = ++this.serial;
      this.pending.set(id, {resolve: value => resolve(value as T), reject, progress, stageProgress});
      try { worker.postMessage({...fields, op, id}); }
      catch { this.pending.delete(id); reject(new Error("Could not transfer that input to the local worker.")); }
    });
  }

  reset(reason = "Analysis cancelled.") {
    this.worker?.terminate();
    this.worker = undefined;
    for (const entry of this.pending.values()) {
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }
}

export type Format = "zip" | "markdown" | "json";
export type Page<T> = {rows:T[], total:number, nextOffset:number | null, omitted?:number};
export const emptyPage = {rows:[],total:0,nextOffset:null};
export type PackagePreview = {filename:string,mime:string,bytes:number,excerpt:string,truncated:boolean,manifest:{remainingFindings:number,sourceCount:number,reasoning?:{included:boolean,available:number,excludedItems:number},coverage:{catalogCategories:number,localPatternCategories:number,manualCategories:number}}};
