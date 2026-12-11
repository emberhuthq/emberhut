import type { OpenSecondHttp } from "../http";
import type { RoomNotificationPage, RoomNotificationPatch } from "../types";

export function roomNotificationEndpoints(http: OpenSecondHttp) {
  return {
    /** `GET /api/rooms/{id}/notifications`: reads per-room notification preferences and current effective mode. */
    getRoomNotifications(room: number, signal?: AbortSignal): Promise<RoomNotificationPage> {
      return http.get<RoomNotificationPage>(`/api/rooms/${room}/notifications`, undefined, { signal });
    },
    /** `PATCH /api/rooms/{id}/notifications`: updates per-room notification preferences and broadcasts an SSE update. */
    patchRoomNotifications(room: number, patch: RoomNotificationPatch): Promise<RoomNotificationPage> {
      return http.patch<RoomNotificationPage>(`/api/rooms/${room}/notifications`, patch);
    },
  };
}
