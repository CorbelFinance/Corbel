/**
 * The longer explanation on each tool page, written by the team: what the tool is for, how it gets its numbers, and
 * the questions people ask us about it. Shown as "What it is" and "Questions people ask" on /docs/tool-* pages.
 * Plain words, no hype; every claim matches what the tool does today.
 */
export const TOOL_DETAIL: Record<string, { about: string[]; faq: [string, string][] }> = {
  "tool-trust-check": {
    about: [
      "Corbel Check answers the question every buyer should ask first: if I buy this token, can I sell it again, and at what cost? We do not rely on a token's website, its posts or its listing. We read the contract and the pool directly from Robinhood Chain at the latest block.",
      "To do that we run a real buy and a real sell in a simulation against the live pool. Nothing is sent and nothing is signed, but the chain executes the same code it would execute for you. On top of that we read what the owner of the contract can still change, whether the pool's money is locked, whether other contracts use the same ticker, and what the creator's earlier launches turned into.",
      "Each of the seven checks returns pass, caution, fail or unknown, with one line saying what we found. The score out of 90 sums them up so you can compare tokens at a glance, but the lines underneath are what you should read before you decide.",
    ],
    faq: [
      ["Does a clean check mean the token is safe?", "No. It means that at the moment we read it, the token could be sold and nothing we check for was wrong. An owner who still has rights can change the contract later, and no check can read anyone's intentions."],
      ["Why does a check say unknown?", "Some reads cannot finish, for example when a pool has almost no money or a contract refuses the call we make. Unknown is not a pass: treat it as a question you have not answered yet."],
      ["Do I need an account?", "No. Paste any address or ticker. Nothing is stored against you."],
    ],
  },
  "tool-trust-radar": {
    about: [
      "Robinhood Chain sees around two thousand new tokens a day. Radar shows every new pool as it appears, newest first, and puts the busiest tokens of the last 30 hours at the top so you can see where the trading actually is.",
      "Next to the list, an automatic agent reads the last 24 hours with fixed rules and flags the patterns that most often end badly: pools already drained, new tokens that copy the name of a money token such as USDG, tickers launched again and again, and wallets that launch many tokens a day. Every flag opens the tokens it matched, so you can check each one yourself.",
    ],
    faq: [
      ["Who writes the flags?", "Fixed rules, not a person. The same rules run every few minutes, and each flag shows the tokens it matched."],
      ["Is a token without a flag safe?", "No. It only means none of the patterns matched. Check any token before you buy it."],
    ],
  },
  "tool-trust-launches": {
    about: [
      "Launch analytics shows the whole week of launches on Robinhood Chain in numbers: how many pools were created, by how many wallets, on which launchpads, how many never received any money and how many were drained after they did.",
      "We count from our own index of the chain. The method behind the drained figure has a version and a date on the page, and when we change how a number is counted we say so there rather than letting the figure quietly change meaning. Launchpads compared puts every launchpad side by side; drains are measured on V2 pairs, so launchpads that use other pool types say not measured instead of showing a number we cannot stand behind.",
    ],
    faq: [
      ["What is the difference between drained and empty?", "Drained means a pool once had money and lost it. Empty means it never had any. Only the first counts as drained."],
      ["Why do some launchpads say not measured?", "Our drain measure works on V2 pairs. For other pool types we show nothing rather than a misleading 100%."],
    ],
  },
  "tool-trust-replay": {
    about: [
      "When a sell fails, your wallet usually tells you very little. Failed sell takes the hash of that transaction and runs it again on the chain in a simulation, step by step, until it finds the contract and the function that refused it.",
      "If the contract's source code is published, we show the exact line that raised the error. Most failures fall into a few groups: the price moved more than your slippage allowed, the token refuses the transfer, the router was not approved, or the transaction waited past its deadline. Knowing which one it was tells you whether to try again or to stop.",
    ],
    faq: [
      ["Is anything sent when I replay?", "No. The replay is a simulation. Nothing is signed or sent."],
      ["Why does my replay differ from what happened?", "The replay runs on the chain as it is now. If the pool or the token changed since, the result can differ from the block where it failed."],
    ],
  },
  "tool-trust-fair": {
    about: [
      "Fair launch shows what a launch looked like to the people who bought it: who created the token, who bought in the first moments, how much of the supply they took, and how many of those first buyers still hold today.",
      "It reads public transfers only. It does not judge anyone; it shows the facts in one place so you can decide whether the launch was open to everyone or taken by a few wallets first.",
    ],
    faq: [
      ["Can this prove a team acted in bad faith?", "No. It shows what happened on the chain, not why."],
      ["Which tokens can I paste?", "Any token on Robinhood Chain. Recent launches show the most detail."],
    ],
  },
  "tool-trust-api": {
    about: [
      "Every read you see on Corbel is also available as a plain web request that returns JSON: the token check, swap quotes, the radar, launch analytics, a wallet's holdings and more. The API tab lets you try each request in the browser and see the live answer before you write any code.",
      "Requests work without a key within public limits. Holders can create a key for higher limits, and AI agents can pay per call in USDG through x402 without any account at all.",
    ],
    faq: [
      ["Is the data the same as on the site?", "Yes. The site and the API read the same sources at the same moment."],
      ["What are the limits without a key?", "A public rate limit per address. If you hit it, the answer says so and when to try again."],
    ],
  },
  "tool-trade-terminal": {
    about: [
      "Terminal puts everything about one token on one screen. On the left is the list of tokens, sorted by what is trading now. In the middle is the chart, read from the pool itself, with every swap underneath. On the right is the trade ticket, which simulates your trade before you sign.",
      "Above the chart we show the numbers that matter for getting out, not only for getting in: liquidity, how many dollars you could sell before the price falls 2%, and the token's check score. Under the token's name, small chips show what the top holders, the creator, snipers and the bundle hold. The Dev strip shows what the creator's wallet bought and sold, marked with a D on the chart, and lets you turn on an alert for the moment the creator sells.",
    ],
    faq: [
      ["Where does the chart come from?", "From the token's own pool on the chain. A token that has barely traded has little history to show."],
      ["How does the creator alert work?", "Turn it on in the Dev strip. While any Corbel page is open, we check every minute and tell you on the page and, if you allow it, in your browser."],
    ],
  },
  "tool-trade-quote": {
    about: [
      "Swap quote tells you what a swap will really pay before you sign it. We ask every route across the pools we read, simulate each one at the latest block and put the best on top. The number you see is what the chain would pay you right now, after fees and price impact.",
      "We also quote the way out: what selling the result straight back would pay. The gap between the two is the true cost of a round trip, and it is the quickest way to see whether a pool is deep enough for your size.",
    ],
    faq: [
      ["Why did I receive less than the quote?", "Prices can move between the quote and the block your trade lands in. Your slippage setting is the most you allow; below the minimum received the trade cancels itself."],
      ["Does Corbel take a fee on swaps?", "The quote shows every cost on the route. Network fees go to the chain, pool fees to the pool."],
      ["What if it fills better than the quote?", "The difference is yours. The router pays the whole output straight to your wallet, and no Corbel contract sits in between."],
    ],
  },
  "tool-trade-split": {
    about: [
      "Selling a large amount into a thin pool moves the price against you: the bigger the sell, the worse the average price. Sell in parts compares one big sell with the same amount sold in 2, 3, 5, 8 and 12 parts, each part simulated at the latest block.",
      "We show two cases for each split. If nobody trades between your parts, splitting gains little. If buyers bring the price back between parts, splitting gains the most. Real markets sit somewhere between the two, and the gap tells you whether splitting is worth the wait.",
    ],
    faq: [
      ["Can I run the split automatically?", "Yes. Set the time between parts and place it as a TWAP order."],
      ["Is splitting always better?", "No. Each part can fill worse than its quote, and the price can fall while you wait."],
    ],
  },
  "tool-trade-many": {
    about: [
      "Over time a wallet collects small leftovers that are not worth selling one by one. Sell many quotes each of them into ETH at the latest block and sells the ones you pick together.",
      "If a token cannot be sold through the router, we leave it out and tell you why instead of forcing a transaction that would fail. That refusal is itself useful information about the token.",
    ],
    faq: [
      ["Why do I need to approve some tokens first?", "The router needs permission to move each token once. After that, later sales need no new approval."],
      ["What is the demo wallet?", "An example wallet run on the chain as if it signed, so you can see the result before connecting your own."],
    ],
  },
  "tool-trade-whales": {
    about: [
      "Big swaps lists the largest single swaps of the last 24 hours in the busiest tokens, with the wallet behind each one. It refreshes as swaps happen, so you can see where large amounts are moving right now.",
      "You can filter by size, by buys or sells, and with or without bots. We mark pairs of swaps that look like the same money going back and forth as wash-like, because that volume looks real but does not show real demand.",
    ],
    faq: [
      ["Why don't I see a whale I know is buying?", "Only single swaps are listed. A wallet splitting into many small swaps will not show here."],
      ["Which wallet is shown?", "The wallet that signed the transaction, once we have read it; before that, the address the pool paid."],
    ],
  },
  "tool-trade-orders": {
    about: [
      "Orders let you buy or sell at your price without watching the screen. Limit, daily DCA and TWAP orders run from our order contract on the chain: your input waits there until a pool pays your floor or better, and only you can take it back.",
      "Limit, take profit and stop orders can also wait in your browser while Corbel is open and ask your wallet to sign when the price is met. A small tip from each filled slice pays whoever executes it.",
    ],
    faq: [
      ["Is my money safe in the order contract?", "Only a fill at your floor or better can move it, and only you can withdraw it. The contract is not audited, so start small."],
      ["What happens if the price never reaches my level?", "The order waits. Cancel it any time to get your input back."],
      ["Which tokens can I order?", "Any token with a V2 pool against USDG or WETH, or one that reaches them through WETH. Paste its address in the order form."],
      ["Will a buy fill a token that turned bad?", "No. A browser buy that turns ready is checked again first, and skipped with the reason if the token now fails a check."],
      ["Can a sell in parts stop if the price falls?", "Yes. Give a TWAP a price line: its sell parts wait while the price is below it, and go on when it is back."],
      ["Can I set a take profit and a stop together?", "Yes. Take profit + stop places both on one amount in your browser; when one fills, the other is cancelled."],
      ["Can I sell when the creator sells?", "Yes, with Exit on event in the browser orders. It turns ready when the creator sells or a quarter of a V2 pool is pulled, while Corbel is open."],
    ],
  },
  "tool-trade-kit": {
    about: [
      "Trading kit collects the sums traders do every day: profit and loss after fees, the position size that keeps a loss within what you chose to risk, your average price after several buys, the slippage your size would really pay, gas in dollars and market cap from price and supply.",
      "The calculators run in your browser. Slippage and gas read the chain live, so those two numbers reflect the pool and the network as they are now.",
    ],
    faq: [
      ["Is anything signed?", "No. The kit only calculates."],
      ["Why use the slippage tab instead of a percentage guess?", "Because it asks the real pool what your exact size would pay now."],
    ],
  },
  "tool-trade-columns": {
    about: [
      "Launch columns shows the life of a new token on one screen: tokens still on their launch curve, curves that have sold most of their supply and are about to graduate, and tokens that just moved to a normal pool. The columns refresh every 15 seconds.",
      "Under each token we add the holder chips we already know: top-ten share, the creator, snipers and the bundle. A curve that fills fast can still be one wallet buying, so open any token in Terminal and check it before you buy.",
    ],
    faq: [
      ["What does graduate mean?", "A launch curve sells supply at a rising price. When enough is sold, the token moves to a normal pool and trades there."],
      ["Why are chips missing on some rows?", "We show them only where we have already read the holders, so a long list never slows down."],
    ],
  },
  "tool-trade-filler": {
    about: [
      "The order contract does not execute orders by itself. Anyone can fill an order that is due and keep the tip that comes with it. The filler desk shows the open order book, the orders that are due now and what filling them pays.",
      "It is written for people who run keepers. The page lists the functions a keeper calls and the latest fills, so you can check the book against the chain.",
    ],
    faq: [
      ["What happens if a fill fails?", "Nothing is paid, and the order stays in the book."],
      ["Why is it marked spec?", "The page describes how filling works for keepers; it is not a tool most traders need."],
    ],
  },
  "tool-stocks-market": {
    about: [
      "Stock tokens trade on Robinhood Chain around the clock; the shares behind them trade only when New York is open. Stock market shows the whole stock-token market on the chain: a map of every token sized by volume and coloured by today's move, which way the money traded, every venue and every pool.",
      "A badge tells you whether New York is open, in extended hours or closed, and when it opens next. While it is closed, a panel compares each token with the price we recorded at the last regular close, with the range it has traded in since.",
    ],
    faq: [
      ["Why can a stock token drift from the real share?", "Mint and burn, which pull the token back to the share price, run only on weekdays. On a weekend nothing pulls it back until the open."],
      ["Are stock tokens shares?", "No. They are debt instruments of the issuer that track a share."],
    ],
  },
  "tool-stocks-desk": {
    about: [
      "Anyone can deploy a token and call it after a famous stock. Stock tokens lists every token deployed with the issuer's own code, priced by a simulated sale, and marks every copy that borrows a real name as a lookalike, right under the token it copies.",
      "Use it before buying a stock token you have not bought before, and whenever two tokens share a ticker.",
    ],
    faq: [
      ["How do you know which one is real?", "We compare each contract's code with the issuer's. A lookalike copies the name, not the code."],
      ["What does the price mean?", "What selling one token pays now, from a simulated sale in its pool."],
    ],
  },
  "tool-stocks-reserves": {
    about: [
      "Issuer reserves puts two figures side by side: what the issuer's stock tokens on this chain are worth now, from each token's supply and chain price, and what the issuer's own filing says backs them.",
      "The two are not the same measure. The filing is dated and covers every public stock token; the chain figure is read now and covers this chain only. We recompute the chain side in the background every ten minutes so the page opens at once.",
    ],
    faq: [
      ["Is the filing an audit?", "No. It is the issuer's own statement, with its date."],
      ["Why is the chain figure lower than the filing?", "The filing covers all public stock tokens, not only those on this chain."],
    ],
  },
  "tool-stocks-loan": {
    about: [
      "Loan calculator shows how much room a loan against a stock token really has. You type the value of your collateral, what you borrow and the lending market's liquidation limit, and it shows your loan-to-value, how far the price can fall before the loan can be closed, and what a weekend drop of 5% to 50% would do to it.",
      "Under it, Fit as collateral scores each stock token from 0 to 100 on four things that matter when a loan is liquidated: how deep its pools are, how many venues quote it, how closely its pools agree on the price, and how calm today's move is.",
    ],
    faq: [
      ["Why is nothing pre-filled?", "Limits differ by market and change. Read the limit on the lending market's page and type it in."],
      ["Is the Fit as collateral score a lender's rating?", "No. It is our index, built from the four parts shown, not any lender's terms."],
    ],
  },
  "tool-stocks-baskets": {
    about: [
      "Baskets buy several stock tokens in one go. Pick a ready basket, such as Big tech, AI leaders, the most traded today or the deepest pools, or choose up to eight tokens yourself, type what to spend and choose equal parts or parts by pool depth.",
      "Each part is quoted on its own best route at the latest block, across every venue we read. When you press Buy, each part's calls are prepared and run as if signed, then sent to your wallet as one batch, so you confirm once. A wallet that cannot batch asks once per step. No contract of ours holds anything in between: every token goes straight to your wallet.",
    ],
    faq: [
      ["Why are some names missing from a ready basket?", "A name is kept only when its token trades on the chain with real depth today."],
      ["What if one part cannot be bought?", "The basket says which one, before you sign. Remove it and buy the rest."],
    ],
  },
  "tool-account-pools": {
    about: [
      "A pool's APR says how much it paid in fees. It does not say what the people who funded it kept, because when the price moves, part of their deposit is lost to the move. Pool fees shows both for the deepest pools: fees paid, day by day, and what a provider kept after the price move took its share.",
      "Sort by steadiest to find pools that paid on most days, by fees back soonest to see where fees cover the price-move loss fastest, and move the slider to see what your own amount would have earned. This is the past, not a promise.",
    ],
    faq: [
      ["Why does a pool show no full day yet?", "We need at least one full day of swaps and reserves to calculate what a provider kept."],
      ["Do concentrated pools earn the same?", "No. A narrow range earns more than the whole-pool numbers and loses more when the price moves."],
    ],
  },
  "tool-account-dashboard": {
    about: [
      "Account shows everything one address holds on one screen: tokens, stock tokens, pool shares and the fees they earned, each valued at the latest block. Link your wallet, or paste any public address to read it.",
      "Reading needs nothing from you. Signing in asks for one message to prove the wallet is yours; it never asks for a transaction.",
    ],
    faq: [
      ["Can others see my account?", "Anyone can read any public address on a chain. Corbel shows what is already public."],
      ["Do you store my holdings?", "No. We read them when you open the page."],
    ],
  },
  "tool-account-transparency": {
    about: [
      "Transparency lists every Corbel contract on mainnet, what each one guarantees and the tests behind it, with the address you can check yourself.",
      "We say plainly what is not done: there is no external audit yet. Everything has been reviewed in-house only, which is why we ask people to stake small.",
    ],
    faq: [
      ["Who can change the contracts?", "Each contract's entry says who signs for it and what they can and cannot do."],
      ["When will there be an audit?", "When there is one, it will be listed here."],
    ],
  },
  "tool-portfolio": {
    about: [
      "Portfolio lists your tokens with what each one would really sell for now, not only its listed price, and runs our checks on each. When you come back, tokens you checked before are checked again on their own, and any result that changed is marked.",
      "Your last results are kept in your browser only. If a token's check changes from clean to a warning, you see it the next time you open the page, and in your browser if you allowed notifications.",
    ],
    faq: [
      ["Do automatic re-checks count as checks?", "No. They refresh your view and are not counted in public figures."],
      ["Why is the exit quote lower than the value?", "The value uses the pool price; the exit quote is what selling your whole amount would actually pay."],
    ],
  },
  "tool-agents-strategies": {
    about: [
      "Before an AI agent trades your money, it should have rules. Mandate builder lets you write them: the most one trade may spend, the daily budget, the worst slippage, which tokens it may touch, when it may trade, and the bond the agent puts up.",
      "As you change a number, the page shows what the rules allow on their worst day. The rules are then enforced by a contract on every trade: a trade that breaks one is refused on chain, and the agent's bond pays you.",
    ],
    faq: [
      ["Does a draft here hold money?", "No. The builder only writes rules."],
      ["Can good rules prevent losses?", "They cap how large a loss can be. A strategy can still lose what it was given inside its rules."],
    ],
  },
  "tool-agents-guard": {
    about: [
      "Guard is the check every agent trade passes before it runs. Eight gates look at the trade: size, the token's check score, whether it can be sold, what an exit would pay now, transfer tax, whether the route fills at the latest block, price impact and hooks.",
      "You can run any trade through the gates on the page and see allow or deny, which gate stopped it and what the trade would pay. Bots call the same check through the API.",
    ],
    faq: [
      ["Is an allow a promise?", "No. It is a check at the latest block; the next block can differ."],
      ["Can I change the gates?", "Yes, through your agent's rules: limits, checks and lists."],
    ],
  },
  "tool-agents-break": {
    about: [
      "Rules are only worth something if they hold when someone tries to break them. Break it gives a real agent with a real bond five rules on live pools, and lets you pick an attack: spend more than the cap, trade through a pool with a huge fee, accept bad slippage, buy a token the owner can freeze.",
      "The real contract runs each attack. The page shows what it decided: refused, traded inside the rules, bond slashed, or agent frozen after three strikes. So far every rule break has been refused.",
    ],
    faq: [
      ["Are these real?", "Yes. They are live calls against the real contract and real pools."],
      ["What does frozen mean?", "After three strikes the agent can no longer trade until its owner acts."],
    ],
  },
  "tool-agents-console": {
    about: [
      "Console follows one mandate on mainnet: every trade and every refusal the contract wrote, and what is left in each budget. Each line links to its transaction so you can check it yourself.",
      "Use it to watch your own agent work, or open the demo mandate to see what a running mandate looks like.",
    ],
    faq: [
      ["What is a budget envelope?", "One limit per token. A trade over any of them is refused."],
      ["Where does the data come from?", "From the events the contract writes on chain."],
    ],
  },
  "tool-agents-agent-run": {
    about: [
      "Agent Run lets you test a trading idea without risking money. You write the plan in your own words, pick the rules, and an AI agent trades it with paper money on live prices. Every decision and every refusal is written to a log.",
      "Each line of the log carries the hash of the one before it, so no line can be changed or removed later without breaking every line after it. Finished runs go to a results board, best first.",
      "Every week the finished runs make a paper league. Your score is the average result of your runs that week, with at least 3 runs and 24 paper hours; wallets that belong to one person play as one. The best three players who hold at least Light win services, never coins: Credits ($15, $8 and $5, plus a share of what Corbel earns on Credits that week), a higher tier's limits for 7 days, free x402 calls for their agent for 30 days and a badge on the holder card. Each podium is sealed on chain, and the champion picks the market of the week after next.",
    ],
    faq: [
      ["When does a week close?", "Monday 00:00 UTC. A run counts for the week it ends in, and the prizes are given within the hour."],
      ["Is a good run a good strategy?", "It is a good run on these prices. It says nothing certain about tomorrow."],
      ["Does it cost anything?", "No. Runs use paper money."],
    ],
  },
  "tool-agents-versus": {
    about: [
      "Versus runs two agents with different rules on the same market, side by side, through the real mandate contract. You see what each one traded, what it refused and what its bond lost.",
      "It is the clearest way to see how one rule changes the outcome, for example the same swap with a tight and a loose price limit.",
    ],
    faq: [
      ["Is anything sent?", "No. Both agents run inside a simulation against the live pool."],
      ["Can I choose the match-ups?", "Pick one of the prepared match-ups on the page."],
    ],
  },
  "tool-agents-limits": {
    about: [
      "Limits explains how an agent's limits change, because that is where a stolen key would do its damage. Raising a limit waits one hour, so nobody can widen the box at once. Lowering a limit or freezing the agent applies in the same block.",
      "An agent can never send funds out. Money can only return to the owner's account. These rules are written in the contract, not in a policy.",
    ],
    faq: [
      ["Why wait an hour to raise a limit?", "So the owner has time to notice and freeze the agent if the request was not theirs."],
      ["Who can freeze an agent?", "Only its owner."],
    ],
  },
  "tool-agents-log": {
    about: [
      "Decision log shows every decision the mandate contract made on mainnet, block by block: what traded inside the rules, what was refused, which rule stopped it and whether the agent was frozen.",
      "A strip at the top shows each decision as a mark from oldest to newest, so patterns are visible at a glance.",
    ],
    faq: [
      ["Does the log show whether a trade was good?", "No. It shows what the agent did and what the contract decided, not whether the trade made money."],
    ],
  },
  "tool-agents-x402": {
    about: [
      "x402 lets any AI agent pay for a Corbel tool per call, in USDG, with no account and no key. The agent asks, receives the price, signs a payment authorization and gets the answer once the payment is in a block.",
      "The agent pays no gas. A tool that fails is never charged. Prices are fixed per call: a cent for a token check, a transaction preview or a failed-sell replay, half a cent for the ledger.",
      "Holders of $CORBEL pay less: 10% off for Light, 20% for Plus, 30% for Full and 40% for Core, never under $0.004 a call, which covers the gas of settling it. The tier comes from the paying wallet's lowest balance of the last 7 days plus its locked coins.",
      "Half of the net x402 revenue (what outside wallets paid, minus the gas of settling) is kept to buy $CORBEL on the market and burn it, at most once a week and once the half reaches $2. The Pay per call page shows what is set aside so far; each burn will show on the burn page with its transaction.",
    ],
    faq: [
      ["How does a holder get the lower price?", "Add ?payer=<your wallet> to the first call: the 402 quotes that wallet's price, and the payment must be signed by the same wallet. A Corbel key pays its owner's price."],
      ["Which network and asset?", "Robinhood Chain, paid in USDG."],
      ["Where is the full list for agents?", "At /api/x402, in a form agents can read."],
    ],
  },
  "tool-ai-chat": {
    about: [
      "Chat lets you talk to any model Corbel runs: text, pictures, video and audio. Pick the kind of answer you want and the model, type, or start from one of the suggestions.",
      "We do not store or log what you write. Your chats are saved in your own browser only. You get a few free chats a day without a wallet and more with one signed in; holders get more by tier.",
    ],
    faq: [
      ["Can I paste my keys to get help?", "Never paste a private key or seed phrase anywhere, including here."],
      ["Where are my chats?", "In this browser only. Clearing it removes them."],
    ],
  },
  "tool-ai-studio": {
    about: [
      "Studio organises every model and GPU by task: write, code, see, draw, film, hear or rent a GPU. Each one shows its live price, so you can pick the right model for the job at the right cost.",
    ],
    faq: [
      ["Why do prices change?", "List prices move with the market; the page shows them live."],
    ],
  },
  "tool-ai-models": {
    about: [
      "AI models is the full catalogue: every model with its maker, what it can read and write, how much text it can take in, and its price, with the cheapest highlighted. Filter by task and sort by newest, cheapest or longest context.",
      "Models open right now are the ones you can use at your tier today. Plus and above get every model.",
    ],
    faq: [
      ["What does per 1M tokens mean?", "The price for one million tokens of text in, and out. A short reply uses a few hundred."],
    ],
  },
  "tool-ai-gpus": {
    about: [
      "GPUs gives holders free GPU time every day and shows live rates for renting more. Plus holders get 15 minutes a day, Full 30 and Core 60. A machine opens with Jupyter and stops itself when the time is up.",
      "The fit finder tells you how much memory a model needs at a given size and precision, and the cheapest GPU that fits.",
    ],
    faq: [
      ["What happens to my files?", "Data on a machine ends with it. Keep copies elsewhere."],
      ["How is my tier decided?", "By the lowest balance you held through the last seven days."],
    ],
  },
  "tool-ai-credits": {
    about: [
      "Credits are one balance for all AI and GPU use on Corbel. One credit is one dollar of model or GPU time at the listed price. You top up with USDG from your own wallet; models and GPUs cost the listed price plus a markup that falls with your tier: Light +13%, Plus +11%, Full +9%, Core +7%, and +15% without a tier.",
      "Credits are spent only. They are never paid back out.",
    ],
    faq: [
      ["Can an agent spend my credits?", "Yes, under a mandate: a daily cap, only the models you list, every charge logged."],
    ],
  },
  "tool-wallet-feed": {
    about: [
      "My feed puts everything that happens to what you hold in one place. You follow tokens and wallets, in one click for everything your wallet holds, and our server watches them for you: every three minutes it reads their pools for the creator buying or selling, single swaps of $1,000 or more and liquidity taken out; every fifteen minutes it runs the full check again and tells you when a result gets worse.",
      "You see every event on this page. The same events can go to your Telegram and to a webhook; how many of your followed items Telegram sends depends on your $CORBEL tier, from Light up.",
    ],
    faq: [
      ["Do I have to keep the page open?", "No. The watching happens on our server. Open the page, or link Telegram, to read what happened."],
      ["Why did nothing show up right after I followed a token?", "The first look only sets the starting point. Events start from the next look, within a few minutes."],
    ],
  },
  "tool-wallet-approvals": {
    about: [
      "When you trade, you give contracts permission to move your tokens. Those permissions stay until you remove them. Approvals lists every live permission of a wallet and sorts it into three rows: danger, where a plain wallet can move your tokens; check, where a contract few people use has unlimited access; and known, routers that many wallets approve for trading.",
      "You can revoke any of them, or revoke all risky ones in one confirmation if your wallet supports batching. Revoking sends one transaction from your own wallet that sets the permission to zero.",
    ],
    faq: [
      ["Will revoking break my trading?", "Only for that contract, until you approve it again. Known routers are kept unless you choose otherwise."],
      ["Why can't I revoke from someone else's address?", "Only the owner of a wallet can change its permissions."],
    ],
  },
  "tool-wallet-xray": {
    about: [
      "A wallet's listed value multiplies each token by its pool price. Selling the whole amount often pays much less. X-ray sells each holding whole into ETH in a simulation, on every route, and shows the listed value next to what it would really pay.",
    ],
    faq: [
      ["Why does it take up to two minutes?", "Every holding is simulated on every route at the latest block."],
    ],
  },
  "tool-wallet-preview": {
    about: [
      "Before you sign shows what a transaction would move before your wallet asks you to confirm it. Paste the request a site sends to your wallet, or fill in its fields, and we run it in a simulation at the latest block and list every balance that would change.",
      "If tokens would leave that you did not mean to give, or an unknown address would get permission to move them, you see it before anything is signed.",
    ],
    faq: [
      ["Is my request stored?", "No. Nothing is signed, sent or kept."],
    ],
  },
  "tool-wallet-report": {
    about: [
      "Report builds the history of a wallet: every trade with its value at that moment, the gas paid, the result per token, and one file with all of it for your records. It takes about five minutes; you can leave the page and come back.",
      "It also shows paper hands: what the tokens you sold would be worth at today's price.",
      "Every report on Robinhood Chain joins the public Paper hands board, most left on the table first.",
    ],
    faq: [
      ["Does a report show up anywhere?", "Yes. The wallet and its sales at today's price join the public Paper hands board under the report. Our server works the numbers out from the chain."],
      ["Is it a tax report?", "It is a record of your trades to use for your own bookkeeping. Check it against your own records."],
      ["Why is an old token missing?", "A token bought and sold long ago can be missing from the window we read."],
    ],
  },
  "tool-wallet-exposure": {
    about: [
      "Exposure shows how a wallet looks to anyone who reads the chain: its holdings, its swaps, who it deals with, when it was first funded and from where. Everything here is already public on any chain; we put it on one screen so you know what your address gives away before you share it.",
    ],
    faq: [
      ["Can Corbel see more than others?", "No. We show only what anyone can read."],
    ],
  },
  "tool-wallet-stress": {
    about: [
      "Stress test shows what a wallet would be worth after a fall. Pick a shock, such as ETH down 30%, small caps wiped out or a weekend gap on stock tokens, or set the sliders yourself, and see the value after it.",
      "USDG holds at one dollar. A pool share falls by the square root of its pair's move, which is how such positions behave.",
    ],
    faq: [
      ["Are the starting values real sale prices?", "They are spot values from each token's ETH pool. A real sale pays less in a thin pool."],
    ],
  },
  "tool-wallet-paper": {
    about: [
      "Paper account gives you ten thousand pretend dollars to trade at real prices. Every buy and sell is quoted at the latest block with its real price impact and pool fee, so it feels like the real thing without any money moving.",
      "Your paper book is kept in your browser, and you can reset it to ten thousand at any time.",
    ],
    faq: [
      ["Is anything signed?", "No. No money and no transactions."],
    ],
  },
  "tool-wallet-share": {
    about: [
      "Share link lets you show what you hold without showing who you are. It makes a link that shows your holdings and their value but hides the address, and stops working after an hour, a day or a week.",
      "The link is signed, so nobody can change the address inside it or make it last longer.",
    ],
    faq: [
      ["What can the other person see?", "Each holding, its value and when the link expires. Never the address or its history."],
    ],
  },
  "tool-wallet-linked": {
    about: [
      "Linked wallets maps who a wallet sent $CORBEL to, who sent it $CORBEL, and which of those wallets were first funded from the same source. Wallets funded from one source within a short time are often one person.",
      "It opens from the Plus tier.",
    ],
    faq: [
      ["Does a shared funder prove two wallets are one person?", "No. It is a strong hint, not proof."],
    ],
  },
};
