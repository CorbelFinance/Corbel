/**
 * Holder votes on CorbelVote (deployed 1 Dec 2026, block 127,396,552). Each vote's full text lives here; the contract
 * keeps only keccak256 of voteText(v), so anyone can check that the text was not changed after it opened.
 * Weight: the voter's $CORBEL balance at the snapshot block, from the token's own Transfer events (no archive node
 * needed to recount). Addresses below and the team's wallets do not vote and are not counted.
 */
export const VOTE_CONTRACT = "0xf14fdd854925d01c975d8c0e8e93f79295cf1b7a";
export const VOTE_FROM_BLOCK = 127_396_552;

/** Never counted: pools, lockers, the burn contract, the burn addresses. The team's own wallets come from the server. */
export const VOTE_EXCLUDED: { address: string; why: string }[] = [
  { address: "0x0000000000000000000000000000000000000000", why: "zero address" },
  { address: "0x000000000000000000000000000000000000dead", why: "burn address" },
  { address: "0x8e649485f2800ec9cb8f1382c6b27c5cb7782f98", why: "Fee Burn contract" },
  { address: "0xd0f7d8c6e9f6d80c297bebe4f7fd1b9c8125c32f", why: "HoodLock locker (team locks)" },
  { address: "0x267444d099b10fb5ed7c3cc7b7c767adca574952", why: "launchpad locker" },
  { address: "0x736d76699c26d0d966744cae304c000d471f7f35", why: "launchpad locker (V1)" },
];

/** `payout` only draws each option on the page (paid now / locked, days); it is not part of the hashed text. */
export type VoteText = { id: number; question: string; options: string[]; details: string[]; payout?: { now: number; locked: number; days: number }[]; withdrawn?: string };

/** The published votes, by their id on the contract. A draft stays here until the vote is opened on chain. */
export const VOTES: VoteText[] = [
  {
    id: 0,
    question: "How should weekly reward prizes be paid from week 3 (starting 7 December 2026)?",
    options: ["All at once, as now", "30% at once, 70% locked on HoodLock for 30 days", "50% at once, 50% locked on HoodLock for 14 days"],
    payout: [{ now: 100, locked: 0, days: 0 }, { now: 30, locked: 70, days: 30 }, { now: 50, locked: 50, days: 14 }],
    // the contract cannot cancel a vote: it stays on chain, the page shows it as withdrawn and nothing acts on it
    withdrawn: "Withdrawn on 2 December 2026: how prizes are paid stays a team decision. Votes on it are not acted on.",
    details: [
      "Weight: your $CORBEL balance at the snapshot. The contract keeps it as an Ethereum block number, because that is what a contract sees on this chain; the snapshot is the last Robinhood Chain block whose Ethereum block number is not above it, taken when the vote opens.",
      "Team wallets, pools, lockers and the burn contract do not vote and are not counted.",
      "The option with the most weight wins if at least 2% of the circulating supply votes. Below that, prizes stay as they are.",
      "The count by wallets is shown next to the count by weight; the count by weight decides.",
      "One person, one place stays the rule either way: it is a protection, not an option.",
    ],
  },
];

/** The exact text whose keccak256 goes on chain as the vote's title. */
export const voteText = (v: VoteText) => [v.question, ...v.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`), ...v.details].join("\n");
/** A vote counts when this share of the circulating supply has voted. */
export const VOTE_QUORUM = 0.02;
