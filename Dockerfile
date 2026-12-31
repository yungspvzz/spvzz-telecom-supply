FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# Prepare large files at build time: public/app.js from its repo parts, and
# public/us-states.json from a public source pinned by SHA-256 (fallback if offline).
RUN node scripts/build-public.mjs && test -s public/app.js && test -s public/us-states.json
ENV PORT=3000
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server.js"]
