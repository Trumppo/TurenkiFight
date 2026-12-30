// Permission rules compare path text, so a symbolic link or junction inside the checkout would
// carry a restricted agent outside it. These agents therefore get `ask` for read and edit, and
// only this hook turns that into `allow`, after checking that no part of the path is a link.
// Without the plugin the request stays `ask`: the guard fails closed.
// An explicit deny rule is final and never reaches the hook.
// Verified by scripts/verify-agent-permissions.mjs.
import fs from 'node:fs';
import path from 'node:path';

const GUARDED = new Set(['deepseek-coder', 'documentation-auditor', 'design-reviewer', 'playtest-analyst']);

function free(root, resource) {
  const relative = path.relative(root, path.resolve(root, resource));
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      // lstat, not exists: a dangling link must be refused too. Junctions report as links.
      if (fs.lstatSync(current).isSymbolicLink()) return false;
    } catch (error) {
      return error.code === 'ENOENT'; // a new file; anything else is refused
    }
  }
  return true;
}

export default {
  id: 'turenkifight.agent-path-guard',
  async setup(ctx) {
    const root = ctx.location.directory;
    await ctx.permission.hook('evaluate', (event) => {
      if (!GUARDED.has(event.agent) || (event.action !== 'read' && event.action !== 'edit')) return;
      if (event.resources.length && event.resources.every((resource) => free(root, resource))) {
        event.effect = 'allow';
      } else {
        event.effect = 'deny';
        event.message = 'Blocked: the path is a link, goes through one or leaves the checkout.';
      }
    });
  },
};
