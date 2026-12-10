import type { EmberhutHttp } from "../http";
import type { ProviderInstance, ProviderPatch, ProvidersPage } from "../types";

export function providerEndpoints(http: EmberhutHttp) {
  return {
    /** GET /api/providers: the drivers the server knows, every instance on every device, and the devices that didn't answer. */
    list(signal?: AbortSignal): Promise<ProvidersPage> {
      return http.get<ProvidersPage>("/api/providers", undefined, { signal });
    },
    /** PATCH /api/providers/{device}/{id}: changes its label, accent or switch; answers the instance as it stands after. */
    patch(device: string, id: string, patch: ProviderPatch): Promise<ProviderInstance> {
      return http.patch<ProviderInstance>(`/api/providers/${encodeURIComponent(device)}/${encodeURIComponent(id)}`, patch);
    },
  };
}
