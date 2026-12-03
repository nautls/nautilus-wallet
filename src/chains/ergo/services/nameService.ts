import { isErgoAddress, validateAddress } from "@/chains/ergo/addresses";
import { MAINNET } from "@/constants/ergo";

/**
 * Client for Ergo Name Resolution Services, as specified by RFC-0001:
 * https://github.com/nautls/nautilus-wallet/discussions/431
 *
 * Services are untrusted third parties. Their answers are checked for shape only, never for
 * correctness, so they must always be shown as unverified.
 */

export type NameService = {
  origin: string;
  name: string;
  version: number;
  /** Which end of a name `affixes` are matched against. */
  kind: "prefix" | "suffix";
  affixes: string[];
};

export type NameResolution = {
  /** The name as the user typed it. */
  entered: string;
  /** The service's canonical form of the name. */
  name: string;
  address: string;
  service: Pick<NameService, "name" | "origin">;
};

export type ManifestErrorCode =
  "insecure" | "unreachable" | "malformed" | "network" | "version" | "claims";

export class ManifestError extends Error {
  constructor(readonly code: ManifestErrorCode) {
    super(`Name service manifest refused: ${code}`);
    this.name = "ManifestError";
  }
}

const SERVICE_ERRORS = [
  "invalid_name",
  "not_registered",
  "unresolvable",
  "expired",
  "rate_limited",
  "unavailable"
] as const;

export type ResolutionErrorCode =
  (typeof SERVICE_ERRORS)[number] | "ambiguous" | "disabled" | "failed";

export class ResolutionError extends Error {
  constructor(
    readonly code: ResolutionErrorCode,
    readonly service?: string
  ) {
    super(`Name not resolved: ${code}`);
    this.name = "ResolutionError";
  }
}

const SUPPORTED_VERSIONS = [1];
const REQUEST_TIMEOUT = 10_000;
const NON_ALPHANUMERIC = /[^0-9a-z]/;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function request(url: URL, cache: RequestCache): Promise<Response> {
  return fetch(url, {
    cache,
    credentials: "omit",
    // only the origin the user enabled may answer
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT)
  });
}

/** Reads the current manifest of the service at `url`. */
export async function fetchNameService(url: string): Promise<NameService> {
  const { origin, protocol } = new URL(url);
  if (protocol !== "https:") throw new ManifestError("insecure");

  let response: Response;
  try {
    response = await request(new URL("/.well-known/enrs", origin), "no-cache");
  } catch {
    throw new ManifestError("unreachable");
  }
  if (!response.ok) throw new ManifestError("unreachable");

  return parseManifest(origin, await response.json().catch(() => undefined));
}

function parseManifest(origin: string, manifest: unknown): NameService {
  if (!isObject(manifest) || !isText(manifest.name) || !Array.isArray(manifest.versions)) {
    throw new ManifestError("malformed");
  }

  const { name, versions, network, capabilities } = manifest;
  if (network !== (MAINNET ? "mainnet" : "testnet")) throw new ManifestError("network");

  const common = SUPPORTED_VERSIONS.filter((version) => versions.includes(version));
  if (!common.length) throw new ManifestError("version");

  const resolution = isObject(capabilities) ? capabilities.resolution : undefined;
  if (!isObject(resolution)) throw new ManifestError("claims");

  const { prefixes, suffixes } = resolution;
  if ((prefixes === undefined) === (suffixes === undefined)) throw new ManifestError("claims");

  const affixes = prefixes ?? suffixes;
  if (!Array.isArray(affixes) || !affixes.length || !affixes.every(isValidAffix)) {
    throw new ManifestError("claims");
  }

  return {
    origin,
    name: name.trim(),
    version: Math.max(...common),
    kind: prefixes === undefined ? "suffix" : "prefix",
    affixes
  };
}

/**
 * Addresses, mistyped ones included, are made of letters and digits, so a claim needs some other
 * character to never match one. Tested in lowercase, as that's how claims are matched.
 */
function isValidAffix(affix: unknown): affix is string {
  return isText(affix) && NON_ALPHANUMERIC.test(affix.toLowerCase());
}

/** Ignores case, as services may: `NEMO.ERG` belongs to the service that claims `.erg`. */
function hasAffix(kind: NameService["kind"], text: string, affix: string): boolean {
  const [a, b] = [text.toLowerCase(), affix.toLowerCase()];
  return kind === "prefix" ? a.startsWith(b) : a.endsWith(b);
}

export function claimsName(service: NameService, name: string): boolean {
  return service.affixes.some((affix) => hasAffix(service.kind, name, affix));
}

/** The services that claim `input`. An address of any network belongs to none. */
export function findNameServices(input: string, services: NameService[]): NameService[] {
  if (!input || isErgoAddress(input)) return [];
  return services.filter((service) => claimsName(service, input));
}

/** The service in `enabled`, other than `service` itself, that claims some of the same names. */
export function findConflict(
  service: NameService,
  enabled: NameService[]
): NameService | undefined {
  return enabled.find(
    (other) =>
      other.origin !== service.origin &&
      other.kind === service.kind &&
      other.affixes.some((a) =>
        service.affixes.some((b) => hasAffix(service.kind, a, b) || hasAffix(service.kind, b, a))
      )
  );
}

/** Asks `service` for the address of `name`. Throws a `ResolutionError` for any other outcome. */
export async function resolveName(service: NameService, name: string): Promise<NameResolution> {
  const url = new URL(`/v${service.version}/names/resolve`, service.origin);
  url.searchParams.set("name", name);

  let response: Response;
  let body: unknown;
  try {
    response = await request(url, "no-store");
    body = await response.json();
  } catch {
    throw new ResolutionError("failed", service.name);
  }

  if (!response.ok) throw new ResolutionError(errorCodeOf(body), service.name);
  if (
    !isObject(body) ||
    !isText(body.name) ||
    !isText(body.address) ||
    !claimsName(service, body.name) ||
    !validateAddress(body.address)
  ) {
    throw new ResolutionError("failed", service.name);
  }

  return {
    entered: name,
    name: body.name,
    address: body.address,
    service: { name: service.name, origin: service.origin }
  };
}

function errorCodeOf(body: unknown): ResolutionErrorCode {
  const code = isObject(body) && isObject(body.error) ? body.error.code : undefined;
  return SERVICE_ERRORS.find((known) => known === code) ?? "failed";
}
