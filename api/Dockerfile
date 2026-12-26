# Stage 1: compile TypeScript to JavaScript.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Stage 2: the image that runs. It has only the compiled code and runtime libraries.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# The 3D models of the seeded parts.
COPY assets ./assets
# The folder for uploaded files must exist and belong to the app user before
# the volume is mounted on it.
RUN mkdir -p /data/files && chown node:node /data/files
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
