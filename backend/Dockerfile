# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.scripts.json tsconfig.cli.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build && mkdir -p dist/db && cp -r src/db/migrations dist/db/migrations

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY scripts/create-admin.mjs ./scripts/create-admin.mjs
COPY scripts/revoke-admin.mjs ./scripts/revoke-admin.mjs
COPY --from=build /app/dist-cli/src ./dist-cli/src
COPY --from=build /app/dist-cli/scripts/cliArg.js ./dist-cli/scripts/cliArg.js
COPY --from=build /app/dist-cli/scripts/freeze-initiative.js ./dist-cli/scripts/freeze-initiative.js
COPY --from=build /app/dist-cli/scripts/list-legal-holds.js ./dist-cli/scripts/list-legal-holds.js
COPY --from=build /app/dist-cli/scripts/compliance-approver-add.js ./dist-cli/scripts/compliance-approver-add.js
COPY --from=build /app/dist-cli/scripts/compliance-approver-revoke.js ./dist-cli/scripts/compliance-approver-revoke.js
COPY --from=build /app/dist-cli/scripts/compliance-request-add.js ./dist-cli/scripts/compliance-request-add.js
COPY --from=build /app/dist-cli/scripts/approve-legal-action.js ./dist-cli/scripts/approve-legal-action.js
COPY --from=build /app/dist-cli/scripts/confirm-identity.js ./dist-cli/scripts/confirm-identity.js
COPY --from=build /app/dist-cli/scripts/export-initiative.js ./dist-cli/scripts/export-initiative.js
COPY --from=build /app/dist-cli/scripts/verify-lawful-access-log.js ./dist-cli/scripts/verify-lawful-access-log.js
COPY --from=build /app/dist-cli/scripts/copy-lawful-access-log.js ./dist-cli/scripts/copy-lawful-access-log.js
COPY --from=build /app/dist-cli/scripts/reset-metric-counters.js ./dist-cli/scripts/reset-metric-counters.js
COPY --from=build /app/dist-cli/scripts/find-shredded-initiatives.js ./dist-cli/scripts/find-shredded-initiatives.js
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
