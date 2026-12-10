export interface OperationLease {
  readonly cancelled: boolean;
  /** Call immediately before applying an asynchronous result. */
  assertCanApply(): void;
  /** Release in finally; a repeated/obsolete release cannot unlock another job. */
  release(): boolean;
}

/** Acquire synchronously before the first await. UI edit locking is the caller's responsibility. */
export class ExclusiveOperationGate {
  private active: {cancelled: boolean} | null = null;

  get busy(): boolean { return this.active !== null; }

  begin(): OperationLease {
    if (this.active) throw new Error('Дождитесь завершения расчёта или отмените его.');
    const operation = {cancelled: false};
    this.active = operation;
    return {
      get cancelled() { return operation.cancelled; },
      assertCanApply: () => {
        if (operation.cancelled) throw new Error('Расчёт отменён. Результат не применён.');
        if (this.active !== operation) throw new Error('Результат устарел. Повторите расчёт.');
      },
      release: () => {
        if (this.active !== operation) return false;
        this.active = null;
        return true;
      },
    };
  }

  /** Cancellation blocks application immediately; remain busy until the job's finally completes. */
  cancel(): boolean {
    if (!this.active) return false;
    this.active.cancelled = true;
    return true;
  }
}
