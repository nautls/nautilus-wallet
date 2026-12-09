import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import { isValidBabelContract } from "@fleet-sdk/babel-fees-plugin";
import { ERGODEX_N2T_POOL_TREE } from "../../dex/ergoDex";

export type KnownContract = "babelFee" | "ergoDexPool" | "sigmaUsdBank";

/**
 * Names the contracts the wallet itself trades with, by their whole tree. A contract matched
 * by template alone could be deployed by anyone with constants of their own. Babel Fee boxes
 * are the exception: each owner deploys their own, so only the template is shared.
 */
export function identifyContract(ergoTree: string): KnownContract | undefined {
  if (ergoTree === ERGODEX_N2T_POOL_TREE) return "ergoDexPool";
  if (ergoTree === SIGMA_USD_PARAMETERS.contract) return "sigmaUsdBank";
  if (isValidBabelContract(ergoTree)) return "babelFee";
}
