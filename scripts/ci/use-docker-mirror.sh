#!/bin/bash
# CI only. Pull Docker Hub images through Google's public mirror, then pre-pull
# the given images with retries, so a Docker Hub outage doesn't fail the run.
set -euo pipefail
conf=/etc/docker/daemon.json
current='{}'
if sudo test -s "$conf"; then current=$(sudo cat "$conf"); fi
echo "$current" | jq '. + {"registry-mirrors": ["https://mirror.gcr.io"]}' | sudo tee "$conf" >/dev/null
sudo systemctl restart docker
for image in "$@"; do
  for attempt in 1 2 3 4 5; do
    if docker pull -q "$image"; then break; fi
    if [ "$attempt" = 5 ]; then echo "Could not pull $image"; exit 1; fi
    sleep $((attempt * 15))
  done
done
