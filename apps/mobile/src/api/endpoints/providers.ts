import type { EmberhutHttp } from "../http";
import type { PickerChange, PickerPage, ProviderCreate, ProviderInstance, ProviderPatch, ProvidersPage, ProviderWrite } from "../types";

/** `/api/providers/{device}/{id}`, both names escaped. */
const one = (device: string, id: string) => `/api/providers/${encodeURIComponent(device)}/${encodeURIComponent(id)}`;

export function providerEndpoints(http: EmberhutHttp) {
  return {
    /** GET /api/providers: the drivers the server knows, every instance on every device, and the devices that didn't answer. */
    list(signal?: AbortSignal): Promise<ProvidersPage> {
      return http.get<ProvidersPage>("/api/providers", undefined, { signal });
    },
    /** PATCH /api/providers/{device}/{id}: changes its label, accent or switch; answers the instance as it stands after. */
    patch(device: string, id: string, patch: ProviderPatch): Promise<ProviderInstance> {
      return http.patch<ProviderInstance>(one(device, id), patch);
    },
    /** POST /api/providers: a new instance on a device; answers it as the runner made it. */
    create(create: ProviderCreate): Promise<ProviderInstance> {
      return http.post<ProviderInstance>("/api/providers", create);
    },
    /** PUT /api/providers/{device}/{id}: its identity, configuration, secrets, environment and modes. */
    write(device: string, id: string, write: ProviderWrite): Promise<ProviderInstance> {
      return http.put<ProviderInstance>(one(device, id), write);
    },
    /** DELETE /api/providers/{device}/{id}: takes it off its device. */
    async remove(device: string, id: string): Promise<void> {
      await http.delete<unknown>(one(device, id));
    },
    /** GET /api/rooms/{id}/picker: the room's instances, models, options and modes, favourites and selection. */
    picker(room: number, signal?: AbortSignal): Promise<PickerPage> {
      return http.get<PickerPage>(`/api/rooms/${room}/picker`, undefined, { signal });
    },
    /** PUT /api/rooms/{id}/picker: a new selection or favourites list; answers the page as it stands after. */
    changePicker(room: number, change: PickerChange): Promise<PickerPage> {
      return http.put<PickerPage>(`/api/rooms/${room}/picker`, change);
    },
  };
}
