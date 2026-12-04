/** CorbelVerdicts on Robinhood Chain: signed token checks anyone can post and any contract can read. */
export const VERDICTS = {
  address: "0xE0849932FaCeBA34AE635Eb3784929eBa2bEB812",
  tx: "0xfe794ceeef44d25a1f3628d7b455ef77017ef9ca134ca7bc4433a1abca417087",
  block: 129763480,
  signer: "0xd8F114Acf4Fd6577ff6f0D3184c9fC2A3afA7088",
  owner: "0x120D6e25cfD88BB2284fc7ba0ECB09d3ebB8C55C",
} as const;

export const VERDICTS_ABI = [
  "function postVerdict(address token, uint8 score, uint8 result, uint32 failed, uint64 checkedBlock, uint64 issuedAt, uint8 v, bytes32 r, bytes32 s)",
  "function verdictOf(address token, uint256 maxAge) view returns ((uint8 score, uint8 result, uint32 failed, uint64 checkedBlock, uint64 issuedAt, address signer) v, bool fresh)",
] as const;

export const VERDICTS_READ = `interface ICorbelVerdicts {
  struct Verdict { uint8 score; uint8 result; uint32 failed;
    uint64 checkedBlock; uint64 issuedAt; address signer; }
  function verdictOf(address token, uint256 maxAge)
    external view returns (Verdict memory v, bool fresh);
}

(ICorbelVerdicts.Verdict memory v, bool fresh) =
  ICorbelVerdicts(${VERDICTS.address}).verdictOf(token, 1 days);
require(fresh && v.result == 1, "token not checked or failed");`;
