import { flushPromises, mount } from "@vue/test-utils"
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { HttpError } from "@/api/client"
import { useSessionStore } from "@/auth/session"
import UserDetail from "@/views/system/user/detail.vue"

const request = vi.hoisted(() => vi.fn())
const handleUnauthorized = vi.hoisted(() => vi.fn(async () => {}))

vi.mock("@/app/api", () => ({
  getApi: () => ({ request }),
}))

vi.mock("@/app/unauthorized", () => ({
  handleUnauthorized,
}))

const user = {
  id: 7,
  username: "kai",
  email: "kai@example.com",
  is_active: true,
  allow_multi_login: false,
  created_at: "2026-01-01T00:00:00.000Z",
}

const permissions = [
  "admin:user:list",
  "admin:user:read",
  "admin:user:update",
  "admin:user:reset_password",
  "admin:user:assign_role",
  "admin:role:read",
]

function httpError(status: number, message: string) {
  return new HttpError(status, { trace_id: "t", code: "X", message, detail: null }, null)
}

async function mountDetail(codes: string[], path = "/system/user/7") {
  const pinia = createPinia()
  setActivePinia(pinia)
  const session = useSessionStore()
  session.setAccessToken("token")
  session.setPermissions(codes)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/system/user", component: { template: "<p>list</p>" } },
      { path: "/system/user/:id", component: UserDetail },
    ],
  })
  await router.push(path)
  await router.isReady()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = mount(UserDetail, {
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  await flushPromises()
  return { wrapper, router }
}

describe("user detail", () => {
  beforeEach(() => {
    request.mockReset()
    handleUnauthorized.mockClear()
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/users/me") return { ...user, id: 1 }
      if (init?.method === "PUT" && path === "/api/v1/users/7") return { ...user, email: "new@example.com", is_active: false }
      if (init?.method === "PUT") return undefined
      if (init?.method === "POST") return undefined
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) {
        const filter = new URL(path, "http://local").searchParams.get("filter") ?? ""
        const holds = filter.includes('"value":4') || filter.includes('"value": 4')
        return { items: holds ? [user] : [], total: holds ? 1 : 0, start: 1, end: 1 }
      }
      return user
    })
  })

  it("saves the visible profile fields", async () => {
    const { wrapper } = await mountDetail(permissions)
    expect(wrapper.text()).toContain("kai")
    expect(wrapper.text()).toContain("停用会使该用户已有会话失效")
    await wrapper.get("[data-testid=user-email]").setValue("new@example.com")
    await wrapper.get("[data-testid=user-active]").setValue(false)
    await wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7", {
      method: "PUT",
      body: JSON.stringify({ email: "new@example.com", is_active: false, allow_multi_login: false }),
    })
  })

  it("keeps the unsaved email when the update conflicts and reads the server again", async () => {
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT") throw httpError(409, "邮箱已被注册")
      return user
    })
    const { wrapper } = await mountDetail(permissions)
    await wrapper.get("[data-testid=user-email]").setValue("new@example.com")
    await wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    const reads = request.mock.calls.filter((call) => call[0] === "/api/v1/users/7" && call[1]?.method !== "PUT")
    expect(reads.length).toBeGreaterThan(1)
    expect((wrapper.get("[data-testid=user-email]").element as HTMLInputElement).value).toBe("new@example.com")
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("邮箱已被注册")
  })

  it("drops a save that finishes after the route shows another user", async () => {
    let finish: (value: unknown) => void = () => {}
    const gate = new Promise((resolve) => {
      finish = resolve
    })
    const lee = { ...user, id: 8, username: "lee", email: "lee@example.com" }
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT" && path === "/api/v1/users/7") return gate
      if (path === "/api/v1/users/8") return lee
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) return { items: [], total: 0, start: 1, end: 1 }
      return user
    })
    const { wrapper, router } = await mountDetail(permissions)
    await wrapper.get("[data-testid=user-email]").setValue("kai-new@example.com")
    const saving = wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    await router.push("/system/user/8")
    await flushPromises()
    finish({ ...user, email: "kai-new@example.com", is_active: false })
    await saving
    await flushPromises()
    expect(router.currentRoute.value.path).toBe("/system/user/8")
    expect(wrapper.text()).toContain("lee")
    expect((wrapper.get("[data-testid=user-email]").element as HTMLInputElement).value).toBe("lee@example.com")
    expect(request.mock.calls.filter((call) => call[1]?.method === "PUT").map((call) => call[0])).toEqual(["/api/v1/users/7"])
  })

  it("does not keep the previous user's roles after the route changes", async () => {
    let finish: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    const lee = { ...user, id: 8, username: "lee", email: "lee@example.com" }
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT" && path === "/api/v1/users/7/roles") {
        await gate
        return undefined
      }
      if (path === "/api/v1/users/8") return lee
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) {
        const filter = new URL(path, "http://local").searchParams.get("filter") ?? ""
        const holds = filter.includes("kai") && filter.includes('"value":4')
        return { items: holds ? [user] : [], total: holds ? 1 : 0, start: 1, end: 1 }
      }
      return user
    })
    const { wrapper, router } = await mountDetail(permissions)
    expect((wrapper.get("[data-testid=role-4]").element as HTMLInputElement).checked).toBe(true)
    const saving = wrapper.get("[data-testid=user-roles-save]").trigger("click")
    await flushPromises()
    await router.push("/system/user/8")
    await flushPromises()
    finish()
    await saving
    await flushPromises()
    expect((wrapper.get("[data-testid=role-4]").element as HTMLInputElement).checked).toBe(false)
    expect(wrapper.get("[data-testid=user-notice]").text()).not.toContain("已保存角色")
    await wrapper.get("[data-testid=user-roles-save]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/8/roles", {
      method: "PUT",
      body: JSON.stringify({ role_ids: [] }),
    })
  })

  it("closes the detail and refreshes the list when the user is gone", async () => {
    request.mockRejectedValue(httpError(404, "用户不存在"))
    const { router } = await mountDetail(permissions)
    expect(router.currentRoute.value.path).toBe("/system/user")
  })

  it("resets the password without leaving the detail", async () => {
    const { wrapper, router } = await mountDetail(permissions)
    expect(wrapper.text()).toContain("重置密码会使该用户已有会话失效")
    await wrapper.get("[data-testid=user-password]").setValue("secret12")
    await wrapper.get("[data-testid=user-reset]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7/reset-password", {
      method: "POST",
      body: JSON.stringify({ new_password: "secret12" }),
    })
    expect(router.currentRoute.value.path).toBe("/system/user/7")
    expect(wrapper.get("[data-testid=user-notice]").text()).toContain("已重置密码")
    expect(handleUnauthorized).not.toHaveBeenCalled()
  })

  it("ends this session when the reset user is the signed-in user", async () => {
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/users/me") return { ...user, id: 7 }
      if (init?.method === "POST") return undefined
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) return { items: [], total: 0, start: 1, end: 1 }
      return user
    })
    const { wrapper } = await mountDetail(permissions)
    await wrapper.get("[data-testid=user-password]").setValue("secret12")
    await wrapper.get("[data-testid=user-reset]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7/reset-password", {
      method: "POST",
      body: JSON.stringify({ new_password: "secret12" }),
    })
    expect(handleUnauthorized).toHaveBeenCalledOnce()
    expect(wrapper.get("[data-testid=user-notice]").text()).not.toContain("已重置密码")
  })

  it("replaces the probed roles and keeps a rejected selection", async () => {
    const { wrapper } = await mountDetail(permissions)
    const box = wrapper.get("[data-testid=role-4]")
    expect((box.element as HTMLInputElement).checked).toBe(true)
    await box.setValue(false)
    await wrapper.get("[data-testid=user-roles-save]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7/roles", {
      method: "PUT",
      body: JSON.stringify({ role_ids: [] }),
    })

    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT" && String(path).endsWith("/roles")) throw httpError(409, "至少需要保留一个可设置角色权限的活跃用户")
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) return { items: [user], total: 1, start: 1, end: 1 }
      return user
    })
    await box.setValue(false)
    await wrapper.get("[data-testid=user-roles-save]").trigger("click")
    await flushPromises()
    expect((box.element as HTMLInputElement).checked).toBe(false)
    expect(wrapper.get("[data-testid=user-notice]").text()).toContain("至少")
  })

  it("hides actions the operator cannot perform and does not probe roles it cannot read", async () => {
    const { wrapper } = await mountDetail(["admin:user:read", "admin:user:assign_role"])
    expect(wrapper.find("[data-testid=user-save]").exists()).toBe(false)
    expect(wrapper.find("[data-testid=user-reset]").exists()).toBe(false)
    expect(wrapper.find("[data-testid=user-roles-save]").exists()).toBe(false)
    expect(wrapper.text()).toContain("无法读取当前角色")
    expect(request.mock.calls.some((call) => call[0] === "/api/v1/roles")).toBe(false)
    expect(request.mock.calls.some((call) => String(call[0]).includes("filter="))).toBe(false)
  })
})
