FROM node:20-alpine

WORKDIR /app/ingest-service

COPY ingest-service/package*.json ./

RUN npm ci --omit=dev

COPY shared /app/shared
COPY ingest-service/src ./src

EXPOSE 4002

CMD ["npm", "start"]
