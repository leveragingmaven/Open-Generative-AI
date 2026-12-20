FROM node:20-alpine AS base
WORKDIR /app

# Install dependencies
FROM base AS deps
COPY package*.json ./
COPY packages/Vibe-Workflow/packages/workflow-builder/package*.json ./packages/Vibe-Workflow/packages/workflow-builder/
COPY packages/Open-Poe-AI/packages/agents/package*.json ./packages/Open-Poe-AI/packages/agents/
COPY packages/Open-AI-Design-Agent/packages/design-agent/package*.json ./packages/Open-AI-Design-Agent/packages/design-agent/
COPY packages/studio/package*.json ./packages/studio/
RUN npm install

# Build sub-packages
FROM deps AS builder
COPY . .
RUN npm run build:packages
# Use the licensed Inter assets from the verified release for offline Next.js font resolution.
RUN NEXT_FONT_GOOGLE_MOCKED_RESPONSES=/app/release-assets/inter/inter.json npm run build

# Production runner
FROM base AS runner
ENV NODE_ENV=production

# ffmpeg handles video files, and Sharp needs an installed font family to
# rasterize campaign copy. The Alpine community repository supplies ffmpeg.
RUN grep -q '/community' /etc/apk/repositories \
 || echo "https://dl-cdn.alpinelinux.org/alpine/v$(cut -d. -f1,2 /etc/alpine-release)/community" >> /etc/apk/repositories
RUN apk add --no-cache ffmpeg font-dejavu
RUN ffmpeg -version > /dev/null && fc-match -f '%{family}\n' serif | grep -q 'DejaVu Serif'
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/release-assets/inter/OFL.txt ./public/inter-OFL.txt
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/migrations ./migrations

EXPOSE 3000
CMD ["npm", "start"]
