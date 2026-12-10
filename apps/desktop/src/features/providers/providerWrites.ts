import type { EmberhutApiClient } from "@/api/client.ts";
import type {
  AcpRegistryPage,
  ProviderCreate,
  ProviderDescriptor,
  ProviderInstance,
  ProviderWrite,
  RegistryInstallReply,
  RegistryInstallRequest,
  RegistryUpdateRequest,
} from "@/api/types.ts";
import { put, type ProvidersSource } from "./providersStore.ts";

const live = (src: ProvidersSource) => (src.preview ? null : src.client);
const secretKeys = (d: ProviderDescriptor | undefined) => (d?.fields ?? []).filter((f) => f.control === "secret").map((f) => f.key);
const preview = () => import("@/state/previewProviders.ts");

async function registryWrite<R extends { approvalId?: number }>(
  src: ProvidersSource,
  req: R,
  send: (client: EmberhutApiClient, body: R) => Promise<RegistryInstallReply>,
  mock: (m: typeof import("@/state/previewProviders.ts")) => ProviderInstance,
): Promise<ProviderInstance> {
  const client = live(src);
  let reply: RegistryInstallReply = client ? await send(client, req) : { status: "installed", instance: mock(await preview()) };
  if (client && reply.status === "approval_required" && reply.approval) {
    await client.decideApproval(reply.approval.id, "approve", reply.approval.payloadHash);
    reply = await send(client, { ...req, approvalId: reply.approval.id });
  }
  if (!reply.instance) throw new Error("Failed.");
  put(reply.instance);
  return reply.instance;
}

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

/** Searches the ACP Registry on `device` (or Preview Mode's catalog). */
export const searchAcpRegistry = (src: ProvidersSource, q?: string, device?: string, signal?: AbortSignal): Promise<AcpRegistryPage> => {
  const c = live(src);
  return c
    ? c.getAcpRegistry({ q: q?.trim() || undefined, device: device || undefined }, signal)
    : preview().then((m) => m.previewRegistryPage(q));
};

/** Installs an ACP Registry agent on `device`, approving the owner Proof request when returned. */
export function installRegistryProvider(src: ProvidersSource, device: string, req: RegistryInstallRequest): Promise<ProviderInstance> {
  return registryWrite(
    src,
    req,
    (c, b) => c.installRegistryProvider(device, b),
    (m) => m.previewInstallRegistry(device, req),
  );
}

/** Updates an installed ACP Registry instance, approving the owner Proof request when returned. */
export function updateRegistryProvider(
  src: ProvidersSource,
  instance: ProviderInstance,
  req: RegistryUpdateRequest,
): Promise<ProviderInstance> {
  return registryWrite(
    src,
    req,
    (c, b) => c.updateRegistryProvider(instance.device, instance.id, b),
    (m) => m.previewUpdateRegistry(instance, req),
  );
}
