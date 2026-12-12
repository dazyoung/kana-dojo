# Kana Dojo on Cloud Run, keeping accounts and progress in Firestore.
# .github/workflows/deploy.yml builds this from each commit on main and deploys it.
FROM node:22-slim
ENV NODE_ENV=production KANA_STORE=firestore TRUST_PROXY=1
WORKDIR /app
COPY package.json index.html icon.png manifest.webmanifest sw.js ./
COPY icons icons
COPY css css
COPY js js
COPY data data
COPY server server
USER node
# Cloud Run sets PORT.
CMD ["node", "server/server.js"]
