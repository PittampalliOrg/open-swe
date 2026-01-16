# Open SWE Web App Dockerfile
FROM node:20-alpine AS base

# Install dependencies only when needed
FROM base AS deps
RUN apk add --no-cache libc6-compat
RUN corepack enable
WORKDIR /app

# Copy entire repo for monorepo workspace dependencies
COPY . .

# Install dependencies
RUN yarn install

# Build the app
FROM deps AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# Build-time environment variables for Next.js (NEXT_PUBLIC_* are inlined at build time)
# API URL - defaults to the proxied API endpoint for localtest.me deployment:
ARG NEXT_PUBLIC_API_URL="https://open-swe-ui.cnoe.localtest.me:8443/api"
# GitHub OAuth (legacy - not needed if using Keycloak):
ARG NEXT_PUBLIC_GITHUB_APP_CLIENT_ID=""
ARG GITHUB_APP_REDIRECT_URI=""
# Keycloak OIDC (recommended for self-hosted deployments):
ARG NEXT_PUBLIC_KEYCLOAK_URL="https://keycloak.cnoe.localtest.me:8443"
ARG NEXT_PUBLIC_KEYCLOAK_REALM="cnoe"
ARG NEXT_PUBLIC_KEYCLOAK_CLIENT_ID="open-swe"
# Optional:
ARG NEXT_PUBLIC_ASSISTANT_ID=""
ARG NEXT_PUBLIC_ALLOWED_USERS_LIST=""

ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV NEXT_PUBLIC_GITHUB_APP_CLIENT_ID=${NEXT_PUBLIC_GITHUB_APP_CLIENT_ID}
ENV GITHUB_APP_REDIRECT_URI=${GITHUB_APP_REDIRECT_URI}
ENV NEXT_PUBLIC_KEYCLOAK_URL=${NEXT_PUBLIC_KEYCLOAK_URL}
ENV NEXT_PUBLIC_KEYCLOAK_REALM=${NEXT_PUBLIC_KEYCLOAK_REALM}
ENV NEXT_PUBLIC_KEYCLOAK_CLIENT_ID=${NEXT_PUBLIC_KEYCLOAK_CLIENT_ID}
ENV NEXT_PUBLIC_ASSISTANT_ID=${NEXT_PUBLIC_ASSISTANT_ID}
ENV NEXT_PUBLIC_ALLOWED_USERS_LIST=${NEXT_PUBLIC_ALLOWED_USERS_LIST}

RUN yarn workspace @openswe/web build

# Production image
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy standalone output and static assets
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static /app/apps/web/.next/static
COPY --from=builder /app/apps/web/public /app/apps/web/public

# Fix ownership
RUN chown -R nextjs:nodejs /app

USER nextjs

WORKDIR /app/apps/web

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
