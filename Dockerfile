# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:22-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

# Vite inlines VITE_* env vars at build time
ARG VITE_MAPBOX_TOKEN
ARG VITE_MAPBOX_STYLE
ARG VITE_AI_FILTERS_MODE
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_STORAGE_BUCKET
ARG VITE_FIREBASE_MESSAGING_SENDER_ID
ARG VITE_FIREBASE_APP_ID

COPY tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.ts index.html ./
COPY shared/ shared/
COPY src/ src/
COPY public/ public/
RUN npx vite build

# ── Stage 2: Runtime ──────────────────────────────────────────────────────────
FROM node:22-slim
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY server/ server/
COPY shared/ shared/
# Cloud Run Job entrypoints (city-orchestrator, city-extractor) live in jobs/.
# city-extractor imports extractOne from functions/gcp-inline-index.js so we
# pull that single file in too. The rest of functions/ is excluded via
# .dockerignore — that subpackage deploys separately as a Cloud Function.
COPY jobs/ jobs/
COPY functions/gcp-inline-index.js functions/gcp-inline-index.js
COPY --from=build /app/dist dist/

EXPOSE 8080
ENV PORT=8080
CMD ["node", "--max-old-space-size=768", "server/server.js"]
