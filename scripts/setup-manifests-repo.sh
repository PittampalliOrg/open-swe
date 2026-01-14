#!/usr/bin/env bash
set -euo pipefail

GITEA_HOST="${GITEA_HOST:-gitea.cnoe.localtest.me:8443}"
GITEA_USER="${GITEA_USER:-giteaAdmin}"
REPO_NAME="open-swe-manifests"
TAILSCALE_HOST="${TAILSCALE_HOST:-$(hostname)}"

# Get Gitea token if not provided
if [[ -z "${GITEA_TOKEN:-}" ]]; then
  echo "Trying to get Gitea token from cluster secret..."
  # Try gitea-credential secret first, then gitea-admin-secret
  GITEA_TOKEN=$(kubectl get secret gitea-credential -n gitea -o jsonpath='{.data.token}' 2>/dev/null | base64 -d) || \
  GITEA_TOKEN=$(kubectl get secret gitea-admin-secret -n gitea -o jsonpath='{.data.password}' 2>/dev/null | base64 -d) || true
fi

if [[ -z "${GITEA_TOKEN:-}" ]]; then
  echo "Error: GITEA_TOKEN not set and could not retrieve from cluster."
  echo "Please set GITEA_TOKEN environment variable."
  exit 1
fi

echo "Creating manifests repository..."
echo "  Host: ${GITEA_HOST}"
echo "  Repo: idpbuilder-${TAILSCALE_HOST}-open-swe-manifests"

# Create repo via Gitea API
curl -k -X POST "https://${GITEA_HOST}/api/v1/user/repos" \
  -H "Authorization: token ${GITEA_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"name\": \"idpbuilder-${TAILSCALE_HOST}-open-swe-manifests\",
    \"description\": \"Open-SWE Kubernetes manifests for Kargo GitOps\",
    \"private\": false,
    \"auto_init\": true
  }" || echo "Note: Repository may already exist"

# Clone and set up initial structure
TEMP_DIR=$(mktemp -d)
cd "$TEMP_DIR"

echo ""
echo "Cloning repository..."
git clone "https://${GITEA_USER}:${GITEA_TOKEN}@${GITEA_HOST}/${GITEA_USER}/idpbuilder-${TAILSCALE_HOST}-open-swe-manifests.git" 2>/dev/null || {
  echo "Repository already exists, cloning..."
  git clone "https://${GITEA_USER}:${GITEA_TOKEN}@${GITEA_HOST}/${GITEA_USER}/idpbuilder-${TAILSCALE_HOST}-open-swe-manifests.git"
}
cd "idpbuilder-${TAILSCALE_HOST}-open-swe-manifests"

# Create directory structure
echo "Setting up directory structure..."
mkdir -p base overlays/local-dev overlays/dev overlays/staging overlays/prod

# Base kustomization
cat > base/kustomization.yaml << 'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

resources:
  - deployment.yaml
  - service.yaml
  - configmap.yaml

images:
  - name: open-swe
    newName: ghcr.io/pittampalliorg/open-swe
    newTag: latest
EOF

# Base deployment
cat > base/deployment.yaml << 'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: open-swe
  labels:
    app: open-swe
spec:
  replicas: 1
  selector:
    matchLabels:
      app: open-swe
  template:
    metadata:
      labels:
        app: open-swe
    spec:
      containers:
        - name: api
          image: open-swe
          ports:
            - containerPort: 8000
          env:
            - name: NODE_ENV
              value: production
          resources:
            requests:
              cpu: "500m"
              memory: "2Gi"
            limits:
              cpu: "2"
              memory: "8Gi"
EOF

# Base service
cat > base/service.yaml << 'EOF'
apiVersion: v1
kind: Service
metadata:
  name: open-swe
spec:
  selector:
    app: open-swe
  ports:
    - port: 8000
      targetPort: 8000
EOF

# Base configmap
cat > base/configmap.yaml << 'EOF'
apiVersion: v1
kind: ConfigMap
metadata:
  name: open-swe-config
data:
  NODE_ENV: production
EOF

# Local-dev overlay
cat > overlays/local-dev/kustomization.yaml << 'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

resources:
  - ../../base

images:
  - name: open-swe
    newName: gitea.cnoe.localtest.me:8443/giteaadmin/open-swe
    newTag: latest

patches:
  - patch: |
      - op: replace
        path: /spec/replicas
        value: 1
    target:
      kind: Deployment
      name: open-swe
EOF

# Dev overlay
cat > overlays/dev/kustomization.yaml << 'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

resources:
  - ../../base

namespace: open-swe-dev

images:
  - name: open-swe
    newName: ghcr.io/pittampalliorg/open-swe
    newTag: latest
EOF

# Staging overlay
cat > overlays/staging/kustomization.yaml << 'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

resources:
  - ../../base

namespace: open-swe-staging

images:
  - name: open-swe
    newName: ghcr.io/pittampalliorg/open-swe
    newTag: latest

patches:
  - patch: |
      - op: replace
        path: /spec/replicas
        value: 2
    target:
      kind: Deployment
      name: open-swe
EOF

# Prod overlay
cat > overlays/prod/kustomization.yaml << 'EOF'
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

resources:
  - ../../base

namespace: open-swe-prod

images:
  - name: open-swe
    newName: ghcr.io/pittampalliorg/open-swe
    newTag: latest

patches:
  - patch: |
      - op: replace
        path: /spec/replicas
        value: 3
    target:
      kind: Deployment
      name: open-swe
EOF

git add .
git commit -m "Initial open-swe manifests structure" || echo "No changes to commit"
git push origin main || echo "Nothing to push"

echo ""
echo "Manifests repository created and initialized"
echo "  URL: https://${GITEA_HOST}/${GITEA_USER}/idpbuilder-${TAILSCALE_HOST}-open-swe-manifests"

# Cleanup
rm -rf "$TEMP_DIR"
