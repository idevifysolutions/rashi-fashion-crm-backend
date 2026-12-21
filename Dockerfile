FROM node:24-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production \
    CONTAINER_NETWORK=0 \
    PORT=4000

EXPOSE 4000

CMD ["npm", "start"]
