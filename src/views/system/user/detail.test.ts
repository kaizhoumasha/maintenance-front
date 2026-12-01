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

  // Value: protects=checking 允许多处登录 sends allow_multi_login true and the form then shows the flag from the save response; fails_when=the checkbox is unbound or saveProfile stops copying allow_multi_login from the response; why_new=the save test left the box unchecked and never read it back, so a false body still matched; seam=none; no_claim=late detail read (response is applied directly, fake client)
  it("saves the visible profile fields", async () => {
    const { wrapper } = await mountDetail(permissions)
    expect(wrapper.text()).toContain("kai")
    expect(wrapper.text()).toContain("停用会使该用户已有会话失效")
    await wrapper.get("[data-testid=user-email]").setValue("new@example.com")
    await wrapper.get("[data-testid=user-active]").setValue(false)
    await wrapper.get("[data-testid=user-multi]").setValue(true)
    await wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7", {
      method: "PUT",
      body: JSON.stringify({ email: "new@example.com", is_active: false, allow_multi_login: true }),
    })
    expect((wrapper.get("[data-testid=user-multi]").element as HTMLInputElement).checked).toBe(false)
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

  // Value: protects=unsaved active and multi-login flags survive a conflict refetch when the email was not edited; fails_when=the dirty check ignores isActive and allowMultiLogin and the refetch writes the server flags; why_new=the conflict test dirties the email, and any one dirty field skips the whole copy; seam=none; no_claim=server conflict rules (fake 409, no persisted user)
  it("keeps unsaved active and multi-login flags when a conflict refetches", async () => {
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT") throw httpError(409, "邮箱已被注册")
      return user
    })
    const { wrapper } = await mountDetail(permissions)
    await wrapper.get("[data-testid=user-active]").setValue(false)
    await wrapper.get("[data-testid=user-multi]").setValue(true)
    await wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    const reads = request.mock.calls.filter((call) => call[0] === "/api/v1/users/7" && call[1]?.method !== "PUT")
    expect(reads.length).toBeGreaterThan(1)
    expect((wrapper.get("[data-testid=user-active]").element as HTMLInputElement).checked).toBe(false)
    expect((wrapper.get("[data-testid=user-multi]").element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.get("[data-testid=user-email]").element as HTMLInputElement).value).toBe("kai@example.com")
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("邮箱已被注册")
  })

  // Value: protects=a second profile save while the first PUT is pending does not send another request; fails_when=saveProfile ignores pending and posts again; why_new=detail saves wait until the request settles, and the create double-submit test does not open this form; seam=none; no_claim=reset and role save (profile form only, fake client)
  it("does not send a second profile save while the first request is pending", async () => {
    let finish: (value: unknown) => void = () => {}
    const gate = new Promise((resolve) => {
      finish = resolve
    })
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT") return gate
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) return { items: [], total: 0, start: 1, end: 1 }
      return user
    })
    const { wrapper } = await mountDetail(permissions)
    const saving = wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    await wrapper.findAll("form")[0]?.trigger("submit")
    await flushPromises()
    const puts = () => request.mock.calls.filter((call) => call[1]?.method === "PUT")
    expect(puts()).toHaveLength(1)
    finish({ ...user, email: "kai@example.com" })
    await saving
    await flushPromises()
    expect(puts()).toHaveLength(1)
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

  it("drops a save that finishes after leaving and returning to the same user", async () => {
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
    await router.push("/system/user/7")
    await flushPromises()
    finish({ ...user, email: "stale@example.com", is_active: false })
    await saving
    await flushPromises()
    expect(router.currentRoute.value.path).toBe("/system/user/7")
    expect((wrapper.get("[data-testid=user-email]").element as HTMLInputElement).value).toBe("kai@example.com")
    expect((wrapper.get("[data-testid=user-active]").element as HTMLInputElement).checked).toBe(true)
    expect(wrapper.get("[data-testid=user-notice]").text()).not.toContain("已保存")
    expect((wrapper.get("[data-testid=user-save]").element as HTMLButtonElement).disabled).toBe(false)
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

  it("fills the form and roles from the cached user when the detail opens", async () => {
    // Value: protects=opening a user already in the query cache fills the email and role checks; fails_when=the record or assignment watch ignores the value present at mount and a later save sends defaults or an empty role set; why_new=detail tests start from an empty cache, so the watch always sees a later change; seam=none; no_claim=a refetch that replaces the cached object (this cache is fresh and is not refetched)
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
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    queryClient.setQueryData(["users", "detail", 7], user)
    queryClient.setQueryData(["users", "roles", 7, user.username], { roles: [{ id: 4, name: "ops" }], selected: [4] })
    const wrapper = mount(UserDetail, {
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()
    expect((wrapper.get("[data-testid=user-email]").element as HTMLInputElement).value).toBe("kai@example.com")
    expect((wrapper.get("[data-testid=role-4]").element as HTMLInputElement).checked).toBe(true)
  })

  it("replaces a clean cached snapshot when the detail is read again", async () => {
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
    queryClient.setQueryData(["users", "detail", 7], { ...user, email: "old@example.com", is_active: false })
    queryClient.setQueryData(["users", "roles", 7, user.username], { roles: [{ id: 4, name: "ops" }], selected: [] })
    const wrapper = mount(UserDetail, {
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()
    expect((wrapper.get("[data-testid=user-email]").element as HTMLInputElement).value).toBe("kai@example.com")
    expect((wrapper.get("[data-testid=user-active]").element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.get("[data-testid=role-4]").element as HTMLInputElement).checked).toBe(true)
  })

  it("keeps a saved profile when an earlier detail read finishes afterwards", async () => {
    let releaseDetail: (value: typeof user) => void = () => {}
    const detailGate = new Promise<typeof user>((resolve) => {
      releaseDetail = resolve
    })
    request.mockImplementation((path: string, init?: { method?: string }) => {
      if (path === "/api/v1/users/me") return Promise.resolve({ ...user, id: 1 })
      if (path === "/api/v1/roles") return Promise.resolve([{ id: 4, name: "ops" }])
      if (String(path).includes("filter=")) return Promise.resolve({ items: [user], total: 1, start: 1, end: 1 })
      if (path === "/api/v1/users/7" && init?.method === "PUT") return Promise.resolve({ ...user, email: "new@example.com" })
      if (path === "/api/v1/users/7") return detailGate
      return Promise.resolve(user)
    })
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
    queryClient.setQueryData(["users", "detail", 7], { ...user, email: "old@example.com" })
    queryClient.setQueryData(["users", "roles", 7, user.username], { roles: [{ id: 4, name: "ops" }], selected: [] })
    const wrapper = mount(UserDetail, {
      global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
    })
    await flushPromises()
    const email = wrapper.get("[data-testid=user-email]")
    expect((email.element as HTMLInputElement).value).toBe("old@example.com")
    await email.setValue("new@example.com")
    await wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    releaseDetail({ ...user, email: "old@example.com" })
    await flushPromises()
    expect((email.element as HTMLInputElement).value).toBe("new@example.com")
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

  // Value: protects=a non-numeric or oversized user id shows 用户不存在 and does not fetch; fails_when=those ids request /api/v1/users or render the editor; why_new=detail tests only open id 7, and userIdParam tests only 0, 12 and an array; seam=none; no_claim=router-view unmount (the page component is mounted directly, fake client)
  it("shows a missing user for an id that is not a database id", async () => {
    const missing = await mountDetail(permissions, "/system/user/abc")
    expect(missing.wrapper.text()).toContain("用户不存在")
    expect(missing.wrapper.find("[data-testid=user-email]").exists()).toBe(false)
    expect(request).not.toHaveBeenCalled()

    const oversized = await mountDetail(permissions, "/system/user/2147483648")
    expect(oversized.wrapper.text()).toContain("用户不存在")
    expect(oversized.wrapper.find("[data-testid=user-email]").exists()).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })

  // Value: protects=a failed role list shows the server message and hides role saving; fails_when=the roles query error is swallowed or the save button still renders; why_new=detail tests a successful role probe and a 409 on save, not a failed role read; seam=none; no_claim=live role API (fake client)
  it("shows the role-list error and does not offer a role save", async () => {
    request.mockImplementation(async (path: string) => {
      if (path === "/api/v1/roles") throw httpError(403, "没有访问权限")
      return user
    })
    const { wrapper } = await mountDetail(permissions)
    expect(wrapper.text()).toContain("没有访问权限")
    expect(wrapper.find("[data-testid=user-roles-save]").exists()).toBe(false)
    expect(wrapper.find("[data-testid=role-4]").exists()).toBe(false)
  })

  // Value: protects=saving a user the server no longer has leaves the detail for the list; fails_when=a 404 from the profile update no longer calls leaveMissing; why_new=the existing 404 test rejects the initial read, so the save catch never runs; seam=none; no_claim=list refetch (no mounted list query, fake client)
  it("returns to the list when saving a user that is gone", async () => {
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT") throw httpError(404, "用户不存在")
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) return { items: [], total: 0, start: 1, end: 1 }
      return user
    })
    const { wrapper, router } = await mountDetail(permissions)
    await wrapper.get("[data-testid=user-save]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7", {
      method: "PUT",
      body: JSON.stringify({ email: "kai@example.com", is_active: true, allow_multi_login: false }),
    })
    expect(router.currentRoute.value.path).toBe("/system/user")
  })

  // Value: protects=password reset still confirms when the current-user lookup fails and does not end this session; fails_when=a failed /users/me rejects the reset or calls handleUnauthorized; why_new=reset tests only a successful me response for another user and for yourself; seam=none; no_claim=cookie session (handleUnauthorized is mocked, fake client)
  it("keeps the reset confirmation when the current user cannot be read", async () => {
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/users/me") throw new Error("offline")
      if (init?.method === "POST") return undefined
      if (path === "/api/v1/roles") return [{ id: 4, name: "ops" }]
      if (String(path).startsWith("/api/v1/users?")) return { items: [], total: 0, start: 1, end: 1 }
      return user
    })
    const { wrapper, router } = await mountDetail(permissions)
    await wrapper.get("[data-testid=user-password]").setValue("secret12")
    await wrapper.get("[data-testid=user-reset]").trigger("click")
    await flushPromises()
    expect(request).toHaveBeenCalledWith("/api/v1/users/7/reset-password", {
      method: "POST",
      body: JSON.stringify({ new_password: "secret12" }),
    })
    expect(handleUnauthorized).not.toHaveBeenCalled()
    expect(wrapper.get("[data-testid=user-notice]").text()).toContain("已重置密码")
    expect((wrapper.get("[data-testid=user-password]").element as HTMLInputElement).value).toBe("")
    expect(router.currentRoute.value.path).toBe("/system/user/7")
  })
})
