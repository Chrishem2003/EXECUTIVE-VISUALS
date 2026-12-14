FROM node:22.23.4-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22.23.4-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/scripts/inspect-sqlite-migration-source.mjs ./scripts/inspect-sqlite-migration-source.mjs
COPY --from=build /app/scripts/build-sqlite-postgres-migration-plan.mjs ./scripts/build-sqlite-postgres-migration-plan.mjs
COPY --from=build /app/docs/migrations/sqlite-postgres-table-dispositions.v1.json ./docs/migrations/sqlite-postgres-table-dispositions.v1.json
COPY --from=build /app/src ./src
COPY --from=build /app/dist ./dist
EXPOSE 10000
CMD ["npm","start"]
