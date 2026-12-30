// Best-effort check against links that already exist in a checkout. NOT a sandbox.
//
// Permission rules compare path text, so a junction or symbolic link inside the checkout carries an
// agent outside it. The agents below get `ask` for read and edit, and this hook turns that into
// `allow` when, at the time of the check, no part of the path is a link and the file has one name.
// The hook cannot bind the later file open: something that swaps the path in between gets through.
// Use these agents only on a trusted checkout that holds no secrets.
//
// This file loads in every session opened in this repository. It must leave every other agent and
// action untouched. If it does not load, the requests stay `ask`.
// Tests: tests/agent-path-guard.test.ts and scripts/verify-agent-permissions.mjs.
import fs from 'node:fs';
import path from 'node:path';

const GUARDED = new Set(['deepseek-coder', 'documentation-auditor', 'design-reviewer', 'playtest-analyst']);

function passes(root, resource) {
  const relative = path.relative(root, path.resolve(root, resource));
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try {
      // lstat, not stat: a dangling link must be refused too. Junctions report as links.
      stat = fs.lstatSync(current);
    } catch (error) {
      return error.code === 'ENOENT'; // a new file; anything else is refused
    }
    // A second name for a file (hard link) may belong to something outside the checkout.
    if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) return false;
  }
  return true;
}

export default {
  id: 'turenkifight.agent-path-guard',
  async setup(ctx) {
    const root = ctx.location.directory;
    await ctx.permission.hook('evaluate', (event) => {
      if (!GUARDED.has(event.agent) || (event.action !== 'read' && event.action !== 'edit')) return;
      let ok = false;
      try {
        ok = event.resources.length > 0 && event.resources.every((resource) => passes(root, resource));
      } catch {
        // Anything unexpected, such as a changed plugin API, refuses.
      }
      event.effect = ok ? 'allow' : 'deny';
      if (!ok) event.message = 'Refused by the path guard: a link, a hard-linked file or a path outside the checkout.';
    });
  },
};
