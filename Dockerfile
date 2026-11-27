FROM node:24-alpine

WORKDIR /app

COPY package.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm run install:all

COPY server ./server
COPY client ./client

RUN npm run build

ENV PORT=4000
ENV DB_PATH=/app/data/factory.db
EXPOSE 4000

VOLUME ["/app/data"]

CMD ["npm", "start"]
