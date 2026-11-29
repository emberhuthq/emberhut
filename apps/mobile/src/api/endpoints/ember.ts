import type { EmberhutHttp } from "../http";
import type { EmberModel, EmberModelChange, EmberName, EmberNameReply, TasksModel, TasksModelChange } from "../types";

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
  };
}
