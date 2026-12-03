import { TrackError } from "./errors.js";
import type { TrackProvider } from "./provider.js";
import { createStubProvider } from "./providers/stub.js";
import { createUspsProvider } from "./providers/usps.js";
import type { Carrier } from "./types.js";

export interface ProviderRegistry {
  /** All registered providers (configured or not). */
  list(): TrackProvider[];
  /** Providers that currently have credentials / enable flags. */
  enabled(): TrackProvider[];
  get(id: string): TrackProvider | undefined;
  /** Enabled providers that detect the given tracking number, in preference order. */
  candidatesFor(trackingNumber: string, carrier?: Carrier): TrackProvider[];
}

export interface CreateRegistryOptions {
  /**
   * Extra providers to register (e.g. future FedEx/UPS modules).
   * Only those with isConfigured() === true are used for tracking.
   * Built-in USPS is registered automatically unless already present.
   */
  providers?: TrackProvider[];
  /**
   * Include the fixture stub provider. Default: TRACK_STUB_ENABLED truthy.
   * Tests should pass includeStub: true explicitly.
   */
  includeStub?: boolean;
  /** When false, skip auto-registering the built-in USPS provider. Default: true. */
  includeUsps?: boolean;
  env?: NodeJS.ProcessEnv;
}

function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  const raw = env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

/**
 * Build the provider registry.
 * Built-in USPS (CRE-26) is registered automatically and activates when
 * USPS_CLIENT_ID + USPS_CLIENT_SECRET are set. FedEx/UPS land in CRE-24/25.
 */
export function createRegistry(options: CreateRegistryOptions = {}): ProviderRegistry {
  const env = options.env ?? process.env;
  const includeStub =
    options.includeStub ??
    (envFlag(env, "TRACK_STUB_ENABLED") || env.NODE_ENV === "test");
  const includeUsps = options.includeUsps ?? true;

  const providers: TrackProvider[] = [...(options.providers ?? [])];
  const hasUsps = providers.some((p) => p.id === "usps");
  if (includeUsps && !hasUsps) {
    providers.push(createUspsProvider({ env }));
  }
  if (includeStub) {
    providers.push(createStubProvider({ env, forceEnabled: true }));
  }

  const byId = new Map<string, TrackProvider>();
  for (const p of providers) {
    byId.set(p.id, p);
  }

  return {
    list() {
      return [...byId.values()];
    },
    enabled() {
      return [...byId.values()].filter((p) => p.isConfigured());
    },
    get(id: string) {
      return byId.get(id);
    },
    candidatesFor(trackingNumber: string, carrier?: Carrier) {
      const enabled = [...byId.values()].filter((p) => p.isConfigured());
      if (carrier) {
        return enabled.filter((p) => p.id === carrier || p.id === "stub");
      }
      return enabled.filter((p) => p.detect(trackingNumber));
    },
  };
}

export function requireEnabledProviders(registry: ProviderRegistry): TrackProvider[] {
  const enabled = registry.enabled();
  if (enabled.length === 0) {
    throw new TrackError(
      "no_provider",
      "No tracking providers are configured. Set carrier API credentials (or TRACK_STUB_ENABLED=1 for local/tests).",
      { retryable: false },
    );
  }
  return enabled;
}
