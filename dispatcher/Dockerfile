# Dispatcher image: runs on the machine that can reach the verification engine.
FROM node:22-alpine
WORKDIR /app
RUN npm init -y >/dev/null && npm install --no-audit --no-fund pg@8 dotenv@17 tsx@4
COPY dispatcher/index.ts dispatcher/sheets.ts ./dispatcher/
# Google Sheets write-back shares these with the website.
COPY src/lib/google-api.ts src/lib/secret-box.ts src/lib/sheet-sync.ts src/lib/results.ts src/lib/precheck.ts ./src/lib/
USER node
CMD ["node_modules/.bin/tsx", "dispatcher/index.ts"]
