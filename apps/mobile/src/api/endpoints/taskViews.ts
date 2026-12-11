import type { OpenSecondHttp } from "../http";
import type { NewTaskView, ParsedFilter, TaskQueryAnswer, TaskQueryRequest, TaskView, TaskViewPatch, TaskViews } from "../types";

/** Filters, smart views and saved views over the Tasks list. */
export function taskViewEndpoints(http: OpenSecondHttp) {
  return {
    /** POST /api/tasks/query: the tasks a filter keeps, sorted, how many in all, and each value's count. */
    query(request: TaskQueryRequest, signal?: AbortSignal): Promise<TaskQueryAnswer> {
      return http.post<TaskQueryAnswer>("/api/tasks/query", request, { signal });
    },
    /**
     * POST /api/tasks/parse: typed words read as a filter to offer, never applied on its own. `quick`: known words only, at
     * once; without it the assistant's model reads them, which can take ten seconds or so.
     */
    parse(text: string, quick: boolean, signal?: AbortSignal): Promise<ParsedFilter> {
      return http.post<ParsedFilter>("/api/tasks/parse", { text, quick }, quick ? { signal } : { signal, timeoutMs: 30_000 });
    },
    /** GET /api/task-views: the built-in views, then the saved ones by place, with their counts. */
    async list(signal?: AbortSignal): Promise<TaskView[]> {
      const page = await http.get<TaskViews>("/api/task-views", undefined, { signal });
      return page.views;
    },
    /** POST /api/task-views: saves a filter under a name; the view as saved. */
    save(view: NewTaskView): Promise<TaskView> {
      return http.post<TaskView>("/api/task-views", view);
    },
    /** PATCH /api/task-views/{id}: renames, pins or unpins, or moves a saved view. 404 for a built-in one. */
    change(id: string, patch: TaskViewPatch): Promise<TaskView> {
      return http.patch<TaskView>(`/api/task-views/${encodeURIComponent(id)}`, patch);
    },
    /** DELETE /api/task-views/{id}: drops a saved view. */
    async drop(id: string): Promise<void> {
      await http.delete<{ ok: boolean }>(`/api/task-views/${encodeURIComponent(id)}`);
    },
  };
}
