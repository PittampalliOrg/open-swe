#!/usr/bin/env bash
set -euo pipefail

TAG="dev-$(date +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD 2>/dev/null || echo 'unknown')"

echo "Publishing Open-SWE images (no wait)..."
echo "  Tag: ${TAG}"

./scripts/build-push.sh "${TAG}"

echo ""
echo "Finished push. Trigger 'publish-local-dev.sh' if you need auto-promotion."
