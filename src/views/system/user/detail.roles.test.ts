import { flushPromises, mount } from "@vue/test-utils"
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { useSessionStore } from "@/auth/session"
import UserDetail from "@/views/system/user/detail.vue"

const request = vi.hoisted(() => vi.fn())

vi.mock("@/app/api", () => ({
  getApi: () => ({ request }),
}))

vi.mock("@/app/unauthorized", () => ({
  handleUnauthorized: vi.fn(async () => {}),
}))

const user = {
  id: 7,
  username: "kai",
  email: "kai@example.com",
  is_active: true,
  allow_multi_login: false,
  created_at: "2026-01-01T00:00:00.000Z",
}

const permissions = ["admin:user:list", "admin:user:read", "admin:user:assign_role", "admin:role:read"]

async function mountDetail() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const session = useSessionStore()
  session.setAccessToken("token")
  session.setPermissions(permissions)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/system/user", component: { template: "<p>list</p>" } },
      { path: "/system/user/:id", component: UserDetail },
    ],
  })
  await router.push("/system/user/7")
  await router.isReady()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = mount(UserDetail, {
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return wrapper
}

describe("user role assignment", () => {
  beforeEach(() => {
    request.mockReset()
  })

  it("does not spend the shared user-list limit when there are 100 roles", async () => {
    request.mockImplementation(async (path: string) => {
      if (path === "/api/v1/roles") return Array.from({ length: 100 }, (_, index) => ({ id: index + 1, name: `r${index}` }))
      if (String(path).includes("filter=")) return { items: [], total: 0, start: 1, end: 1 }
      return user
    })
    const wrapper = await mountDetail()
    expect(request.mock.calls.some((call) => String(call[0]).includes("filter="))).toBe(false)
    expect(wrapper.text()).toContain("占满用户列表")
  })

  it("saves a role granted after the page opened", async () => {
    let probes = 0
    request.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }, { id: 9, name: "audit" }]
      if (String(path).includes("filter=")) {
        probes += 1
        const fresh = probes > 2
        const filter = decodeURIComponent(String(path))
        const holds = filter.includes('"value":4') || (fresh && filter.includes('"value":9'))
        return { items: holds ? [user] : [], total: holds ? 1 : 0, start: 1, end: 1 }
      }
      if (init?.method === "PUT") return undefined
      return user
    })
    const wrapper = await mountDetail()
    expect((wrapper.get("[data-testid=role-4]").element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.get("[data-testid=role-9]").element as HTMLInputElement).checked).toBe(false)
    await wrapper.get("[data-testid=user-roles-save]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7/roles", {
      method: "PUT",
      body: JSON.stringify({ role_ids: [4, 9] }),
    })
  })
})
