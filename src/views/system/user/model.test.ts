import { HttpError } from "@/api/client"
import { describe, expect, it } from "vitest"
import {
  buildUserFilter,
  createUserBody,
  emptyUserFilter,
  formatUserError,
  heldRoleIds,
  mergeRoleIds,
  membershipFilter,
  readUserFilter,
  resetPasswordBody,
  settleUserWindow,
  takeListBudget,
  updateUserBody,
  userIdParam,
  userListPath,
} from "@/views/system/user/model"

const empty = emptyUserFilter()

describe("buildUserFilter", () => {
  it("omits an empty filter", () => {
    expect(buildUserFilter(empty)).toEqual({ filter: null, error: null })
  })

  it("wraps text in a contains pattern and escapes like metacharacters", () => {
    const result = buildUserFilter({ ...empty, username: " 100%_\\ ", email: "A@B" })
    expect(result.error).toBeNull()
    expect(JSON.parse(result.filter ?? "")).toEqual({
      conditions: [
        { field: "username", op: "ilike", value: "%100\\%\\_\\\\%" },
        { field: "email", op: "ilike", value: "%A@B%" },
      ],
    })
  })

  it("rejects a contains pattern longer than 64 characters", () => {
    expect(buildUserFilter({ ...empty, username: "a".repeat(63) }).error).toBe("筛选内容过长")
  })

  it("maps active, role and a creation range", () => {
    const result = buildUserFilter({
      ...empty,
      active: "false",
      roleId: "12",
      createdFrom: "2026-01-01T00:00",
      createdTo: "2026-01-02T00:00",
    })
    const body = JSON.parse(result.filter ?? "") as { conditions: Array<{ field: string; op: string; value: unknown }> }
    expect(body.conditions).toEqual([
      { field: "is_active", op: "eq", value: false },
      { field: "created_at", op: "between", value: body.conditions[1]?.value },
      { field: "role_id", op: "eq", value: 12 },
    ])
    const [from, to] = body.conditions[1]?.value as [string, string]
    expect(Date.parse(from)).toBe(new Date("2026-01-01T00:00").getTime())
    expect(Date.parse(to)).toBe(new Date("2026-01-02T00:00").getTime())
    expect(from.endsWith("Z")).toBe(true)
  })

  it("uses a single bound for creation time", () => {
    expect(JSON.parse(buildUserFilter({ ...empty, createdFrom: "2026-01-01T00:00" }).filter ?? "").conditions[0].op).toBe("ge")
    expect(JSON.parse(buildUserFilter({ ...empty, createdTo: "2026-01-02T00:00" }).filter ?? "").conditions[0].op).toBe("le")
  })

  it("rejects an invalid creation time or role id", () => {
    expect(buildUserFilter({ ...empty, createdFrom: "yesterday" }).error).toBe("创建时间无效")
    expect(buildUserFilter({ ...empty, roleId: "0" }).error).toBe("角色无效")
    expect(buildUserFilter({ ...empty, roleId: "2147483648" }).error).toBe("角色无效")
  })
})

describe("readUserFilter", () => {
  it("restores the fields this page writes", () => {
    const built = buildUserFilter({
      ...empty,
      username: "a%b",
      email: "a@b.c",
      active: "true",
      roleId: "3",
      createdFrom: "2026-01-01T08:30",
      createdTo: "2026-01-01T18:00",
    })
    const read = readUserFilter(built.filter)
    expect(read.username).toBe("a%b")
    expect(read.email).toBe("a@b.c")
    expect(read.active).toBe("true")
    expect(read.roleId).toBe("3")
    expect(buildUserFilter(read).filter).toBe(built.filter)
  })

  it("returns an empty form for a missing or unreadable filter", () => {
    expect(readUserFilter(null)).toEqual(empty)
    expect(readUserFilter("{")).toEqual(empty)
  })
})

describe("user requests", () => {
  it("builds a start/end list path and a role membership probe", () => {
    expect(userListPath({ start: 21, end: 40 }, null)).toBe("/api/v1/users?start=21&end=40")
    const path = userListPath({ start: 1, end: 1 }, membershipFilter("kai", 4))
    const params = new URL(path, "http://local").searchParams
    expect(params.get("start")).toBe("1")
    expect(params.get("end")).toBe("1")
    expect(params.has("page")).toBe(false)
    expect(JSON.parse(params.get("filter") ?? "")).toEqual({
      couple: "and",
      conditions: [
        { field: "username", op: "eq", value: "kai" },
        { field: "role_id", op: "eq", value: 4 },
      ],
    })
  })

  it("keeps role ids whose probe found a row", () => {
    expect(heldRoleIds([{ id: 1 }, { id: 2 }, { id: 3 }], [0, 2, 1])).toEqual([2, 3])
  })

  it("keeps a role granted after the page opened and still applies the operator's toggles", () => {
    expect(mergeRoleIds([4], [4], [4, 9])).toEqual([4, 9])
    expect(mergeRoleIds([4], [], [4, 9])).toEqual([9])
    expect(mergeRoleIds([4], [4, 5], [9])).toEqual([5, 9])
  })

  it("leaves list-route capacity after membership probes and forgets them after a minute", () => {
    const first = takeListBudget([], 1_000, 80)
    expect(first.ok).toBe(true)
    expect(takeListBudget(first.usedAt, 1_000, 1).ok).toBe(false)
    expect(takeListBudget(first.usedAt, 61_000, 80).ok).toBe(true)
  })

  it("moves an emptied window back and pulls the end onto the total", () => {
    expect(settleUserWindow({ start: 21, end: 40 }, 0, 20)).toEqual({ start: 1, end: 20 })
    expect(settleUserWindow({ start: 21, end: 40 }, 0, 30)).toEqual({ start: 1, end: 20 })
    expect(settleUserWindow({ start: 1, end: 40 }, 25, 25)).toEqual({ start: 1, end: 25 })
    expect(settleUserWindow({ start: 1, end: 20 }, 0, 0)).toEqual({ start: 1, end: 20 })
  })

  it("jumps a window past the total in one step", () => {
    expect(settleUserWindow({ start: 100001, end: 100020 }, 0, 0)).toEqual({ start: 1, end: 20 })
    expect(settleUserWindow({ start: 100001, end: 100020 }, 0, 5)).toEqual({ start: 1, end: 5 })
    expect(settleUserWindow({ start: 81, end: 100 }, 0, 50)).toEqual({ start: 31, end: 50 })
  })

  it("reads a database id and builds create, update and reset bodies", () => {
    expect(userIdParam("12")).toBe(12)
    expect(userIdParam("0")).toBeNull()
    expect(userIdParam(["8"])).toBe(8)
    expect(createUserBody({ username: " kai ", email: " a@b.c ", password: "secret12", allowMultiLogin: true })).toEqual({
      username: "kai",
      email: "a@b.c",
      password: "secret12",
      allow_multi_login: true,
    })
    expect(updateUserBody({ email: " a@b.c ", isActive: false, allowMultiLogin: false })).toEqual({
      email: "a@b.c",
      is_active: false,
      allow_multi_login: false,
    })
    expect(resetPasswordBody("secret12")).toEqual({ new_password: "secret12" })
  })
})

describe("formatUserError", () => {
  it("shows the server message, validation detail, retry hint, and a fixed unavailable line", () => {
    const error = (status: number, message: string, detail: string | null = null, retryAfter: string | null = null) =>
      new HttpError(status, { trace_id: "t", code: "X", message, detail }, retryAfter)
    expect(formatUserError(error(400, "请求参数错误", "body.email: 格式错误"))).toBe("请求参数错误（body.email: 格式错误）")
    expect(formatUserError(error(409, "邮箱已被注册"))).toBe("邮箱已被注册")
    expect(formatUserError(error(403, "没有访问权限"))).toBe("没有访问权限")
    expect(formatUserError(error(403, ""))).toBe("没有权限")
    expect(formatUserError(error(429, "太多", null, "5"))).toBe("请稍后再试（5）")
    expect(formatUserError(error(429, "太多"))).toBe("请稍后再试")
    expect(formatUserError(error(503, "数据库暂不可用，请稍后重试"))).toBe("暂时不可用")
    expect(formatUserError(new Error("boom"))).toBe("暂时不可用")
  })
})
