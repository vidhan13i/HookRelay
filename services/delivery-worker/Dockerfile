FROM node:20-alpine

WORKDIR /app/delivery-worker

COPY delivery-worker/package*.json ./

RUN npm ci --omit=dev

COPY shared /app/shared
COPY delivery-worker/src ./src

CMD ["npm", "start"]
