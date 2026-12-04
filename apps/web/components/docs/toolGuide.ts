// Generated from the Corbel guide (2026-11-30). One entry per tool: the words of /docs/tool-* pages and the target of
// each tool's "How it works" button. Edit here; the guide document is built from the same words.

export type ToolDoc = { slug: string; path: string; name: string; img: string | null; caption?: string; lede: string; when: string[]; steps: string[]; see: [string, string][]; note: string };
export type ToolPart = { id: string; name: string; intro: string; tools: ToolDoc[] };

export const TOOL_PARTS: ToolPart[] = [
 {
  "id": "check",
  "name": "Check",
  "intro": "Check answers one question before you buy: can I get out again? It runs a buy and a sell against the live pool in a simulation, reads the contract, and looks at who launched the token and what became of their earlier launches.",
  "tools": [
   {
    "slug": "tool-trust-check",
    "img": "/docs/tools/tool-trust-check.webp",
    "path": "/app/trust/check",
    "name": "Corbel Check",
    "lede": "Paste a token's contract or a ticker. Seven checks run on the live chain and you get one verdict, a score out of 90, and a line of reason for each check.",
    "when": [
     "Before you buy any token you did not check before.",
     "When a ticker looks familiar: lookalikes copy real names.",
     "When something changed: run it again, it reads the chain at that moment."
    ],
    "steps": [
     "Paste the contract address, or type a ticker and pick the right contract from the list.",
     "Press Check. Nothing is signed and you do not need to sign in.",
     "Read the headline first: can it be sold, and how many checks failed.",
     "Open any red line to see what was found."
    ],
    "see": [
     [
      "Honeypot",
      "A buy and a sell are simulated. If the sell fails, you could not get out."
     ],
     [
      "Exit now",
      "What a normal-size bag sells for right now, and how much the price drops."
     ],
     [
      "Buy / sell tax",
      "What you pay going in and coming out. A sell tax far above the buy tax is a warning."
     ],
     [
      "Owner rights",
      "What the owner can still change: fees, pausing, minting more."
     ],
     [
      "Liquidity lock",
      "Whether the money in the pool is locked or can be pulled."
     ],
     [
      "Ticker vs contract",
      "Other contracts using the same name."
     ],
     [
      "Creator history",
      "How many tokens this creator launched and how many were drained."
     ],
     [
      "Score / 90",
      "Exit, control, liquidity and origin added up. Higher is safer, never safe."
     ],
     [
      "Tax trail",
      "Under the tax row: the tax verdict at the blocks of this token's earlier checks, marked when it moved."
     ],
     [
      "Creator fees",
      "In creator mode: the fees the wallet was credited as a creator, what it claimed and what waits in the escrow now, per currency."
     ]
    ],
    "note": "A clean check is not a guarantee. It reads the chain at one moment; it cannot read intent, and an owner with rights can change the contract after you check."
   },
   {
    "slug": "tool-trust-radar",
    "img": "/docs/tools/tool-trust-radar.webp",
    "path": "/app/trust/radar",
    "name": "Radar",
    "lede": "Every new pool on Robinhood Chain, newest first, with what an automatic agent flagged in the last day: drained pools, copies of real tickers and wallets that launch again and again.",
    "when": [
     "You hunt new launches and want the dangerous ones filtered out first.",
     "You want to know which launchpad the new tokens come from.",
     "You want the tokens closest to leaving their launch curve."
    ],
    "steps": [
     "Scroll the busiest tokens at the top, or read the daily summary under them.",
     "Read What it flagged on the right: each pattern opens the tokens it matched.",
     "Click any row to check that token in one click."
    ],
    "see": [
     [
      "Busiest tokens",
      "The most traded tokens of the last 30 hours, with volume and buy share."
     ],
     [
      "Launched / drained",
      "Tokens launched in the last 24 hours and how many pools were already emptied."
     ],
     [
      "Where they came from",
      "Launches by launchpad or contract, with the change in the last hour."
     ],
     [
      "What it flagged",
      "Patterns the rules found: drained pools, money tickers copied, tickers relaunched, serial creators."
     ],
     [
      "Near graduation",
      "Curves that sold most of their supply and will soon move to a real pool."
     ],
     [
      "Chips in a row",
      "T10 top-ten share, Dev creator share, Sn snipers, Bn bundle, In insiders together."
     ]
    ],
    "note": "The flags are written by fixed rules, not by a person. A flag means look closer, not that the token is a scam."
   },
   {
    "slug": "tool-trust-launches",
    "img": "/docs/tools/tool-trust-launches.webp",
    "path": "/app/trust/launches",
    "name": "Launch analytics",
    "lede": "The whole week of launches on Robinhood Chain in numbers: who launches, where, how many pools never got money, and how many were drained.",
    "when": [
     "You want the base rate before you trust any single new token.",
     "You compare launchpads before using one."
    ],
    "steps": [
     "Read the headline: the share of new pairs already drained.",
     "Scroll to Launchpads compared to see each launchpad side by side.",
     "Read Who launches and Where they launch for the patterns behind the numbers."
    ],
    "see": [
     [
      "Drained",
      "A pool that once had money in it and lost it. A pool that never got money counts as empty, not drained."
     ],
     [
      "Serial wallets",
      "Wallets that launched more than twenty pools this week."
     ],
     [
      "Launchpads compared",
      "Tokens per day and the share of pools not drained. Drains are measured on V2 pairs only; others say not measured."
     ],
     [
      "Pools per hour",
      "When launches happen, hour by hour."
     ],
     [
      "Creator fee ledger",
      "Wallets credited creator fees on Robinhood Chain launchpads, by ETH in the last 7 days or all time, from the creator-fee escrow's events. Open one for its full record."
     ]
    ],
    "note": "The method has a version and a date on the page. When the way a number is counted changes, the page says so."
   },
   {
    "slug": "tool-trust-replay",
    "img": "/docs/tools/tool-trust-replay.webp",
    "path": "/app/trust/replay",
    "name": "Failed sell",
    "lede": "Paste a transaction that failed. Corbel runs it again on the chain and shows which contract refused it and, when the source code is public, the exact line.",
    "when": [
     "A sell failed and you want to know why before you try again.",
     "You suspect a token blocks sells for some wallets."
    ],
    "steps": [
     "Copy the failed transaction hash from your wallet or an explorer.",
     "Paste it and press Replay. Nothing is sent.",
     "Read the contract and function that refused, and the reason it gave.",
     "Press Ask AI why, and what to try next: the replay goes to the assistant, which explains it in plain words."
    ],
    "see": [
     [
      "Where it stopped",
      "The contract and function that reverted."
     ],
     [
      "The reason",
      "The error message, decoded."
     ],
     [
      "The line",
      "The line of verified source that raised it, when the code is published."
     ],
     [
      "Sell again",
      "When the failed transaction was a sell, the token and amount are read from it, and one click opens the same sell on a fresh route."
     ]
    ],
    "note": "A transaction that went through says so. The replay runs against the chain as it is now, which can differ from the block where it failed."
   },
   {
    "slug": "tool-trust-fair",
    "img": "/docs/tools/tool-trust-fair.webp",
    "path": "/app/trust/fair",
    "name": "Fair launch",
    "lede": "Paste a token to see what its launch looked like to buyers: who made it, who held it early, and who stayed.",
    "when": [
     "You want to judge a launch after it happened.",
     "You are about to buy a token that is a few hours old."
    ],
    "steps": [
     "Paste the token address and press Show the launch.",
     "Read who created it and who bought first.",
     "Look at how many early buyers still hold."
    ],
    "see": [
     [
      "Creator",
      "The wallet that launched the token."
     ],
     [
      "Early holders",
      "Who bought first and how much they hold now."
     ],
     [
      "Who stayed",
      "The share of first buyers still holding."
     ]
    ],
    "note": "This reads public transfers only. It shows what happened, not why."
   },
   {
    "slug": "tool-trust-api",
    "img": "/docs/tools/tool-trust-api.webp",
    "path": "/app/trust/api",
    "name": "API",
    "lede": "Every check and read on Corbel as a plain web request with a JSON answer, so a bot or a script can use the same data you see.",
    "when": [
     "You build a bot or a dashboard.",
     "You want the check inside your own tool."
    ],
    "steps": [
     "Pick an endpoint on the left, for example /api/token.",
     "Fill the request and press Send to see the live answer.",
     "Copy the request into your code. Holders can make a key for higher limits."
    ],
    "see": [
     [
      "/api/token",
      "The full check of a token."
     ],
     [
      "/api/quote",
      "Every route simulated, with amount out, gas and impact."
     ],
     [
      "/api/radar",
      "The newest pools."
     ],
     [
      "/api/portfolio",
      "What an address holds."
     ]
    ],
    "note": "Public limits apply without a key. Agents can also pay per call with x402 (see Agents)."
   }
  ]
 },
 {
  "id": "trade",
  "name": "Trade",
  "intro": "Trade is where you watch a token and act on it. Every number is read from the chain, and every quote is a simulation at the latest block: what you see is what the chain would pay now.",
  "tools": [
   {
    "slug": "tool-trade-terminal",
    "img": "/docs/tools/tool-trade-terminal.webp",
    "path": "/app/trade/terminal",
    "name": "Terminal",
    "lede": "One screen for one token: the list of tokens on the left, the chart in the middle, the trade ticket on the right, and every swap, holder and check underneath.",
    "when": [
     "You follow a token and want everything about it in one place.",
     "You want to see who is buying and selling right now."
    ],
    "steps": [
     "Pick a token from Trending, New, Stocks or Launchpads, or search it.",
     "Read the strip over the chart: price, liquidity, what you could exit at, the score.",
     "Watch the swaps under the chart; filter to whales, snipers, bots or the creator.",
     "Enter an amount in the ticket and press Simulate buy to see the real fill."
    ],
    "see": [
     [
      "Exit at −2%",
      "How many dollars you could sell before the price falls 2%."
     ],
     [
      "Score / 90",
      "The token's check score; click it for the checks."
     ],
     [
      "Dev",
      "The creator's wallet, what it bought and sold, and D marks on the chart."
     ],
     [
      "Activity tabs",
      "Every swap, your swaps, holders, pulse, liquidity changes and checks."
     ],
     [
      "Exit plan",
      "Plan your sell in the ticket before you buy."
     ],
     [
      "Alert me when the creator sells",
      "A notice on the page and in your browser the moment the creator sells."
     ]
    ],
    "note": "Charts and swaps come from the pool itself. A token nobody traded yet has little history."
   },
   {
    "slug": "tool-trade-quote",
    "img": "/docs/tools/tool-trade-quote.webp",
    "path": "/app/trade/quote",
    "name": "Swap quote",
    "lede": "Type what you pay and what you want. Corbel quotes every route across the pools it reads, simulates each one at the latest block and puts the best on top.",
    "when": [
     "Before any swap, to know the real price.",
     "To compare routes, or to see what selling back would pay."
    ],
    "steps": [
     "Pick the token you pay and the one you get, and type the amount.",
     "Choose your slippage: the most the price may move before the trade is cancelled.",
     "Read Minimum received, Price impact and Network cost.",
     "Press Swap with my wallet to sign, or just keep the quote."
    ],
    "see": [
     [
      "You get",
      "The amount the best route pays, simulated now."
     ],
     [
      "Minimum received",
      "The least you accept. Below it the trade cancels itself."
     ],
     [
      "Price impact",
      "How much your own trade moves the price."
     ],
     [
      "Network cost",
      "Gas in dollars and in ETH."
     ],
     [
      "The way out",
      "What selling it straight back would pay: the real cost of a round trip."
     ],
     [
      "Best of N routes",
      "Every route that was tried, and which one won."
     ]
    ],
    "note": "The price can move between quote and execution. Your slippage limit is the only hard stop."
   },
   {
    "slug": "tool-trade-split",
    "img": "/docs/tools/tool-trade-split.webp",
    "path": "/app/trade/split",
    "name": "Sell in parts",
    "lede": "One big sell against the same sell cut into parts, each part simulated at the latest block, so you can see whether splitting pays.",
    "when": [
     "You hold a large bag in a thin pool.",
     "You want to know how much your own sell costs you."
    ],
    "steps": [
     "Type the token and the amount to sell.",
     "Press Compare splits.",
     "Read what one sell pays against 2, 3, 5, 8 and 12 parts.",
     "Set the time between parts if you want to run it as a TWAP order."
    ],
    "see": [
     [
      "One sell",
      "What selling all at once pays after network fees."
     ],
     [
      "N parts",
      "What the same amount pays in parts, from the worst case to the best case."
     ],
     [
      "Nobody in between",
      "If nobody trades between your parts, splitting gains little."
     ],
     [
      "Pool comes back",
      "If buyers bring the price back between parts, splitting gains the most."
     ]
    ],
    "note": "Each part is its own swap and can fill worse than its quote. Waiting between parts also means the price can fall."
   },
   {
    "slug": "tool-trade-many",
    "img": "/docs/tools/tool-trade-many.webp",
    "path": "/app/trade/many",
    "name": "Sell many",
    "lede": "Pick the small leftovers in your wallet and turn them into ETH in one go. Each one is quoted at the latest block first.",
    "when": [
     "Your wallet is full of small bags you no longer want."
    ],
    "steps": [
     "Link your wallet. Without one you see a demo wallet.",
     "Tick the tokens you want out of.",
     "Read what each pays in ETH, and the total.",
     "Sign once. Some tokens need a one-time approval first."
    ],
    "see": [
     [
      "Gets in ETH",
      "What each token sells for now."
     ],
     [
      "Left out",
      "Tokens that cannot be sold through the router, with the reason."
     ],
     [
      "Network fee",
      "The gas for the whole batch."
     ]
    ],
    "note": "A token the router refuses is left out, not forced. That refusal is itself a warning about the token."
   },
   {
    "slug": "tool-trade-whales",
    "img": "/docs/tools/tool-trade-whales.webp",
    "path": "/app/trade/whales",
    "name": "Big swaps",
    "lede": "The largest single swaps of the last 24 hours in the busiest tokens, and the wallets behind them, updated as they happen.",
    "when": [
     "You want to see where big money goes right now.",
     "You follow particular wallets."
    ],
    "steps": [
     "Pick the minimum size: $1K, $5K or $25K.",
     "Filter to buys or sells, with or without bots.",
     "Open Tokens or Wallets to see the totals, or follow a wallet."
    ],
    "see": [
     [
      "Bought / sold / net",
      "Dollars in big buys, big sells and the difference."
     ],
     [
      "Buy share",
      "The share of big-swap dollars that were buys."
     ],
     [
      "The tape",
      "Each big swap with its token, size and wallet."
     ],
     [
      "Wash-like",
      "Pairs of swaps that look like the same money going back and forth."
     ],
     [
      "Several wallets, one token",
      "A token bought by three or more different big-swap wallets inside one hour, bots left out. A pattern, not advice."
     ],
     [
      "Recovery after sells",
      "In the Tokens view: the average price move 5 minutes and 1 hour after each token's big sells today."
     ]
    ],
    "note": "Single swaps only. A whale splitting into many small swaps does not show here."
   },
   {
    "slug": "tool-trade-orders",
    "img": "/docs/tools/tool-trade-orders.webp",
    "path": "/app/trade/orders",
    "name": "Orders",
    "lede": "Orders that wait for your price. Limit, DCA and TWAP run from a contract on the chain; limit, take profit and stop orders can also wait in your browser.",
    "when": [
     "You want to buy lower or sell higher without watching the screen.",
     "You want to buy a little every day, or sell over time."
    ],
    "steps": [
     "Choose the order type and the token.",
     "Set the amount and the price or the schedule.",
     "Sign in and place it. On-chain orders hold your input in the contract until filled or cancelled."
    ],
    "see": [
     [
      "Limit",
      "Fills only when the pool pays your price or better."
     ],
     [
      "DCA, daily",
      "The same amount, once a day."
     ],
     [
      "TWAP",
      "One amount, sold in slices over time."
     ],
     [
      "Orders in this browser",
      "Orders that wait while Corbel is open and ask your wallet to sign when the price is met."
     ],
     [
      "Keeper tip",
      "A small part of each slice pays whoever fills it."
     ]
    ],
    "note": "Only a fill at your floor or better can move your input, and only you can take it back. The contract is not audited: start small."
   },
   {
    "slug": "tool-trade-kit",
    "img": "/docs/tools/tool-trade-kit.webp",
    "path": "/app/trade/kit",
    "name": "Trading kit",
    "lede": "The sums traders do every day, in one place: profit and loss, position size, DCA, slippage at your size, gas in dollars and market cap.",
    "when": [
     "Before a trade, to know your break-even and your size.",
     "To check what slippage you would really face."
    ],
    "steps": [
     "Pick a calculator from the tabs.",
     "Type your numbers; the result updates as you type.",
     "Slippage and gas read the chain live."
    ],
    "see": [
     [
      "PnL",
      "What you get back after fees each way, and your break-even price."
     ],
     [
      "Position size",
      "How much to put in so a stop costs only what you choose to risk."
     ],
     [
      "DCA",
      "Your average price after several buys."
     ],
     [
      "Slippage",
      "What your size really pays in a real pool now."
     ],
     [
      "Gas",
      "Network fees in dollars."
     ],
     [
      "Market cap",
      "Price times supply, both ways."
     ]
    ],
    "note": "The calculators run in your browser. Nothing is signed."
   },
   {
    "slug": "tool-trade-columns",
    "img": "/docs/tools/tool-trade-columns.webp",
    "path": "/app/trade/columns",
    "name": "Launch columns",
    "lede": "Three live columns side by side: new tokens on a launch curve, curves about to graduate, and tokens that just moved to a real pool.",
    "when": [
     "You trade fresh launches and want the whole pipeline on one screen."
    ],
    "steps": [
     "Watch the columns; they refresh every 15 seconds.",
     "Look at the bar under About to graduate: how much of the curve is sold.",
     "Click any row to open it in Terminal."
    ],
    "see": [
     [
      "New",
      "Tokens still on a curve, newest first."
     ],
     [
      "About to graduate",
      "Curves with most of their supply sold."
     ],
     [
      "Graduated",
      "Tokens that moved to a pool, with how long ago."
     ],
     [
      "Chips",
      "Top-ten share, creator, snipers and bundle, when known."
     ],
     [
      "SI",
      "Sniper index, 0 to 100: 70 points from the share the first-30-second buyers still hold (full at 40%), 30 from their number (full at 20). Red from 40."
     ]
    ],
    "note": "A curve that fills fast can still be one wallet buying. Check before you buy."
   },
   {
    "slug": "tool-trade-filler",
    "img": "/docs/tools/tool-trade-filler.webp",
    "path": "/app/trade/filler",
    "name": "Filler desk",
    "lede": "For people who run keepers: the open order book of Corbel's order contract, which orders are due, and what filling them pays.",
    "when": [
     "You want to earn the keeper tip by filling due orders."
    ],
    "steps": [
     "Read the order book and the orders due now.",
     "Call fill with the order, a route and a deadline.",
     "Keep the tip if the fill goes through."
    ],
    "see": [
     [
      "Orders placed / waiting / due",
      "The state of the book, read every 20 seconds."
     ],
     [
      "Latest fills",
      "Who filled what and the tip they earned."
     ],
     [
      "Interface",
      "The functions a keeper calls."
     ]
    ],
    "note": "Marked spec: the page describes how filling works. A failed fill pays nothing."
   }
  ]
 },
 {
  "id": "stocks",
  "name": "Stocks",
  "intro": "Stock tokens on Robinhood Chain trade around the clock. The real shares behind them trade only when New York is open. Stocks shows the gap between the two, where the money goes, and what a loan against a stock token can take.",
  "tools": [
   {
    "slug": "tool-stocks-market",
    "img": "/docs/tools/tool-stocks-market.webp",
    "path": "/app/stocks/market",
    "name": "Stock market",
    "lede": "The whole stock-token market on the chain: a map of every token, which way the money traded today, every venue and every pool.",
    "when": [
     "You want the picture before trading one stock token.",
     "The market is closed and you want to see what moved."
    ],
    "steps": [
     "Read the headline: the share of volume on rising names.",
     "Look at the map: size is volume, colour is today's move.",
     "Hover a tile for details; click to open the chart."
    ],
    "see": [
     [
      "Market open or closed",
      "New York's session right now, and when it opens next."
     ],
     [
      "While the market was closed",
      "Each token against its price at the last close, with the range since."
     ],
     [
      "Breadth",
      "How many rose and fell, and the volume on each side."
     ],
     [
      "Concentration",
      "How much of the volume sits in the top names and pools."
     ],
     [
      "Venues and pools",
      "Where it trades and how deep each pool is."
     ]
    ],
    "note": "Stock tokens are debt of the issuer, not shares. On weekends a token can drift far from the last close."
   },
   {
    "slug": "tool-stocks-reserves",
    "img": "/docs/tools/tool-stocks-reserves.webp",
    "path": "/app/stocks/reserves",
    "name": "Issuer reserves",
    "lede": "What the issuer's stock tokens on this chain are worth now, next to what its own filing says backs them.",
    "when": [
     "You want to know what stands behind the tokens you hold."
    ],
    "steps": [
     "Read the two totals at the top: on chain now, and held by the issuer by its filing.",
     "Scroll the table for each token's supply, price and value."
    ],
    "see": [
     [
      "On this chain now",
      "Supply times chain price, added up."
     ],
     [
      "Held by the issuer",
      "The figure from the issuer's own filing, with its date."
     ]
    ],
    "note": "The filing is the issuer's own statement, not an outside audit, and it is dated. The chain figure moves every block."
   },
   {
    "slug": "tool-stocks-loan",
    "img": "/docs/tools/tool-stocks-loan.webp",
    "path": "/app/stocks/loan",
    "name": "Loan calculator",
    "caption": "Loan calculator with example numbers: $10,000 of collateral, 4,000 USDG borrowed, a 77% limit.",
    "lede": "Type what you hold, what you borrow and the lender's limit. See how far the price can fall before the loan is closed, and how a weekend drop would hit it. Under it, an index of how well each stock token holds up as collateral.",
    "when": [
     "Before you borrow against a stock token.",
     "Before a weekend, when the market is shut."
    ],
    "steps": [
     "Type the value of your collateral and what you borrow.",
     "Type the liquidation limit from the lending market's page.",
     "Read Drop to liquidation and the weekend stress table."
    ],
    "see": [
     [
      "Your LTV",
      "What you borrowed as a share of the collateral."
     ],
     [
      "Drop to liquidation",
      "How far the price can fall before the loan can be closed."
     ],
     [
      "Weekend stress",
      "Your loan after a 5% to 50% drop."
     ],
     [
      "Fit as collateral",
      "An index from 0 to 100: depth 40, venues 20, price agreement 20, calm 20."
     ]
    ],
    "note": "Nothing is pre-filled and nothing is signed. The index is ours, not a lender's terms."
   },
   {
    "slug": "tool-stocks-desk",
    "path": "/app/stocks/desk",
    "name": "Stock tokens",
    "img": "/docs/tools/tool-stocks-desk.webp",
    "lede": "Every stock token the issuer deployed on Robinhood Chain, priced by a simulated sale, with the copies that borrow a real name flagged as lookalikes.",
    "when": [
     "Before you buy a stock token, to be sure it is the issuer's own contract.",
     "When two tokens share a ticker and you need to know which one is real."
    ],
    "steps": [
     "Open the desk: the issuer's tokens are listed with their chain price.",
     "Search the ticker you want to buy.",
     "If a row is marked as a lookalike, do not buy it: its name is copied, its code is not the issuer's."
    ],
    "see": [
     [
      "Issuer token",
      "A contract deployed with the issuer's code."
     ],
     [
      "Lookalike",
      "A token that copies a stock name but not the issuer's code."
     ],
     [
      "Price",
      "What selling one token pays now, from a simulated sale."
     ]
    ],
    "note": "Stock tokens are debt of the issuer, not shares. A weekend price can drift far from the last close."
   },
   {
    "slug": "tool-stocks-baskets",
    "img": "/docs/tools/tool-stocks-baskets.webp",
    "path": "/app/stocks/baskets",
    "name": "Baskets",
    "lede": "Buy several stock tokens in one go: a ready basket such as Big tech or AI leaders, or your own pick. Each part is quoted on its best route and the whole basket is confirmed once in your wallet.",
    "when": [
     "You want a spread of stocks without five separate swaps.",
     "You want the most traded or the deepest stock tokens in one step."
    ],
    "steps": [
     "Pick a ready basket, or Your own and choose up to eight tokens.",
     "Type how many USDG to spend and choose the split: equal parts or by pool depth.",
     "Read each part's quote: what you get and its price impact.",
     "Press Buy the basket and confirm once in your wallet; a wallet that cannot batch asks once per step."
    ],
    "see": [
     [
      "Ready baskets",
      "Fixed lists of names, kept only where the token trades with real depth today."
     ],
     [
      "By pool depth",
      "More goes into deeper pools, so the basket moves prices less."
     ],
     [
      "Price impact",
      "How much each part moves its own pool."
     ],
     [
      "1% per part",
      "The slippage limit each swap carries."
     ],
     [
      "Left out",
      "A part whose pool refuses the swap when run as if signed is left out; the rest is bought and that part's USDG stays in your wallet."
     ]
    ],
    "note": "Each part is its own swap from your wallet on its best route; no contract of ours holds anything. Stock tokens can jump when New York opens."
   }
  ]
 },
 {
  "id": "earn",
  "name": "Earn",
  "intro": "Earn shows what liquidity pools really paid the people who fund them, after price moves took their share, and everything one address holds on one screen.",
  "tools": [
   {
    "slug": "tool-account-pools",
    "img": "/docs/tools/tool-account-pools.webp",
    "path": "/app/account/pools",
    "name": "Pool fees",
    "lede": "Every pool on Robinhood Chain ranked by what a liquidity provider kept after price moves, with a planner for your own deposit and your own positions read from the chain.",
    "when": [
     "Before you put money into a pool.",
     "When a high yearly rate looks too good.",
     "To see what your own pool positions hold and earn."
    ],
    "steps": [
     "Sort the table by Kept after move, Fees, Rate now, Volume / depth or Depth; filter Stock tokens, Tokens, Lend USDG or Solid only.",
     "Pick a pool, or press Plan a deposit on a card or a map tile: the planner opens with your amount, days and price move.",
     "Paste any address under Your LP positions to read its v2 and v3 positions in the listed pools."
    ],
    "see": [
     [
      "Kept after move",
      "Fees minus the loss against simply holding, on the last confirmed day."
     ],
     [
      "What $1,000 kept, day by day",
      "Fees build up above the line, what price moves took builds up below, the white line is what was left; daily bars underneath."
     ],
     [
      "Pool map",
      "Every pool as a tile sized by fees a day and coloured by what a provider kept: green ahead, red behind, grey not confirmed. Tap a tile to plan it."
     ],
     [
      "What you keep",
      "The end value at every price move, pool with fees against holding, and the same deposit step by step: price move, impermanent loss, fees, network fees."
     ],
     [
      "Your LP positions",
      "LP tokens in v2 pools and range positions in v3 pools, valued at the pool now, with your share of the last day's fees. A v3 range out of range earns nothing until the price comes back."
     ],
     [
      "Last 7 days",
      "On a pool's page: liquidity added and pulled in the last 7 days, deposits and withdrawals only. V2 amounts are exact; in v3 and v4 the token side is valued at today's price."
     ]
    ],
    "note": "A calculator, not a forecast. A narrow range in a concentrated pool earns more and loses more on a price move than the full-range numbers show."
   },
   {
    "slug": "tool-account-dashboard",
    "img": "/docs/tools/tool-account-dashboard.webp",
    "path": "/app/account/dashboard",
    "name": "Account",
    "lede": "Everything one address holds, on one screen: tokens, stock tokens, pool shares and their fees, valued at the latest block.",
    "when": [
     "You want your whole position at a glance.",
     "You want to look at any public address."
    ],
    "steps": [
     "Link your wallet, or paste any address and press Open.",
     "Read the totals, then the holdings.",
     "Use the next steps to check, stress test or share."
    ],
    "see": [
     [
      "Totals",
      "Net worth, tokens, pool shares and fees."
     ],
     [
      "Holdings",
      "Every token, valued at its own pool."
     ],
     [
      "Plan my board",
      "Say what to watch in a few words. The plan only picks from live lists (stock tokens by volume, the day's busiest tokens, CORBEL, any address you wrote, your wallet); you add it in one click, and Undo removes what it added."
     ]
    ],
    "note": "Reading an address needs nothing. Signing in asks for one message, never a transaction."
   },
   {
    "slug": "tool-account-transparency",
    "img": "/docs/tools/tool-account-transparency.webp",
    "path": "/app/account/transparency",
    "name": "Transparency",
    "lede": "Every Corbel contract on mainnet, what it guarantees, and the tests behind it.",
    "when": [
     "You want to check what is live and who controls it before you use it."
    ],
    "steps": [
     "Read the counts at the top: live, written, tests passing, external audit.",
     "Open a contract to see its address and its rules.",
     "Read Who signs for the project Safe."
    ],
    "see": [
     [
      "Live on mainnet",
      "Contracts you can use now."
     ],
     [
      "Tests passing",
      "Unit, fuzz and fork tests."
     ],
     [
      "External audit",
      "None yet. The page says so plainly."
     ]
    ],
    "note": "Reviewed in-house only. Stake small."
   },
   {
    "slug": "tool-portfolio",
    "img": "/docs/tools/tool-portfolio.webp",
    "path": "/app/portfolio",
    "name": "Portfolio",
    "lede": "Your tokens with what each would really sell for now, and a check of each. Tokens you checked before are checked again on their own, and a result that changed is marked.",
    "when": [
     "Every day, to see whether anything you hold changed."
    ],
    "steps": [
     "Link your wallet or watch any address.",
     "Press Check all to run the checks on your tokens.",
     "Come back later: checked tokens are checked again and changes are flagged."
    ],
    "see": [
     [
      "Spot value",
      "Priced from the token's own pool."
     ],
     [
      "Exit quote",
      "What a sell would actually pay right now."
     ],
     [
      "Changed · was",
      "The check result is not the same as last time."
     ]
    ],
    "note": "Your last results are kept in this browser only."
   }
  ]
 },
 {
  "id": "agents",
  "name": "Agents",
  "intro": "AI agents can trade for you. Corbel puts the rules in a contract: how much an agent may spend, at what price and how often. A broken rule is refused on chain, and the agent's bond pays you. You can attack the rules yourself and watch them hold.",
  "tools": [
   {
    "slug": "tool-agents-strategies",
    "img": "/docs/tools/tool-agents-strategies.webp",
    "path": "/app/agents/strategies",
    "name": "Mandate builder",
    "lede": "Write the rules for an AI agent: a cap per trade, a daily budget, the worst slippage, which tokens, when it may trade, and the bond it puts up.",
    "when": [
     "Before you let any bot touch your money."
    ],
    "steps": [
     "Start from a ready set: Treasury bot, Active trader or Launch hunter.",
     "Change any number.",
     "Read What they allow: the worst day these rules permit.",
     "Try a trade against the rules at the bottom."
    ],
    "see": [
     [
      "Per-trade cap",
      "The most one trade may spend."
     ],
     [
      "Daily budget",
      "The most it may spend in a day."
     ],
     [
      "Bond",
      "Money the agent puts up; a broken rule pays it to you."
     ],
     [
      "Drawdown stop",
      "Trading stops after this loss."
     ]
    ],
    "note": "A draft here holds no money. A mandate can still lose everything it was given inside its rules."
   },
   {
    "slug": "tool-agents-guard",
    "img": "/docs/tools/tool-agents-guard.webp",
    "path": "/app/agents/guard",
    "name": "Guard",
    "lede": "Eight gates every agent trade must pass before it runs: size, score, can it sell, exit, tax, route, impact and hooks. Bots call the same check.",
    "when": [
     "You run a bot and want one call that says allow or deny."
    ],
    "steps": [
     "Type a trade: buy or sell, amount, token.",
     "Press Run the gate.",
     "Read which gates passed and which one stopped it."
    ],
    "see": [
     [
      "Size cap",
      "The largest trade allowed."
     ],
     [
      "Score floor",
      "The lowest check score allowed."
     ],
     [
      "Sells go through",
      "The token must be sellable in simulation."
     ],
     [
      "Impact cap",
      "The most the trade may move the price."
     ]
    ],
    "note": "The answer is a check, not a promise: the next block can differ."
   },
   {
    "slug": "tool-agents-break",
    "img": "/docs/tools/tool-agents-break.webp",
    "path": "/app/agents/break",
    "name": "Break it",
    "lede": "A real mandate with a real bond trades under five rules on live pools. Pick an attack and the real contract runs it. So far every rule break was refused.",
    "when": [
     "You want proof that the rules hold, not a promise."
    ],
    "steps": [
     "Pick an attack, for example buy $9,000 when the cap is $1,000.",
     "Press Run.",
     "Read what the contract did: refused, traded, bond slashed or agent frozen."
    ],
    "see": [
     [
      "Rule breaks refused",
      "Of all attempts that broke a rule, how many the contract stopped."
     ],
     [
      "Strikes",
      "Three strikes freeze the agent."
     ]
    ],
    "note": "These are live calls against the real contract and pools."
   },
   {
    "slug": "tool-agents-console",
    "img": "/docs/tools/tool-agents-console.webp",
    "path": "/app/agents/console",
    "name": "Console",
    "lede": "One mandate on mainnet: every trade and refusal the contract wrote, and what is left in each budget.",
    "when": [
     "You own a mandate and want to watch it work."
    ],
    "steps": [
     "Pick the demo mandate or paste any mandate address.",
     "Read Decisions: trades and refusals.",
     "Read Budget envelopes: what is left per token."
    ],
    "see": [
     [
      "Decisions",
      "Each event the contract wrote, with its transaction."
     ],
     [
      "State",
      "Bond, strikes and whether it is frozen."
     ],
     [
      "Budget envelopes",
      "One per token; a trade over any is refused."
     ]
    ],
    "note": "Every line links to its transaction, so you can check it yourself."
   },
   {
    "slug": "tool-agents-agent-run",
    "img": "/docs/tools/tool-agents-agent-run.webp",
    "path": "/app/agents/agent-run",
    "name": "Agent Run",
    "lede": "Write a trading plan in plain words. An AI agent trades it with paper money on live prices, under rules you pick. Watch every decision and the result.",
    "when": [
     "You have an idea and want to test it without risking money."
    ],
    "steps": [
     "Press New Agent Run, or start from a preset such as DCA or Buy the dip.",
     "Write the plan in your words and set the rules.",
     "Start it and watch the decision log fill.",
     "Compare runs on the results board, best first.",
     "Soon: a finished run's rules become a mandate's caps for real money, kept by the contract."
    ],
    "see": [
     [
      "Decision log",
      "Each decision, chained by hash so nothing can be changed later."
     ],
     [
      "Results board",
      "Finished runs ranked by result."
     ],
     [
      "Run it with real money · soon",
      "How your paper rules will become contract caps: per trade, per day, end date."
     ],
     [
      "Protect-only",
      "When no model answers, no new buys; positions under the stop line are sold."
     ],
     [
      "Liquidity line",
      "A buy that would move its pool more than 3% is skipped, not counted as a strike."
     ],
     [
      "Strategies with a record",
      "Plans people actually ran, grouped by plan text: how many runs, how many ended in profit, the average and the best result. Use puts the plan in your form; a plan you wrote is replaced only on a second press."
     ],
     [
      "League this week",
      "This week's runs, live and finished, ranked by result. Open any run to see its plan and every decision."
     ]
    ],
    "note": "Paper money only. A good run on past prices says nothing about tomorrow."
   },
   {
    "slug": "tool-agents-versus",
    "img": "/docs/tools/tool-agents-versus.webp",
    "path": "/app/agents/versus",
    "name": "Versus",
    "lede": "Two agents with different rules on the same market, run side by side by the real contract. See what each traded, refused and lost.",
    "when": [
     "You want to see how one rule changes the outcome."
    ],
    "steps": [
     "Pick a match-up, for example the same swap with two price rules.",
     "Press Run both.",
     "Compare the two results."
    ],
    "see": [
     [
      "Careful vs loose",
      "The same trade with a tight and a loose price limit."
     ]
    ],
    "note": "Both run inside a simulation against the live pool. Nothing is sent."
   },
   {
    "slug": "tool-agents-limits",
    "img": "/docs/tools/tool-agents-limits.webp",
    "path": "/app/agents/limits",
    "name": "Limits",
    "lede": "How limits change: raising one waits an hour, lowering one is instant, and an agent can never send funds out.",
    "when": [
     "You want to know what a stolen agent key could do."
    ],
    "steps": [
     "Read the table of actions and when they apply.",
     "Try the timeline: ask for a higher cap and see when it applies."
    ],
    "see": [
     [
      "Raise a limit",
      "Waits 1 hour, so a stolen key cannot widen the box at once."
     ],
     [
      "Lower or freeze",
      "Applies in the same block."
     ],
     [
      "Send funds out",
      "Never. Funds only return to your account."
     ],
     [
      "Safety layers",
      "Its own key, the allow-list of pools, the stop switch and your exit by calling the contract yourself. All four are rules of the mandate contract."
     ]
    ],
    "note": "These rules are written in the contract, not in a policy."
   },
   {
    "slug": "tool-agents-log",
    "img": "/docs/tools/tool-agents-log.webp",
    "path": "/app/agents/log",
    "name": "Decision log",
    "lede": "Every decision the mandate contract made on mainnet, block by block: what traded, what was refused, and which rule stopped it.",
    "when": [
     "You want the full record, not a summary."
    ],
    "steps": [
     "Read the strip: each mark is a decision, oldest to newest.",
     "Read What stopped the agent: which rule fired most.",
     "Open any line to see its transaction."
    ],
    "see": [
     [
      "Traded / stopped / frozen",
      "The three outcomes of a decision."
     ]
    ],
    "note": "A public log shows what an agent did, not whether it was right."
   },
   {
    "slug": "tool-agents-x402",
    "img": "/docs/tools/tool-agents-x402.webp",
    "path": "/app/agents/x402",
    "name": "x402",
    "lede": "Any AI agent can pay for a Corbel tool per call in USDG: no account and no key. It asks, signs a payment, and gets the answer once the payment is in a block.",
    "when": [
     "You build an agent that needs checks or quotes and has its own wallet."
    ],
    "steps": [
     "Call the tool with no payment: the answer is 402 with the price.",
     "Sign a USDG transfer authorization for that price.",
     "Call again with the signature. The answer comes once the payment settles."
    ],
    "see": [
     [
      "Token check",
      "$0.01 a call."
     ],
     [
      "Before you sign",
      "$0.01 a call."
     ],
     [
      "Failed sell replay",
      "$0.01 a call."
     ],
     [
      "Ledger",
      "$0.005 a call."
     ],
     [
      "Feeds for bots",
      "whales (big swaps, last 24 hours) and radar (newest pools), 0.005 USDG a read, same as the free pages without the per-visitor limits."
     ]
    ],
    "note": "A failed tool is never charged. The agent pays no gas."
   }
  ]
 },
 {
  "id": "ai",
  "name": "AI & GPUs",
  "intro": "Corbel runs many AI models and GPU machines, priced live and paid from one credit balance. Holders of $CORBEL get more models and free GPU time every day.",
  "tools": [
   {
    "slug": "tool-ai-chat",
    "img": "/docs/tools/tool-ai-chat.webp",
    "path": "/app/ai/chat",
    "name": "Chat",
    "lede": "Talk to any of the 55 models Corbel runs: Claude, GPT, Gemini, Grok, Kimi, DeepSeek, GLM and Qwen. Nothing you write is stored on our side.",
    "when": [
     "You want an answer, a draft or a picture without another subscription."
    ],
    "steps": [
     "Pick the kind: text, image, video or audio, and pick a model.",
     "Type, or start from a suggestion.",
     "Your chats stay in this browser."
    ],
    "see": [
     [
      "Free for holders",
      "Free for $CORBEL holders: sixteen models within the tier's daily count. Without a tier, every message is paid from Credits at the list price plus 15%."
     ],
     [
      "Not stored",
      "Messages are not kept or logged by Corbel."
     ]
    ],
    "note": "Never paste a private key or seed phrase into any chat."
   },
   {
    "slug": "tool-ai-studio",
    "img": "/docs/tools/tool-ai-studio.webp",
    "path": "/app/ai/studio",
    "name": "Studio",
    "lede": "Every model and GPU by task: write, code, see, draw, film, hear or rent a GPU, with the live price of each.",
    "when": [
     "You know the task and want the right model at the right price."
    ],
    "steps": [
     "Pick a task.",
     "Compare the models offered for it and their prices.",
     "Open one in chat or use it through the API."
    ],
    "see": [
     [
      "Per 1M tokens",
      "Price for input and output text."
     ],
     [
      "Available",
      "Open now for your tier."
     ]
    ],
    "note": "List prices move; the page shows them live."
   },
   {
    "slug": "tool-ai-models",
    "img": "/docs/tools/tool-ai-models.webp",
    "path": "/app/ai/models",
    "name": "AI models",
    "lede": "The full catalogue: every model, its maker, what it can read and write, its context length and its price, with the cheapest highlighted.",
    "when": [
     "You want to compare models before you spend credits."
    ],
    "steps": [
     "Filter by what you need: write, code, see, draw, film or hear.",
     "Sort by newest, cheapest or longest context.",
     "Open any model to see its details."
    ],
    "see": [
     [
      "Open right now",
      "Models you can use at your tier today."
     ],
     [
      "Priced in the catalogue",
      "All models with a live price."
     ]
    ],
    "note": "Full holders (Plus and above) get every model."
   },
   {
    "slug": "tool-ai-gpus",
    "img": "/docs/tools/tool-ai-gpus.webp",
    "path": "/app/ai/gpus",
    "name": "GPUs",
    "lede": "Free GPU machines for holders every day, live rates for renting more, and a finder that tells you which GPU runs your model.",
    "when": [
     "You need a GPU for an hour, not a contract.",
     "You want to know how much memory your model needs."
    ],
    "steps": [
     "Sign in with your wallet to see your free minutes.",
     "Use the fit finder: pick the model size and precision.",
     "Start a machine; it stops itself when the time is up."
    ],
    "see": [
     [
      "Free minutes a day",
      "Plus 15, Full 30, Core 60."
     ],
     [
      "Fit finder",
      "Memory a model needs, and the cheapest GPU that fits."
     ],
     [
      "Billed by the second",
      "Stop it and the bill stops."
     ]
    ],
    "note": "Data on a machine ends with it. Keep copies elsewhere."
   },
   {
    "slug": "tool-ai-credits",
    "img": "/docs/tools/tool-ai-credits.webp",
    "path": "/app/ai/credits",
    "name": "Credits",
    "lede": "One credit is one dollar of AI or GPU time. Top up with USDG from your own wallet; holders pay a smaller markup.",
    "when": [
     "You want to use more than the free daily amount."
    ],
    "steps": [
     "Sign in with your wallet.",
     "Send USDG on Robinhood Chain from your own wallet.",
     "Spend credits on any model or GPU at the listed price."
    ],
    "see": [
     [
      "Holder markup",
      "Light +13%, Plus +11%, Full +9%, Core +7%, and +15% without a tier over list price."
     ],
     [
      "What 50 credits buy",
      "Replies per model at today's prices."
     ]
    ],
    "note": "Credits are spent only. They are never paid back out."
   }
  ]
 },
 {
  "id": "wallet",
  "name": "Wallet",
  "intro": "Wallet tools read any address on Robinhood Chain. They are read-only until you press a button on your own wallet, and most need no sign-in.",
  "tools": [
   {
    "slug": "tool-wallet-feed",
    "path": "/app/wallet/feed",
    "name": "My feed",
    "img": "/docs/tools/tool-wallet-feed.webp",
    "lede": "One feed for everything that happens to what you hold: the creator selling, big swaps, liquidity taken out, a check getting worse, a launch curve about to move to a pool.",
    "when": [
     "Every day, instead of opening each token one by one.",
     "When you hold launches and want to hear the moment the creator sells."
    ],
    "steps": [
     "Sign in with your wallet.",
     "Press Follow everything I hold, or paste any token or wallet.",
     "Read the feed, newest first; filter by kind.",
     "Link Telegram to get the same alerts in a chat."
    ],
    "see": [
     [
      "Creator",
      "The token's creator bought or sold."
     ],
     [
      "Big swap",
      "A single swap of $1,000 or more."
     ],
     [
      "Liquidity out",
      "Money taken out of the pool."
     ],
     [
      "Check worse",
      "A check that was clean now warns or fails."
     ],
     [
      "Curve",
      "A launch curve is over 80% sold."
     ],
     [
      "Wallet",
      "A followed wallet lost most of its funds."
     ]
    ],
    "note": "Pools are looked at every 3 minutes and full checks run every 15. Telegram sends alerts for as many followed items as your $CORBEL tier allows."
   },
   {
    "slug": "tool-wallet-approvals",
    "img": "/docs/tools/tool-wallet-approvals.webp",
    "path": "/app/wallet/approvals",
    "name": "Approvals",
    "lede": "Who can move this wallet's tokens. Every live approval is sorted into danger, check and known, and you can revoke the risky ones, all at once if your wallet allows.",
    "when": [
     "After you used a new site or token.",
     "Every few weeks, as a habit."
    ],
    "steps": [
     "Paste an address or link your wallet, and press Check approvals.",
     "Read the danger row first.",
     "Press Revoke, or Revoke all risky to send them in one confirmation."
    ],
    "see": [
     [
      "Danger",
      "A plain wallet can move your tokens. Revoke first."
     ],
     [
      "Check",
      "Unlimited approval to a contract few people use."
     ],
     [
      "Known",
      "A router many wallets approve. Normal for trading."
     ]
    ],
    "note": "Revoking sends a transaction from your own wallet that sets the approval to zero."
   },
   {
    "slug": "tool-wallet-xray",
    "img": "/docs/tools/tool-wallet-xray.webp",
    "path": "/app/wallet/xray",
    "name": "X-ray",
    "lede": "What this wallet could really sell for. Each holding is sold whole into ETH in a simulation, on every route.",
    "when": [
     "When the value your wallet shows looks too good to be true."
    ],
    "steps": [
     "Paste an address and press X-ray it.",
     "Wait up to two minutes.",
     "Compare what each token is shown at with what it would really pay."
    ],
    "see": [
     [
      "Shown vs real",
      "The listed value against a real sale of the whole bag."
     ],
     [
      "Cannot sell",
      "Tokens no route will buy."
     ]
    ],
    "note": "A simulation at the latest block. Nothing is signed."
   },
   {
    "slug": "tool-wallet-preview",
    "img": "/docs/tools/tool-wallet-preview.webp",
    "path": "/app/wallet/preview",
    "name": "Before you sign",
    "lede": "Paste the request a site sends to your wallet. Corbel runs it in a simulation and shows every balance it would move before you sign.",
    "when": [
     "A site asks you to sign something you do not understand."
    ],
    "steps": [
     "Copy the transaction request, or fill in from, to, value and data.",
     "Press Show what it moves.",
     "Read every token that would leave and arrive."
    ],
    "see": [
     [
      "Moves out / in",
      "Each balance change, token by token."
     ]
    ],
    "note": "Nothing is signed, sent or kept."
   },
   {
    "slug": "tool-wallet-report",
    "img": "/docs/tools/tool-wallet-report.webp",
    "path": "/app/wallet/report",
    "name": "Report",
    "lede": "Every trade of a wallet with its value at that moment, the gas paid, the result per token, and one file with all of it for your records.",
    "when": [
     "For your taxes or your own bookkeeping."
    ],
    "steps": [
     "Paste the address and press Build report.",
     "Leave the page open about five minutes, or come back.",
     "Download the file."
    ],
    "see": [
     [
      "Per token",
      "Bought, sold, result and gas."
     ],
     [
      "Paper hands",
      "What you sold, at today's price."
     ],
     [
      "Paper hands board",
      "Every scanned wallet, most left on the table first."
     ]
    ],
    "note": "A token bought and sold out long ago can be missing. Compare with your own records."
   },
   {
    "slug": "tool-wallet-exposure",
    "img": "/docs/tools/tool-wallet-exposure.webp",
    "path": "/app/wallet/exposure",
    "name": "Exposure",
    "lede": "How others see a wallet: holdings, swaps, who it deals with, when it was funded and from where. Everything here is public on any chain.",
    "when": [
     "Before you share your address, to see what it gives away."
    ],
    "steps": [
     "Paste an address, or try one of the busy wallets.",
     "Press See it as others do.",
     "Read the map of counterparties and the list of facts."
    ],
    "see": [
     [
      "Counterparties",
      "Who it sends to and gets from."
     ],
     [
      "First seen",
      "When it was funded, and from where."
     ]
    ],
    "note": "Corbel only shows what anyone can already read."
   },
   {
    "slug": "tool-wallet-stress",
    "img": "/docs/tools/tool-wallet-stress.webp",
    "path": "/app/wallet/stress",
    "name": "Stress test",
    "lede": "Your holdings after a fall. Pick a shock, such as ETH −30% or small caps wiped, and see what your wallet would be worth.",
    "when": [
     "Before you add more risk.",
     "Before a weekend or a big event."
    ],
    "steps": [
     "Load your wallet or a busy one.",
     "Pick a preset or move the sliders.",
     "Read the value after the shock."
    ],
    "see": [
     [
      "ETH falls",
      "ETH and WETH down, others follow."
     ],
     [
      "Weekend gap",
      "Stock tokens gap on the open."
     ],
     [
      "LP",
      "A pool share falls by the square root of its pair's move."
     ]
    ],
    "note": "Spot values from each token's ETH pool. A real sale pays less in a thin pool."
   },
   {
    "slug": "tool-wallet-paper",
    "img": "/docs/tools/tool-wallet-paper.webp",
    "path": "/app/wallet/paper",
    "name": "Paper account",
    "lede": "Ten thousand pretend dollars, real prices. Every buy and sell is quoted at the latest block with its real price impact.",
    "when": [
     "You are new, or testing a new token, without risking money."
    ],
    "steps": [
     "Pick a market and an amount.",
     "Press Paper buy.",
     "Sell from the paper book; your equity line updates."
    ],
    "see": [
     [
      "Equity",
      "Your pretend money plus positions."
     ],
     [
      "Fills",
      "Each trade at its real quote."
     ]
    ],
    "note": "Kept in this browser. Reset to ten thousand any time."
   },
   {
    "slug": "tool-wallet-share",
    "img": "/docs/tools/tool-wallet-share.webp",
    "path": "/app/wallet/share",
    "name": "Share link",
    "lede": "Show what you hold without showing who you are: a link that hides the address and dies after an hour, a day or a week.",
    "when": [
     "To prove a balance to a group or a seller.",
     "To check your holdings from another device."
    ],
    "steps": [
     "Pick the wallet.",
     "Pick how long the link works.",
     "Make the link and send it."
    ],
    "see": [
     [
      "They see",
      "Each holding and its value, and when the link expires."
     ],
     [
      "They never see",
      "The address, its history, or anything that links back to you."
     ]
    ],
    "note": "The link is signed: nobody can change the address inside it or extend it."
   },
   {
    "slug": "tool-wallet-linked",
    "img": "/docs/tools/tool-wallet-linked.webp",
    "path": "/app/wallet/linked",
    "name": "Linked wallets",
    "lede": "Paste a wallet to see who it sent $CORBEL to, who sent it $CORBEL, and which of them were funded by the same source.",
    "when": [
     "You want to know whether several wallets are one person."
    ],
    "steps": [
     "Paste an address and press Map.",
     "Read the wallets around it and their shared funders."
    ],
    "see": [
     [
      "Shared first funder",
      "Wallets whose first gas came from the same place."
     ]
    ],
    "note": "From the Plus tier."
   }
  ]
 }
];

export const SCREEN_PARTS: [string, string, string][] = [["1","The menu","Every tool, in seven groups. Fold it to icons with Icons only at the bottom."],["2","The network","Which chain you are on, mainnet, and the latest block. It moves every few seconds: that is how you know the data is live."],["3","Search","Paste a token, a wallet or a transaction, or type a ticker. Corbel opens the right tool."],["4","Sign in","Gas price now, and the button to link your wallet. Signing in asks for one message, never a transaction."],["5","The live scene","Wallets, pools, agents and models as a moving map. Point at a node to read it; click to open its tool."],["6","The seven cards","One card per area with its main number today. Click a card to open that area's tools under it."],["7","How it works","Every page explains itself here, with what can go wrong on that page."],["8","Ask Corbel","An assistant that answers questions about the page you are on and the token you are looking at."]];
