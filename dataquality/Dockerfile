# ——— Cartographie du modèle MongoDB de Studium (ticket #21) ———
FROM node:lts-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3100 \
    HOST=0.0.0.0

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY bin ./bin
COPY public ./public
COPY output ./output
RUN chown -R node:node /app/output

USER node
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1

# Par défaut : le dashboard. Pour régénérer l’inventaire :
#   docker run --rm --network studium_default \
#     -v ./dataquality/output:/app/output studium/dataquality:latest \
#     bin/extract.js --uri mongodb://studium_mongo:27017
ENTRYPOINT ["node"]
CMD ["src/server.js"]
