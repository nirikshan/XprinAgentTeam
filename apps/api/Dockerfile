FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY apps/api/package.json apps/api/
RUN npm install --omit=dev --workspace apps/api
COPY apps/api apps/api
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "apps/api/src/index.js"]
