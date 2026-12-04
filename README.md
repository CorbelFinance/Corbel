# Corbel

The all-in-one app for Robinhood Chain: check a token before you buy it, swap at the best route, earn from pool
fees, run bonded agents, and use AI models in one chat. Live at [corbel.finance](https://corbel.finance).

## What is in here

- `apps/web`: the site and the app (Next.js 16, React, Tailwind 4).
  - `app/api/*`: the server routes: token checks, quotes, holders, pools, chat, media, sign-in with a wallet.
  - `components/app/*`: the app's tools (token check, terminal, radar, earn, agents, wallet, AI chat).
  - `lib/*`: chain reads, the trust score, the claims check, fair-use limits.
- `packages/config`: brand, chain, flags, facts and every line of copy.
- `packages/data`: schemas, the trust report, holders, portfolio reads.
- `packages/indexer`: a small log indexer for launches and pools.
- `packages/contracts`: the Solidity contracts (Predict, Mandate) with their verification inputs.
- `packages/ui`: design tokens and primitives.
- `docs/`: how the trust engine scores a token, the chain field notes, contract notes, design and copy rules.

## Run it

```
pnpm install
cp .env.example apps/web/.env.local   # chain reads stay off until CHAIN_READS=1
pnpm dev                              # http://localhost:3000
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm --filter @corbel/web exec playwright test
```

Chain reads, the AI chat and media need their own keys in `apps/web/.env.local`; without them those parts stay off
and the rest of the site works.

## How a token is checked

The score reads what was measured, not only pass or fail: the round trip of a buy and a sell, who holds the supply,
owner powers, liquidity across venues and the creator's record. The method, the weights and the caps are in
[docs/TRUST_ENGINE.md](docs/TRUST_ENGINE.md).

## Security

Everything a wallet signs is shown before it is signed; the site never asks for a key or a seed phrase. Report a
problem to contact@corbel.finance.
