FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3009
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/api ./api
COPY --from=build /app/shared ./shared
COPY --from=build /app/web/dist ./web/dist
COPY --from=build /app/data/seed ./data/seed
RUN mkdir -p /app/data/metamodels /app/data/references /app/data/backups && chown -R node:node /app
USER node
EXPOSE 3009
VOLUME ["/app/data/metamodels", "/app/data/references", "/app/data/backups"]
CMD ["node", "api/server.ts"]
