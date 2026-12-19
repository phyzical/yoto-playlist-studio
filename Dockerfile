FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 docker-entrypoint.d/40-runtime-client-id.sh /docker-entrypoint.d/40-runtime-client-id.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
