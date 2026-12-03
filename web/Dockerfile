# Stage 1: Build
FROM node:25-alpine AS builder
WORKDIR /app
COPY package*.json ./
COPY web/package*.json ./web/
RUN npm ci --workspace=web --include-workspace-root --ignore-scripts
COPY web/ ./web/
ARG VITE_DEMO_MODE=false
ENV VITE_DEMO_MODE=$VITE_DEMO_MODE
ARG VITE_DEMO_PREVIEW=false
ENV VITE_DEMO_PREVIEW=$VITE_DEMO_PREVIEW
RUN npm run build --workspace=web

# Stage 2: Static serving and API proxy need no image-processing modules.
FROM nginxinc/nginx-unprivileged:stable-alpine-slim
# Refresh security fixes when the upstream image has not yet been rebuilt.
USER root
# The base image pins nginx to an exact version in apk world.
# Replace that constraint using the same signed repository as the base image.
RUN apk upgrade --no-cache \
  && apk add --no-cache --upgrade \
    --repository "@nginxorg https://nginx.org/packages/alpine/v$(cut -d. -f1,2 /etc/alpine-release)/main" \
    'nginx@nginxorg>=1.30.7-r0'
USER 101
COPY --from=builder /app/web/dist /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 3000
CMD ["nginx", "-g", "daemon off;"]
