import type { ProviderDescriptor, ProviderInstance } from "@/api";
import { useProviders } from "@/state/queries";
import { instanceById, instanceForModel } from "./catalog";

/** What a row's badge is looked up by. */
export interface ProviderBadges {
  /** A Claude account's instance (its id is the account's), the one on `device` first. */
  forAccount: (id: string, device?: string | null) => ProviderInstance | undefined;
  /** A model's instance: the ACP agent's for a Gemini model; none for a Claude one (its account says). */
  forModel: (model: string, provider?: string | null, device?: string | null) => ProviderInstance | undefined;
  /** The server's descriptors, once read: what decides which driver a model runs on. */
  descriptors: ProviderDescriptor[] | undefined;
}

/** The badges for account and model rows; until the providers are read (or on an older server) none shows. */
export function useProviderBadges(enabled = true): ProviderBadges {
  const { data } = useProviders(enabled);
  return {
    forAccount: (id, device) => instanceById(data, id, device),
    forModel: (model, provider, device) => instanceForModel(data, model, provider, device),
    descriptors: data?.descriptors,
  };
}
