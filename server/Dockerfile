# Optional: only needed if you build an image yourself (docker build -t orbit-api server).
# Without Docker, run the plain node image with server.js as a config file (see chat notes).
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js ./
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server.js"]
