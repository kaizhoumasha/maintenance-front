import { flushPromises, mount } from "@vue/test-utils"
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { createPinia, setActivePinia } from "pinia"
import { describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { HttpError } from "@/api/client"
import { useSessionStore } from "@/auth/session"
import UserDetail from "@/views/system/user/detail.vue"

const request = vi.hoisted(() => vi.fn())

vi.mock("@/app/api", () => ({
  getApi: () => ({ request }),
}))

vi.mock("@/app/unauthorized", () => ({
  handleUnauthorized: vi.fn(async () => {}),
}))

const disabledUser = {
  id: 7,
  username: "kai",
  email: "disabled@example.com",
  is_active: false,
  allow_multi_login: true,
  created_at: "2026-01-01T00:00:00.000Z",
}

describe("cached user detail", () => {
  it("does not offer the default profile before the fresh read returns", async () => {
    let release = () => {}
    const gate = new Promise<typeof disabledUser>((resolve) => {
      release = () => resolve(disabledUser)
    })
    let visits = 0
    request.mockImplementation((path: string) => {
      if (path === "/api/v1/users/7") {
        visits += 1
        return visits === 1 ? Promise.resolve(disabledUser) : gate
      }
      if (path === "/api/v1/roles") return Promise.resolve([])
      if (String(path).includes("filter=")) return Promise.resolve({ items: [], total: 0, start: 1, end: 1 })
      return Promise.resolve({ ...disabledUser, id: 1 })
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    const session = useSessionStore()
    session.setAccessToken("token")
    session.setPermissions(["admin:user:read", "admin:user:update"])
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/system/user", component: { template: "<p>list</p>" } },
        { path: "/system/user/:id", component: UserDetail },
      ],
    })
    await router.push("/system/user/7")
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = mount(UserDetail, {
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()
    await router.push("/system/user/8")
    await flushPromises()
    await router.push("/system/user/7")
    await flushPromises()
    const email = wrapper.get("[data-testid=user-email]").element as HTMLInputElement
    const active = wrapper.get("[data-testid=user-active]").element as HTMLInputElement
    expect(email.value).toBe("disabled@example.com")
    expect(active.checked).toBe(false)
    release()
    await flushPromises()
  })

  it("shows a read failure instead of a permanent loading line", async () => {
    request.mockImplementation((path: string) => {
      if (path === "/api/v1/users/7") {
        return Promise.reject(new HttpError(403, { trace_id: "t", code: "X", message: "没有访问权限", detail: null }, null))
      }
      return Promise.resolve({ id: 1 })
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    const session = useSessionStore()
    session.setAccessToken("token")
    session.setPermissions(["admin:user:read"])
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/system/user", component: { template: "<p>list</p>" } },
        { path: "/system/user/:id", component: UserDetail },
      ],
    })
    await router.push("/system/user/7")
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = mount(UserDetail, {
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()
    expect(wrapper.text()).not.toContain("正在读取")
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("没有访问权限")
  })
})
