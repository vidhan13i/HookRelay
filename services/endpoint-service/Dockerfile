FROM node:20-alpine

WORKDIR /app/endpoint-service

COPY endpoint-service/package*.json ./

RUN npm ci --omit=dev

COPY shared /app/shared
COPY endpoint-service/src ./src

EXPOSE 4001

CMD ["npm", "start"]
