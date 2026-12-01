import { flushPromises, mount } from "@vue/test-utils"
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query"
import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createMemoryHistory, createRouter } from "vue-router"
import { HttpError } from "@/api/client"
import { useSessionStore } from "@/auth/session"
import { buildUserFilter, emptyUserFilter } from "@/views/system/user/model"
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

  // Value: protects=an overlong username filter shows 筛选内容过长 and keeps the current query; fails_when=applyFilter still replaces the address after buildUserFilter returns an error; why_new=model.test.ts only asserts the error string, and the list test only applies a valid filter; seam=none; no_claim=server filter validation (fake client, local build only)
  it("keeps the current query when the filter is too long", async () => {
    const { wrapper, router } = await mountIndex(["admin:user:list"], "/system/user?start=21&end=40")
    await wrapper.get("[data-testid=filter-username]").setValue("a".repeat(63))
    await wrapper.get("[data-testid=filter-apply]").trigger("click")
    await flushPromises()

    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("筛选内容过长")
    expect(router.currentRoute.value.query).toMatchObject({ start: "21", end: "40" })
    expect(router.currentRoute.value.query.filter).toBeUndefined()
    const filtered = request.mock.calls.map((call) => String(call[0])).some((path) => path.includes("filter="))
    expect(filtered).toBe(false)
  })

  // Value: protects=a successful create clears the form, shows 已创建, and refetches the list; fails_when=the success branch keeps the typed password or skips invalidateQueries; why_new=the create test only covers a 409 rejection; seam=none; no_claim=server persistence (fake client)
  it("clears the form and reloads the list after a user is created", async () => {
    const { wrapper } = await mountIndex(["admin:user:list", "admin:user:create"])
    const lists = () => request.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/v1/users?"))
    const before = lists().length
    await wrapper.get("[data-testid=user-create-toggle]").trigger("click")
    await wrapper.get("[data-testid=create-username]").setValue("lee")
    await wrapper.get("[data-testid=create-email]").setValue("lee@example.com")
    await wrapper.get("[data-testid=create-password]").setValue("secret12")
    await wrapper.get("[data-testid=create-multi]").setValue(true)
    await wrapper.get("[data-testid=user-create-submit]").trigger("click")
    await flushPromises()

    expect(request).toHaveBeenCalledWith("/api/v1/users", {
      method: "POST",
      body: JSON.stringify({ username: "lee", email: "lee@example.com", password: "secret12", allow_multi_login: true }),
    })
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("已创建")
    expect(wrapper.find("[data-testid=create-username]").exists()).toBe(false)
    expect(lists().length).toBe(before + 1)
    await wrapper.get("[data-testid=user-create-toggle]").trigger("click")
    expect((wrapper.get("[data-testid=create-username]").element as HTMLInputElement).value).toBe("")
    expect((wrapper.get("[data-testid=create-email]").element as HTMLInputElement).value).toBe("")
    expect((wrapper.get("[data-testid=create-password]").element as HTMLInputElement).value).toBe("")
    expect((wrapper.get("[data-testid=create-multi]").element as HTMLInputElement).checked).toBe(false)
  })

  // Value: protects=clearing removes filter from the address and the next list request; fails_when=clear only blanks the inputs and the list keeps the old filter; why_new=no test clicks 清除; seam=none; no_claim=server-side filter evaluation (fake client)
  it("removes the filter from the address when clearing", async () => {
    const filter = JSON.stringify({
      conditions: [{ field: "username", op: "ilike", value: "%kai%" }],
    })
    const { wrapper, router } = await mountIndex(["admin:user:list"], `/system/user?start=21&end=40&filter=${encodeURIComponent(filter)}`)
    const lists = () => request.mock.calls.map((call) => String(call[0])).filter((path) => path.startsWith("/api/v1/users?"))
    const before = lists().length
    const clear = wrapper.findAll("button").find((button) => button.text() === "清除")
    expect(clear?.exists()).toBe(true)
    await clear?.trigger("click")
    await flushPromises()

    expect(router.currentRoute.value.query.filter).toBeUndefined()
    const after = lists()
    expect(after.length).toBe(before + 1)
    expect(new URL(after.at(-1) ?? "", "http://local").searchParams.has("filter")).toBe(false)
  })

  // Value: protects=applying an unchanged filter keeps start and end; fails_when=applyFilter rewrites the window to 1-20 even when the filter string is unchanged; why_new=the existing filter test changes the filter and expects a reset; seam=none; no_claim=a different filter, which still resets
  it("keeps the current window when the same filter is applied again", async () => {
    const filter = JSON.stringify({
      conditions: [{ field: "username", op: "ilike", value: "%kai%" }],
    })
    const { wrapper, router } = await mountIndex(["admin:user:list"], `/system/user?start=21&end=40&filter=${encodeURIComponent(filter)}`)
    await wrapper.get("[data-testid=filter-username]").setValue("kai")
    await wrapper.get("[data-testid=filter-apply]").trigger("click")
    await flushPromises()

    expect(router.currentRoute.value.query).toMatchObject({ start: "21", end: "40", filter })
  })

  // Value: protects=a list URL that already has a filter fills the inputs; fails_when=the appliedFilter watch stops copying readUserFilter into the form; why_new=readUserFilter is unit-tested but the page watch is not; seam=none; no_claim=one-sided created_at restoration
  it("fills the filter inputs from the address", async () => {
    const filter = JSON.stringify({
      conditions: [
        { field: "username", op: "ilike", value: "%kai%" },
        { field: "email", op: "ilike", value: "%a@b.c%" },
        { field: "is_active", op: "eq", value: false },
        { field: "role_id", op: "eq", value: 4 },
      ],
    })
    const { wrapper } = await mountIndex(["admin:user:list", "admin:role:read"], `/system/user?filter=${encodeURIComponent(filter)}`)

    expect((wrapper.get("[data-testid=filter-username]").element as HTMLInputElement).value).toBe("kai")
    expect((wrapper.get("[data-testid=filter-email]").element as HTMLInputElement).value).toBe("a@b.c")
    expect((wrapper.get("[data-testid=filter-active]").element as HTMLSelectElement).value).toBe("false")
    expect((wrapper.get("[data-testid=filter-role]").element as HTMLSelectElement).value).toBe("4")
  })

  // Value: protects=a second create while the first POST is pending does not send another request; fails_when=submitCreate ignores pending and posts again; why_new=the create tests wait until the request settles; seam=none; no_claim=detail save, reset, and role save (create form only)
  it("does not send a second create while the first request is pending", async () => {
    let finish: (value: unknown) => void = () => {}
    const gate = new Promise((resolve) => {
      finish = resolve
    })
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") return gate
      return page([user], 40)
    })
    const { wrapper } = await mountIndex(["admin:user:list", "admin:user:create"])
    await wrapper.get("[data-testid=user-create-toggle]").trigger("click")
    await wrapper.get("[data-testid=create-username]").setValue("lee")
    await wrapper.get("[data-testid=create-email]").setValue("lee@example.com")
    await wrapper.get("[data-testid=create-password]").setValue("secret12")
    const creating = wrapper.get("[data-testid=user-create-submit]").trigger("click")
    await flushPromises()
    await wrapper.findAll("form")[1]?.trigger("submit")
    await flushPromises()

    const posts = () => request.mock.calls.filter((call) => call[1]?.method === "POST")
    expect(posts()).toHaveLength(1)
    finish(undefined)
    await creating
    await flushPromises()
    expect(posts()).toHaveLength(1)
  })

  // Value: protects=a creation filter with only a start or only an end is shown in the matching field and sent back as ge or le; fails_when=readUserFilter drops one-sided created_at bounds or the date inputs are not applied; why_new=buildUserFilter tests write ge and le, and the page roundtrip uses between because both fields are set; seam=none; no_claim=server-side date evaluation (fake client, local datetime conversion)
  it("restores a one-sided creation time and writes the other bound", async () => {
    const from = "2026-01-01T08:30"
    const built = buildUserFilter({ ...emptyUserFilter(), createdFrom: from })
    const { wrapper, router } = await mountIndex(["admin:user:list"], `/system/user?filter=${encodeURIComponent(built.filter ?? "")}`)
    expect((wrapper.get("[data-testid=filter-from]").element as HTMLInputElement).value).toBe(from)
    expect((wrapper.get("[data-testid=filter-to]").element as HTMLInputElement).value).toBe("")

    await wrapper.get("[data-testid=filter-from]").setValue("")
    await wrapper.get("[data-testid=filter-to]").setValue("2026-01-02T18:00")
    await wrapper.get("[data-testid=filter-apply]").trigger("click")
    await flushPromises()

    const filter = JSON.parse(String(router.currentRoute.value.query.filter)) as {
      conditions: Array<{ field: string; op: string; value: string }>
    }
    expect(filter.conditions).toEqual([{ field: "created_at", op: "le", value: filter.conditions[0]?.value }])
    expect(filter.conditions[0]?.value.endsWith("Z")).toBe(true)
    expect((wrapper.get("[data-testid=filter-from]").element as HTMLInputElement).value).toBe("")
    expect((wrapper.get("[data-testid=filter-to]").element as HTMLInputElement).value).toBe("2026-01-02T18:00")
  })

  // Value: protects=the list shows a locale creation time and the original text when the timestamp cannot be parsed; fails_when=the cell prints the raw ISO or Invalid Date after the NaN guard is removed; why_new=list tests assert the name and email but never the created_at cell, and model tests never call formatTimestamp; seam=none; no_claim=a specific timezone (expected text uses the same Intl options as the page, fake client)
  it("shows a local creation time and leaves an unparseable value as written", async () => {
    const valid = "2026-01-01T00:00:00.000Z"
    const invalid = "not-a-date"
    request.mockImplementation(async () =>
      page([
        user,
        { ...user, id: 8, username: "lee", email: "lee@example.com", created_at: invalid },
      ]),
    )
    const { wrapper } = await mountIndex(["admin:user:list"])
    const formatted = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", hour12: false }).format(new Date(valid))
    expect(wrapper.text()).toContain(formatted)
    expect(wrapper.text()).not.toContain(valid)
    expect(wrapper.text()).toContain(invalid)
    expect(wrapper.text()).not.toContain("Invalid Date")
  })

  it("clears a list error after a later window succeeds and keeps a newer notice", async () => {
    let failNextWindow = true
    request.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === "POST") return user
      if (failNextWindow && path.includes("start=21")) {
        return Promise.reject(new HttpError(503, { trace_id: "t", code: "X", message: "down", detail: null }, null))
      }
      return page([user], 40)
    })
    const { wrapper } = await mountIndex(["admin:user:list", "admin:user:create"])
    await wrapper.get("[data-testid=next-window]").trigger("click")
    await flushPromises()
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("暂时不可用")

    await wrapper.get("[data-testid=previous-window]").trigger("click")
    await flushPromises()
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("")

    await wrapper.get("[data-testid=next-window]").trigger("click")
    await flushPromises()
    failNextWindow = false
    await wrapper.get("[data-testid=user-create-toggle]").trigger("click")
    await wrapper.get("[data-testid=create-username]").setValue("lee")
    await wrapper.get("[data-testid=create-email]").setValue("lee@example.com")
    await wrapper.get("[data-testid=create-password]").setValue("secret12")
    await wrapper.get("[data-testid=user-create-submit]").trigger("click")
    await flushPromises()
    expect(wrapper.get("[data-testid=user-notice]").text()).toBe("已创建")
  })
})
