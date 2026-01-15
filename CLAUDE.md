# CLAUDE.md - Project Context for AI Assistants

This file provides context for AI assistants (like Claude) working on this codebase.

## Project Overview

This is a **fork** of [langchain-ai/open-swe](https://github.com/langchain-ai/open-swe) - an open-source asynchronous coding agent built with LangGraph. Our fork adds **self-hosted Kubernetes deployment** support, replacing the original Daytona sandbox with **Kubernetes Agent Sandbox**.

## Key Differences from Upstream

### 1. Kubernetes-Based Sandbox Execution (Major Change)

**Upstream**: Uses [Daytona](https://www.daytona.io/) for sandbox execution via `@daytona/sdk`.

**Our Fork**: Uses Kubernetes Agent Sandbox CRDs for isolated code execution.

Key files changed:

- `apps/open-swe/src/utils/kubernetes-sandbox.ts` - KubernetesSandboxManager implementation
- `apps/open-swe/src/utils/sandbox.ts` - Removed Daytona, uses K8s sandbox manager
- `apps/open-swe/src/utils/shell-executor/kubernetes-shell-executor.ts` - WebSocket-based exec
- `apps/open-swe/src/utils/shell-executor/shell-executor.ts` - Removed Daytona mode
- `apps/open-swe/src/graphs/shared/initialize-sandbox.ts` - Kubernetes-only sandbox init

The sandbox system uses these Kubernetes CRDs (from [agent-sandbox](https://github.com/pnovotnak/agent-sandbox)):

- `SandboxClaim` - Request a sandbox from the warm pool
- `Sandbox` - The actual sandbox resource
- `SandboxWarmPool` - Pre-warmed pods for fast startup
- `SandboxTemplate` - Pod template definition

### 2. Self-Hosted Deployment Support

Added Docker/Kubernetes deployment capabilities:

- `apps/web/Dockerfile` - Multi-stage Next.js build for production
- `devspace.yaml` - DevSpace configuration for development
- `devenv.nix` - Nix-based development environment
- `scripts/build-push.sh` - Container build and push script
- `langgraph.json` - Added `dockerfile_lines` for K8s deployment

### 3. Bug Fixes

- **React infinite loop** (`apps/web/src/hooks/useDraftStorage.tsx`): Fixed `useCallback(debounce(...))` pattern by changing to `useMemo(() => debounce(...))` to properly memoize the debounced function
- **K8s sandbox transitional state** (`kubernetes-sandbox.ts`): Fixed premature failure on "Sandbox is not ready" transitional state during claim binding
- **GitHub auth redirects** (`apps/web/src/app/api/github/installation/route.ts`): Fixed redirects behind proxy
- **Web image yarn path** (`apps/web/Dockerfile`): Fixed yarn installation path

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         Web UI (Next.js)                        │
│                    apps/web/ - Port 3000                        │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                   LangGraph API Server                          │
│              apps/open-swe/ - Port 8000/2024                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │   Planner    │  │  Programmer  │  │   Reviewer   │          │
│  │    Graph     │──│    Graph     │──│    Graph     │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                  Kubernetes Agent Sandbox                       │
│                   namespace: agent-sandbox                      │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │ SandboxClaim │─▶│   Sandbox    │─▶│  Warm Pool   │          │
│  │     CRD      │  │     CRD      │  │    Pods      │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
└─────────────────────────────────────────────────────────────────┘
```

## Development Setup

### Prerequisites

- Kubernetes cluster (kind, k3s, or cloud)
- DevSpace CLI
- Node.js 20+
- Yarn

### Quick Start

```bash
# Install dependencies
yarn install

# Start DevSpace development mode
devspace dev

# Or run locally without K8s sandbox
OPEN_SWE_LOCAL_MODE=true yarn dev
```

### Environment Variables

```bash
# Sandbox configuration
OPEN_SWE_SANDBOX_NAMESPACE=agent-sandbox  # K8s namespace for sandboxes
OPEN_SWE_SANDBOX_TEMPLATE=open-swe-dev    # SandboxTemplate name
OPEN_SWE_LOCAL_MODE=true                  # Skip sandbox, run locally

# GitHub App (required for production)
GITHUB_APP_ID=
GITHUB_APP_PRIVATE_KEY=
GITHUB_APP_CLIENT_ID=
GITHUB_APP_CLIENT_SECRET=
```

## Code Organization

```
apps/
├── open-swe/           # LangGraph agent (main backend)
│   ├── src/
│   │   ├── graphs/     # LangGraph workflow definitions
│   │   │   ├── planner/    # Planning phase
│   │   │   ├── programmer/ # Code execution phase
│   │   │   └── reviewer/   # Code review phase
│   │   ├── tools/      # Agent tools (shell, edit, view, etc.)
│   │   └── utils/      # Utilities
│   │       ├── kubernetes-sandbox.ts  # K8s sandbox manager
│   │       ├── sandbox.ts             # Sandbox lifecycle
│   │       └── shell-executor/        # Command execution
│   └── langbench/      # Evaluation benchmarks
├── web/                # Next.js frontend
│   └── src/
│       ├── app/        # App router pages
│       ├── components/ # React components
│       └── hooks/      # Custom hooks
└── docs/               # Documentation
packages/
└── shared/             # Shared types and utilities
```

## Key Concepts

### Execution Modes

1. **Kubernetes Mode** (default): Commands run in isolated K8s pods via SandboxClaim
2. **Local Mode** (`OPEN_SWE_LOCAL_MODE=true`): Commands run on local machine

### Sandbox Lifecycle

1. `create()` - Creates SandboxClaim, waits for warm pool binding
2. `get()` - Retrieves existing sandbox by session ID
3. `stop()` - Stops the sandbox (scales down)
4. `delete()` - Deletes the sandbox resources

### Shell Execution

Commands are executed via WebSocket connection to K8s exec API:

- `KubernetesShellExecutor` handles command execution
- Supports streaming stdout/stderr
- Configurable timeout (default 120s)

## Testing

```bash
# Run unit tests
yarn test

# Run specific test file
yarn test apps/open-swe/src/utils/kubernetes-sandbox.test.ts
```

## Common Issues

### "Sandbox is not ready" error

The sandbox claim may show a transitional "not ready" state while binding to a warm pool pod. The code now correctly waits for the Ready condition instead of failing immediately.

### React infinite loop in terminal input

Fixed by using `useMemo` instead of `useCallback` for the debounced save function in `useDraftStorage.tsx`.

### DevSpace sync not working

DevSpace excludes `dist/` folder. The `langgraphjs dev` command compiles TypeScript on-the-fly. If changes aren't reflected, manually copy files with `kubectl cp`.

## Upstream Sync

This fork tracks `langchain-ai/open-swe`. To sync with upstream:

```bash
git fetch upstream
git merge upstream/main
# Resolve conflicts, particularly in:
# - apps/open-swe/src/utils/sandbox.ts (we removed Daytona)
# - apps/open-swe/src/graphs/shared/initialize-sandbox.ts
```

## Contributing

When making changes:

1. Ensure Kubernetes sandbox compatibility
2. Test both K8s and local modes if applicable
3. Update this CLAUDE.md if adding new patterns or conventions
