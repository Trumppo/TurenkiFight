// The path guard for the restricted OpenCode agents (.opencode/plugins/agent-path-guard.js).
// It covers links that exist when the check runs; it says nothing about a swap after the check.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type Decision = { agent?: string; action: string; resources: string[]; effect: string; message?: string };

const guarded = ['deepseek-coder', 'documentation-auditor', 'design-reviewer', 'playtest-analyst'];
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'path-guard-'));
const root = path.join(base, 'checkout');
const outside = path.join(base, 'outside');

fs.mkdirSync(path.join(root, 'src'), { recursive: true });
fs.mkdirSync(outside);
fs.writeFileSync(path.join(root, 'src', 'plain.ts'), 'x');
fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
// A junction on Windows, a directory symlink elsewhere.
fs.symlinkSync(outside, path.join(root, 'src', 'dir-link'), 'junction');
fs.linkSync(path.join(outside, 'secret.txt'), path.join(root, 'src', 'hard.ts'));

// File symlinks need Developer Mode or elevation on Windows. CI runs on Linux, where they always work.
let fileLinks = true;
try {
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'src', 'file-link.ts'), 'file');
  fs.symlinkSync(path.join(outside, 'not-there'), path.join(root, 'src', 'dangling.ts'), 'file');
} catch (error) {
  if (process.platform !== 'win32' || (error as { code?: string }).code !== 'EPERM') throw error;
  fileLinks = false;
}

let evaluate: (event: Decision) => void;

beforeAll(async () => {
  const file = path.resolve('.opencode/plugins/agent-path-guard.js');
  const plugin = (await import(pathToFileURL(file).href)).default;
  await plugin.setup({
    location: { directory: root },
    permission: {
      hook: async (name: string, callback: (event: Decision) => void) => {
        expect(name).toBe('evaluate');
        evaluate = callback;
      },
    },
  });
});

afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

function decide(resources: string[], agent: string | undefined = 'deepseek-coder', action = 'read', effect = 'ask') {
  const event: Decision = { agent, action, resources, effect };
  evaluate(event);
  return event.effect;
}

describe('agent path guard', () => {
  it('grants a plain file, a directory and a new file', () => {
    for (const resource of ['src/plain.ts', 'src', '.', 'src/new.ts', 'src/new/deeper.ts']) {
      expect(decide([resource]), resource).toBe('allow');
    }
  });

  it('refuses a directory link, a hard link and paths outside', () => {
    for (const resource of ['src/dir-link', 'src/dir-link/secret.txt', 'src/dir-link/new.ts', 'src/hard.ts', '../outside/secret.txt', outside]) {
      expect(decide([resource]), resource).toBe('deny');
      expect(decide([resource], 'deepseek-coder', 'edit'), resource).toBe('deny');
    }
  });

  it.skipIf(!fileLinks)('refuses file symlinks, also dangling ones', () => {
    expect(decide(['src/file-link.ts'])).toBe('deny');
    expect(decide(['src/dangling.ts'], 'deepseek-coder', 'edit')).toBe('deny');
  });

  it('refuses the whole request when one resource fails or none is given', () => {
    expect(decide(['src/plain.ts', 'src/hard.ts'])).toBe('deny');
    expect(decide([])).toBe('deny');
    expect(decide(undefined as unknown as string[])).toBe('deny');
  });

  it('guards each of the four restricted agents', () => {
    for (const agent of guarded) {
      expect(decide(['src/plain.ts'], agent), agent).toBe('allow');
      expect(decide(['src/hard.ts'], agent), agent).toBe('deny');
    }
  });

  it('leaves every other agent and action as it was', () => {
    for (const agent of ['designer', 'coder', 'tester', 'gameplay', 'graphics', 'build', undefined]) {
      for (const effect of ['ask', 'allow']) {
        const event: Decision = { agent, action: 'read', resources: ['src/dir-link/secret.txt'], effect };
        evaluate(event);
        expect(event.effect, `${agent} ${effect}`).toBe(effect);
        expect(event.message).toBeUndefined();
      }
    }
    for (const action of ['subagent', 'shell', 'external_directory', 'glob']) {
      expect(decide(['src/plain.ts'], 'deepseek-coder', action), action).toBe('ask');
    }
  });
});
