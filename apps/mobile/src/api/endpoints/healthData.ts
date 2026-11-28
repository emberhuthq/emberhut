import type { EmberhutHttp } from "../http";
import type { HealthSaved, HealthUpload } from "../types";

export function healthDataEndpoints(http: EmberhutHttp) {
  return {
    /** The phone's daily Health summaries, or why it has none to send. */
    send(upload: HealthUpload): Promise<HealthSaved> {
      return http.post<HealthSaved>("/api/health", upload);
    },
  };
}
