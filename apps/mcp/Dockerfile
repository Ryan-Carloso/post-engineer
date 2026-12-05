FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/mcp/package.json apps/mcp/
COPY scripts/sync-contracts.mjs scripts/
COPY shared/contracts shared/contracts
RUN pnpm install --frozen-lockfile --filter post-engineer-mcp

COPY apps/mcp ./apps/mcp
COPY shared ./shared
COPY scripts ./scripts
COPY VERSION ./
RUN cd apps/mcp && pnpm build \
    && cd /repo \
    && pnpm --filter post-engineer-mcp --legacy deploy --prod /out

FROM node:22-alpine AS runner
ENV NODE_ENV=production TZ=UTC
WORKDIR /app

COPY --from=builder /out ./

RUN addgroup -g 10001 mcp && adduser -u 10001 -G mcp -D mcp \
    && chown -R mcp:mcp /app
USER mcp

EXPOSE 8081
CMD ["node", "dist/index.js", "--http-transport", "--host", "0.0.0.0", "--http-port", "8081", "--allow-remote"]
