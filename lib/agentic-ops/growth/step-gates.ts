import {
  GROWTH_STEPS,
  GROWTH_PREAPPROVAL_STEPS,
  type GrowthExperimentState,
  type GrowthStep,
  type GrowthStepGate,
  type GrowthStepGates,
} from './types';

export interface StepResult<T = undefined> {
  ok: boolean;
  detail: string;
  value?: T;
  /** Stop without proceeding. IDLE is a normal no-work stop; WAITING can be retried. */
  stop?: 'IDLE' | 'WAITING';
  simulated?: boolean;
}

export class GrowthStepError extends Error {
  constructor(
    public readonly step: GrowthStep,
    public readonly detail: string,
    public readonly status: 'FAIL' | 'IDLE' | 'WAITING' = 'FAIL',
  ) {
    super(`gate_${step}:${detail}`);
    this.name = 'GrowthStepError';
  }
}

export function initialStepGates(): GrowthStepGates {
  const out: GrowthStepGates = {};
  for (const step of GROWTH_STEPS) {
    out[step] = { step, status: 'PENDING', detail: 'not_started', at: null };
  }
  return out;
}

export function requirePreviousGrowthGates(
  gates: GrowthStepGates | undefined,
  step: GrowthStep,
  opts?: { live?: boolean },
): { ok: boolean; detail: string } {
  const index = GROWTH_STEPS.indexOf(step);
  if (index < 0) return { ok: false, detail: `unknown_step:${step}` };
  for (const previous of GROWTH_STEPS.slice(0, index)) {
    const gate = gates?.[previous];
    if (!gate || gate.status !== 'PASS') {
      return {
        ok: false,
        detail: `previous_gate_${previous}_${(gate?.status || 'MISSING').toLowerCase()}`,
      };
    }
    if (opts?.live && gate.simulated) {
      return { ok: false, detail: `previous_gate_${previous}_simulated` };
    }
  }
  return { ok: true, detail: 'previous_gates_pass' };
}

/**
 * Executes one ordered chain. A step cannot run unless every earlier step is PASS.
 * The result is persisted before control returns to the caller.
 */
export class GrowthGateChain {
  gates: GrowthStepGates;
  private persist?: (gates: GrowthStepGates, gate: GrowthStepGate) => Promise<void>;
  private stopped = false;

  constructor(
    initial?: GrowthStepGates,
    persist?: (gates: GrowthStepGates, gate: GrowthStepGate) => Promise<void>,
  ) {
    this.gates = { ...initialStepGates(), ...(initial || {}) };
    this.persist = persist;
  }

  attach(persist: (gates: GrowthStepGates, gate: GrowthStepGate) => Promise<void>): void {
    this.persist = persist;
  }

  async run<T = undefined>(
    step: GrowthStep,
    fn: () => Promise<StepResult<T>> | StepResult<T>,
  ): Promise<T> {
    if (this.stopped) {
      throw new GrowthStepError(step, 'chain_already_stopped');
    }
    const previous = requirePreviousGrowthGates(this.gates, step);
    if (!previous.ok) {
      this.stopped = true;
      throw new GrowthStepError(step, previous.detail);
    }
    if (this.gates[step]?.status === 'PASS') {
      this.stopped = true;
      throw new GrowthStepError(step, 'step_already_completed');
    }

    let result: StepResult<T>;
    try {
      result = await fn();
    } catch (e) {
      result = { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }

    const status: GrowthStepGate['status'] = result.ok
      ? 'PASS'
      : result.stop || 'FAIL';
    const gate: GrowthStepGate = {
      step,
      status,
      detail: String(result.detail || '').slice(0, 1000),
      at: new Date().toISOString(),
      ...(result.simulated ? { simulated: true } : {}),
    };
    this.gates[step] = gate;

    if (this.persist) {
      try {
        await this.persist(this.gates, gate);
      } catch (e) {
        this.stopped = true;
        this.gates[step] = {
          ...gate,
          status: 'FAIL',
          detail: `gate_persistence_failed:${e instanceof Error ? e.message : String(e)}`,
        };
        throw new GrowthStepError(step, this.gates[step]!.detail);
      }
    }

    if (status !== 'PASS') {
      this.stopped = true;
      throw new GrowthStepError(step, gate.detail, status);
    }
    return result.value as T;
  }
}

export function verifyPreapprovalGates(
  state: Pick<GrowthExperimentState, 'gate_version' | 'step_gates' | 'source'>,
): { ok: boolean; detail: string } {
  if (state.gate_version !== 2) {
    return { ok: false, detail: 'legacy_experiment_without_step_gates' };
  }
  for (const step of GROWTH_PREAPPROVAL_STEPS) {
    const gate = state.step_gates?.[step];
    if (!gate || gate.status !== 'PASS') {
      return { ok: false, detail: `gate_${step}_${(gate?.status || 'MISSING').toLowerCase()}` };
    }
    if (state.source !== 'synthetic_dry_run' && gate.simulated) {
      return { ok: false, detail: `gate_${step}_simulated` };
    }
  }
  return { ok: true, detail: 'preapproval_gates_pass' };
}
