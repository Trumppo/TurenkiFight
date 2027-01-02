# CI worker: browser tests on a Linux machine on the LAN

The CI worker is a Linux machine on the project owner's local network. It runs the browser tests and the full
test suite for a commit that has been pushed to GitHub, inside a throwaway rootless Podman container. It is not a
GitHub Actions runner, is not registered with GitHub, and has no access to repository secrets. The repository is
public, so this page and the scripts contain no address, account name, key name or other machine identifier. Those
values come from the environment of the person running the tests.

The scripts in [scripts/ciWorker/](../scripts/ciWorker/) are the source of the worker's `run.sh`, `cleanup.sh` and
image definition. The worker itself is configured by its owner; this repository does not configure it.

## Limits

- **Machine:** a desktop PC that its owner also uses. It may be off, busy or asleep. Nothing in the repository
  depends on it being available.
- **Resources:** each run gets 6 CPUs, 6 GB of memory and 1 GB of shared memory (`--cpus 6 --memory 6g --shm-size 1g`).
- **Speed:** slower than the GitHub CI. Browser timeouts that pass there can fail here under load, so a failure on
  the worker is evidence to read, not automatically a regression. Fix the cause or report it.
- **Only pushed commits:** `run.sh` clones the repository from GitHub and checks out `origin/<ref>`. Uncommitted or
  unpushed local changes are never tested.
- **Queue:** runs take a lock (`run.lock`), so a second run waits for the first. Runs never overlap.
- **No artifacts:** the container is removed after each run (`--rm`). Screenshots, traces and Playwright reports
  made inside it are lost, so read the command output. Use the local run for a screenshot you need to keep.
- **Platform:** Linux with Chromium. Windows-specific behaviour is not covered.
- **Not measurement:** a run on the worker says whether tests pass on that machine. It is not a network or
  performance measurement.

## Setting it up (worker operator, once)

1. Install rootless Podman and its helpers on the worker (for Debian or Ubuntu: `podman`, `uidmap`, `slirp4netns`).
2. Create the worker directory and copy the three files into it:
   `run.sh` and `cleanup.sh` (make them executable with `chmod +x`) and `Containerfile`.
3. Build the image on the worker, from that directory:
   `podman build -t localhost/turenki-ci:pw1.64.1 -f Containerfile .`
   The image installs Playwright's Chromium for the version in `package-lock.json`. Rebuild it when that version changes.
4. Allow SSH login for the agent's key only (key authentication, no password). The key should be used for this
   worker only.

## Configuring an agent or a developer PC

Set the environment variable `TF_WORKER_SSH` to the SSH arguments that reach the worker, for example
`-i <key-file> -o IdentitiesOnly=yes -o BatchMode=yes <user>@<host>`. Keep the real values out of the repository,
pull requests, commit messages and logs. In bash:

```bash
ssh $TF_WORKER_SSH '~/turenki-worker/run.sh <branch-or-commit> "<command>"'
```

In PowerShell, split the variable into arguments:

```powershell
ssh ($env:TF_WORKER_SSH -split ' ') '~/turenki-worker/run.sh <branch-or-commit> "<command>"'
```

## Using it

1. Commit and push the branch (`git push -u origin <branch>`). The worker cannot test anything that is not on GitHub.
2. Run the focused check, for example one spec repeated five times to look for flakiness:

   ```bash
   ssh $TF_WORKER_SSH '~/turenki-worker/run.sh <branch> "npx playwright test tests/browser/<spec>.ts --repeat-each=5"'
   ```

3. Run the full set with no command: build, all unit tests and the full browser suite.

   ```bash
   ssh $TF_WORKER_SSH '~/turenki-worker/run.sh <branch>'
   ```

4. Read the exit code and the output. Report the exact result, with the number of failing tests and the names of any
   that were retried. Do not report a pass from a run that did not finish.

The command runs in the clone after `npm ci`. `CI=true` is set, so Playwright starts its own dev server and retries
each failing test once, the same as in the GitHub CI.

## Removing it

On the worker, run `~/turenki-worker/cleanup.sh`. It removes the containers labelled `project=turenki`, the
`turenki-work` volume, the image and the worker directory. It does not remove Podman; remove that separately with the
package manager if it is no longer wanted.

## Long runs

On the worker the whole browser suite takes longer than Playwright's overall time limit. Run it in parts, for
example `run.sh <ref> "npx playwright test --shard=1/8"`, and prefer the CI run on the PR. The run lock does not
keep order, so a queued run can wait behind later ones; keep runs short.
