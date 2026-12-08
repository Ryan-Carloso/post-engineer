FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
COPY scripts/sync-contracts.mjs scripts/
COPY shared/contracts shared/contracts
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./

COPY VERSION ./
COPY apps/web ./apps/web

COPY shared ./shared
COPY scripts ./scripts
COPY apps/mcp ./apps/mcp

ARG VERSION=""
ARG PR_NUMBER=""
ARG BUILD=""
ARG COMMIT=""
RUN date -u +"%Y-%m-%dT%H:%M:%SZ" > apps/web/.built-at \
    && cd apps/web && pnpm build \
    && find .next/standalone -type f -name '.env*' -delete

FROM node:22-alpine AS runner
ENV NODE_ENV=production TZ=UTC PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app

COPY --from=builder /repo/apps/web/.next/standalone ./
COPY --from=builder /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /repo/apps/web/public ./apps/web/public

RUN addgroup -g 10001 web && adduser -u 10001 -G web -D web \
    && chown -R web:web /app
USER web

EXPOSE 3000
CMD ["node", "apps/web/server.js"]
