#!/usr/bin/env bash
set -euo pipefail

TAILSCALE_HOST="${TAILSCALE_HOST:-$(hostname)}"
GITEA_TOKEN="${GITEA_TOKEN:-}"
KARGO_PIPELINE_DIR="${KARGO_PIPELINE_DIR:-/home/vpittamp/repos/PittampalliOrg/stacks/main/packages/base/manifests/kargo-open-swe-pipeline}"

# Try to get Gitea token from cluster if not provided
if [[ -z "$GITEA_TOKEN" ]]; then
  echo "Trying to get Gitea token from cluster secret..."
  # Try gitea-credential secret first, then gitea-admin-secret
  GITEA_TOKEN=$(kubectl get secret gitea-credential -n gitea -o jsonpath='{.data.token}' 2>/dev/null | base64 -d) || \
  GITEA_TOKEN=$(kubectl get secret gitea-admin-secret -n gitea -o jsonpath='{.data.password}' 2>/dev/null | base64 -d) || true
fi

if [[ -z "$GITEA_TOKEN" ]]; then
  echo "Warning: GITEA_TOKEN not set. Credentials secret will need manual configuration."
fi

export TAILSCALE_HOST GITEA_TOKEN

echo "Setting up Kargo pipeline for open-swe..."
echo "  TAILSCALE_HOST: ${TAILSCALE_HOST}"
echo "  Pipeline dir: ${KARGO_PIPELINE_DIR}"

# Check if kargo-pipelines namespace exists
if ! kubectl get namespace kargo-pipelines &>/dev/null; then
  echo "Creating kargo-pipelines namespace..."
  kubectl create namespace kargo-pipelines
fi

# Apply all manifests with variable substitution
for file in "${KARGO_PIPELINE_DIR}"/*.yaml; do
  if [[ -f "$file" ]]; then
    echo "Applying $(basename "$file")..."
    # Use sed for variable substitution
    sed -e "s|\${TAILSCALE_HOST}|${TAILSCALE_HOST}|g" \
        -e "s|\${GITEA_TOKEN}|${GITEA_TOKEN}|g" \
        "$file" | kubectl apply -f -
  fi
done

echo ""
echo "Kargo pipeline configured!"
echo ""
echo "Pipeline structure:"
echo "  Outer Loop (Production):"
echo "    Warehouse: open-swe (GHCR)"
echo "    +-- Stage: open-swe-dev (auto-promote)"
echo "        +-- Stage: open-swe-staging (manual)"
echo ""
echo "  Inner Loop (Local Development):"
echo "    Warehouse: open-swe-local (Gitea)"
echo "    +-- Stage: open-swe-local-dev (auto-promote)"
echo ""
echo "Next steps:"
echo "  1. Run ./scripts/setup-manifests-repo.sh to create the Gitea manifests repo"
echo "  2. Run ./scripts/publish-local-dev.sh to build and deploy your first image"
echo "  3. Check Kargo UI for pipeline status"
