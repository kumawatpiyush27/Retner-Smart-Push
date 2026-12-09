FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
ARG DB_BACKEND=postgres
ENV DB_BACKEND=$DB_BACKEND
COPY . .
RUN npm ci && npm run build && npm prune --omit=dev && node scripts/prisma-generate.mjs

FROM node:22-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app ./
EXPOSE 3000
CMD ["npm", "run", "start"]