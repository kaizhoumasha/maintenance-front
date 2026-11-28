import { flushPromises, mount } from "@vue/test-utils"
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { HttpError } from "@/api/client"
import { useSessionStore } from "@/auth/session"
import UserIndex from "@/views/system/user/index.vue"

const request = vi.hoisted(() => vi.fn())

vi.mock("@/app/api", () => ({
  getApi: () => ({ request }),
}))

const user = {
  id: 7,
  username: "kai",
  email: "kai@example.com",
  is_active: true,
  allow_multi_login: false,
  created_at: "2026-01-01T00:00:00.000Z",
}

function page(items = [user], total = items.length, start = 1, end = 20) {
  return { items, total, start, end }
}

async function mountIndex(permissions: string[], path = "/system/user") {
  const pinia = createPinia()
  setActivePinia(pinia)
  const session = useSessionStore()
  session.setAccessToken("token")
  session.setPermissions(permissions)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/system/user", component: UserIndex },
      { path: "/system/user/:id", component: { template: "<p>detail</p>" } },
    ],
  })
  await router.push(path)
  await router.isReady()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = mount(UserIndex, {
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return { wrapper, router }
}

describe("user list", () => {
  beforeEach(() => {
    request.mockReset()
    request.mockImplementation(async (path: string) => {
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      return page([user], 40)
    })
  })

  it("loads the current window and hides creation without permission", async () => {
    const { wrapper } = await mountIndex(["admin:user:list"])
    expect(request).toHaveBeenCalledWith("/api/v1/users?start=1&end=20")
    expect(request.mock.calls.some((call) => call[0] === "/api/v1/roles")).toBe(false)
    expect(wrapper.text()).toContain("kai")
    expect(wrapper.text()).toContain("kai@example.com")
    expect(wrapper.get("a").attributes("href")).toBe("/system/user/7")
    expect(wrapper.find("[data-testid=user-create-toggle]").exists()).toBe(false)
  })

  it("creates a user and keeps the form when the server rejects it", async () => {
    const { wrapper } = await mountIndex(["admin:user:list", "admin:user:create"])
    await wrapper.get("[data-testid=user-create-toggle]").trigger("click")
    await wrapper.get("[data-testid=create-username]").setValue("lee")
    await wrapper.get("[data-testid=create-email]").setValue("lee@example.com")
    await wrapper.get("[data-testid=create-password]").setValue("secret12")
    await wrapper.get("[data-testid=create-multi]").setValue(true)
    request.mockRejectedValueOnce(new HttpError(409, { trace_id: "t", code: "CONFLICT", message: "用户名已存在", detail: null }, null))
    await wrapper.get("[data-testid=user-create-submit]").trigger("click")
    await flushPromises()

    expect(request).toHaveBeenCalledWith("/api/v1/users", {
      method: "POST",
      body: JSON.stringify({ username: "lee", email: "lee@example.com", password: "secret12", allow_multi_login: true }),
    })
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("用户名已存在")
    expect((wrapper.get("[data-testid=create-username]").element as HTMLInputElement).value).toBe("lee")
  })

  it("writes the filter into the address and requests that window", async () => {
    const { wrapper, router } = await mountIndex(["admin:user:list", "admin:role:read"], "/system/user?start=21&end=40")
    await flushPromises()
    await wrapper.get("[data-testid=filter-username]").setValue("kai")
    await wrapper.get("[data-testid=filter-role]").setValue("4")
    await wrapper.get("[data-testid=filter-apply]").trigger("click")
    await flushPromises()

    const filter = String(router.currentRoute.value.query.filter)
    expect(router.currentRoute.value.query).toMatchObject({ start: "1", end: "20" })
    expect(JSON.parse(filter)).toEqual({
      conditions: [
        { field: "username", op: "ilike", value: "%kai%" },
        { field: "role_id", op: "eq", value: 4 },
      ],
    })
    const listCall = request.mock.calls.map((call) => String(call[0])).find((path) => path.startsWith("/api/v1/users?") && path.includes("filter="))
    expect(listCall).toBeTruthy()
    expect(new URL(listCall ?? "", "http://local").searchParams.get("filter")).toBe(filter)
  })

  it("jumps a deep empty window once", async () => {
    request.mockImplementation(async (path: string) => {
      const params = new URL(path, "http://local").searchParams
      const start = Number(params.get("start"))
      if (start === 1) return page([user], 5, 1, 5)
      return page([], 5, start, Number(params.get("end")))
    })
    const { router } = await mountIndex(["admin:user:list"], "/system/user?start=100001&end=100020")
    await flushPromises()
    const listCalls = request.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/v1/users?"))
    expect(listCalls).toEqual(["/api/v1/users?start=100001&end=100020", "/api/v1/users?start=1&end=5"])
    expect(router.currentRoute.value.query).toMatchObject({ start: "1", end: "5" })
  })

  it("retreats when the current window is empty", async () => {
    request.mockImplementation(async (path: string) => {
      const start = new URL(path, "http://local").searchParams.get("start")
      if (start === "21") return page([], 5, 21, 40)
      return page([user], 5, 1, 20)
    })
    const { router } = await mountIndex(["admin:user:list"], "/system/user?start=21&end=40")
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ start: "1", end: "5" })
  })

  it("stays on the page when the list is forbidden", async () => {
    request.mockRejectedValue(new HttpError(403, { trace_id: "t", code: "FORBIDDEN", message: "没有访问权限", detail: null }, null))
    const { wrapper, router } = await mountIndex(["admin:user:list"])
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("没有访问权限")
    expect(router.currentRoute.value.path).toBe("/system/user")
  })
})
