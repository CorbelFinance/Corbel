import { X402_HOLDER } from "@corbel/config";
import { NETWORK, PRICES, TOOLS, USDG, holderPrices, paidCalls, paymentsOpen, payTo } from "@/lib/x402";
import { x402BurnState } from "@/lib/x402Burn";

export const dynamic = "force-dynamic";

/** GET /api/x402 → the paid tools, their prices in USDG and how to call them: the door for agents. */
export async function GET() {
  const hp = holderPrices();
  return Response.json(
    {
      open: paymentsOpen(),
      x402Version: 1,
      scheme: "exact",
      network: NETWORK,
      asset: USDG,
      payTo: payTo(),
      tools: Object.entries(PRICES).map(([id, usdg]) => ({ id, usdg, holders: hp[id], ...TOOLS[id] })),
      holders: {
        how: "A wallet that holds $CORBEL pays less per call: its tier comes from its lowest balance of the last 7 days plus locked coins. Add ?payer=<your wallet> (or an X-PAYER header) to the first call and the 402 quotes your price; the payment must be signed by that wallet. Corbel keys get the key owner's price.",
        off: X402_HOLDER.off,
        floor: X402_HOLDER.floor,
      },
      burn: await x402BurnState(),
      how: "Call a tool without payment to get a 402 with what to sign (USDG ReceiveWithAuthorization). Sign it, send it base64 in X-PAYMENT, and the answer comes once the payment is in a block.",
      key: "No signature per call: send Authorization: Bearer cm_... (a Corbel key from AI & GPUs, Credits). The same price comes out of the key owner's Credits, within the key's daily cap. An error is never charged.",
      paid: paidCalls(),
      docs: { llms: "/llms.txt", openapi: "/openapi.json", skill: "/skill.md" },
    },
    { headers: { "cache-control": "public, max-age=30" } },
  );
}
