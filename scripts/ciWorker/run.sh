#!/bin/bash
# TurenkiFight CI worker: runs one ref in a throwaway container. Runs on the worker machine.
# Usage: run.sh <commit-or-branch> [command]
#   no command: npm run build, all vitest, full browser suite
#   command:    any shell command, run inside the clone (for example "npx playwright test <spec>")
# The ref must be pushed to GitHub: the container clones the repository and checks the ref out.
# Runs queue on a lock file, so two runs never share the machine at once.
# Install: copy this file to ~/turenki-worker/run.sh on the worker and make it executable (docs/CI_WORKER.md).
ref=$1; shift
cmd=${*:-"npm run build && npx vitest run --maxWorkers=4 --testTimeout=30000 && npx playwright test"}
exec flock -o "$HOME/turenki-worker/run.lock" podman run --rm --init --label project=turenki --cpus 6 --memory 6g --shm-size 1g \
  -v turenki-work:/work -e CI=true -e npm_config_cache=/work/npm -e REF="$ref" -e CMD="$cmd" \
  localhost/turenki-ci:pw1.64.1 bash -c 'set -e
    git clone -q https://github.com/Trumppo/TurenkiFight.git /tmp/run; cd /tmp/run
    git checkout -qf --detach "origin/$REF" 2>/dev/null || git checkout -qf --detach "$REF"; git log --oneline -1
    npm ci --no-audit --no-fund >/tmp/npm.log 2>&1 || { tail -n 20 /tmp/npm.log; exit 1; }
    eval "$CMD"'
