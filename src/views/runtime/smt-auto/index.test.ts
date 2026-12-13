import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { flushPromises, mount } from "@vue/test-utils"
import { createPinia } from "pinia"
import { createMemoryHistory, createRouter, RouterView } from "vue-router"
import { expect, it, vi } from "vitest"
import { compileMenus } from "@/menus/compile"
import type { Snapshot } from "./model"

const request = vi.hoisted(() => vi.fn())
vi.mock("@/app/api", () => ({ getApi: () => ({ request }) }))

it("opens the backend menu route and keeps point details scoped to the selected work line", async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: compileMenus([{
      name: "Runtime", path: "/runtime", component: "Layout", meta: { title: "运行监控" },
      children: [{ name: "RuntimeSmtAuto", path: "smt-auto", component: "runtime/smt-auto/index", meta: { title: "自动分拣" } }],
    }]),
  })
  const snapshot: Snapshot = {
    business_code: "smt_auto",
    observed_at_ms: 1000,
    line_code: "KT11",
    line_name: "自动工作线 11",
    is_enabled: true,
    outstanding: false,
    task: { task_id: "AUTO-11", status: "EXECUTING", business_type: "inbound", other_open_count: 0, other_open_count_capped: false },
    recent_task: null,
    positions: [
      { role: "RACK_ARM", name: "货架侧机械臂", device_code: "ARM-11", position_code: null, capacity: null },
      { role: "PLATFORM_SCANNER", name: "扫码平台", device_code: "SCANNER-11", position_code: null, capacity: null },
    ],
    work: { groups: [], rack_jobs: [], returns: [], truncated: false },
  }
  request.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/v1/work-lines?")) {
      return { items: [{ id: 11, line_code: "KT11" }, { id: 14, line_code: "KT14" }] }
    }
    if (path === "/api/v1/work-lines/11/sorting-task") return snapshot
    if (path === "/api/v1/work-lines/11/sorting-task?sections=rack_arm") {
      return { rack_arm: [{ task_id: "EARLIER-AUTO-11", plate_id: 3, barcode: "REEL-3", step: "pick",
        created_at_ms: 900, command: { command_code: "PICK-3", device_code: "ARM-11", result: "SUCCESS" } }] }
    }
    if (path === "/api/v1/work-lines/11/sorting-task?sections=platform_scan") {
      return { platform_scan: [{ id: "event-1", receipt_id: "5", event_type: "SCAN_COMPLETED",
        received_at_ms: 1000, exchange_id: "event-1", handling_outcome: "ACCEPTED", data: { barcode: "REEL-11" } }] }
    }
    if (path === "/api/v1/work-lines/14/sorting-task") {
      return { ...snapshot, line_code: "KT14", line_name: "自动工作线 14", task: null, positions: [] }
    }
    throw new Error(`Unexpected request: ${path}`)
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await router.push("/runtime/smt-auto")
  const wrapper = mount(RouterView, { global: { plugins: [router, createPinia(), [VueQueryPlugin, { queryClient }]] } })
  try {
    await flushPromises()
    expect(wrapper.get("h1").text()).toBe("自动分拣")
    expect(wrapper.text()).toContain("AUTO-11")
    const arm = wrapper.findAll("button").find((button) => button.text().includes("ARM-11"))!
    await arm.trigger("click")
    await flushPromises()
    expect(wrapper.get('[aria-label="点位详情"]').text()).toContain("货架侧机械臂")
    expect(wrapper.get('[aria-label="机械臂指令"]').text()).toContain("EARLIER-AUTO-11")
    expect(request).not.toHaveBeenCalledWith("/api/v1/work-lines/11/sorting-task?sections=platform_scan")
    const scanner = wrapper.findAll("button").find((button) => button.text().includes("SCANNER-11"))!
    await scanner.trigger("click")
    await flushPromises()
    const events = wrapper.get('[aria-label="扫码上传 EVENT"]')
    expect(events.get("summary").text()).toContain("SCAN_COMPLETED · REEL-11")
    expect(events.text()).not.toContain("原始 EVENT JSON")
    const otherLine = wrapper.findAll("button").find((button) => button.text() === "KT14")!
    await otherLine.trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/work-lines/14/sorting-task")
    expect(wrapper.text()).toContain("无当前任务")
    expect(wrapper.text()).not.toContain("ARM-11")
    expect(wrapper.find('[aria-label="点位详情"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    queryClient.clear()
  }
})
