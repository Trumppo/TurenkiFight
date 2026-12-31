/**
 * Script entry, see `docs/REMOTE_BOT_BATCH.md`. Kept apart from `botBatch.ts`,
 * as in `benchmarks/playtest`, so tests can import it without running it.
 */
import { constants, setPriority } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readCheckout, runBatch } from './botBatch';

let stop = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    // The second one does not wait for the match in progress.
    if (stop) process.exit(130);
    stop = true;
    process.stderr.write('bot batch: stopping after the current match\n');
  });
}

/** Of this process only; nothing on the machine is changed. */
const lowerPriority = (): boolean => {
  try {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
    return true;
  } catch {
    return false;
  }
};
const nextTurn = () => new Promise<void>(resolve => { setImmediate(resolve); });

runBatch(process.argv.slice(2).filter(argument => argument !== '--'), {
  projectRoot: fileURLToPath(new URL('../../', import.meta.url)),
  now: () => performance.now(),
  stopRequested: () => stop,
  checkout: readCheckout,
  // Two turns: the first may run before the signal has been polled.
  pause: async () => { await nextTurn(); await nextTurn(); },
  print: text => { process.stdout.write(text); },
  lowPriority: lowerPriority(),
}).then(code => { process.exitCode = code; }, (error: NodeJS.ErrnoException) => {
  // A system error's message carries absolute paths; its code does not.
  process.stderr.write(`bot batch: ${error.code ?? error.message}\n`);
  process.exitCode = 1;
});
