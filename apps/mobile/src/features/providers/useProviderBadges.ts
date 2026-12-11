import type { PoolView, ProviderDescriptor, ProviderInstance } from "@/api";
import { usePools, useProviders } from "@/state/queries";
import { instanceById, instanceForModel, poolById } from "./catalog";

/** Lookups for provider instances, pools, and descriptors across unified provider screens. */
export interface ProviderBadges {
  /** A provider instance by id, preferring the copy on `device` when present. */
  forInstance: (id: string, device?: string | null) => ProviderInstance | undefined;
  /** A model's non-Claude instance (e.g. ACP); undefined for Claude. */
  forModel: (model: string, driver?: string | null, device?: string | null) => ProviderInstance | undefined;
  /** A failover pool by id. */
  forPool: (id: string) => PoolView | undefined;
  descriptors: ProviderDescriptor[] | undefined;
  instances: ProviderInstance[] | undefined;
  pools: PoolView[] | undefined;
}

/** Unified provider and pool lookups backed by `useProviders` and `usePools`. */
export function useProviderBadges(enabled = true): ProviderBadges {
  const { data: providersData } = useProviders(enabled);
  const { data: poolsData } = usePools(enabled);
  return {
    forInstance: (id, device) => instanceById(providersData, id, device),
    forModel: (model, driver, device) => instanceForModel(providersData, model, driver, device),
    forPool: (id) => poolById(poolsData, id),
    descriptors: providersData?.descriptors,
    instances: providersData?.instances,
    pools: poolsData?.pools,
  };
}
