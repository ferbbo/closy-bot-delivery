# Una sola imagen para los dos procesos: el comando elige cuál arranca.
#   api:    node dist/main.api.js (por defecto)
#   worker: node dist/main.worker.js

FROM node:24-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter @closy/server
COPY tsconfig.base.json ./
COPY apps/server apps/server
RUN pnpm --filter @closy/server build \
  && pnpm --filter @closy/server deploy --prod --legacy /app

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.api.js"]
