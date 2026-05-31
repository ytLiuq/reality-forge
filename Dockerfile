FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY prompts ./prompts
COPY schemas ./schemas
COPY skills ./skills
COPY public ./public
COPY docs ./docs
COPY workspaces ./workspaces
RUN mkdir -p reports
ENV HOST=0.0.0.0
ENV PORT=8787
EXPOSE 8787
CMD ["node", "src/server/start.mjs"]
