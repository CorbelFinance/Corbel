// Same build as compile.cjs, with a native solc binary instead of solcjs:
//   node contracts/compile-native.cjs <path-to-solc-0.8.26> contracts/TrustSim.sol src/trustSimBytecode.ts
const { execFileSync } = require("child_process");
const fs = require("fs");
const [solc, srcPath, outPath] = process.argv.slice(2);
const input = { language: "Solidity", sources: { "TrustSim.sol": { content: fs.readFileSync(srcPath, "utf8") } }, settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "paris", outputSelection: { "*": { "*": ["evm.deployedBytecode.object", "abi"] } } } };
const version = execFileSync(solc, ["--version"]).toString().split("\n").find((l) => l.startsWith("Version"))?.replace("Version: ", "").trim();
const out = JSON.parse(execFileSync(solc, ["--standard-json"], { input: JSON.stringify(input), maxBuffer: 64 << 20 }).toString());
for (const e of out.errors || []) console.error(e.severity, e.formattedMessage.split("\n").slice(0, 3).join(" | "));
const c = out.contracts?.["TrustSim.sol"]?.TrustSim;
if (!c) process.exit(1);
fs.writeFileSync(outPath, `/** Generated from contracts/TrustSim.sol with solc ${version} (optimizer 200, viaIR, evm paris). Do not edit. */\nexport const TRUST_SIM_RUNTIME = "0x${c.evm.deployedBytecode.object}" as const;\nexport const TRUST_SIM_ABI = ${JSON.stringify(c.abi)} as const;\n`);
console.log("runtime bytes", c.evm.deployedBytecode.object.length / 2, "solc", version);
