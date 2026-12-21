# syntax=docker/dockerfile:1
# Multi-stage ultra-lightweight Vyplo image (Zero runtime npm dependencies)

FROM node:22-alpine AS prep
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY migrations ./migrations
COPY bin ./bin

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV VYPLO_DATA_DIR=/app/.local-data
ENV VYPLO_STORAGE_DIR=/app/storage

RUN addgroup -g 1001 -S vyplo && adduser -u 1001 -S vyplo -G vyplo \
 && mkdir -p /app/.local-data /app/storage \
 && chown -R vyplo:vyplo /app \
 && chmod 700 /app/.local-data /app/storage

COPY --from=prep --chown=vyplo:vyplo /app /app
RUN chmod -R go-w /app/src /app/migrations /app/public /app/bin /app/package.json

USER vyplo
EXPOSE 8787

VOLUME ["/app/.local-data", "/app/storage"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1

CMD ["node", "src/node-server.mjs"]
