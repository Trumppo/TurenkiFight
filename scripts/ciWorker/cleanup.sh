#!/bin/bash
# Removes everything the TurenkiFight CI worker put on its machine: containers, the work volume,
# the image and the worker directory. Podman itself is removed separately (see docs/CI_WORKER.md).
podman ps -aq --filter label=project=turenki | xargs -r podman rm -f
podman volume rm -f turenki-work
podman rmi -f localhost/turenki-ci:pw1.64.1 docker.io/library/node:22-bookworm
rm -rf "$HOME/turenki-worker"
