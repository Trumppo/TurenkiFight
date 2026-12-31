/**
 * `scripts/testRig/remote.sh` run against stubbed system commands. Linux only:
 * the script relies on real symlinks, and it only ever runs on a Linux server.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '../scripts/testRig/remote.sh');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

const STUBS: Record<string, string> = {
  tailscale: '[ -z "${STUB_SERVE_FAIL:-}" ] || exit 1\n[ "$2" = status ] && echo "${STUB_SERVE_JSON:-{\\}}"\nexit 0',
  ss: 'printf "%b" "${STUB_SS:-}"',
  systemctl: '[ "$1" = is-active ] && [ -z "${STUB_ACTIVE:-}" ] && exit 3\nexit 0',
  curl: '[ -z "${STUB_UNHEALTHY:-}" ] && echo turenkifight-match-host',
  id: 'exit 0',
  useradd: 'exit 0',
  userdel: 'exit 0',
  sleep: 'exit 0',
};

describe.skipIf(process.platform !== 'linux')('test rig server script', () => {
  let base: string;
  const path = (...parts: string[]): string => join(base, ...parts);

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'tf-rig-'));
    mkdirSync(path('bin'));
    mkdirSync(path('payload'));
    writeFileSync(path('payload', 'VERSION'), 'x\n');
    const stubs = {
      ...STUBS,
      // The script wants Node 22+; the JSON parsing uses the real one.
      node: `[ "$1" = -p ] && { echo 24; exit 0; }\nexec "${process.execPath}" "$@"`,
    };
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(path('bin', name), `#!/bin/sh\n${body}\n`);
      chmodSync(path('bin', name), 0o755);
    }
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  function run(args: string[], env: Record<string, string> = {}) {
    execFileSync('tar', ['-czf', path('upload.tar.gz'), '-C', path('payload'), '.']);
    return spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        PATH: `${path('bin')}:${process.env.PATH}`,
        TF_RIG_ROOT: path('opt'),
        TF_RIG_ETC: path('etc'),
        TF_RIG_UNIT: path('rig.service'),
        TF_RIG_UPLOAD: path('upload.tar.gz'),
        ...env,
      },
    });
  }
  const releases = (): string[] => readdirSync(path('opt', 'releases')).sort();
  const forwarded = '{"TCP":{"8787":{"TCPForward":"127.0.0.1:8787"}}}';
  const row = (address: string): string => `LISTEN 0 4096 ${address}:8787 0.0.0.0:*\n`;

  it('deploys while stopped when only tailscaled listens on the tailnet addresses', () => {
    const result = run(['deploy', A], {
      STUB_SERVE_JSON: forwarded,
      STUB_SS: row('100.64.0.1%tailscale0') + row('[fd7a::1]%tailscale0'),
    });
    expect(result.status, result.stderr).toBe(0);
  });

  it.each(['127.0.0.1', '0.0.0.0', '*', '[::]'])('refuses when %s already listens', address => {
    const result = run(['deploy', A], { STUB_SS: row(address) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('already in use');
    expect(existsSync(path('opt'))).toBe(false);
  });

  it('leaves no self-referencing link after a failed first deploy', () => {
    expect(run(['deploy', A], { STUB_UNHEALTHY: '1' }).status).toBe(1);
    expect(realpathSync(path('opt', 'current'))).toBe(realpathSync(path('opt', 'releases', A)));
  });

  it('keeps the previous release when the running one is deployed again', () => {
    for (const sha of [A, B, B]) expect(run(['deploy', sha]).status).toBe(0);
    expect(releases()).toEqual([A, B]);
    expect(run(['deploy', C]).status).toBe(0);
    expect(releases()).toEqual([B, C]);
  });

  it('writes a room code when the file is empty', () => {
    mkdirSync(path('etc'));
    writeFileSync(path('etc', 'room.env'), '');
    expect(run(['deploy', A]).status).toBe(0);
    expect(readFileSync(path('etc', 'room.env'), 'utf8')).toMatch(/^TF_ROOM_CODE=[A-Z2-9]{5}\n$/);
  });

  it('removes nothing when the forward cannot be read', () => {
    expect(run(['deploy', A]).status).toBe(0);
    expect(run(['uninstall'], { STUB_SERVE_FAIL: '1' }).status).not.toBe(0);
    expect(releases()).toEqual([A]);
    expect(existsSync(path('rig.service'))).toBe(true);
    expect(run(['uninstall']).status).toBe(0);
    expect(existsSync(path('opt'))).toBe(false);
  });
});
