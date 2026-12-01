export type DispatchState = "none" | "sending" | "failed" | "uncertain" | "accepted"
export type ArrivalState = "none" | "waiting" | "arrived" | "time_unavailable"

interface RackActionLike {
  dispatch?: DispatchState
  arrival?: ArrivalState
  dispatched_at_ms?: number | null
}

export function isOverdue(action: RackActionLike, observedAtMs: number): boolean {
  return action.dispatch === "accepted" && action.arrival === "waiting" && action.dispatched_at_ms != null
    && observedAtMs - action.dispatched_at_ms > 20 * 60 * 1000
}

export function dispatchText(action: RackActionLike): string {
  return {
    none: "未下发",
    sending: "下发中",
    failed: "下发失败",
    uncertain: "下发结果不明",
    accepted: "已受理",
  }[action.dispatch ?? "none"]
}

export function arrivalText(action: RackActionLike): string {
  if (action.dispatch !== "accepted") return action.dispatch === "none" ? "未下发" : "未到"
  return {
    none: "未到",
    waiting: "未到",
    arrived: "已到",
    time_unavailable: "已到，时刻缺失",
  }[action.arrival ?? "waiting"]
}

export function jsonText(value: unknown): string {
  return value == null ? "" : JSON.stringify(value, null, 2)
}
