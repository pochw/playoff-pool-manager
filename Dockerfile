# Production image for the Playoff Pool server.
FROM node:22-alpine

WORKDIR /app

# Install deps first for better layer caching. `pg` is an optionalDependency
# and is installed here for the Postgres store.
COPY package.json ./
RUN npm install --omit=dev

COPY . .

ENV PORT=8080
EXPOSE 8080

CMD ["node", "server/index.js"]
