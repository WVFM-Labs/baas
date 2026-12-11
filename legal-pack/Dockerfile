# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.mjs ./
COPY src ./src
RUN npm run build

# The workflow builds this stage with `--target test`, so the tests use the
# same Node and dependencies as the image. The final image has no test files.
FROM build AS test
COPY lib ./lib
COPY server ./server
COPY tests ./tests
COPY sample-corpus ./sample-corpus
RUN npm test

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY lib ./lib
COPY server ./server
COPY scripts ./scripts
COPY sample-corpus ./sample-corpus
RUN mkdir -p /data && chown -R node:node /data
USER node
# The database and uploads live on this mount. Use a named volume or a host
# directory; an ephemeral filesystem loses the corpus on restart.
ENV LEGAL_PACK_DATA_DIR=/data
ENV LEGAL_PACK_SEED=0
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(async (r) => { const body = await r.json().catch(() => ({})); if (!r.ok || body.ok !== true) process.exit(1); }).catch(() => process.exit(1));"
CMD ["node", "server/index.mjs"]
