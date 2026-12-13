import type {
  TajweedCalibration,
  TajweedHead,
  TajweedHeads,
} from "@quran-lab/tajweedformer";
import {
  evaluateTakeWithCalibration,
  type EvaluateTakeOptions,
  type TakeEvaluationResult,
} from "@/lib/tasmee-feedback";
import type { TasmeeReferenceSlice } from "@/lib/tasmee-reference";

export interface SerializedHeadBuffer {
  readonly name: string;
  readonly frames: number;
  readonly classes: number;
  readonly frameMs: number;
  readonly values: Float32Array;
}

export interface TasmeeEvalWorkerRequest {
  readonly id: number;
  readonly heads: readonly SerializedHeadBuffer[];
  readonly calibrationJson: Record<string, unknown> | null;
  readonly slice: TasmeeReferenceSlice;
  readonly options: EvaluateTakeOptions;
}

export interface TasmeeEvalWorkerResponse {
  readonly id: number;
  readonly result?: TakeEvaluationResult;
  readonly error?: string;
}

function buildHeadsAdapter(buffers: readonly SerializedHeadBuffer[]): TajweedHeads {
  const byName = new Map<string, TajweedHead>();
  for (const b of buffers) {
    byName.set(b.name, {
      name: b.name,
      frames: b.frames,
      classes: b.classes,
      frameMs: b.frameMs,
      values: b.values,
    } as unknown as TajweedHead);
  }
  return {
    names: buffers.map((b) => b.name),
    get(name: string) {
      return byName.get(name) ?? null;
    },
    greedy() {
      return [];
    },
    decoded() {
      return { text: "", tokens: [], words: [], frames: [] };
    },
  } as unknown as TajweedHeads;
}

function buildCalibrationAdapter(
  calibrationJson: Record<string, unknown> | null,
): TajweedCalibration | null {
  if (!calibrationJson) {
    return null;
  }
  const contexts = (calibrationJson.contexts ?? {}) as Record<string, unknown>;
  return {
    format: (calibrationJson.format as string | null) ?? null,
    sha256: "",
    text: "",
    json: calibrationJson,
    contexts: Object.keys(contexts),
    classes: (calibrationJson.classes as string[]) ?? [],
    presets: (calibrationJson.presets as string[]) ?? [],
    context(name: string) {
      return (contexts[name] ?? null) as never;
    },
    threshold(ctx: string, cls: string, preset: string) {
      const c = contexts[ctx] as
        | { sites?: Record<string, { thresholds?: Record<string, number> }> }
        | undefined;
      const val = c?.sites?.[cls]?.thresholds?.[preset];
      return typeof val === "number" ? val : null;
    },
  } as unknown as TajweedCalibration;
}

self.onmessage = (event: MessageEvent<TasmeeEvalWorkerRequest>) => {
  const { id, heads, calibrationJson, slice, options } = event.data;
  try {
    const result = evaluateTakeWithCalibration(
      buildHeadsAdapter(heads),
      buildCalibrationAdapter(calibrationJson),
      slice,
      options,
    );
    const response: TasmeeEvalWorkerResponse = { id, result };
    self.postMessage(response);
  } catch (error: unknown) {
    const response: TasmeeEvalWorkerResponse = {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};
