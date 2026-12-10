import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ExclusiveOperationGate} from '../app/rig/operation-lease';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {resolve = yes; reject = no;});
  return {promise, resolve, reject};
}

test('acquisition before template loading prevents two operations starting during the first await', async () => {
  const gate = new ExclusiveOperationGate(), template = deferred<number>();
  let computations = 0;
  const run = async () => {
    const lease = gate.begin();
    try {
      await template.promise;
      computations++;
      lease.assertCanApply();
    } finally {lease.release();}
  };
  const first = run();
  assert.equal(gate.busy, true);
  await assert.rejects(run(), /Дождитесь завершения расчёта/);
  template.resolve(1);
  await first;
  assert.equal(computations, 1);
  assert.equal(gate.busy, false);
});

test('cancelled native work cannot apply a late successful result and stays exclusive until cleanup', async () => {
  const gate = new ExclusiveOperationGate(), native = deferred<number[]>();
  const original = [1, 2, 3];
  let geometry = original;
  const task = (async () => {
    const lease = gate.begin();
    try {
      const result = await native.promise;
      lease.assertCanApply();
      geometry = result;
    } finally {lease.release();}
  })();
  assert.equal(gate.cancel(), true);
  assert.equal(gate.busy, true);
  assert.throws(() => gate.begin(), /Дождитесь завершения расчёта/);
  native.resolve([4, 5, 6]);
  await assert.rejects(task, /Расчёт отменён. Результат не применён/);
  assert.equal(geometry, original);
  assert.equal(gate.busy, false);
});

test('an obsolete completion cannot apply or unlock the next operation', () => {
  const gate = new ExclusiveOperationGate(), first = gate.begin();
  assert.equal(first.release(), true);
  const second = gate.begin();
  assert.throws(() => first.assertCanApply(), /Результат устарел/);
  assert.equal(first.release(), false);
  assert.equal(gate.busy, true);
  second.assertCanApply();
  assert.equal(second.cancelled, false);
  assert.equal(second.release(), true);
});

test('failed work releases exclusivity and cancellation is scoped to the current operation', async () => {
  const gate = new ExclusiveOperationGate(), native = deferred<never>();
  assert.equal(gate.cancel(), false);
  const task = (async () => {
    const lease = gate.begin();
    try {await native.promise;} finally {lease.release();}
  })();
  native.reject(new Error('Ошибка вычисления'));
  await assert.rejects(task, /Ошибка вычисления/);
  assert.equal(gate.busy, false);
  const cancelled = gate.begin();
  gate.cancel();
  assert.equal(cancelled.cancelled, true);
  cancelled.release();
  const fresh = gate.begin();
  fresh.assertCanApply();
  assert.equal(fresh.cancelled, false);
  fresh.release();
});
