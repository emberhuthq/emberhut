import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { AppState } from "react-native";
import {
  ApiError,
  followRoomLive,
  type AcpRegistryQuery,
  type AgentChange,
  type ApprovalsQuery,
  type Approver,
  type ApproverChange,
  type BuiltinAiUpdate,
  type ChatMsg,
  type EmberModelChange,
  type FocusConfigUpdate,
  type PinMessageReply,
  type PinnedMessage,
  type PoliciesRequest,
  type PickerChange,
  type PickerPage,
  type ProviderCreate,
  type ProviderInstance,
  type ProviderPatch,
  type ProvidersPage,
  type ProviderWrite,
  type RegistryInstallReply,
  type RegistryInstallRequest,
  type RegistryUpdateRequest,
  type RoomAccountChange,
  type RoomContextUsage,
  type RoomNotificationPage,
  type RoomNotificationPatch,
  type RoomTargetChange,
  type TasksModelChange,
  type EmberhutState,
  type NewTaskView,
  type SettingsChange,
  type TaskQueryRequest,
  type TasksQuery,
  type TaskViewPatch,
  type TrustedRequestersPage,
} from "@/api";
import { isOlderServer } from "@/features/diary/store";
import { renameEmber, type RenameOutcome } from "@/features/ember/name";
import { applyChange } from "@/features/ember/picker";
import { applyOptimistic, replaceInstance, rollback } from "@/features/providers/list";
import { resolveHomeDeviceName } from "@/features/machines/huts";
import { inBackground } from "@/log";
import { syncRoomNotificationChannels, syncRoomNotificationChannelsFromState } from "@/push/native";
import {
  api,
  chatStore,
  connectionStore,
  diaryStore,
  liveStore,
  prefsStore,
  roomNotificationsStore,
  sessionStore,
  talkStore,
  themeStore,
} from "@/services";
import { delivered } from "./talk";
import { clearPolledRoomLive, reconcilePolledState } from "./live";
import { usePrefs, useServerInUse, useSession } from "./hooks";
import { normalizeAcpRegistryQuery, queryKeys } from "./query";
import { applyRoomNotificationsToState } from "./roomNotifications";

const pollMs = 3_000;
/** While failing: quiet retries a second apart. */
const retryMs = 1_000;

/**
 * A room's state, polled every 3 s while the app is in front; its chat joins the room's held chat. Without a room, the
 * room on screen, followed as it changes: every page and the tab badge then read the one same state.
 */
export function useEmberhutState(asked?: number) {
  const onScreen = usePrefs((s) => s.room);
  const room = asked ?? onScreen;
  // Nothing to ask before secure storage is read, or before there is a server at all.
  const ready = useSession((s) => s.status !== "starting" && s.serverUrl !== null);
  return useQuery<EmberhutState>({
    queryKey: queryKeys.state(room),
    enabled: ready,
    retry: false,
    refetchInterval: (query) => (query.state.status === "error" ? retryMs : pollMs),
    queryFn: async ({ signal }): Promise<EmberhutState> => {
      try {
        const raw = await api.state.get({ room, looking: AppState.currentState === "active", signal });
        const state = reconcilePolledState(liveStore.getState(), room, raw);
        connectionStore.getState().noteSuccess();
        chatStore.getState().hold(room, state.chat);
        chatStore.getState().syncPinned(room, new Set((state.pinned ?? []).map((entry) => entry.id)));
        themeStore.getState().noteState(state.theme);
        roomNotificationsStore.getState().hydrateFromState(state);
        inBackground(syncRoomNotificationChannelsFromState(state), "queries: syncAndroidChannels");
        return state;
      } catch (cause) {
        if (!signal.aborted)
          connectionStore.getState().noteFailure(cause instanceof ApiError && !cause.unreachable ? cause.message : "Can't reach Emberhut");
        throw cause;
      }
    },
  });
}

/** One task's page; a live one asks again every 4 s. */
export function useTask(id: number, live = false) {
  return useQuery({
    queryKey: queryKeys.task(id),
    queryFn: ({ signal }) => api.tasks.get(id, signal),
    refetchInterval: live ? 4_000 : false,
  });
}

/** Tasks from the server's whole list; `enabled` false asks nothing yet (a search not typed, a fold not opened). */
export function useTasks(query: TasksQuery, enabled = true) {
  return useQuery({ queryKey: queryKeys.tasks(query), queryFn: () => api.tasks.list(query), enabled });
}

/**
 * The tasks a filter keeps, sorted, with each value's count (POST /api/tasks/query); asked again every 10 s while
 * `enabled`, the last answer kept on screen while a changed filter is asked. A 404 (an older server) isn't asked again.
 */
export function useTaskQuery(request: TaskQueryRequest, enabled = true) {
  return useQuery({
    queryKey: queryKeys.taskQuery(request),
    queryFn: ({ signal }) => api.taskViews.query(request, signal),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (enabled && !notThere(q.state.error) ? 10_000 : false),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/**
 * Typed words read as a filter to offer (POST /api/tasks/parse): `quick` reads known words at once, the other asks the
 * assistant's model, which can take ten seconds. Nothing is asked for empty words; an answer is kept for the same words.
 */
export function useTaskParse(text: string, quick: boolean) {
  return useQuery({
    queryKey: queryKeys.taskParse(text, quick),
    queryFn: ({ signal }) => api.taskViews.parse(text, quick, signal),
    enabled: text.trim() !== "",
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Saves, changes or drops a saved view; then the states (which carry the views and their counts) are fetched again. */
export function useTaskViewChange() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: queryKeys.allStates });
  return {
    save: useMutation({ mutationFn: (view: NewTaskView) => api.taskViews.save(view), onSettled: settle }),
    change: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: TaskViewPatch }) => api.taskViews.change(id, patch),
      onSettled: settle,
    }),
    drop: useMutation({ mutationFn: (id: string) => api.taskViews.drop(id), onSettled: settle }),
  };
}

export const useHasServer = () => useSession((s) => s.status !== "starting" && s.serverUrl !== null);

export function useFacts() {
  const hasServer = useHasServer();
  return useQuery({ queryKey: queryKeys.facts, queryFn: () => api.settings.facts(), enabled: hasServer });
}

/**
 * The diary: what waits on this phone is sent, then the notes are read as the server has them (the screens show the
 * diary store's book, which holds both). Asked as the diary or a quick note opens, and on a pull; a 404 (a server on
 * older code, without the diary) isn't asked again until the screen opens again.
 */
export function useNotes() {
  const hasServer = useHasServer();
  return useQuery({
    queryKey: queryKeys.notes,
    queryFn: () => diaryStore.getState().sync(),
    enabled: hasServer,
    staleTime: 0,
    retry: (failures, error) => !isOlderServer(error) && failures < 2,
  });
}

export function useSwitches() {
  const hasServer = useHasServer();
  return useQuery({ queryKey: queryKeys.switches, queryFn: () => api.settings.switches(), enabled: hasServer });
}

/** The model provider saved for the agent; `enabled` false asks nothing (not signed in). */
export function useAgentProvider(enabled = true) {
  return useQuery({ queryKey: queryKeys.agentProvider, queryFn: ({ signal }) => api.agentProvider.provider(signal), enabled });
}

/** The ember's model: the default, every room's, the options; `enabled` false asks nothing yet (a picker not open). */
export function useEmberModel(enabled = true) {
  return useQuery({ queryKey: queryKeys.emberModel, queryFn: ({ signal }) => api.ember.model(signal), enabled });
}

/**
 * Changes the default model, or a room's (`choice: null`: back to the default). The answer is how everything stands
 * after; the states are fetched again so each room's header shows its model.
 */
export function useChooseModel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: EmberModelChange) => api.ember.chooseModel(change),
    onSuccess: (model) => client.setQueryData(queryKeys.emberModel, model),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.emberModel }),
      ]),
  });
}

/** Whether Focus is on, and how it stands (`GET /api/plugins/focus/config`). */
export function useFocusConfig(enabled = true) {
  return useQuery({ queryKey: queryKeys.focusConfig, queryFn: ({ signal }) => api.focus.config(signal), enabled });
}

/** Turns Focus on or off; the answer is how it stands after. */
export function useSetFocusConfig() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (update: FocusConfigUpdate) => api.focus.setConfig(update),
    onSuccess: (config) => client.setQueryData(queryKeys.focusConfig, config),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.focusConfig }),
  });
}

/** How the built-in services run (`GET /api/settings/builtin-ai`). */
export function useBuiltinAi(enabled = true) {
  return useQuery({ queryKey: queryKeys.builtinAi, queryFn: ({ signal }) => api.settings.builtinAi(signal), enabled });
}

/** Saves how the built-in services run; Focus's status follows it, so it is read again too. */
export function useSetBuiltinAi() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (update: BuiltinAiUpdate) => api.settings.setBuiltinAi(update),
    onSuccess: (view) => client.setQueryData(queryKeys.builtinAi, view),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.builtinAi }),
        client.invalidateQueries({ queryKey: queryKeys.focusConfig }),
      ]),
  });
}

/** Has the built-in AI read a sample message: with `update` unsaved, or with what is saved. */
export function useTestBuiltinAi() {
  return useMutation({ mutationFn: (update?: BuiltinAiUpdate) => api.settings.testBuiltinAi(update) });
}

/** The tasks' model: the default for coding tasks and sessions, and the options; `enabled` false asks nothing yet. */
export function useTasksModel(enabled = true) {
  return useQuery({ queryKey: queryKeys.tasksModel, queryFn: ({ signal }) => api.ember.tasksModel(signal), enabled });
}

/** Changes the tasks' model (`choice: null`: each runner's own default); the answer is how it stands after. */
export function useChooseTasksModel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: TasksModelChange) => api.ember.chooseTasksModel(change),
    onSuccess: (model) => client.setQueryData(queryKeys.tasksModel, model),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.tasksModel }),
  });
}

/**
 * Every provider instance on every device, with its health; `enabled` false asks nothing yet. A server without
 * `/api/providers` (404) isn't asked again: the badges then fall back to what the older routes say.
 */
export function useProviders(enabled = true) {
  const hasServer = useHasServer();
  return useQuery({
    queryKey: queryKeys.providers,
    queryFn: ({ signal }) => api.providers.list(signal),
    enabled: enabled && hasServer,
    staleTime: 30_000,
    retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 2,
  });
}

/** A change to one provider instance: which, and what. */
export interface ProviderChange {
  device: string;
  id: string;
  patch: ProviderPatch;
}

const providerPatchKey = ["providers", "patch"] as const;

/**
 * Changes a provider instance (its switch, label or accent): shown at once, the server's answer kept, and on a refusal
 * only what this change touched goes back. The list is read again once the last change in flight settles.
 */
export function usePatchProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: providerPatchKey,
    mutationFn: ({ device, id, patch }: ProviderChange) => api.providers.patch(device, id, patch),
    onMutate: async ({ device, id, patch }) => {
      await client.cancelQueries({ queryKey: queryKeys.providers });
      const page = client.getQueryData<ProvidersPage>(queryKeys.providers);
      if (!page) return { before: undefined };
      const { next, before } = applyOptimistic(page, device, id, patch);
      client.setQueryData(queryKeys.providers, next);
      return { before };
    },
    onError: (_error, { patch }, context) => {
      client.setQueryData<ProvidersPage>(queryKeys.providers, (page) => (page ? rollback(page, context?.before, patch) : page));
    },
    onSuccess: (instance) => {
      client.setQueryData<ProvidersPage>(queryKeys.providers, (page) => (page ? replaceInstance(page, instance) : page));
    },
    onSettled: () => {
      if (client.isMutating({ mutationKey: providerPatchKey }) <= 1) {
        return client.invalidateQueries({ queryKey: queryKeys.providers });
      }
    },
  });
}

/** Puts a new or changed instance in the cached list (added last when it isn't there), so the screens show it at once. */
function keepInstance(page: ProvidersPage | undefined, instance: ProviderInstance): ProvidersPage | undefined {
  if (!page) return page;
  const listed = page.instances.some((i) => i.device === instance.device && i.id === instance.id);
  return listed ? replaceInstance(page, instance) : { ...page, instances: [...page.instances, instance] };
}

/** After a provider is added, changed or removed: the list and every room's picker are read again. */
function providersChanged(client: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.providers }),
    client.invalidateQueries({ queryKey: queryKeys.allPickers }),
  ]);
}

/** Adds a provider instance on a device (`POST /api/providers`). */
export function useCreateProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (create: ProviderCreate) => api.providers.create(create),
    onSuccess: (instance) => client.setQueryData<ProvidersPage>(queryKeys.providers, (page) => keepInstance(page, instance)),
    onSettled: () => providersChanged(client),
  });
}

/** A whole write to one instance: which, and what. */
export interface ProviderWriteChange {
  device: string;
  id: string;
  write: ProviderWrite;
}

/** Changes an instance's identity, configuration, secrets or environment (`PUT /api/providers/{device}/{id}`). */
export function useWriteProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ device, id, write }: ProviderWriteChange) => api.providers.write(device, id, write),
    onSuccess: (instance) => client.setQueryData<ProvidersPage>(queryKeys.providers, (page) => keepInstance(page, instance)),
    onSettled: () => providersChanged(client),
  });
}

/** Takes an instance off its device (`DELETE /api/providers/{device}/{id}`). */
export function useRemoveProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ device, id }: { device: string; id: string }) => api.providers.remove(device, id),
    onSuccess: (_none, { device, id }) =>
      client.setQueryData<ProvidersPage>(queryKeys.providers, (page) =>
        page ? { ...page, instances: page.instances.filter((i) => !(i.device === device && i.id === id)) } : page,
      ),
    onSettled: () => providersChanged(client),
  });
}

/** Host-compatible ACP Registry catalog (`GET /api/acp-registry`). */
export function useAcpRegistry(query: AcpRegistryQuery = {}, enabled = true) {
  const hasServer = useHasServer();
  const normalized = normalizeAcpRegistryQuery(query);
  return useQuery({
    queryKey: queryKeys.acpRegistry(normalized),
    queryFn: ({ signal }) => api.providers.registry(normalized, signal),
    enabled: enabled && hasServer,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 2,
  });
}

/** Runs a Proof-gated registry install/update: approves an `install_agent` request as owner and retries with `approvalId`. */
export async function runWithInstallApproval<TBody extends { approvalId?: number }>(
  send: (body: TBody) => Promise<RegistryInstallReply>,
  approve: (id: number, payloadHash: string) => Promise<unknown>,
  body: TBody,
): Promise<ProviderInstance> {
  const first = await send(body);
  if (first.status === "installed" && first.instance) return first.instance;
  if (first.status !== "approval_required" || !first.approval) {
    throw new Error("Installation requires owner approval.");
  }
  if (body.approvalId !== undefined) {
    throw new Error("Approval was not accepted.");
  }
  const approvalId = first.approval.id;
  await approve(approvalId, first.approval.payloadHash);
  const second = await send({ ...body, approvalId });
  if (second.status !== "installed" || !second.instance) {
    throw new Error("Installation did not complete.");
  }
  return second.instance;
}

export interface RegistryInstallChange {
  device: string;
  request: RegistryInstallRequest;
}

export interface RegistryUpdateChange {
  device: string;
  id: string;
  request: RegistryUpdateRequest;
}

/** Installs an ACP Registry agent on a runner, approving its owner-only Proof `install_agent` request. */
export function useInstallRegistryProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ device, request }: RegistryInstallChange) =>
      runWithInstallApproval(
        (body) => api.providers.installRegistry(device, body),
        (id, payloadHash) => api.approvals.decide(id, "approve", payloadHash),
        request,
      ),
    onSuccess: (instance) => client.setQueryData<ProvidersPage>(queryKeys.providers, (page) => keepInstance(page, instance)),
    onSettled: () => providersChanged(client),
  });
}

/** Updates a registry-installed provider on a runner, approving its owner-only Proof `install_agent` request. */
export function useUpdateRegistryProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ device, id, request }: RegistryUpdateChange) =>
      runWithInstallApproval(
        (body) => api.providers.updateRegistry(device, id, body),
        (approvalId, payloadHash) => api.approvals.decide(approvalId, "approve", payloadHash),
        request,
      ),
    onSuccess: (instance) => client.setQueryData<ProvidersPage>(queryKeys.providers, (page) => keepInstance(page, instance)),
    onSettled: () => providersChanged(client),
  });
}

/** `room`'s model picker; a server without it (404) isn't asked again, and the older model list shows instead. */
export function usePicker(room: number, enabled = true) {
  const hasServer = useHasServer();
  return useQuery({
    queryKey: queryKeys.picker(room),
    queryFn: ({ signal }) => api.providers.picker(room, signal),
    enabled: enabled && hasServer,
    staleTime: 15_000,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Picks a model, an option or a mode, or stars one, in `room`: shown at once, put back if the server refuses. */
export function useChangePicker(room: number) {
  const client = useQueryClient();
  const key = queryKeys.picker(room);
  return useMutation({
    mutationFn: (change: PickerChange) => api.providers.changePicker(room, change),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<PickerPage>(key);
      if (before) client.setQueryData<PickerPage>(key, applyChange(before, change));
      return { before };
    },
    onError: (_error, _change, context) => {
      if (context?.before) client.setQueryData(key, context.before);
    },
    onSuccess: (page) => client.setQueryData(key, page),
    onSettled: () =>
      Promise.all([client.invalidateQueries({ queryKey: queryKeys.allStates }), client.invalidateQueries({ queryKey: key })]),
  });
}

/** `room`'s execution target, huts, and unavailable models (`GET /api/rooms/{id}/target`). */
export function useRoomTarget(room: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.roomTarget(room),
    queryFn: ({ signal }) => api.ember.roomTarget(room, signal),
    enabled,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Updates `room`'s execution target or asks to answer waiting messages on the server once. */
export function useSetRoomTarget(room: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: RoomTargetChange) => api.ember.setRoomTarget(room, change),
    onSuccess: (page) => client.setQueryData(queryKeys.roomTarget(room), page),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.roomTarget(room) }),
      ]),
  });
}

/** `room`'s account, live usage meters, or provider status (`GET /api/rooms/{id}/account`). */
export function useRoomAccount(room: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.roomAccount(room),
    queryFn: ({ signal }) => api.ember.roomAccount(room, signal),
    enabled,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Pins `room` to an account id or reverts to the workspace default (`POST /api/rooms/{id}/account`). */
export function useSetRoomAccount(room: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: RoomAccountChange) => api.ember.setRoomAccount(room, change),
    onSuccess: (page) => client.setQueryData(queryKeys.roomAccount(room), page),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.roomAccount(room) }),
      ]),
  });
}

/** Per-room notification preferences (`GET /api/rooms/{id}/notifications`). */
export function useRoomNotifications(room: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.roomNotifications(room),
    queryFn: async ({ signal }) => {
      const page = await api.roomNotifications.getRoomNotifications(room, signal);
      roomNotificationsStore.getState().applyUpdate(page);
      return page;
    },
    enabled,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Updates `room`'s notification preferences (`PATCH /api/rooms/{id}/notifications`) and syncs caches immediately. */
export function usePatchRoomNotifications(room: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: RoomNotificationPatch) => api.roomNotifications.patchRoomNotifications(room, patch),
    onSuccess: (page) => {
      roomNotificationsStore.getState().applyUpdate(page);
      client.setQueryData(queryKeys.roomNotifications(room), page);
      client.setQueriesData<EmberhutState>({ queryKey: queryKeys.allStates }, (prev) => applyRoomNotificationsToState(prev, page));
      const roomRow = client
        .getQueriesData<EmberhutState>({ queryKey: queryKeys.allStates })
        .flatMap(([, s]) => s?.rooms ?? [])
        .find((r) => r.id === page.room);
      inBackground(
        syncRoomNotificationChannels([{ id: page.room, name: roomRow?.name ?? `Room ${page.room}`, notifications: page.notifications }]),
        "queries: syncRoomNotificationChannel",
      );
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.roomNotifications(room) }),
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
      ]),
  });
}

/** Switches the global workspace default Claude account (`"auto"` or pinned id). */
export function useUseAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (account: string) => api.settings.useAccount(account),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.allRoomAccounts }),
      ]),
  });
}

/** Takes an account off a device, or every device (`DELETE /api/accounts/{id}`); its CLI login folder stays on disk. */
export function useRemoveAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, machine }: { id: string; machine?: string }) => api.settings.removeAccount(id, machine),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.allRoomAccounts }),
        client.invalidateQueries({ queryKey: queryKeys.machines }),
      ]),
  });
}

/** Triggers a live usage check on the server (`POST /api/usage/check`). */
export function useCheckUsage() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.settings.checkUsage(),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.allRoomAccounts }),
      ]),
  });
}

/** Lazy trace fetch for an expanded assistant answer (`GET /api/messages/{id}/trace`). */
export function useMessageTrace(id: number, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.messageTrace(id),
    queryFn: ({ signal }) => api.chat.messageTrace(id, signal),
    enabled,
    staleTime: Infinity,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

function optimisticPinnedSummary(message: ChatMsg): PinnedMessage {
  const oneLine = message.text.replace(/\s+/g, " ").trim();
  const preview = oneLine.length > 160 ? `${oneLine.slice(0, 159)}…` : oneLine;
  const media = message.files?.find((file) => file.kind !== "file") ?? message.files?.[0] ?? null;
  const now = new Date().toISOString();
  return {
    id: message.id,
    mine: message.mine,
    at: message.at ?? now,
    pinnedAt: now,
    text: preview,
    file: media,
  };
}

/** Pin or unpin messages in `room` with optimistic state + chatStore synchronization. */
export function useMessagePin(room: number) {
  const client = useQueryClient();

  const applyAuthoritative = (reply: PinMessageReply) => {
    const ids = new Set(reply.pinned.map((entry) => entry.id));
    chatStore.getState().syncPinned(reply.room, ids);
    client.setQueryData<EmberhutState>(queryKeys.state(reply.room), (old) => (old ? { ...old, pinned: reply.pinned } : old));
  };

  const pin = useMutation({
    mutationFn: (message: ChatMsg) => api.chat.pinMessage(message.id),
    onMutate: async (message) => {
      if (message.event) {
        return { prevState: undefined as EmberhutState | undefined, prevPinned: Boolean(message.pinned) };
      }
      await client.cancelQueries({ queryKey: queryKeys.state(room) });
      const prevState = client.getQueryData<EmberhutState>(queryKeys.state(room));
      const prevPinned = Boolean(message.pinned);
      chatStore.getState().setPinned(room, message.id, true);
      client.setQueryData<EmberhutState>(queryKeys.state(room), (old) => {
        if (!old) return old;
        const existing = old.pinned ?? [];
        if (existing.some((entry) => entry.id === message.id)) return old;
        return { ...old, pinned: [optimisticPinnedSummary(message), ...existing] };
      });
      return { prevState, prevPinned };
    },
    onError: (_error, message, ctx) => {
      if (!ctx) return;
      chatStore.getState().setPinned(room, message.id, ctx.prevPinned);
      if (ctx.prevState !== undefined) {
        client.setQueryData(queryKeys.state(room), ctx.prevState);
      }
    },
    onSuccess: applyAuthoritative,
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.state(room) }),
  });

  const unpin = useMutation({
    mutationFn: (messageId: number) => api.chat.unpinMessage(messageId),
    onMutate: async (messageId) => {
      await client.cancelQueries({ queryKey: queryKeys.state(room) });
      const prevState = client.getQueryData<EmberhutState>(queryKeys.state(room));
      const prevHeld = chatStore.getState().chats[room]?.find((m) => m.id === messageId);
      const prevPinned = Boolean(prevHeld?.pinned ?? prevState?.pinned?.some((entry) => entry.id === messageId));
      chatStore.getState().setPinned(room, messageId, false);
      client.setQueryData<EmberhutState>(queryKeys.state(room), (old) => {
        if (!old) return old;
        const existing = old.pinned ?? [];
        return { ...old, pinned: existing.filter((entry) => entry.id !== messageId) };
      });
      return { prevState, prevPinned };
    },
    onError: (_error, messageId, ctx) => {
      if (!ctx) return;
      chatStore.getState().setPinned(room, messageId, ctx.prevPinned);
      if (ctx.prevState !== undefined) {
        client.setQueryData(queryKeys.state(room), ctx.prevState);
      }
    },
    onSuccess: applyAuthoritative,
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.state(room) }),
  });

  return { pin, unpin };
}

export function useEnvironments() {
  const hasServer = useHasServer();
  return useQuery({
    queryKey: queryKeys.environments,
    queryFn: () => api.settings.environments(),
    enabled: hasServer,
    refetchInterval: 10_000,
  });
}

const notThere = (error: unknown) => error instanceof ApiError && error.status === 404;

function cacheHomeName(machines: Parameters<typeof resolveHomeDeviceName>[0]): void {
  if (!machines || machines.length === 0) return;
  const session = sessionStore.getState();
  const resolved = resolveHomeDeviceName(machines, {
    homeMachineId: session.machineId,
    serverHost: session.serverUrl,
    cachedName: prefsStore.getState().homeDeviceName,
  });
  if (resolved && prefsStore.getState().homeDeviceName !== resolved) {
    prefsStore.getState().setHomeDeviceName(resolved);
  }
}

/**
 * Each runner machine's live capacity, every 10 s while `polling` (its screen in front). A 404 (a server on older code)
 * isn't asked again until the screen opens again.
 */
export function useMachines(polling: boolean) {
  const hasServer = useHasServer();
  return useQuery({
    queryKey: queryKeys.machines,
    queryFn: async ({ signal }) => {
      const page = await api.machines.list(signal);
      cacheHomeName(page.machines);
      return page;
    },
    enabled: hasServer,
    refetchInterval: (query) => (polling && !notThere(query.state.error) ? 10_000 : false),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/**
 * The machines without their day of history (`?history=0`): their names and whether they take new work. Names hardly
 * change, so by default they're asked again only after 5 minutes; New session asks for a fresh one.
 */
export function useMachineSummary(staleTime = 5 * 60_000) {
  const hasServer = useHasServer();
  return useQuery({
    queryKey: queryKeys.machineSummary,
    queryFn: async ({ signal }) => {
      const page = await api.machines.list(signal, { history: false });
      cacheHomeName(page.machines);
      return page;
    },
    enabled: hasServer,
    staleTime,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/**
 * Approval requests (GET /api/approvals), every 10 s while `polling` (the list in front) and at once on the live stream's
 * `approvals` event. A 404 (a server without agents) isn't asked again until the screen opens again.
 */
export function useApprovals(query: ApprovalsQuery, polling = false) {
  return useQuery({
    queryKey: queryKeys.approvals(query),
    queryFn: ({ signal }) => api.approvals.list(query, signal),
    refetchInterval: (q) => (polling && !notThere(q.state.error) ? 10_000 : false),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** One approval request as it is now (GET /api/approvals/{id}). */
export function useApproval(id: number) {
  return useQuery({
    queryKey: queryKeys.approval(id),
    queryFn: ({ signal }) => api.approvals.get(id, signal),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Every agent with its settings (GET /api/agents): a payment's currency is its agent's. Asked again after a minute. */
export function useAgents(enabled = true) {
  return useQuery({
    queryKey: queryKeys.agents,
    queryFn: ({ signal }) => api.agents.list(signal),
    staleTime: 60_000,
    enabled,
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** One configured agent with its channels, tools, accounts and policies (GET /api/agents/{id}). */
export function useAgent(id: string) {
  return useQuery({
    queryKey: queryKeys.agent(id),
    queryFn: ({ signal }) => api.agents.get(id, signal),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Updates a configured agent's persona or enabled toggle (PATCH /api/agents/{id}). */
export function useUpdateAgent(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: AgentChange) => api.agents.update(id, change),
    onSuccess: (page) => {
      client.setQueryData(queryKeys.agent(id), page);
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.agents }),
        client.invalidateQueries({ queryKey: queryKeys.agent(id) }),
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
      ]);
    },
  });
}

/** Replaces an agent's approval policies (PUT /api/agents/{id}/policies). */
export function useReplaceAgentPolicies(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: PoliciesRequest) => api.agents.replacePolicies(id, request),
    onSuccess: (page) => {
      client.setQueryData(queryKeys.agent(id), page);
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.agent(id) }),
        client.invalidateQueries({ queryKey: queryKeys.agents }),
        client.invalidateQueries({ queryKey: queryKeys.allApprovals }),
      ]);
    },
  });
}

/** Every external approver (GET /api/approvers). */
export function useApprovers() {
  return useQuery({
    queryKey: queryKeys.approvers,
    queryFn: ({ signal }) => api.agents.approvers(signal),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Creates an external approver (POST /api/approvers). */
export function useCreateApprover() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (approver: Approver) => api.agents.createApprover(approver),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.approvers }),
  });
}

/** Updates an external approver (PATCH /api/approvers/{id}). */
export function useUpdateApprover() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }: { id: string; change: ApproverChange }) => api.agents.updateApprover(id, change),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.approvers }),
  });
}

/** Deletes an external approver (DELETE /api/approvers/{id}). */
export function useDeleteApprover() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.agents.deleteApprover(id),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.approvers }),
  });
}

/** All configured trusted requesters (GET /api/trusted-requesters). */
export function useTrustedRequesters() {
  return useQuery({
    queryKey: queryKeys.trustedRequesters,
    queryFn: ({ signal }) => api.agents.trustedRequesters(signal),
    retry: (failures, error) => !notThere(error) && failures < 2,
  });
}

/** Replaces the trusted requesters list (PUT /api/trusted-requesters). */
export function useReplaceTrustedRequesters() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: TrustedRequestersPage) => api.agents.replaceTrustedRequesters(request),
    onSuccess: (page) => {
      client.setQueryData(queryKeys.trustedRequesters, page);
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.trustedRequesters }),
  });
}

/** A change through POST /api/settings; the states refresh after it. */
export function useApplySettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: SettingsChange) => api.settings.apply(change),
    onMutate: async (change) => {
      if (change.showContextIndicator === undefined) return undefined;
      await client.cancelQueries({ queryKey: queryKeys.allStates });
      const previousStates = client.getQueriesData<EmberhutState>({ queryKey: queryKeys.allStates });
      client.setQueriesData<EmberhutState>({ queryKey: queryKeys.allStates }, (prev) =>
        prev ? { ...prev, showContextIndicator: change.showContextIndicator } : prev,
      );
      return { previousStates };
    },
    onError: (_err, _change, context) => {
      if (!context?.previousStates) return;
      for (const [key, value] of context.previousStates) {
        if (value !== undefined) client.setQueryData(key, value);
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.allStates }),
  });
}

/**
 * Moves a session to another task (a server that keeps plans). Settled, the states and every task page are fetched
 * again: the session leaves the page it was on and joins the new one's.
 */
export function useMoveSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ session, task }: { session: string; task: number }) => api.sessions.moveToTask(session, task),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.allTasks }),
      ]);
    },
  });
}

/**
 * Renames a task from its page. Settled, the states and every task page are fetched again, so the list and the page say
 * the new title.
 */
export function useRenameTask() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ task, title }: { task: number; title: string }) => api.tasks.rename(task, title),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.allStates }),
        client.invalidateQueries({ queryKey: queryKeys.allTasks }),
      ]);
    },
  });
}

/**
 * Renames the ember (blank: back to "Your ember"): every state on hand shows the new name at once, and goes back to the
 * old one when the server refuses (`renameEmber`'s outcome says why). The states are fetched again either way.
 */
export function useRenameEmber() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (typed: string): Promise<RenameOutcome> => {
      await client.cancelQueries({ queryKey: queryKeys.allStates });
      return renameEmber(typed, {
        current: () =>
          client
            .getQueriesData<EmberhutState>({ queryKey: queryKeys.allStates })
            .map(([, state]) => state?.emberName)
            .find((name) => name !== undefined && name !== null) ?? undefined,
        show: (name) =>
          client.setQueriesData<EmberhutState>({ queryKey: queryKeys.allStates }, (state) => state && { ...state, emberName: name }),
        send: (name) => api.ember.rename(name),
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.allStates }),
  });
}

/**
 * Follows a room's live line while mounted. When a turn ends (null after a line), the answer is already in the server's
 * chat: the state is fetched again so the answer and the end of the working sign land together. An approval request's
 * change (the stream's `approvals` event) fetches the states and the approvals pages again.
 */
export function useRoomLive(room: number) {
  const client = useQueryClient();
  const ready = useSession((s) => s.status !== "starting" && s.serverUrl !== null);
  const server = useServerInUse();
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const clearCachedLive = () => {
      client.setQueryData<EmberhutState>(queryKeys.state(room), (prev) => clearPolledRoomLive(room, prev));
    };
    const updateCachedContext = (targetRoom: number, nextContext: RoomContextUsage | null) => {
      client.setQueryData<EmberhutState>(queryKeys.state(targetRoom), (prev) => (prev ? { ...prev, roomContext: nextContext } : prev));
      client.setQueriesData<EmberhutState>({ queryKey: queryKeys.allStates }, (prev) =>
        prev && (prev.room === targetRoom || (prev.room == null && targetRoom === room)) ? { ...prev, roomContext: nextContext } : prev,
      );
    };
    inBackground(
      followRoomLive(
        api.http,
        room,
        (live) => {
          const before = liveStore.getState().byRoom[room] ?? null;
          if (live === null && before !== null) {
            clearCachedLive();
            inBackground(client.invalidateQueries({ queryKey: queryKeys.state(room) }), "queries: invalidateQueries");
          }
          liveStore.getState().set(room, live);
        },
        {
          signal: controller.signal,
          onConnection: (connected) => liveStore.getState().setFollowing(room, connected),
          onStreamEvent: (event) => {
            const state = liveStore.getState();
            switch (event.kind) {
              case "snapshot": {
                const before = state.byRoom[room] ?? null;
                const turnChanged =
                  before?.turn !== undefined && event.payload.live?.turn !== undefined && before.turn !== event.payload.live.turn;
                state.applySnapshot(room, event.payload);
                if (event.payload.live?.context !== undefined) {
                  updateCachedContext(room, event.payload.live.context ?? null);
                }
                if (event.payload.live === null) {
                  clearCachedLive();
                  if (before !== null) {
                    inBackground(client.invalidateQueries({ queryKey: queryKeys.state(room) }), "queries: invalidateQueries");
                  }
                } else if (turnChanged) {
                  inBackground(client.invalidateQueries({ queryKey: queryKeys.state(room) }), "queries: invalidateQueries");
                }
                break;
              }
              case "delta":
                state.applyDelta(room, event.payload);
                break;
              case "think":
                state.applyThink(room, event.payload);
                break;
              case "step":
                state.applyStep(room, event.payload);
                break;
              case "plan":
                state.applyPlan(room, event.payload);
                break;
              case "subagent":
                state.applySubagent(room, event.payload);
                break;
              case "chat_message": {
                chatStore.getState().hold(room, [event.payload.message]);
                const pending = talkStore.getState().pending[room];
                if (pending && delivered(pending, chatStore.getState().chats[room] ?? [])) {
                  talkStore.getState().forget(room);
                }
                const handedOff = state.handOff(room, event.payload.turn, event.payload.message.id);
                const busyUserQueued = event.payload.message.mine && (liveStore.getState().byRoom[room] ?? null) !== null;
                if (handedOff) {
                  clearCachedLive();
                }
                if (handedOff || busyUserQueued) {
                  inBackground(client.invalidateQueries({ queryKey: queryKeys.state(room) }), "queries: invalidateQueries");
                }
                break;
              }
              case "queue": {
                // The tray follows the server's queue as it changes: queued, edited, cancelled, started.
                const queued = event.payload.queued;
                client.setQueryData<EmberhutState>(queryKeys.state(room), (prev) => (prev ? { ...prev, queued } : prev));
                break;
              }
              case "turn_end":
                state.endTurn(room, event.payload.turn);
                if ((liveStore.getState().byRoom[room] ?? null) === null) clearCachedLive();
                inBackground(client.invalidateQueries({ queryKey: queryKeys.state(room) }), "queries: invalidateQueries");
                break;
            }
          },
          // A request changed: the states carry the pending ones and the counts, the approvals pages the rest.
          onApprovals: () => {
            inBackground(client.invalidateQueries({ queryKey: queryKeys.allStates }), "queries: invalidateQueries");
            inBackground(client.invalidateQueries({ queryKey: queryKeys.allApprovals }), "queries: invalidateQueries");
          },
          onRoomNotifications: (event) => {
            roomNotificationsStore.getState().applyUpdate(event);
            client.setQueryData<RoomNotificationPage>(queryKeys.roomNotifications(event.room), {
              room: event.room,
              notifications: event.notifications,
              effectiveMode: event.effectiveMode,
              updatedAt: event.updatedAt,
            });
            client.setQueriesData<EmberhutState>({ queryKey: queryKeys.allStates }, (prev) => applyRoomNotificationsToState(prev, event));
            const roomRow = client
              .getQueriesData<EmberhutState>({ queryKey: queryKeys.allStates })
              .flatMap(([, s]) => s?.rooms ?? [])
              .find((r) => r.id === event.room);
            inBackground(
              syncRoomNotificationChannels([
                { id: event.room, name: roomRow?.name ?? `Room ${event.room}`, notifications: event.notifications },
              ]),
              "queries: syncRoomNotificationChannel",
            );
          },
          onRoomContext: (event) => {
            updateCachedContext(event.room, event.context ?? null);
          },
        },
      ),
      "useRoomLive: follow",
    );
    return () => controller.abort();
  }, [client, room, ready, server]);
}
