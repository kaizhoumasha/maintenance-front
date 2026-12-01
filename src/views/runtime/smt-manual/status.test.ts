import { describe, expect, it } from "vitest"
import { arrivalText, dispatchText, isOverdue, jsonText } from "@/views/runtime/smt-manual/status"

describe("smt manual status", () => {
  it("marks an accepted action overdue only after twenty minutes", () => {
    const action = { dispatch: "accepted", arrival: "waiting", dispatched_at_ms: 1_000 } as const
    expect(isOverdue(action, 1_000 + 20 * 60 * 1000)).toBe(false)
    expect(isOverdue(action, 1_000 + 20 * 60 * 1000 + 1)).toBe(true)
  })

  it("formats dispatch and arrival states for the reading panel", () => {
    expect(dispatchText({ dispatch: "failed" })).toBe("下发失败")
    expect(dispatchText({ dispatch: "uncertain" })).toBe("下发结果不明")
    expect(dispatchText({ dispatch: "sending" })).toBe("下发中")
    expect(arrivalText({ dispatch: "accepted", arrival: "waiting" })).toBe("未到")
    expect(arrivalText({ dispatch: "accepted", arrival: "time_unavailable" })).toBe("已到，时刻缺失")
    expect(arrivalText({ dispatch: "none", arrival: "none" })).toBe("未下发")
  })

  it("serializes copied payloads as readable JSON", () => {
    expect(jsonText({ command_code: "CMD-1" })).toBe('{\n  "command_code": "CMD-1"\n}')
    expect(jsonText(null)).toBe("")
  })
})
