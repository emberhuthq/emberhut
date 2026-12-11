import type { OpenSecondHttp } from "../http";
import type { EngineName, EngineSetupJob } from "../types";

export function engineSetupEndpoints(http: OpenSecondHttp) {
  return {
    /** POST /api/runners/{machine}/setup-engine: starts setting `engine` up on the device; answers the job. */
    start(machine: string, engine: EngineName): Promise<EngineSetupJob> {
      return http.post<EngineSetupJob>(`/api/runners/${encodeURIComponent(machine)}/setup-engine`, { engine }, { timeoutMs: 30_000 });
    },
    /** GET /api/runners/{machine}/setup-engine/{jobId}: how the job stands. */
    job(machine: string, jobId: string, signal?: AbortSignal): Promise<EngineSetupJob> {
      return http.get<EngineSetupJob>(`/api/runners/${encodeURIComponent(machine)}/setup-engine/${encodeURIComponent(jobId)}`, undefined, {
        signal,
      });
    },
  };
}
