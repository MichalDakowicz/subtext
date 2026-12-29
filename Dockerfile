# Built on the server by the CD program: classic builder, no secrets. It finds old layers by `cd.image`, so every stage has it.
FROM node:22-alpine AS build
LABEL cd.image=subtext
WORKDIR /app
COPY . .
RUN npm ci
RUN npm run build

FROM node:22-alpine AS packages
LABEL cd.image=subtext
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev -w @subtext/server -w @subtext/shared

FROM node:22-alpine
LABEL cd.image=subtext
WORKDIR /app
COPY package.json ./
COPY --from=packages /app/node_modules node_modules
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
# Down here, because a new commit makes every layer below it anew.
ARG DEPLOY_COMMIT=dev
ENV DEPLOY_COMMIT=$DEPLOY_COMMIT NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
CMD ["node", "apps/server/dist/index.js"]
