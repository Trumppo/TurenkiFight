import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  formatMatchReadyLine,
  loadTlsFiles,
  type MatchServerHandle,
} from '../ws/matchServer';
import { lanAddressCandidates } from './lanAddresses';
import { lanHostBanner, parseServeLanArgs, serveLanUsage, startLanHost } from './lanHost';

/**
 * CLI entry for `npm run serve:lan` (and `host-lan.cmd`). One JSON ready line
 * goes to stdout, everything a person reads goes to stderr.
 */

const DIST_DIRECTORY = fileURLToPath(new URL('../../dist/', import.meta.url));

function status(line: string): void {
  process.stderr.write(`lan host: ${line}\n`);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(argv: readonly string[]): Promise<void> {
  let handle: MatchServerHandle;
  try {
    const options = parseServeLanArgs(argv, process.env);
    if (options.help) {
      process.stdout.write(`${serveLanUsage()}\n`);
      return;
    }
    const tls = options.cert !== null && options.key !== null
      ? loadTlsFiles(options.cert, options.key)
      : null;
    handle = await startLanHost(DIST_DIRECTORY, {
      host: options.host,
      port: options.port,
      playerIds: options.playerIds,
      mode: options.mode,
      snapshotHz: options.snapshotHz,
      startMode: options.startMode,
      inputHoldTicks: options.inputHoldTicks,
      allowedOrigins: options.allowedOrigins,
      ...(options.roomCode === null ? {} : { roomCode: options.roomCode }),
      ...(tls === null ? {} : { tls }),
      log: status,
    });
  } catch (error) {
    status(errorText(error));
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`${formatMatchReadyLine(handle.ready)}\n`);
  for (const line of lanHostBanner(handle.ready, lanAddressCandidates(networkInterfaces()))) {
    process.stderr.write(`${line}\n`);
  }

  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    status('stopping');
    process.stdin.removeAllListeners('data');
    process.stdin.destroy();
    void handle.close().then(
      () => status('closed'),
      error => {
        status(`shutdown failed: ${errorText(error)}`);
        process.exitCode = 1;
      },
    );
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    for (const line of chunk.split(/\r?\n/)) {
      const command = line.trim();
      if (command === 'quit' || command === 'stop') shutdown();
      else if (command === 'start') {
        const result = handle.start();
        status(result.started ? 'explicit start accepted' : `explicit start rejected: ${result.reason}`);
      }
    }
  });
  process.stdin.resume();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

await main(process.argv.slice(2));
