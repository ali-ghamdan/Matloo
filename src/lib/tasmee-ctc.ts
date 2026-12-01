import { TOKEN_BLANK, TOKEN_WORD_BAR } from "./tasmee-reference.ts";

export const NEG_INF = -Infinity;

export interface CtcMatrix {
  readonly frames: number;
  readonly classes: number;
  readonly values: Float64Array;
}

export interface UnitSpan {
  /** Inclusive start frame index (20 ms frames on `timing_log_probs`). */
  readonly startFrame: number;
  /** Exclusive end frame index. */
  readonly endFrame: number;
  /** Frame length (`endFrame - startFrame`). */
  readonly length: number;
}

export function logAddExp(a: number, b: number): number {
  if (a === NEG_INF) return b;
  if (b === NEG_INF) return a;
  if (a > b) {
    return a + Math.log1p(Math.exp(b - a));
  }
  return b + Math.log1p(Math.exp(a - b));
}

function logAddExp3(a: number, b: number, c: number): number {
  return logAddExp(logAddExp(a, b), c);
}

/** Converts a row-major `Float32Array` head matrix to double precision. */
export function toDoubleMatrix(
  values: Float32Array | Float64Array,
  frames: number,
  classes: number,
): CtcMatrix {
  const out = new Float64Array(frames * classes);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = values[i];
  }
  return { frames, classes, values: out };
}

/**
 * Prepares `inter1_log_probs` per Quran Lab `fusion.inter1_prep`:
 * folds the word bar token (`1`) into blank (`0`) at every frame via
 * `log(exp(blank) + exp(wordBar))` and sets word bar to `-Infinity`.
 */
export function prepareInter1LogProbs(
  values: Float32Array | Float64Array,
  frames: number,
  classes: number,
): CtcMatrix {
  const out = new Float64Array(frames * classes);
  for (let t = 0; t < frames; t += 1) {
    const row = t * classes;
    for (let c = 0; c < classes; c += 1) {
      out[row + c] = values[row + c];
    }
    out[row + TOKEN_BLANK] = logAddExp(
      out[row + TOKEN_BLANK],
      out[row + TOKEN_WORD_BAR],
    );
    out[row + TOKEN_WORD_BAR] = NEG_INF;
  }
  return { frames, classes, values: out };
}

function buildExtendedStates(sequence: readonly number[]): Int32Array {
  const states = new Int32Array(sequence.length * 2 + 1);
  for (let i = 0; i < sequence.length; i += 1) {
    states[2 * i] = TOKEN_BLANK;
    states[2 * i + 1] = sequence[i];
  }
  states[sequence.length * 2] = TOKEN_BLANK;
  return states;
}

/**
 * Exact full-sequence CTC forward log-likelihood `LL(H, S)` in double precision.
 * Blank surrounds and separates units; blanks between two different units may be skipped.
 */
export function ctcForwardLogLikelihood(
  head: CtcMatrix,
  sequence: readonly number[],
): number {
  const { frames, classes, values } = head;
  if (frames === 0) {
    return sequence.length === 0 ? 0 : NEG_INF;
  }

  const states = buildExtendedStates(sequence);
  const numStates = states.length;
  let prev = new Float64Array(numStates);
  let curr = new Float64Array(numStates);
  prev.fill(NEG_INF);

  prev[0] = values[TOKEN_BLANK];
  if (numStates > 1) {
    prev[1] = values[states[1]];
  }

  for (let t = 1; t < frames; t += 1) {
    const row = t * classes;
    curr.fill(NEG_INF);

    for (let s = 0; s < numStates; s += 1) {
      const label = states[s];
      let acc = prev[s];
      if (s > 0) {
        acc = logAddExp(acc, prev[s - 1]);
      }
      if (s > 1 && label !== TOKEN_BLANK && label !== states[s - 2]) {
        acc = logAddExp(acc, prev[s - 2]);
      }
      curr[s] = acc === NEG_INF ? NEG_INF : acc + values[row + label];
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  if (numStates === 1) {
    return prev[0];
  }
  return logAddExp(prev[numStates - 1], prev[numStates - 2]);
}

/**
 * Precomputes CTC forward (`alpha`) and backward (`beta`) tables for a reference
 * sequence `P` on one head `H`, enabling fast exact log-likelihood evaluation of
 * any alternative `S` that replaces window `[windowStart, windowEnd)` with
 * `replacement`.
 */
export class CtcSpliceScorer {
  private readonly head: CtcMatrix;
  private readonly refSeq: readonly number[];
  private readonly refStates: Int32Array;
  private readonly numRefStates: number;
  private readonly alpha: Float64Array;
  private readonly beta: Float64Array;
  readonly referenceLogLikelihood: number;

  constructor(head: CtcMatrix, refSeq: readonly number[]) {
    this.head = head;
    this.refSeq = refSeq;
    this.refStates = buildExtendedStates(refSeq);
    this.numRefStates = this.refStates.length;

    const { frames, classes, values } = head;
    const S = this.numRefStates;
    const alpha = new Float64Array(frames * S);
    const beta = new Float64Array(frames * S);
    alpha.fill(NEG_INF);
    beta.fill(NEG_INF);

    if (frames > 0) {
      alpha[0] = values[TOKEN_BLANK];
      if (S > 1) {
        alpha[1] = values[this.refStates[1]];
      }

      for (let t = 1; t < frames; t += 1) {
        const row = t * classes;
        const base = t * S;
        const prevBase = (t - 1) * S;
        for (let s = 0; s < S; s += 1) {
          const label = this.refStates[s];
          let acc = alpha[prevBase + s];
          if (s > 0) {
            acc = logAddExp(acc, alpha[prevBase + s - 1]);
          }
          if (s > 1 && label !== TOKEN_BLANK && label !== this.refStates[s - 2]) {
            acc = logAddExp(acc, alpha[prevBase + s - 2]);
          }
          alpha[base + s] =
            acc === NEG_INF ? NEG_INF : acc + values[row + label];
        }
      }

      const lastBase = (frames - 1) * S;
      beta[lastBase + S - 1] = 0;
      if (S > 1) {
        beta[lastBase + S - 2] = 0;
      }

      for (let t = frames - 2; t >= 0; t -= 1) {
        const nextRow = (t + 1) * classes;
        const base = t * S;
        const nextBase = (t + 1) * S;
        for (let s = 0; s < S; s += 1) {
          const label = this.refStates[s];
          let acc = beta[nextBase + s] + values[nextRow + label];
          if (s + 1 < S) {
            acc = logAddExp(
              acc,
              beta[nextBase + s + 1] + values[nextRow + this.refStates[s + 1]],
            );
          }
          if (
            s + 2 < S &&
            this.refStates[s + 2] !== TOKEN_BLANK &&
            this.refStates[s + 2] !== label
          ) {
            acc = logAddExp(
              acc,
              beta[nextBase + s + 2] + values[nextRow + this.refStates[s + 2]],
            );
          }
          beta[base + s] = acc;
        }
      }

      this.referenceLogLikelihood =
        S === 1
          ? alpha[lastBase]
          : logAddExp(alpha[lastBase + S - 1], alpha[lastBase + S - 2]);
    } else {
      this.referenceLogLikelihood = refSeq.length === 0 ? 0 : NEG_INF;
    }

    this.alpha = alpha;
    this.beta = beta;
  }

  /**
   * Computes exact `LL(H, S)` where `S` equals `refSeq` with
   * `[windowStart, windowEnd)` replaced by `replacement`.
   */
  scoreAlternative(
    windowStart: number,
    windowEnd: number,
    replacement: readonly number[],
  ): number {
    const { frames, classes, values } = this.head;
    if (frames === 0) {
      const altLen =
        this.refSeq.length - (windowEnd - windowStart) + replacement.length;
      return altLen === 0 ? 0 : NEG_INF;
    }

    const preBlankIdx = 2 * windowStart;
    const preUnitIdx = preBlankIdx - 1;
    const postBlankIdx = 2 * windowEnd;
    const postUnitIdx = postBlankIdx + 1;
    const hasPre = windowStart > 0;
    const hasPost = windowEnd < this.refSeq.length;
    const preUnitLabel = hasPre ? this.refSeq[windowStart - 1] : TOKEN_BLANK;
    const postUnitLabel = hasPost ? this.refSeq[windowEnd] : TOKEN_BLANK;

    const localStates = buildExtendedStates(replacement);
    const L = localStates.length;
    const S = this.numRefStates;

    let prev = new Float64Array(L);
    let curr = new Float64Array(L);
    prev.fill(NEG_INF);

    let total = NEG_INF;

    const accumulateExit = (t: number, vec: Float64Array): void => {
      if (!hasPost) {
        if (t === frames - 1) {
          total = logAddExp(total, vec[L - 1]);
          if (L > 1) {
            total = logAddExp(total, vec[L - 2]);
          } else if (hasPre) {
            total = logAddExp(total, this.alpha[t * S + preUnitIdx]);
          }
        }
        return;
      }

      if (t === frames - 1) {
        return;
      }

      const nextRow = (t + 1) * classes;
      const nextBetaBase = (t + 1) * S;
      const postEmitAndBeta =
        values[nextRow + postUnitLabel] + this.beta[nextBetaBase + postUnitIdx];

      if (vec[L - 1] !== NEG_INF) {
        total = logAddExp(total, vec[L - 1] + postEmitAndBeta);
      }

      if (L > 1 && vec[L - 2] !== NEG_INF) {
        const lastLocalLabel = localStates[L - 2];
        if (lastLocalLabel !== postUnitLabel) {
          total = logAddExp(total, vec[L - 2] + postEmitAndBeta);
        }
      }
    };

    if (!hasPre) {
      prev[0] = values[TOKEN_BLANK];
      if (L > 1) {
        prev[1] = values[localStates[1]];
      }
    }
    accumulateExit(0, prev);

    for (let t = 1; t < frames; t += 1) {
      const row = t * classes;
      const prevAlphaBase = (t - 1) * S;
      curr.fill(NEG_INF);

      for (let s = 0; s < L; s += 1) {
        const label = localStates[s];
        let acc = prev[s];
        if (s > 0) {
          acc = logAddExp(acc, prev[s - 1]);
        }
        if (s > 1 && label !== TOKEN_BLANK && label !== localStates[s - 2]) {
          acc = logAddExp(acc, prev[s - 2]);
        }

        if (hasPre) {
          if (s === 0) {
            acc = logAddExp(acc, this.alpha[prevAlphaBase + preUnitIdx]);
          } else if (s === 1) {
            if (label !== preUnitLabel) {
              acc = logAddExp(acc, this.alpha[prevAlphaBase + preUnitIdx]);
            }
          }
        }

        curr[s] = acc === NEG_INF ? NEG_INF : acc + values[row + label];
      }

      if (hasPre && hasPost && replacement.length === 0 && preUnitLabel !== postUnitLabel) {
        const alphaPre = this.alpha[prevAlphaBase + preUnitIdx];
        if (alphaPre !== NEG_INF) {
          const direct =
            alphaPre +
            values[row + postUnitLabel] +
            this.beta[t * S + postUnitIdx];
          total = logAddExp(total, direct);
        }
      }

      accumulateExit(t, curr);

      const tmp = prev;
      prev = curr;
      curr = tmp;
    }

    return total;
  }
}

/**
 * Step 10 Viterbi alignment on `timing_log_probs` (20 ms frames).
 * States: `[blank, word0 units..., blank, word1 units..., ..., blank]`
 * (one blank between words and at both ends, none inside a word).
 * Tie-break: stay > move > jump; end tie-break: last blank wins.
 */
export function alignTimingViterbi(
  timingHead: CtcMatrix,
  unitTokenIds: readonly number[],
  unitWordIndices: readonly number[],
): UnitSpan[] {
  const { frames, classes, values } = timingHead;
  const numUnits = unitTokenIds.length;
  if (numUnits === 0 || frames === 0) {
    return [];
  }

  const stateLabels: number[] = [TOKEN_BLANK];
  const unitToState = new Int32Array(numUnits);

  for (let i = 0; i < numUnits; i += 1) {
    if (i > 0 && unitWordIndices[i] !== unitWordIndices[i - 1]) {
      stateLabels.push(TOKEN_BLANK);
    }
    unitToState[i] = stateLabels.length;
    stateLabels.push(unitTokenIds[i]);
  }
  stateLabels.push(TOKEN_BLANK);

  const S = stateLabels.length;
  const backptr = new Int32Array(frames * S);
  backptr.fill(-1);

  let prevScore = new Float64Array(S);
  let currScore = new Float64Array(S);
  prevScore.fill(NEG_INF);

  prevScore[0] = values[stateLabels[0]];
  if (S > 1) {
    prevScore[1] = values[stateLabels[1]];
  }

  for (let t = 1; t < frames; t += 1) {
    const row = t * classes;
    const bpBase = t * S;
    currScore.fill(NEG_INF);

    for (let s = 0; s < S; s += 1) {
      const stay = prevScore[s];
      const move = s > 0 ? prevScore[s - 1] : NEG_INF;
      const canJump =
        s > 1 &&
        stateLabels[s] !== TOKEN_BLANK &&
        stateLabels[s - 1] === TOKEN_BLANK;
      const jump = canJump ? prevScore[s - 2] : NEG_INF;

      let best = stay;
      let bestPrev = s;
      if (move > best) {
        best = move;
        bestPrev = s - 1;
      }
      if (jump > best) {
        best = jump;
        bestPrev = s - 2;
      }

      if (best !== NEG_INF) {
        currScore[s] = best + values[row + stateLabels[s]];
        backptr[bpBase + s] = bestPrev;
      }
    }

    const tmp = prevScore;
    prevScore = currScore;
    currScore = tmp;
  }

  let bestState = S - 1;
  if (S > 1 && prevScore[S - 2] > prevScore[S - 1]) {
    bestState = S - 2;
  }

  const stateFirstFrame = new Int32Array(S);
  const stateLastFrame = new Int32Array(S);
  stateFirstFrame.fill(-1);
  stateLastFrame.fill(-1);

  let state = bestState;
  for (let t = frames - 1; t >= 0; t -= 1) {
    if (state >= 0) {
      if (stateLastFrame[state] === -1) {
        stateLastFrame[state] = t;
      }
      stateFirstFrame[state] = t;
      state = backptr[t * S + state];
    }
  }

  const spans: UnitSpan[] = new Array(numUnits);
  for (let i = 0; i < numUnits; i += 1) {
    const st = unitToState[i];
    const start = stateFirstFrame[st];
    const last = stateLastFrame[st];
    if (start === -1 || last === -1) {
      spans[i] = { startFrame: 0, endFrame: 0, length: 0 };
    } else {
      spans[i] = {
        startFrame: start,
        endFrame: last + 1,
        length: last + 1 - start,
      };
    }
  }

  return spans;
}

export { logAddExp3 };
