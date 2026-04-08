FROM node:20-alpine

ENV TEAM_DATA_DIR=/data

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY index.js auth.js rbac.js store.js ./

RUN mkdir -p /data && chown node:node /data

USER node

EXPOSE 3003

VOLUME ["/data"]

CMD ["node", "index.js"]
