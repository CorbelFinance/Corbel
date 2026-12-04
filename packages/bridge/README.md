# CORBEL bridge: Robinhood Chain and Elysium

CORBEL is locked on Robinhood Chain and the same amount is minted on Elysium. Sending it back burns it on Elysium and
unlocks it at home. No new coins: the supply stays the same.

- `CorbelLockbox` (Robinhood Chain) holds CORBEL. `CorbelRemote` (Elysium) mints only against it.
- `CorbelGuard`: pause, a sliding 24h inbound limit and a minimum transfer.
- Every message needs two signatures: the network's validators and ours (2 of 2). The check cannot be emptied.
- The owner is a 48h timelock run by a 2-of-3 Safe. The Safe can pause or lower the limit at once; anything else
  waits 48 hours. Nobody can take the locked CORBEL or mint outside the bridge.
- No proxies, no upgrades. Hyperlane core 12.4.0.

Not deployed yet.

```
npm install
forge test
```
Fork tests need a read-only RPC for each chain on 127.0.0.1 (8550 Robinhood Chain, 8548 Elysium).
