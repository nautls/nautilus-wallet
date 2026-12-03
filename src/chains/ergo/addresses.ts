import { last } from "@fleet-sdk/common";
import { ErgoAddress } from "@fleet-sdk/core";
import { NETWORK, P2PK_TREE_PREFIX } from "@/constants/ergo";
import { ErgoBoxCandidate } from "@/types/connector";

export function getChangeAddress(
  outputs: ErgoBoxCandidate[],
  ownAddresses: string[]
): string | undefined {
  const addresses = outputs
    .filter((o) => o.ergoTree.startsWith(P2PK_TREE_PREFIX))
    .map((o) => addressFromErgoTree(o.ergoTree))
    .filter((a) => ownAddresses.includes(a));

  if (addresses.length) return last(addresses);
}

export function addressFromPk(pk: string) {
  return ErgoAddress.fromPublicKey(pk, NETWORK).toString();
}

export function addressFromErgoTree(ergoTree: string) {
  return ErgoAddress.fromErgoTree(ergoTree, NETWORK).toString();
}

/** Whether `text` is an Ergo address of any network. */
export function isErgoAddress(text: string): boolean {
  try {
    return ErgoAddress.validate(text);
  } catch {
    return false; // it throws on characters outside Base58
  }
}

export function validateAddress(address: string): boolean {
  return isErgoAddress(address) && ErgoAddress.getNetworkType(address) === NETWORK;
}
