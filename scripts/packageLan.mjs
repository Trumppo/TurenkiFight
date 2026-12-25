/**
 * Builds the downloadable Windows package of the LAN host: the built client, the
 * server bundled into one file and the official Node.js runtime. The host needs
 * no git, npm or Node installation. Run with `npm run package:lan` (Windows).
 *
 * Output: artifacts/lan-package/TurenkiFight-LAN-win-x64/ and the same as .zip.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

/**
 * The runtime that ships in the package, from nodejs.org. The checksum is the
 * one in https://nodejs.org/dist/v<version>/SHASUMS256.txt; change both together.
 */
const NODE_VERSION = '24.24.0';
const NODE_ZIP_SHA256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc';
const NODE_NAME = `node-v${NODE_VERSION}-win-x64`;
const NODE_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_NAME}.zip`;

const PACKAGE_NAME = 'TurenkiFight-LAN-win-x64';
const repo = fileURLToPath(new URL('../', import.meta.url));
const output = join(repo, 'artifacts', 'lan-package');
const stage = join(output, PACKAGE_NAME);
const zip = join(output, `${PACKAGE_NAME}.zip`);
const cache = join(repo, 'artifacts', 'cache');

/** bsdtar ships with Windows 10 and later; Git's GNU tar cannot write ZIP files. */
const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

const sha256 = data => createHash('sha256').update(data).digest('hex');

async function nodeZip() {
  const file = join(cache, `${NODE_NAME}.zip`);
  if (existsSync(file) && sha256(await readFile(file)) === NODE_ZIP_SHA256) return file;
  console.log(`Downloading ${NODE_URL}`);
  const response = await fetch(NODE_URL);
  if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);
  const data = Buffer.from(await response.arrayBuffer());
  const actual = sha256(data);
  if (actual !== NODE_ZIP_SHA256) {
    throw new Error(`Checksum mismatch for ${NODE_URL}: expected ${NODE_ZIP_SHA256}, got ${actual}`);
  }
  await mkdir(cache, { recursive: true });
  await writeFile(file, data);
  return file;
}

async function addNodeRuntime() {
  const archive = await nodeZip();
  const unpacked = join(cache, NODE_NAME);
  await rm(unpacked, { recursive: true, force: true });
  execFileSync(tar, ['-xf', archive, '-C', cache, `${NODE_NAME}/node.exe`, `${NODE_NAME}/LICENSE`]);
  await mkdir(join(stage, 'runtime'), { recursive: true });
  await rename(join(unpacked, 'node.exe'), join(stage, 'runtime', 'node.exe'));
  await rename(join(unpacked, 'LICENSE'), join(stage, 'licenses', 'NODE-LICENSE.txt'));
  await rm(unpacked, { recursive: true, force: true });
}

/** One file with every library inside, so the package has no node_modules. */
async function bundleServer() {
  const result = await build({
    configFile: false,
    root: repo,
    logLevel: 'warn',
    ssr: { noExternal: true, target: 'node' },
    // ws tries two optional native add-ons. The bundler turns a missing one into
    // an empty object instead of an error, and the server then dies on the first
    // message, so switch them off with ws's own settings.
    define: {
      'process.env.WS_NO_BUFFER_UTIL': '"1"',
      'process.env.WS_NO_UTF_8_VALIDATE': '"1"',
    },
    build: {
      ssr: 'server/lan/serveLan.ts',
      // serveLan finds the client at ../../dist/ from its own file.
      outDir: join(stage, 'app', 'server', 'lan'),
      emptyOutDir: true,
      copyPublicDir: false,
      target: `node${NODE_VERSION.split('.')[0]}`,
      minify: false,
      rollupOptions: { output: { entryFileNames: 'serveLan.mjs', inlineDynamicImports: true } },
    },
  });
  const modules = [result].flat().flatMap(entry => entry.output)
    .flatMap(chunk => chunk.type === 'chunk' ? chunk.moduleIds : []);
  return modules.flatMap(id => {
    const match = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(id.replaceAll('\\', '/'));
    return match === null ? [] : [match[1]];
  });
}

/** Every bundled library must bring its license; a missing one stops the build. */
async function addLicense(library) {
  const folder = join(repo, 'node_modules', library);
  const name = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].find(file => existsSync(join(folder, file)));
  if (name === undefined) throw new Error(`No license file found for ${library}`);
  await cp(join(folder, name), join(stage, 'licenses', `${library.replace('/', '-')}-LICENSE.txt`));
}

/** Windows line ends and a byte order mark, so Notepad shows Finnish correctly. */
async function addText(source, target) {
  const text = await readFile(join(repo, source), 'utf8');
  await writeFile(join(stage, target), `\uFEFF${text.replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n')}`);
}

function commit() {
  if (process.env.LAN_PACKAGE_COMMIT) return process.env.LAN_PACKAGE_COMMIT;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function main() {
  if (process.platform !== 'win32') throw new Error('The Windows package is built on Windows.');
  for (const page of ['index.html', 'online.html']) {
    if (!existsSync(join(repo, 'dist', page))) throw new Error('dist/ is missing. Run "npm run build" first.');
  }
  await rm(output, { recursive: true, force: true });
  await mkdir(join(stage, 'licenses'), { recursive: true });
  await mkdir(join(stage, 'docs'), { recursive: true });

  const bundled = await bundleServer();
  await cp(join(repo, 'dist'), join(stage, 'app', 'dist'), { recursive: true });
  await addNodeRuntime();

  const { dependencies } = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
  for (const library of new Set([...Object.keys(dependencies), ...bundled])) await addLicense(library);
  await cp(join(repo, 'LICENSE'), join(stage, 'licenses', 'TurenkiFight-LICENSE.txt'));
  await cp(join(repo, 'LICENSE-ASSETS'), join(stage, 'licenses', 'TurenkiFight-LICENSE-ASSETS.txt'));
  await cp(join(repo, 'docs', 'visual', 'arena-pipeline', 'ATTRIBUTION.md'),
    join(stage, 'licenses', 'ATTRIBUTION.md'));

  // cmd.exe can miss labels in a file with Unix line ends, whatever the checkout had.
  const launcher = await readFile(join(repo, 'scripts', 'lan-package', 'host-lan.cmd'), 'utf8');
  await writeFile(join(stage, 'host-lan.cmd'), launcher.replace(/\r?\n/g, '\r\n'));
  await addText('scripts/lan-package/LUE-MINUT.txt', 'LUE-MINUT.txt');
  await addText('scripts/lan-package/READ-ME.txt', 'READ-ME.txt');
  await addText('docs/LAN_PARTY_GUIDE.fi.md', join('docs', 'LAN_PARTY_GUIDE.fi.md'));
  await addText('docs/LAN_PARTY_GUIDE.en.md', join('docs', 'LAN_PARTY_GUIDE.en.md'));
  await addText('docs/LAN_DIAGNOSTICS.fi.md', join('docs', 'LAN_DIAGNOSTICS.fi.md'));
  await writeFile(join(stage, 'VERSION.txt'), `commit ${commit()}\r\nnode ${NODE_VERSION}\r\n`);

  execFileSync(tar, ['-a', '-c', '-f', zip, '-C', dirname(stage), PACKAGE_NAME]);
  console.log(`${zip}: ${((await stat(zip)).size / 1024 / 1024).toFixed(1)} MiB`);
}

await main();
