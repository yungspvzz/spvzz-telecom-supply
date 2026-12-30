FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# Assemble large files at build time: public/app.js from its repo parts, and
# public/us-states.json from a public source pinned by SHA-256.
RUN if [ ! -f public/app.js ]; then cat build/parts/app.js.aa build/parts/app.js.ab build/parts/app.js.ac build/parts/app.js.ad > public/app.js; fi \
 && if [ ! -f public/us-states.json ]; then node -e "const fs=require('fs'),c=require('crypto');const u='https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json';fetch(u).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.arrayBuffer()}).then(b=>{const B=Buffer.from(b);const h=c.createHash('sha256').update(B).digest('hex');if(h!=='6f23ed91fce2c25d57c01d83225342ba40258e9571c486c3999bd827c80d193b')throw new Error('us-states hash mismatch: '+h);fs.writeFileSync('public/us-states.json',B)})"; fi \
 && test -s public/app.js && test -s public/us-states.json
ENV PORT=3000
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server.js"]
