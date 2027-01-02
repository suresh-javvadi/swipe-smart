# The production build, used by deploy/compose.yml. Works on ARM and Intel servers.
FROM node:24-slim AS base
WORKDIR /app
# Prisma's migration tool needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
COPY packages/rules-engine/package.json packages/rules-engine/

# Everything, with the development tools. Also runs migrations, the catalogue
# seed and the password reset, which need those tools.
FROM base AS tools
RUN npm ci --no-audit --no-fund
COPY . .
# Generating the client does not connect to a database.
RUN npm run build -w packages/rules-engine \
 && cd api && npx prisma generate && cd .. \
 && npm run build -w api \
 && npm run build -w web
USER node

FROM base AS runtime-modules
RUN npm ci --omit=dev -w api -w packages/rules-engine --no-audit --no-fund

# What faces the internet: the built API and web app, and no development tools.
FROM node:24-slim AS app
ENV NODE_ENV=production WEB_DIST=/app/web/dist
WORKDIR /app/api
COPY --from=runtime-modules /app /app
COPY --from=tools /app/packages/rules-engine/dist /app/packages/rules-engine/dist
COPY --from=tools /app/api/dist /app/api/dist
COPY --from=tools /app/web/dist /app/web/dist
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
