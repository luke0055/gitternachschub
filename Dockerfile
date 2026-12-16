FROM node:22-alpine
WORKDIR /app
COPY server.js xentral.js demo.js auth.js VERSION ./
COPY public ./public
ENV NODE_ENV=production DATA_DIR=/data PORT=8500
VOLUME /data
EXPOSE 8500
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8500/health >/dev/null || exit 1
CMD ["node", "server.js"]
