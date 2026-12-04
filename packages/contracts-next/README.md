# Corbel contracts

| Area | Contracts |
|---|---|
| Wallet | SellKey, BuyAct, Revoker, Receipts, Shield, Verdicts, AgentListing |
| Uniswap v4 | DynamicFeeHook, RangeHook |
| Identity | IdentityRegistry, ValidationRegistry, CorbelValidator |
| Corbel One | CorbelOne |

Not deployed yet.

```
forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v4.9.3
forge test
```
Fork tests need a read-only RPC on 127.0.0.1 (8550 Robinhood Chain, 8548 Elysium).
