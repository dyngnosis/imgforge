FROM node:20-slim

# Install ImageMagick and dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    imagemagick \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Create data and upload directories
RUN mkdir -p /data/uploads

EXPOSE 3001

ENV PORT=3001 \
    DATA_DIR=/data \
    NODE_ENV=production

CMD ["node", "app.js"]
