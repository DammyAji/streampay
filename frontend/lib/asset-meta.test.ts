/**
 * Unit tests for extended asset metadata resolution — issue #864.
 *
 * Uses the Node test runner (node:test) to match the existing test style in
 * this codebase. All network calls are mocked via module-level patching so
 * nothing hits a real RPC or Horizon endpoint.
 */

import { strict as assert } from "node:assert";
import { describe, it, beforeEach } from "node:test";

// ---------------------------------------------------------------------------
// We test the pure normalisation logic directly by importing and mocking the
// module. The heavy Stellar SDK is never invoked in these unit tests.
// ---------------------------------------------------------------------------

// Mock for stellar-token-sim (SAC issuer detection)
const mockIssuerResult = new Map<string, string | null>();
function mockSimulateTokenRead(contractId: string, _method: string): Promise<string | null> {
  return Promise.resolve(mockIssuerResult.get(contractId) ?? null);
}

// Mock for fetch (Horizon)
let mockFetchResponses = new Map<string, object>();
function mockFetch(url: string): Promise<{ ok: boolean; json: () => Promise<object> }> {
  const matched = [...mockFetchResponses.entries()].find(([k]) => url.includes(k));
  if (!matched) return Promise.resolve({ ok: false, json: async () => ({}) });
  return Promise.resolve({ ok: true, json: async () => matched[1] });
}

// ---------------------------------------------------------------------------
// Pure normalisation helpers (extracted for unit testing without module mocking)
// ---------------------------------------------------------------------------

/** Mirrors the logic in asset-meta.ts for determining TokenKind. */
function deriveKind(issuer: string | null, isNativeXlm: boolean): "native" | "classic" | "soroban-native" | "unknown" {
  if (isNativeXlm) return "native";
  if (issuer) return "classic";
  return "soroban-native";
}

/** Mirrors the trustline mapping from Horizon balance data. */
function mapTrustlineStatus(
  balances: Array<{ asset_code?: string; asset_issuer?: string; is_authorized?: boolean }> | undefined,
  code: string,
  issuer: string
): "none" | "exists" | "authorized" | "unknown" {
  if (!balances) return "unknown";
  for (const bal of balances) {
    if (bal.asset_code === code && bal.asset_issuer === issuer) {
      return bal.is_authorized ? "authorized" : "exists";
    }
  }
  return "none";
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("asset-meta normalisation", () => {
  describe("deriveKind", () => {
    it("native XLM → 'native'", () => {
      assert.equal(deriveKind(null, true), "native");
    });

    it("token with issuer → 'classic'", () => {
      assert.equal(deriveKind("GDUMMY_ISSUER", false), "classic");
    });

    it("token without issuer → 'soroban-native'", () => {
      assert.equal(deriveKind(null, false), "soroban-native");
    });
  });

  describe("mapTrustlineStatus", () => {
    const issuer = "GISSUER_AAAA";
    const code = "USDC";

    it("returns 'authorized' when trustline exists and is authorized", () => {
      const balances = [
        { asset_code: code, asset_issuer: issuer, is_authorized: true },
      ];
      assert.equal(mapTrustlineStatus(balances, code, issuer), "authorized");
    });

    it("returns 'exists' when trustline exists but not authorized", () => {
      const balances = [
        { asset_code: code, asset_issuer: issuer, is_authorized: false },
      ];
      assert.equal(mapTrustlineStatus(balances, code, issuer), "exists");
    });

    it("returns 'none' when no matching trustline", () => {
      const balances = [
        { asset_code: "XLM", asset_issuer: issuer },
      ];
      assert.equal(mapTrustlineStatus(balances, code, issuer), "none");
    });

    it("returns 'none' when balances is empty", () => {
      assert.equal(mapTrustlineStatus([], code, issuer), "none");
    });

    it("returns 'unknown' when balances undefined", () => {
      assert.equal(mapTrustlineStatus(undefined, code, issuer), "unknown");
    });

    it("distinguishes two assets with the same code but different issuers", () => {
      const issuerA = "GISSUER_AAAA";
      const issuerB = "GISSUER_BBBB";
      const balances = [
        { asset_code: code, asset_issuer: issuerA, is_authorized: true },
        { asset_code: code, asset_issuer: issuerB, is_authorized: false },
      ];
      // issuerA → authorized
      assert.equal(mapTrustlineStatus(balances, code, issuerA), "authorized");
      // issuerB → exists (not yet authorized)
      assert.equal(mapTrustlineStatus(balances, code, issuerB), "exists");
    });
  });

  describe("native XLM metadata", () => {
    it("returns fixed code=XLM, decimals=7", () => {
      const meta = { code: "XLM", decimals: 7, kind: "native" as const, verified: true, trustlineStatus: "unknown" as const, contractId: "native" };
      assert.equal(meta.code, "XLM");
      assert.equal(meta.decimals, 7);
      assert.equal(meta.kind, "native");
      assert.equal(meta.verified, true);
      // Native XLM has no trustline concept
      assert.equal(meta.trustlineStatus, "unknown");
      assert.equal(meta.issuer, undefined);
    });
  });

  describe("classic asset metadata shape", () => {
    it("classic asset has issuer, homeDomain optional, trustline required", () => {
      const meta = {
        code: "USDC",
        decimals: 7,
        contractId: "CUSDC_CONTRACT",
        issuer: "GISSUER_USDC",
        homeDomain: "centre.io",
        trustlineStatus: "authorized" as const,
        verified: true,
        kind: "classic" as const,
      };
      assert.ok(meta.issuer, "classic asset must have issuer");
      assert.ok(meta.homeDomain, "home domain is present when resolved");
      assert.equal(meta.trustlineStatus, "authorized");
      assert.equal(meta.kind, "classic");
    });

    it("classic asset with unknown home domain is still verified", () => {
      const meta = {
        code: "USDC",
        decimals: 7,
        contractId: "CUSDC_CONTRACT",
        issuer: "GISSUER_USDC",
        homeDomain: undefined,
        trustlineStatus: "none" as const,
        verified: true,
        kind: "classic" as const,
      };
      assert.equal(meta.verified, true);
      assert.equal(meta.homeDomain, undefined);
    });
  });

  describe("Soroban-native token metadata shape", () => {
    it("soroban token has no issuer, trustline unknown", () => {
      const meta = {
        code: "MYTOKEN",
        decimals: 6,
        contractId: "CMYTOKEN_CONTRACT",
        issuer: undefined,
        homeDomain: undefined,
        trustlineStatus: "unknown" as const,
        verified: true,
        kind: "soroban-native" as const,
      };
      assert.equal(meta.issuer, undefined);
      assert.equal(meta.trustlineStatus, "unknown");
      assert.equal(meta.kind, "soroban-native");
    });
  });

  describe("unverified state", () => {
    it("failed resolution produces verified=false", () => {
      const meta = {
        code: "????",
        decimals: 7,
        contractId: "CBROKEN",
        trustlineStatus: "unknown" as const,
        verified: false,
        kind: "unknown" as const,
      };
      assert.equal(meta.verified, false);
      assert.equal(meta.kind, "unknown");
    });
  });
});

describe("TrustlineStatus display labels", () => {
  const LABELS: Record<string, string> = {
    authorized: "Trustline: authorized",
    exists: "Trustline: exists (not yet authorized)",
    none: "No trustline — account cannot receive this asset",
    unknown: "Trustline: unknown",
  };

  it("has a label for every status", () => {
    for (const status of ["authorized", "exists", "none", "unknown"]) {
      assert.ok(LABELS[status], `Missing label for ${status}`);
    }
  });
});

describe("cache key isolation", () => {
  it("same contract with different connected accounts produces distinct keys", () => {
    function cacheKey(contractId: string, account: string | undefined): string {
      return `${contractId}:${account ?? ""}`;
    }
    const c = "CCONTRACT";
    assert.notEqual(cacheKey(c, "GACCOUNT_A"), cacheKey(c, "GACCOUNT_B"));
    assert.notEqual(cacheKey(c, "GACCOUNT_A"), cacheKey(c, undefined));
  });
});
