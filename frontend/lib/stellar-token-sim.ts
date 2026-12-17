/**
 * Minimal Soroban simulation helper for token contract reads.
 * Used by asset-meta.ts to detect classic SAC assets (via the `issuer` method).
 *
 * This is a separate module so the heavy simulation path is only imported
 * when extended metadata resolution is triggered, keeping the main stellar.ts
 * bundle unaffected.
 */
import {
  Account,
  Networks,
  rpc,
  scValToNative,
  TransactionBuilder,
  Contract,
} from "@stellar/stellar-sdk";

const RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL ||
  "https://soroban-testnet.stellar.org";
const NETWORK =
  process.env.NEXT_PUBLIC_NETWORK === "PUBLIC"
    ? Networks.PUBLIC
    : Networks.TESTNET;

const DUMMY_SOURCE = new Account(
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  "0"
);

/**
 * Simulates a zero-argument read on a token contract.
 * Returns the decoded string value, or null on any failure (including
 * "method not found", which is how non-SAC tokens present).
 */
export async function simulateTokenRead(
  contractId: string,
  method: string
): Promise<string | null> {
  try {
    const server = new rpc.Server(RPC_URL);
    const tx = new TransactionBuilder(DUMMY_SOURCE, {
      fee: "100",
      networkPassphrase: NETWORK,
    })
      .addOperation(new Contract(contractId).call(method))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return null;
    if (!sim.result?.retval) return null;
    const val = scValToNative(sim.result.retval);
    if (typeof val === "string" && val.trim()) return val.trim();
    return null;
  } catch {
    return null;
  }
}
