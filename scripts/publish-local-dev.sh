#!/usr/bin/env bash
set -euo pipefail

TAG="dev-$(date +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD 2>/dev/null || echo 'unknown')"

echo "Publishing Open-SWE local dev freight..."
echo "  Tag: ${TAG}"

./scripts/build-push.sh \
  --trigger-kargo \
  --wait-stage open-swe-local-dev \
  "${TAG}"

echo ""
echo "Local dev deployment requested via Kargo."
