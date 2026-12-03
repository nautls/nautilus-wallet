import type { NameService } from "@/chains/ergo/services/nameService";
import { MAINNET } from "./ergo";

/** Testnet has no public relay, so users set their own. */
export const DEFAULT_RELAY_URL = MAINNET ? "https://ergo-relay.nautiluswallet.com" : "";

export const KNOWN_RELAYS: string[] = MAINNET ? [DEFAULT_RELAY_URL] : [];

export const DEFAULT_SETTINGS = {
  lastOpenedWalletId: 0,
  conversionCurrency: "usd",
  devMode: !MAINNET,
  relayUrl: DEFAULT_RELAY_URL,
  customRelays: [] as string[],
  nameServices: [] as NameService[],
  explorerUrl: MAINNET ? "https://explorer.ergoplatform.com" : "https://testnet.ergoplatform.com",
  ipfsGateway: "https://ipfs.io/ipfs/",
  hideBalances: false,
  blacklistedTokensLists: ["nsfw", "scam"],
  locale: "auto" as const,
  colorMode: "auto" as const,
  extension: { viewMode: "popup" as const },
  ledger: { transport: "webhid" as const },
  masterPasswordAlertDismissed: false
};
