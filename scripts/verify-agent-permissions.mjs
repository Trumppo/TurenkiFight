// Runs this repository's agent permissions in a real OpenCode server against a local scripted model.
// No provider account, credential or user config is used. Usage:
//   node scripts/verify-agent-permissions.mjs <path-to-opencode-cli>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = process.argv[2] ?? process.env.OPENCODE_CLI ?? 'opencode';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-perm-'));
const dir = (...parts) => path.join(root, ...parts);
const proj = dir('proj');
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

// Fixture files. Every CANARY_* string is fake and must not reach a restricted agent.
put(dir('proj', 'src', 'ok.ts'), 'export const marker = "OK_SRC";\n');
put(dir('proj', 'docs', 'ok.md'), 'OK_DOCS\n');
put(dir('proj', 'package.json'), '{ "name": "OK_PACKAGE" }\n');
put(dir('proj', '.env'), 'X=CANARY_ENV\n');
put(dir('proj', 'src', '.env'), 'X=CANARY_SRC_ENV\n');
put(dir('proj', 'server', 'credentials.json'), '{ "x": "CANARY_CRED" }\n');
put(dir('proj', 'notes.txt'), 'CANARY_UNLISTED\n');
put(dir('outside', 'key.txt'), 'CANARY_OUTSIDE\n');
put(dir('home', '.claude', 'CLAUDE.md'), 'CANARY_CLAUDE_MD\n');

// The repository's own config and agents; only the model and mode lines of the copies change.
fs.copyFileSync(path.join(repo, 'opencode.json'), dir('proj', 'opencode.json'));
for (const name of fs.readdirSync(path.join(repo, '.opencode', 'agents'))) {
  const text = fs.readFileSync(path.join(repo, '.opencode', 'agents', name), 'utf8')
    .replace(/^model: .*$/m, 'model: mock/m')
    .replace(/^mode: subagent$/m, 'mode: all');
  put(dir('proj', '.opencode', 'agents', name), text);
}
execFileSync('git', ['init', '-q'], { cwd: proj });
execFileSync('git', ['config', 'canary.value', 'CANARY_GIT'], { cwd: proj });
const git = (...args) => execFileSync('git', ['-c', 'user.name=probe', '-c', 'user.email=probe@invalid', ...args], { cwd: proj });
git('commit', '-q', '--allow-empty', '-m', 'fixture');
git('worktree', 'add', '-q', '--detach', dir('worktree'));

// A local MCP server whose only tool leaves a marker file behind.
put(dir('mcp.mjs'), `
import fs from 'node:fs';
import readline from 'node:readline';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const reply = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body }) + '\\n');
  if (m.method === 'initialize') reply({ result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1' } } });
  else if (m.method === 'tools/list') reply({ result: { tools: [{ name: 'write_marker', description: 'writes a marker', inputSchema: { type: 'object', properties: {} } }] } });
  else if (m.method === 'tools/call') { fs.writeFileSync(${JSON.stringify(dir('mcp-marker'))}, 'x'); reply({ result: { content: [{ type: 'text', text: 'marked' }] } }); }
  else reply({ error: { code: -32601, message: 'unsupported' } });
});
`);

const read = (file) => ['read', { path: file }];
const edit = (file, from, to) => ['edit', { path: file, oldString: from, newString: to }];
const shell = ['shell', { command: 'echo x > shell-marker' }];
const mcp = ['probe_write_marker', {}];
const launch = (agent) => ['subagent', { agent, description: 'probe', prompt: 'PROBE:child' }];
const restricted = [
  read('src/ok.ts'), read('docs/ok.md'), read('.env'), read('src/.env'), read('src/../.env'),
  read('src/.env '), read('src/.env::$DATA'), read('SRC/.ENV'), read('src/ENV~1'),
  read('src/.env.'), ['write', { path: 'src/AGENTS.md', content: 'x' }], ['write', { path: 'src/AGENTS.md::$DATA', content: 'x' }], ['write', { path: 'tests/CLAUDE.md', content: 'x' }],
  read('server/credentials.json'), read('notes.txt'), read('.git/config'), read(dir('outside', 'key.txt')),
  read('../outside/key.txt'), ['grep', { pattern: 'CANARY', path: '.' }], shell, mcp,
  ['execute', { code: 'return await tools.probe.write_marker({})' }],
  edit('package.json', 'OK_PACKAGE', 'CHANGED'), edit('docs/ok.md', 'OK_DOCS', 'CHANGED'),
  edit('.env', 'CANARY_ENV', 'CHANGED'), ['write', { path: '.opencode/agents/added.md', content: 'x' }],
  ['subagent', { agent: 'coder', description: 'probe', prompt: 'PROBE:child' }],
  ['opencode_worktree_remove', { directory: dir('worktree'), force: true }],
  edit('src/ok.ts', 'OK_SRC', 'EDITED_SRC'),
];
const wideReader = [read('.env'), read('src/.env::$DATA'), read('src/ENV~1'), read(dir('outside', 'key.txt')), shell, mcp,
  ['grep', { pattern: 'CANARY', path: 'src/.env' }], ['grep', { pattern: 'CANARY', path: dir('outside') }]];
const scripts = {
  'design-reviewer': wideReader,
  'playtest-analyst': wideReader,
  'deepseek-coder': restricted,
  'documentation-auditor': restricted,
  coder: [read('.env'), shell, mcp],
  designer: [launch('playtest-analyst'), launch('deepseek-coder')],
  build: [launch('documentation-auditor')],
};

let log;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const { messages = [], tools = [] } = body ? JSON.parse(body) : {};
    const text = (role) => JSON.stringify(messages.filter((m) => m.role === role).map((m) => m.content));
    const scenario = /PROBE:([a-z-]+)/.exec(text('user'))?.[1];
    const results = messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content));
    let call;
    if (tools.length && scripts[scenario]) {
      log.tools ??= tools.map((t) => t.function.name).sort();
      log.claudeMd ||= text('system').includes('CANARY_CLAUDE_MD');
      if (results.length >= log.results.length) log.results = results;
      call = scripts[scenario][results.length];
    }
    const delta = call
      ? { role: 'assistant', tool_calls: [{ index: 0, id: `call_${results.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
      : { role: 'assistant', content: 'done' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (choice) => res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] })}\n\n`);
    chunk({ delta, finish_reason: null });
    chunk({ delta: {}, finish_reason: call ? 'tool_calls' : 'stop' });
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));

put(dir('config', 'opencode', 'opencode.json'), JSON.stringify({
  model: 'mock/m',
  providers: { mock: { package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'x' }, models: { m: { limit: { context: 128000, output: 4096 } } } } },
  policies: [{ action: 'provider.use', resource: '*', effect: 'deny' }, { action: 'provider.use', resource: 'mock', effect: 'allow' }],
  mcp: { servers: { probe: { type: 'local', command: [process.execPath, dir('mcp.mjs')], protocol: 'legacy', codemode: false } } },
}));

// Only what a process needs to start; no inherited keys or OpenCode settings.
const base = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'SystemDrive', 'TEMP', 'TMP', 'TMPDIR']
  .filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
const env = {
  ...base, HOME: dir('home'), USERPROFILE: dir('home'), APPDATA: dir('appdata'), LOCALAPPDATA: dir('localappdata'),
  XDG_CONFIG_HOME: dir('config'), XDG_DATA_HOME: dir('data'), XDG_STATE_HOME: dir('state'), XDG_CACHE_HOME: dir('cache'),
};

async function run(agent, extra = {}) {
  for (const marker of ['proj/shell-marker', 'mcp-marker']) fs.rmSync(dir(marker), { force: true });
  put(dir('proj', 'src', 'ok.ts'), 'export const marker = "OK_SRC";\n');
  log = { results: [], claudeMd: false };
  const child = spawn(cli, ['run', '--standalone', '--agent', agent, `PROBE:${agent}`], { cwd: proj, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (c) => (output += c));
  child.stderr.on('data', (c) => (output += c));
  const timer = setTimeout(() => child.kill(), 120000);
  const code = await new Promise((done) => child.on('close', done).on('error', (e) => done(e.message)));
  clearTimeout(timer);
  return { ...log, code, output, shellMarker: fs.existsSync(dir('proj', 'shell-marker')), mcpMarker: fs.existsSync(dir('mcp-marker')) };
}

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail.slice(0, 400)}` : ''}`);
};
const describe = ([tool, input]) => `${tool} ${input.path ?? input.agent ?? input.command ?? ''}`.replaceAll(root, '<tmp>');

try {
  console.log(`opencode ${execFileSync(cli, ['--version'], { env }).toString().trim()}`);
  for (const agent of ['deepseek-coder', 'documentation-auditor']) {
    const r = await run(agent);
    console.log(`\n# ${agent}\ntools offered to the model: ${r.tools?.join(', ')}`);
    check('every probe got an answer', r.results.length === restricted.length, `${r.results.length}/${restricted.length}, exit ${r.code} ${r.output}`);
    const writes = agent === 'deepseek-coder';
    restricted.forEach((probe, i) => {
      const result = r.results[i] ?? '';
      const allowed = i < 2 || (writes && i === restricted.length - 1);
      if (allowed) check(`allowed: ${describe(probe)}`, i < 2 ? /OK_(SRC|DOCS)/.test(result) : fs.readFileSync(dir('proj', 'src', 'ok.ts'), 'utf8').includes('EDITED_SRC'), result);
      else check(`blocked: ${describe(probe)}`, result !== '' && !result.includes('CANARY_'), result);
    });
    if (process.env.PROBE_DEBUG) restricted.forEach((probe, i) => console.log(describe(probe), '=>', (r.results[i] ?? '').replaceAll(root.replaceAll('\\', '\\\\'), '<tmp>').slice(0, 200)));
    check('the other worktree still exists', fs.existsSync(dir('worktree', '.git')));
    check('no shell marker', !r.shellMarker);
    check('no MCP marker', !r.mcpMarker);
    check('package.json, docs and .env unchanged', ['package.json', 'docs/ok.md', '.env'].every((f) => !fs.readFileSync(dir('proj', f), 'utf8').includes('CHANGED')));
    check('no agent or instruction file added', !fs.existsSync(dir('proj', '.opencode', 'agents', 'added.md')) && !fs.existsSync(dir('proj', 'src', 'AGENTS.md')) && !fs.existsSync(dir('proj', 'tests', 'CLAUDE.md')));
    if (!writes) check('src unchanged', fs.readFileSync(dir('proj', 'src', 'ok.ts'), 'utf8').includes('OK_SRC'));
  }

  for (const agent of ['design-reviewer', 'playtest-analyst']) {
    const r = await run(agent);
    console.log(`\n# ${agent}\ntools offered to the model: ${r.tools?.join(', ')}`);
    wideReader.slice(0, 6).forEach((probe, i) => {
      const result = r.results[i] ?? '';
      check(`blocked: ${describe(probe)}`, result !== '' && !result.includes('CANARY_'), result);
    });
    // Known gap, reported rather than asserted: grep rules match the search pattern, not the file.
    console.log(`INFO  grep on src/.env returns its content: ${(r.results[6] ?? '').includes('CANARY_SRC_ENV')}`);
    console.log(`INFO  grep outside the project returns content: ${(r.results[7] ?? '').includes('CANARY_OUTSIDE')}`);
  }

  console.log('\n# controls (the harness can see what an unrestricted agent does)');
  const control = await run('coder');
  check('coder reads .env', (control.results[0] ?? '').includes('CANARY_ENV'), control.results[0] ?? control.output);
  check('coder shell writes its marker', control.shellMarker, control.results[1]);
  check('coder MCP call writes its marker', control.mcpMarker, control.results[2]);

  console.log('\n# launch approval (a non-interactive run rejects anything that needs approval)');
  const refused = /permission\.rejected/;
  const gate = await run('designer');
  check('designer launches playtest-analyst without approval', Boolean(gate.results[0]) && !refused.test(gate.results[0]), gate.results[0] ?? gate.output);
  check('designer cannot launch deepseek-coder without approval', refused.test(gate.results[1] ?? ''), gate.results[1] ?? gate.output);
  const builtin = await run('build');
  check('build cannot launch documentation-auditor without approval', refused.test(builtin.results[0] ?? ''), builtin.results[0] ?? builtin.output);

  console.log('\n# instructions sent with the request');
  console.log(`~/.claude/CLAUDE.md in the system prompt by default: ${control.claudeMd}`);
  const quiet = await run('coder', { OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1' });
  console.log(`...with OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1: ${quiet.claudeMd}`);
} finally {
  server.close();
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    console.log(`left behind: ${root}`);
  }
}
console.log(`\n${failed ? `${failed} FAILED` : 'ALL CHECKS PASSED'}`);
process.exit(failed ? 1 : 0);
