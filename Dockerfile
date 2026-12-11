# One-command local run: `docker compose up` (or `docker build -t xrpeco . && docker run -p 5173:5173 xrpeco`), then
# open http://localhost:5173. Testnet only, and no account or key is needed. Pass `-e RELIEF_DEMO_SEED=…` to let
# /relief send real transactions; without it the page reads the ledger only. The local D1 is seeded at build time
# (db/demo/seed.ts).
# Bun installs the dependencies and writes each container's .env (tools/env-init.ts). Node runs the build-time setup
# (ECO_RUNTIME=node, tools/run.sh) and `vp dev` (miniflare fails on Bun), so only the node binary is copied in.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS node

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643
COPY --from=node /usr/local/bin/node /usr/local/bin/node

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .

# dev:setup writes a .env of random secrets for codegen and the seed. Removing it in the same layer keeps every
# secret out of the image; CMD writes a fresh one per container. On Node, not Bun: under amd64 emulation on an Apple
# silicon Mac, Bun's WebAssembly has no SIMD and `void prepare` fails.
RUN ECO_RUNTIME=node node_modules/.bin/vp run dev:setup \
  && rm .env

ENV XRPL_NETWORK=xrpl:testnet
EXPOSE 5173

# Healthy once the first page renders, so `docker compose up --wait` returns when there is something to open and
# `docker ps` tells a slow start from a stuck one. /join reads no ledger on the server, so asking again costs nothing.
# The first request compiles the app: on a busy or emulated machine that took over 4 minutes, so failures in the first
# 10 minutes do not count. A fast machine is still healthy at its first answer.
HEALTHCHECK --interval=10s --timeout=5s --start-period=10m --retries=12 \
  CMD node -e "fetch('http://localhost:5173/join').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# env:init gives each container its own secrets and its own testnet faucet account. A key it leaves empty
# (RELIEF_DEMO_SEED) is read from the environment, so `-e` sets it.
CMD ["sh", "-c", "tools/run.sh tools/env-init.ts && exec node_modules/.bin/vp dev --host 0.0.0.0 --port 5173 --strictPort"]
