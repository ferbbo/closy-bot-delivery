# Una sola imagen para los dos procesos: el comando elige cuál arranca.
#   api:    node dist/main.api.js (por defecto)
#   worker: node dist/main.worker.js

FROM node:24-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/panel/package.json apps/panel/
RUN pnpm install --frozen-lockfile --filter @closy/server --filter @closy/panel
COPY tsconfig.base.json ./
# La web importa lo que la API le dice, en apps/server/src/panel/api (D-140).
COPY apps apps
RUN pnpm --filter @closy/server build \
  && pnpm --filter @closy/panel build \
  && pnpm --filter @closy/server deploy --prod --legacy /app/server

FROM node:24-slim
ENV NODE_ENV=production
# Las mismas carpetas del repositorio: la api busca la web en ../panel/dist.
WORKDIR /app/server
COPY --from=build /app/server ./
COPY --from=build /repo/apps/panel/dist /app/panel/dist
USER node
EXPOSE 3000
CMD ["node", "dist/main.api.js"]
