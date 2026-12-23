# ==========================================
# Stage 1: Build Frontend Assets
# ==========================================
FROM node:20-alpine AS builder

WORKDIR /app

# Optional build-time API URL (runtime RUNTIME_API_URL overrides without rebuilding image)
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ==========================================
# Stage 2: Non-Root Production Nginx Server
# ==========================================
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runner

USER root
RUN rm -rf /etc/nginx/conf.d/default.conf /usr/share/nginx/html/*
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

# Inject runtime environment variables into /runtime-config.js at container start
RUN printf '#!/bin/sh\nset -e\ncat <<EOF > /usr/share/nginx/html/runtime-config.js\nwindow.__HEAL6_CONFIG__ = {\n  apiUrl: "${RUNTIME_API_URL:-}",\n  sentryDsn: "${RUNTIME_SENTRY_DSN:-}",\n  environment: "${RUNTIME_ENVIRONMENT:-production}"\n};\nEOF\n' > /docker-entrypoint.d/40-runtime-config.sh && \
    chmod +x /docker-entrypoint.d/40-runtime-config.sh && \
    touch /usr/share/nginx/html/runtime-config.js && \
    chown -R 101:0 /usr/share/nginx/html /etc/nginx/conf.d

USER 101

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/nginx-health || exit 1

CMD ["nginx", "-g", "daemon off;"]
