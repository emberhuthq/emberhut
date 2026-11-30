import type { EmberhutHttp } from "../http";
import type {
  EmberModel,
  EmberModelChange,
  EmberName,
  EmberNameReply,
  RoomAccountChange,
  RoomAccountPage,
  RoomTargetChange,
  RoomTargetPage,
  TasksModel,
  TasksModelChange,
} from "../types";

export function emberEndpoints(http: EmberhutHttp) {
  return {
    /** GET /api/ember/name: what you call your ember, or "Your ember" (`custom: false`). */
    name(signal?: AbortSignal): Promise<EmberName> {
      return http.get<EmberName>("/api/ember/name", undefined, { signal });
    },
    /** POST /api/ember/name: renames it (null or blank: back to "Your ember"); a name it doesn't take is a 400. */
    rename(name: string | null): Promise<EmberNameReply> {
      return http.post<EmberNameReply>("/api/ember/name", { name });
    },
    /** GET /api/ember/model: the default model, every room's, and the models that can be chosen. */
    model(signal?: AbortSignal): Promise<EmberModel> {
      return http.get<EmberModel>("/api/ember/model", undefined, { signal });
    },
    /**
     * POST /api/ember/model: a new default (no room), or a room's own (`choice: null`: back to the default); answers
     * how everything stands after. A choice that isn't one of the options is a 400.
     */
    chooseModel(change: EmberModelChange): Promise<EmberModel> {
      return http.post<EmberModel>("/api/ember/model", change);
    },
    /** GET /api/tasks-model: what coding tasks and sessions on the runners run on when they name no model. */
    tasksModel(signal?: AbortSignal): Promise<TasksModel> {
      return http.get<TasksModel>("/api/tasks-model", undefined, { signal });
    },
    /** POST /api/tasks-model: a new default (`choice: null`: each runner's own); a model that isn't an option is a 400. */
    chooseTasksModel(change: TasksModelChange): Promise<TasksModel> {
      return http.post<TasksModel>("/api/tasks-model", change);
    },
    /** GET /api/rooms/{id}/target: the room's own target, what it runs on now, the huts, and incompatible models. */
    roomTarget(room: number, signal?: AbortSignal): Promise<RoomTargetPage> {
      return http.get<RoomTargetPage>(`/api/rooms/${room}/target`, undefined, { signal });
    },
    /** POST /api/rooms/{id}/target: sets the room's target, or answers waiting turns on the server this once. */
    setRoomTarget(room: number, change: RoomTargetChange): Promise<RoomTargetPage> {
      return http.post<RoomTargetPage>(`/api/rooms/${room}/target`, change);
    },
    /** GET /api/rooms/{id}/account: the room's account override, usage meters, or provider status. */
    roomAccount(room: number, signal?: AbortSignal): Promise<RoomAccountPage> {
      return http.get<RoomAccountPage>(`/api/rooms/${room}/account`, undefined, { signal });
    },
    /** POST /api/rooms/{id}/account: pins the room to an account id or clears back to the workspace default. */
    setRoomAccount(room: number, change: RoomAccountChange): Promise<RoomAccountPage> {
      return http.post<RoomAccountPage>(`/api/rooms/${room}/account`, change);
    },
  };
}
