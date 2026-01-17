#!/usr/bin/env bash
set -euo pipefail

REGISTRY_HOST="${REGISTRY_HOST:-gitea.cnoe.localtest.me:8443}"
REGISTRY_OWNER="${REGISTRY_OWNER:-giteaadmin}"
API_IMAGE_NAME="${API_IMAGE_NAME:-open-swe-agent}"
WEB_IMAGE_NAME="${WEB_IMAGE_NAME:-open-swe-web}"
KARGO_NAMESPACE="${KARGO_NAMESPACE:-kargo-pipelines}"
KARGO_WAREHOUSE="${KARGO_WAREHOUSE:-open-swe-local}"

NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-https://open-swe-ui.cnoe.localtest.me:8443/api}"
NEXT_PUBLIC_GITHUB_APP_CLIENT_ID="${NEXT_PUBLIC_GITHUB_APP_CLIENT_ID:-}"
GITHUB_APP_REDIRECT_URI="${GITHUB_APP_REDIRECT_URI:-https://open-swe-ui.cnoe.localtest.me:8443/api/auth/github/callback}"
NEXT_PUBLIC_KEYCLOAK_URL="${NEXT_PUBLIC_KEYCLOAK_URL:-https://keycloak.cnoe.localtest.me:8443}"
NEXT_PUBLIC_KEYCLOAK_REALM="${NEXT_PUBLIC_KEYCLOAK_REALM:-cnoe}"
NEXT_PUBLIC_KEYCLOAK_CLIENT_ID="${NEXT_PUBLIC_KEYCLOAK_CLIENT_ID:-open-swe}"
NEXT_PUBLIC_ASSISTANT_ID="${NEXT_PUBLIC_ASSISTANT_ID:-}"
NEXT_PUBLIC_ALLOWED_USERS_LIST="${NEXT_PUBLIC_ALLOWED_USERS_LIST:-}"
GITHUB_APP_NAME="${GITHUB_APP_NAME:-open-swe-pittampalli}"

TRIGGER_KARGO=false
SKIP_BUILD=false
NO_CACHE=false
WAIT_STAGE=""
VERSION=""

usage() {
  cat <<'EOF'
Usage: scripts/build-push.sh [OPTIONS] <version>

Build and push the Open-SWE LangGraph API and web images to the configured registry.

Options:
  --registry <host>                  Override registry host (default: gitea.cnoe.localtest.me:8443)
  --owner <name>                     Override registry owner namespace (default: giteaadmin)
  --api-image <name>                 API image repository name (default: open-swe-agent)
  --web-image <name>                 Web image repository name (default: open-swe-web)
  --next-public-api-url <url>        NEXT_PUBLIC_API_URL passed to the web build (default: production URL)
  --next-public-github-client-id <id> GitHub OAuth client ID for the web build
  --github-app-redirect-uri <url>    GitHub App redirect URI for the web build
  --github-app-name <name>           GitHub App name (default: open-swe-self-hosted)
  --next-public-assistant-id <id>    Optional assistant id embed for UI
  --next-public-allowed-users <list> Optional comma separated allow list for UI
  --trigger-kargo                    Annotate the Kargo warehouse after push
  --wait-stage <stage>               Wait for the provided Kargo stage to report a new freight
  --skip-build                       Skip yarn install/build (useful when artifacts already exist)
  --no-cache                         Build Docker images without using cache
  -h, --help                         Show this message

Environment overrides:
  REGISTRY_HOST, REGISTRY_OWNER, API_IMAGE_NAME, WEB_IMAGE_NAME,
  NEXT_PUBLIC_API_URL, NEXT_PUBLIC_GITHUB_APP_CLIENT_ID, GITHUB_APP_NAME,
  NEXT_PUBLIC_ASSISTANT_ID, NEXT_PUBLIC_ALLOWED_USERS_LIST, GITHUB_APP_REDIRECT_URI,
  KARGO_NAMESPACE, KARGO_WAREHOUSE
EOF
  exit 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --registry) REGISTRY_HOST="$2"; shift 2 ;;
    --owner) REGISTRY_OWNER="$2"; shift 2 ;;
    --api-image) API_IMAGE_NAME="$2"; shift 2 ;;
    --web-image) WEB_IMAGE_NAME="$2"; shift 2 ;;
    --next-public-api-url) NEXT_PUBLIC_API_URL="$2"; shift 2 ;;
    --next-public-github-client-id) NEXT_PUBLIC_GITHUB_APP_CLIENT_ID="$2"; shift 2 ;;
    --github-app-redirect-uri) GITHUB_APP_REDIRECT_URI="$2"; shift 2 ;;
    --github-app-name) GITHUB_APP_NAME="$2"; shift 2 ;;
    --next-public-assistant-id) NEXT_PUBLIC_ASSISTANT_ID="$2"; shift 2 ;;
    --next-public-allowed-users) NEXT_PUBLIC_ALLOWED_USERS_LIST="$2"; shift 2 ;;
    --trigger-kargo) TRIGGER_KARGO=true; shift ;;
    --skip-build) SKIP_BUILD=true; shift ;;
    --no-cache) NO_CACHE=true; shift ;;
    --wait-stage) WAIT_STAGE="$2"; shift 2 ;;
    -h|--help) usage ;;
    --*) echo "Unknown option: $1" >&2; exit 1 ;;
    *) if [[ -z "$VERSION" ]]; then VERSION="$1"; shift; else echo "Error: multiple versions provided" >&2; exit 1; fi ;;
  esac
done

if [[ -z "$VERSION" ]]; then
  echo "Error: version tag is required." >&2
  echo "Try: scripts/build-push.sh <version>" >&2
  exit 1
fi

API_IMAGE_REF="${REGISTRY_HOST}/${REGISTRY_OWNER}/${API_IMAGE_NAME}:${VERSION}"
WEB_IMAGE_REF="${REGISTRY_HOST}/${REGISTRY_OWNER}/${WEB_IMAGE_NAME}:${VERSION}"

echo "==========================================="
echo "Building Open-SWE images"
echo "  Version:        ${VERSION}"
echo "  API image:      ${API_IMAGE_REF}"
echo "  Web image:      ${WEB_IMAGE_REF}"
echo "  Trigger Kargo:  ${TRIGGER_KARGO}"
[[ -n "$WAIT_STAGE" ]] && echo "  Wait for stage: ${WAIT_STAGE}"
echo "==========================================="

if [[ "$SKIP_BUILD" == "false" ]]; then
  echo ""
  echo ">>> Installing dependencies..."
  corepack yarn install --immutable || corepack yarn install

  echo ""
  echo ">>> Building workspace with Turbo..."
  corepack yarn build
else
  echo ""
  echo ">>> Skipping yarn build (--skip-build)"
fi

DOCKER_BUILD_OPTS=""
if [[ "$NO_CACHE" == "true" ]]; then
  DOCKER_BUILD_OPTS="--no-cache"
  echo ""
  echo ">>> Building with --no-cache enabled"
fi

echo ""
echo ">>> Building LangGraph API image..."
docker build \
  ${DOCKER_BUILD_OPTS} \
  --file Dockerfile \
  --tag "${API_IMAGE_REF}" \
  --tag "${API_IMAGE_NAME}:${VERSION}" \
  .

echo ""
echo ">>> Building web image..."
docker build \
  ${DOCKER_BUILD_OPTS} \
  --file apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL}" \
  --build-arg NEXT_PUBLIC_GITHUB_APP_CLIENT_ID="${NEXT_PUBLIC_GITHUB_APP_CLIENT_ID}" \
  --build-arg GITHUB_APP_REDIRECT_URI="${GITHUB_APP_REDIRECT_URI}" \
  --build-arg GITHUB_APP_NAME="${GITHUB_APP_NAME}" \
  --build-arg NEXT_PUBLIC_KEYCLOAK_URL="${NEXT_PUBLIC_KEYCLOAK_URL}" \
  --build-arg NEXT_PUBLIC_KEYCLOAK_REALM="${NEXT_PUBLIC_KEYCLOAK_REALM}" \
  --build-arg NEXT_PUBLIC_KEYCLOAK_CLIENT_ID="${NEXT_PUBLIC_KEYCLOAK_CLIENT_ID}" \
  --build-arg NEXT_PUBLIC_ASSISTANT_ID="${NEXT_PUBLIC_ASSISTANT_ID}" \
  --build-arg NEXT_PUBLIC_ALLOWED_USERS_LIST="${NEXT_PUBLIC_ALLOWED_USERS_LIST}" \
  --tag "${WEB_IMAGE_REF}" \
  --tag "${WEB_IMAGE_NAME}:${VERSION}" \
  .

echo ""
echo ">>> Logging into ${REGISTRY_HOST}..."
if command -v idpbuilder >/dev/null 2>&1; then
  REGISTRY_PASS=$(idpbuilder get secrets -p gitea -o json | jq -r '.[0].password')
  docker login "${REGISTRY_HOST}" -u "${REGISTRY_OWNER}" --password-stdin <<<"${REGISTRY_PASS}"
else
  docker login "${REGISTRY_HOST}" || true
fi

echo ""
echo ">>> Pushing API image..."
docker push "${API_IMAGE_REF}"

echo ""
echo ">>> Pushing web image..."
docker push "${WEB_IMAGE_REF}"

if [[ "$TRIGGER_KARGO" == "true" ]]; then
  echo ""
  echo ">>> Triggering Kargo warehouse refresh..."
  kubectl annotate warehouse "${KARGO_WAREHOUSE}" \
    -n "${KARGO_NAMESPACE}" \
    kargo.akuity.io/refresh="$(date +%s)" \
    --overwrite
fi

if [[ -n "$WAIT_STAGE" ]]; then
  echo ""
  echo ">>> Waiting for stage ${WAIT_STAGE} to promote new freight..."
  ATTEMPTS=0
  until [[ $ATTEMPTS -ge 60 ]]; do
    CURRENT=$(kubectl get stage "${WAIT_STAGE}" -n "${KARGO_NAMESPACE}" -o jsonpath='{.status.currentFreight.name}' 2>/dev/null || true)
    if [[ -n "$CURRENT" ]]; then
      echo "Stage ${WAIT_STAGE} current freight: ${CURRENT}"
      break
    fi
    ATTEMPTS=$((ATTEMPTS + 1))
    sleep 5
  done
  if [[ $ATTEMPTS -ge 60 ]]; then
    echo "Warning: timed out waiting for stage ${WAIT_STAGE}. Check Kargo status manually."
  fi
fi

echo ""
echo "Done! Images pushed:"
echo "  ${API_IMAGE_REF}"
echo "  ${WEB_IMAGE_REF}"
