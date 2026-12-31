/**
 * Operator tool for the persistent Tailscale-only test rig. See docs/REMOTE_TEST_RIG.md.
 *
 *   node scripts/testRig/rig.mjs deploy [commit] | status | code | new-code | uninstall
 *
 * TF_RIG_TARGET  user@host of the server (required)
 * TF_RIG_SSH     ssh command, split on spaces (default "ssh")
 *
 * The release is built here from `git archive <commit>`, so the server needs
 * only Node.js: no npm, no build and no dependencies are run on it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REMOTE_SCRIPT = fileURLToPath(new URL('./remote.sh', import.meta.url));
const [command, ref = 'HEAD'] = process.argv.slice(2);
const target = process.env.TF_RIG_TARGET;
const [ssh, ...sshArgs] = (process.env.TF_RIG_SSH || 'ssh').trim().split(/\s+/);

if (!['deploy', 'status', 'code', 'new-code', 'uninstall'].includes(command)) {
  console.error('Usage: node scripts/testRig/rig.mjs deploy [commit] | status | code | new-code | uninstall');
  process.exit(2);
}
if (!target) {
  console.error('Set TF_RIG_TARGET to user@host (see docs/REMOTE_TEST_RIG.md).');
  process.exit(2);
}

function remote(remoteCommand, input) {
  const result = spawnSync(ssh, [...sshArgs, target, remoteCommand], { input, stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`ssh exited with ${result.status}`);
}

/** The script travels on stdin; the arguments are fixed words or a checked SHA. */
function runRemote(...args) {
  remote(`bash -s -- ${args.join(' ')}`, readFileSync(REMOTE_SCRIPT, 'utf8').replaceAll('\r\n', '\n'));
}

async function build(sha, work) {
  const source = join(work, 'source');
  const release = join(work, 'release');
  mkdirSync(source);
  mkdirSync(release);
  execFileSync('git', ['archive', '--format=tar', `--output=${join(work, 'source.tar')}`, sha]);
  // Relative names: GNU tar reads "C:\..." as a remote host.
  execFileSync('tar', ['-xf', 'source.tar', '-C', 'source'], { cwd: work });
  const shell = process.platform === 'win32';
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: source, stdio: 'inherit', shell });
  execFileSync('npm', ['run', 'build'], { cwd: source, stdio: 'inherit', shell });
  const esbuild = await import(pathToFileURL(join(source, 'node_modules/esbuild/lib/main.js')).href);
  await esbuild.default.build({
    absWorkingDir: source,
    entryPoints: ['server/lan/serveLan.ts'],
    outfile: join(release, 'server/lan/serveLan.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // Optional native speed-ups of `ws`; it works without them.
    external: ['bufferutil', 'utf-8-validate'],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  await esbuild.default.stop();
  cpSync(join(source, 'dist'), join(release, 'dist'), { recursive: true });
  writeFileSync(join(release, 'VERSION'), `${sha}\n`);
  execFileSync('tar', ['-czf', 'release.tar.gz', '-C', 'release', '.'], { cwd: work });
  return join(work, 'release.tar.gz');
}

if (command === 'deploy') {
  const sha = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Unexpected commit id');
  const work = mkdtempSync(join(tmpdir(), 'tf-rig-'));
  try {
    const archive = await build(sha, work);
    remote('umask 077 && mkdir -p /root/.cache && cat > /root/.cache/turenkifight-release.tar.gz',
      readFileSync(archive));
    runRemote('deploy', sha);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
} else {
  runRemote(command);
}
