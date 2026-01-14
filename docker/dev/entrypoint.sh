#!/bin/bash
set -e

# Source Nix profile
source /home/code/.nix-profile/etc/profile.d/nix.sh

# Install project dependencies if package.json exists
if [[ -f /workspace/package.json ]]; then
    echo "Installing dependencies..."
    cd /workspace && yarn install
fi

exec "$@"
