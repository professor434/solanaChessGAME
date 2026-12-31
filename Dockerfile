FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && CI=true pnpm prune --prod

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/package.json /app/package.json
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/dist /app/dist
COPY --from=build /app/server /app/server
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production CHESS_DB_PATH=/data/chess.sqlite PORT=8080
EXPOSE 8080
CMD ["node", "server/index.mjs"]
