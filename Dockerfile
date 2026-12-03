FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=10000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./server.js
COPY src/data ./src/data
COPY src/db.js src/storage.js src/sql.js ./src/
COPY --from=build /app/dist ./dist

EXPOSE 10000
CMD ["node", "server.js"]
