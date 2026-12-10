import type { ProviderCreate, ProviderDescriptor, ProviderInstance, ProviderWrite } from "@/api/types.ts";
import { put, type ProvidersSource } from "./providersStore.ts";

const live = (src: ProvidersSource) => (src.preview ? null : src.client);
const secretKeys = (d: ProviderDescriptor | undefined) => (d?.fields ?? []).filter((f) => f.control === "secret").map((f) => f.key);
const preview = () => import("@/state/previewProviders.ts");

/** Adds an instance on its device (`POST /api/providers`) and puts it in the providers page. */
export async function createProvider(src: ProvidersSource, create: ProviderCreate, d?: ProviderDescriptor): Promise<ProviderInstance> {
  const client = live(src);
  const made = client ? await client.createProvider(create) : (await preview()).previewWrite(create, create, secretKeys(d));
  put(made);
  return made;
}

/** Rewrites an instance's settings (`PUT`) and keeps what the device stored. */
export async function writeProvider(
  src: ProvidersSource,
  i: ProviderInstance,
  write: ProviderWrite,
  d?: ProviderDescriptor,
): Promise<void> {
  const client = live(src);
  put(client ? await client.putProvider(i.device, i.id, write) : (await preview()).previewWrite(i, write, secretKeys(d)));
}

/** Removes an instance from its device (`DELETE`) and from the page. */
export async function removeProvider(src: ProvidersSource, i: ProviderInstance): Promise<void> {
  await live(src)?.deleteProvider(i.device, i.id);
  put(i, true);
}
