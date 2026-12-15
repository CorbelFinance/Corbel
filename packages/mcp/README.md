<p align="center"><a href="https://corbel.finance"><img src="https://corbel.finance/brand/mcp-banner.png" alt="Your agent checks before it buys. A token goes through seven checks; a honeypot is denied at the first." width="100%" /></a></p>

# corbel-mcp

**Check it before your agent buys it.**

24 tools that let Claude, Cursor or any MCP client check a token, price a swap, rent a GPU and ask a model about Robinhood
Chain (chain id 4663). Nothing here signs or sends a transaction, holds funds or asks for a private key. No dependencies.

```sh
claude mcp add --transport http corbel https://corbel.finance/api/mcp
```

That is the whole setup for the free tools: no install, no account, no key. Then ask: *"Is 0x… safe to buy?"*

| | Tools | Cost |
| --- | --- | --- |
| Check | `trust_check` `trade_guard` `radar` | free |
| Trade | `quote` `swap_plan` (returned unsigned, your own wallet signs) | free |
| Limits lab | `mandate_scenarios` `mandate_try` | free |
| Ask | `ask_corbel` `corbel_model_run` `corbel_model_status` `corbel_model_stop` | from Credits |
| Models and media | `model_call` `media_models` `media_create` `media_status` | from Credits |
| GPUs | `gpu_status` `gpu_start` `gpu_stop` (a model as a private API, or your own container) | from Credits |
| Evals and traces | `eval_run` `eval_get` `trace_list` `trace_get` `trace_replay` | from Credits |
| Sites | `api_readiness` | free |

The free tools work within per-caller limits. Tools paid from Credits need a Corbel model key and stay within the daily cap
its owner set. Reading the status of a job, a trace or an eval costs nothing.

**New in 0.6:** `gpu_start` runs containers. Pass `app: "container"` with a `template` or a public `image`, and optionally
`ports`, `env`, `sshKey` and `disk`. Containers are for wallets with a $CORBEL tier.

## What the agent gets back

Ask *"May I buy 25 USDG of 0x…?"* and the agent calls `trade_guard`. It answers with a verdict and the rule that
decided it, so the agent knows why and not only no:

```json
{
  "verdict": "deny",
  "failed": ["check:honeypot"],
  "rules": [
    { "id": "check:honeypot", "name": "Honeypot", "ok": false, "detail": "Buy worked, sell reverted." }
  ]
}
```

Example, shortened. A rule that cannot be checked denies. A check can miss something: an allow is not a promise.

## Tools paid from Credits

Make a Corbel model key at https://corbel.finance/app/ai/credits, set its daily cap, and send it with the hosted server:

```sh
claude mcp add --transport http corbel https://corbel.finance/api/mcp --header "Authorization: Bearer $CORBEL_KEY"
```

## Run it locally (stdio)

```json
{
  "mcpServers": {
    "corbel": {
      "command": "npx",
      "args": ["-y", "corbel-mcp@0.6.2"],
      "env": { "CORBEL_KEY": "${CORBEL_KEY}", "CORBEL_BUDGET_USD": "2", "CORBEL_MAX_CALL_USD": "0.5" }
    }
  }
}
```

`CORBEL_KEY` is optional and only sent to the Corbel API. Keep it in your environment, not in the file. Node 20 or newer;
no dependencies.

## Limits you set

The key's daily cap, set on corbel.finance, is the hard limit on the server side. These settings narrow what one agent
session may do on top of it:

| Setting | What it does |
| --- | --- |
| `CORBEL_PROFILE=readonly` | Only tools that change nothing and spend nothing. Paid tools are hidden from the agent. |
| `CORBEL_TOOLS=trust_check,trade_guard` | Only these tools are listed and callable. |
| `CORBEL_DENY_TOOLS=gpu_start,media_create` | These tools are never listed or called. |
| `CORBEL_BUDGET_USD=2` | What this session may spend in all. Before each paid call the server reads what the key has spent today and refuses once the session's share would pass the budget. A Corbel Model run or an eval counts at its full budget from the moment it starts. Paid calls run one at a time. |
| `CORBEL_MAX_CALL_USD=0.5` | The most one call may cost. Checked before the call from the Corbel Model budget, the GPU price for the minutes asked, the media model's top price with its default options, or an eval's cap from a dry run. A paid tool whose cost cannot be known first (`model_call`, `ask_corbel`, `trace_replay`) is refused while this is set. |
| `CORBEL_API` | The API base, default `https://corbel.finance`. |

Stopping a GPU or a Corbel Model run is never held back by a limit: it only ends something and gives back unused time.

```sh
npx -y corbel-mcp@0.6.2 policy          # which tools this setup allows, and its limits (--json for machines)
npx -y corbel-mcp@0.6.2 doctor          # checks Node, the API, the key and the policy; exit 1 when something is wrong
```

`doctor` never prints the key. It shows whether it works, what it spent today and its daily cap.

## Corbel Model from an agent

```text
corbel_model_run    {"task": "Compare the three busiest new tokens today: who launched them, is the volume real, can I sell each one?", "budget": 0.5}
                    -> {"id": "…", "held_usd": 0.5}
corbel_model_status {"id": "…"}   every 10 to 20 seconds, until status is done, failed or stopped
```

The budget ($0.25 to $2) is held while the run goes and only what the conductor and its agents used is charged. When
many runs wait, wallets with a $CORBEL tier start first. Without MCP: `POST /api/v1/model` with the same body, or
`"model": "corbel-model"` in `/api/v1/chat/completions` for one call that waits for the answer.

## Check a project before an agent runs in it

```sh
npx -y corbel-mcp@0.6.2 scan .
```

Reads the MCP configs (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, editor settings) and the files agents read as
instructions (`AGENTS.md`, `CLAUDE.md`, `SKILL.md`, rules files) and reports:

- critical: a wallet private key or seed phrase in a config, an argument or an instruction file;
- high: an API key pasted into a config or a header, a server reached over plain http;
- medium: a server started through `npx`/`uvx` without a pinned version, a server that can pay or trade with no limit set.

It reads files only and sends nothing. `--json` prints the findings as JSON. The exit code is 1 on any critical or high
finding, so it can stop a pull request:

```yaml
# .github/workflows/agent-check.yml
on: pull_request
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npx -y corbel-mcp@0.6.2 scan .
```

[Website](https://corbel.finance) · [Docs](https://corbel.finance/docs/mcp) · [X](https://x.com/corbelfinance) · [Telegram](https://t.me/CorbelChannel)

MIT. Not financial advice.
