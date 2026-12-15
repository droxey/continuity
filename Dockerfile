FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
COPY scripts/build-sw.mjs ./scripts/build-sw.mjs
COPY tests/core/fixtures/records.ts ./tests/core/fixtures/records.ts
COPY tests/core/fixtures/published-export.ts ./tests/core/fixtures/published-export.ts
COPY tests/core/fixtures/providers.ts ./tests/core/fixtures/providers.ts
COPY tests/core/fixtures/zip64.ts ./tests/core/fixtures/zip64.ts
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173
WORKDIR /app
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node server ./server
COPY --chown=node:node src/jev/secret.mjs ./src/jev/secret.mjs
USER node
EXPOSE 4173
CMD ["node", "server/index.mjs"]
