FROM node:20-alpine

WORKDIR /app/gateway-service

COPY gateway-service/package*.json ./

RUN npm ci --omit=dev

COPY gateway-service/src ./src

EXPOSE 4000

CMD ["npm", "start"]
