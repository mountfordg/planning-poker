FROM node:20-alpine
WORKDIR /app
COPY package.json server.js index.html app.js styles.css ./
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
EXPOSE 3000
USER node
CMD ["node", "server.js"]
