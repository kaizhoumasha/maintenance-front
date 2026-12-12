import { flushPromises, mount } from "@vue/test-utils"
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { useSessionStore } from "@/auth/session"
import SmtManual from "@/views/runtime/smt-manual/index.vue"

const request = vi.hoisted(() => vi.fn())
vi.mock("@/app/api", () => ({ getApi: () => ({ request }) }))

const line = {
  id: 3,
  line_code: "KT16",
  line_name: "KT16",
  business_code: "smt_manual",
  is_enabled: true,
  device_bindings: { SCAN1: "STATION_SCAN9" },
  position_bindings: { FIVE_RACK: "KT16" },
  positions: [{ position_code: "KT16", capacity: 3 }],
}

const snapshot = {
  observed_at_ms: 1_000,
  work_line_id: 3,
  business_code: "smt_manual",
  line_code: "KT16",
  line_name: "KT16",
  is_enabled: true,
  outstanding: false,
  task: { task_id: "TASK-1", business_type: "outbound", status: "EXECUTING", issued_timestamp: 900, other_open_count: 0 },
  recent_task: { task_id: "TASK-0", business_type: "inbound", status: "COMPLETED", issued_timestamp: 700, closed_at_ms: 800, cancel_reason: null },
  positions: [{ code: "FIVE_RACK", object: "rack", capacity: 3, occupied: 1, in_transit: 0 }],
  scans: [{
    code: "SCAN1", device_id: 8, device_code: "STATION_SCAN9",
    events: [{
      event: { receipt_id: "7", event_type: "SCAN_COMPLETED", received_at_ms: 800, exchange_id: "event-id", data: { bin_code: "BIN-1" } },
      commands: [{
        command_code: "CMD-1", device_code: "STATION_SCAN9", task_type: "MOVE_FORWARD",
        trigger_command_code: null,
        submit: {
          request: { params: { bin_code: "BIN-1" }, sent_at_ms: 810, exchange_id: "command-id" },
          ack: { payload: { code: 200 }, received_at_ms: 820, exchange_id: "command-id" },
        },
        callback: { data: { actual_qty: 1 }, result: "SUCCESS", received_at_ms: 830, exchange_id: "report-id" },
      }],
    }],
  }],
  inlet: { bins: [] },
  outlet: { bins: [], return_batch: { request: {}, response: {}, members: [{ sequence_no: 1, bin_code: "B-1", return_state: "READY", target: { rack_id: "R-1" } }], history_limit: 10, current_batch_limit: 4 } },
  racks: { FIVE_RACK: [] },
}

async function mountPage(permissions = ["asset:workline:read"]) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const session = useSessionStore()
  session.setAccessToken("token")
  session.setPermissions(permissions)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/runtime/smt-manual", component: SmtManual }] })
  await router.push("/runtime/smt-manual")
  await router.isReady()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = mount(SmtManual, { global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  return wrapper
}

describe("SMT manual page", () => {
  beforeEach(() => {
    request.mockReset()
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/work-lines?")) return { items: [line], total: 1 }
      if (path === "/api/v1/work-lines/3/sorting-task") return snapshot
      throw new Error(`unexpected request ${path}`)
    })
  })

  it("renders the selected line, task, point and scan interaction", async () => {
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain("SMT 人工作业")
    expect(wrapper.text()).toContain("KT16")
    expect(wrapper.text()).toContain("TASK-1")
    expect(wrapper.text()).toContain("FIVE_RACK")
    expect(wrapper.text()).toContain("STATION_SCAN9")
    await wrapper.get("button[aria-label=\"SCAN1\"]").trigger("click")
    expect(wrapper.text()).toContain("CMD-1")
    expect(wrapper.text()).toContain("最近 TASK-0")
    await wrapper.findAll("button").find((button) => button.text().includes("回流交接"))?.trigger("click")
    expect(wrapper.text()).toContain("B-1")
  })
  it("opens the command and callback from the originating scan event", async () => {
    const path = "/api/v1/integrations/http-exchanges/ECS/command-id/response"
    const readSnapshot = request.getMockImplementation()!
    request.mockImplementation(async (url: string) => url === path ? { message: "ACK" } : readSnapshot(url))
    const wrapper = await mountPage(["asset:workline:read", "integration:payload:read"])
    await wrapper.get('button[aria-label="SCAN1"]').trigger("click")
    const record = wrapper.get("details[data-scan-event]")
    expect(record.get("summary").text()).toContain("BIN-1")
    expect(record.text()).toContain("MOVE_FORWARD")
    expect(record.text()).toContain("SUCCESS")
    expect(request).not.toHaveBeenCalledWith(path)
    await record.get('button[aria-label="查看ECS 同步 ACK JSON"]').trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith(path)
    expect(record.text()).toContain('"message": "ACK"')
  })

  it("shows completed return moves when the current OUTLET queue is empty", async () => {
    const path = "/api/v1/integrations/http-exchanges/TRANSPORT/return-id/request"
    const defaultRequest = request.getMockImplementation()!
    request.mockImplementation(async (url: string) => {
      if (url === path) return { data: { status: "SUCCEEDED" } }
      if (url !== "/api/v1/work-lines/3/sorting-task") return defaultRequest(url)
      return {
        ...snapshot,
        outlet: { bins: [], return_batch: null, bin_moves: [{
          transport_task_id: "RETURN-1",
          moves: [{ container_id: "BIN-1", source: { location_code: "CNV0302" }, target: { rack_id: "R1", rack_face: "90", slot_id: "S1" } }],
          submit: null,
          positions: [],
          callback: { at_ms: 900, exchange_id: "return-id" },
        }] },
      }
    })
    const wrapper = await mountPage(["asset:workline:read", "integration:payload:read"])
    await wrapper.findAll("button").find((button) => button.text().includes("回流交接"))?.trigger("click")
    const entry = wrapper.get("details")
    expect(entry.get("summary").text()).toContain("BIN-1")
    expect(entry.text()).toContain("CNV0302 → R1 / 90 / S1")
    expect(request).not.toHaveBeenCalledWith(path)
    await entry.get('button[aria-label="查看WMS 执行回报 JSON"]').trigger("click")
    await flushPromises()
    expect(entry.text()).toContain('"status": "SUCCEEDED"')
  })

  it("renders a rack without a rotate action", async () => {
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/work-lines?")) return { items: [line], total: 1 }
      if (path === "/api/v1/work-lines/3/sorting-task") {
        const empty = { submit: null, callback: null }
        return { ...snapshot, racks: { FIVE_RACK: [{ rack_id: "R-1", rack_face: "A", enter: empty, rotate: null, depart: empty }] } }
      }
      throw new Error(`unexpected request ${path}`)
    })
    const wrapper = await mountPage()
    await wrapper.findAll("button").find((button) => button.text().includes("料架"))?.trigger("click")
    expect(wrapper.text()).toContain("初始面 A")
    expect(wrapper.text()).not.toContain("转向")
    expect(wrapper.findAll("time")).toHaveLength(0)
    expect(wrapper.findAll("button[aria-label^=查看]")).toHaveLength(0)
    expect(wrapper.text()).toContain("未结束 1")
    expect(wrapper.text()).toContain("其中在途 0")
  })

  it("shows rack interaction times and loads the selected WMS JSON on demand", async () => {
    const submittedAt = 1_700_000_000_000
    const reportedAt = 1_700_000_060_000
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/work-lines?")) return { items: [line], total: 1 }
      if (path === "/api/v1/work-lines/3/sorting-task") {
        return {
          ...snapshot,
          observed_at_ms: reportedAt,
          racks: {
            FIVE_RACK: [{
              rack_id: "R-2",
              rack_face: "A",
              actual_face: "B",
              actual_position: { kind: "RACK_POSITION", location_code: "OUT99" },
              enter: {
                submit: {
                  request: { at_ms: submittedAt, exchange_id: "submit-id" },
                  response: { at_ms: submittedAt + 1000, exchange_id: "submit-id" },
                },
                callback: { at_ms: reportedAt, exchange_id: "report-id" },
              },
              rotate: null,
              depart: { submit: null, callback: null },
            }],
          },
        }
      }
      if (path === "/api/v1/integrations/http-exchanges/TRANSPORT/report-id/request") {
        return { operation: "transport.task.resulted@v1", data: { rack_id: "R-2" } }
      }
      throw new Error(`unexpected request ${path}`)
    })
    const wrapper = await mountPage(["asset:workline:read", "integration:payload:read"])
    await wrapper.findAll("button").find((button) => button.text().includes("料架"))?.trigger("click")
    expect(wrapper.findAll("time").map((item) => item.text())).toEqual(
      [submittedAt, submittedAt + 1000, reportedAt]
        .map((at) => new Date(at).toLocaleTimeString("zh-CN", { hour12: false })),
    )
    expect(request).not.toHaveBeenCalledWith(expect.stringContaining("/integrations/"))
    await wrapper.get('button[aria-label="查看WMS 执行回报 JSON"]').trigger("click")
    await flushPromises()
    expect(wrapper.get("pre").text()).toContain("transport.task.resulted@v1")
    expect(wrapper.text()).toContain("实际面 B")
    expect(wrapper.text()).toContain("实际位置 OUT99")
    expect(wrapper.get("[data-place]").classes()).toContain("text-amber-200")
    expect(wrapper.text()).not.toContain("WES 下发")
    expect(wrapper.text()).not.toContain("转向")
  })

  it("shows a rotate column only for racks that turned", async () => {
    const turnedAt = 1_700_000_000_000
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/work-lines?")) return { items: [line], total: 1 }
      if (path === "/api/v1/work-lines/3/sorting-task") {
        const empty = { submit: null, callback: null }
        return {
          ...snapshot,
          racks: {
            FIVE_RACK: [
              { rack_id: "R-1", rack_face: "A", enter: empty, rotate: null, depart: empty },
              {
                rack_id: "R-2",
                rack_face: "B",
                enter: empty,
                rotate: { submit: { request: { at_ms: turnedAt, exchange_id: null }, response: null }, callback: null },
                depart: empty,
              },
            ],
          },
        }
      }
      throw new Error(`unexpected request ${path}`)
    })
    const wrapper = await mountPage()
    await wrapper.findAll("button").find((button) => button.text().includes("料架"))?.trigger("click")
    expect(wrapper.findAll("th").map((item) => item.text())).not.toContain("转向")
    expect(wrapper.text()).toContain("转向")
    expect(wrapper.text()).not.toContain("无转向")
    expect(wrapper.findAll("time").map((item) => item.text())).toEqual([
      new Date(turnedAt).toLocaleTimeString("zh-CN", { hour12: false }),
    ])
  })

  // Value: protects=a failed exchange read stays on the scan and says the payload is unavailable; fails_when=the error is swallowed or the panel closes; why_new=the success path only covers a returned ACK; seam=none; no_claim=the server error body is not shown (query error only)
  it("says the payload is unavailable when the exchange read fails", async () => {
    const path = "/api/v1/integrations/http-exchanges/ECS/command-id/response"
    const readSnapshot = request.getMockImplementation()!
    request.mockImplementation(async (url: string) => {
      if (url === path) throw new Error("unavailable")
      return readSnapshot(url)
    })
    const wrapper = await mountPage(["asset:workline:read", "integration:payload:read"])
    await wrapper.get('button[aria-label="SCAN1"]').trigger("click")
    await wrapper.get('button[aria-label="查看ECS 同步 ACK JSON"]').trigger("click")
    await flushPromises()
    expect(wrapper.text()).toContain("报文暂不可用")
  })

  // Value: protects=a command with no ACK time and no exchange id says the ACK has not arrived; fails_when=a missing ACK is rendered as a time or a view button; why_new=the fixture command always has an ACK; seam=none; no_claim=ECS delivery (fixture only)
  it("says an ACK has not arrived when the command has no acknowledgement", async () => {
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/work-lines?")) return { items: [line], total: 1 }
      if (path === "/api/v1/work-lines/3/sorting-task") {
        return {
          ...snapshot,
          scans: [{
            ...snapshot.scans[0],
            events: [{
              ...snapshot.scans[0].events[0],
              commands: [{
                ...snapshot.scans[0].events[0].commands[0],
                submit: { request: { params: null, sent_at_ms: null, exchange_id: null }, ack: null },
                callback: null,
              }],
            }],
          }],
        }
      }
      throw new Error(`unexpected request ${path}`)
    })
    const wrapper = await mountPage(["asset:workline:read", "integration:payload:read"])
    await wrapper.get('button[aria-label="SCAN1"]').trigger("click")
    expect(wrapper.text()).toContain("尚未下发")
    expect(wrapper.text()).toContain("尚未收到 ACK")
    expect(wrapper.text()).toContain("尚无执行回报")
  })

  // Value: protects=an empty rack list says there is no recent rack, and a null capacity says the quota is unlimited; fails_when=an empty list is described as a current occupant or null capacity is described as unregistered; why_new=the rack fixtures always have a row and a numeric capacity; seam=none; no_claim=the backend null-versus-missing distinction (the snapshot collapses both)
  it("says there is no recent rack and that a null quota is unlimited", async () => {
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/api/v1/work-lines?")) return { items: [line], total: 1 }
      if (path === "/api/v1/work-lines/3/sorting-task") {
        return { ...snapshot, positions: [{ code: "FIVE_RACK", object: "rack", capacity: null, occupied: 0, in_transit: 0 }], racks: { FIVE_RACK: [] } }
      }
      throw new Error(`unexpected request ${path}`)
    })
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain("料箱")
    expect(wrapper.text()).toContain("不限额")
    await wrapper.findAll("button").find((button) => button.text().includes("料架"))?.trigger("click")
    expect(wrapper.text()).toContain("最近没有货架")
  })

  // Value: protects=a refused clipboard keeps the operator on the page and says the copy failed; fails_when=the rejection is silent or the page navigates away; why_new=no test clicks the copy control; seam=none; no_claim=the system clipboard (writeText is stubbed)
  it("says the copy failed when the clipboard refuses", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    })
    const wrapper = await mountPage()
    await wrapper.findAll("button").find((button) => button.text().includes("回流交接"))?.trigger("click")
    await wrapper.findAll("button").find((button) => button.text().includes("复制 JSON"))?.trigger("click")
    await flushPromises()
    expect(wrapper.text()).toContain("复制失败，请手动选择报文")
  })

  it("shows scan events without a device status control", async () => {
    const wrapper = await mountPage(["asset:workline:read", "asset:device:refresh"])
    await wrapper.get('button[aria-label="SCAN1"]').trigger("click")
    expect(wrapper.text()).toContain("STATION_SCAN9")
    expect(wrapper.text()).toContain("CMD-1")
    expect(wrapper.find("[data-testid=device-refresh]").exists()).toBe(false)
    expect(wrapper.text()).not.toContain("is_online")
    expect(request.mock.calls.some(([path]) => path.startsWith("/api/v1/devices/"))).toBe(false)
  })
})
