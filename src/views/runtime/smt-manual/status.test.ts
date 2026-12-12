import { describe, expect, it } from "vitest"
import { confirmedPoint, jsonText, pointDiffers } from "@/views/runtime/smt-manual/status"

describe("smt manual display", () => {
  it("treats rack_face as the initial face and flags a confirmed point only when it leaves this station", () => {
    expect(confirmedPoint({ kind: "RACK_POSITION", location_code: "KT16" })).toBe("KT16")
    expect(confirmedPoint({ location_code: "" })).toBeNull()
    expect(pointDiffers({ location_code: "KT16" }, "KT16")).toBe(false)
    expect(pointDiffers({ location_code: "OUT99" }, "KT16")).toBe(true)
    expect(pointDiffers(null, "KT16")).toBe(false)
  })

  it("serializes copied payloads as readable JSON", () => {
    expect(jsonText({ command_code: "CMD-1" })).toBe('{\n  "command_code": "CMD-1"\n}')
    expect(jsonText(null)).toBe("")
  })
})
