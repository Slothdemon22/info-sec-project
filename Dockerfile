# PolicyTwin application image: the API and the built web app in one container.
# The databases are separate containers (see docker-compose.yml, profile "app").

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/engine/package.json packages/engine/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production \
    WEB_HOST=0.0.0.0 \
    WEB_PORT=5173
WORKDIR /app
# The server runs TypeScript through tsx, so dependencies are kept as installed.
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 5173
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:5173/api/health >/dev/null || exit 1
CMD ["node", "scripts/start.mjs", "--app-only"]
