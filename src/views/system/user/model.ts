import { HttpError } from "@/api/client"
import { canRequest, clampEndToTotal, DEFAULT_RANGE, retreatIfPageEmpty, windowLength, type RowRange } from "@/components/list/range"

export interface UserRecord {
  id: number
  username: string
  email: string
  is_active: boolean
  allow_multi_login: boolean
  created_at: string
}

export interface RoleOption {
  id: number
  name: string
}

export interface UserPage {
  items: UserRecord[]
  total: number
  start: number
  end: number
}

export interface UserFilterInput {
  username: string
  email: string
  active: "" | "true" | "false"
  createdFrom: string
  createdTo: string
  roleId: string
}

interface FilterCondition {
  field: string
  op: string
  value?: unknown
}

const ILIKE_MAX = 64
const MAX_DATABASE_ID = 2147483647

export function emptyUserFilter(): UserFilterInput {
  return { username: "", email: "", active: "", createdFrom: "", createdTo: "", roleId: "" }
}

export function buildUserFilter(input: UserFilterInput): { filter: string | null; error: string | null } {
  const conditions: FilterCondition[] = []
  const username = textCondition("username", input.username)
  if (username.error) return { filter: null, error: username.error }
  if (username.condition) conditions.push(username.condition)
  const email = textCondition("email", input.email)
  if (email.error) return { filter: null, error: email.error }
  if (email.condition) conditions.push(email.condition)
  if (input.active === "true" || input.active === "false") {
    conditions.push({ field: "is_active", op: "eq", value: input.active === "true" })
  }
  const created = createdCondition(input.createdFrom, input.createdTo)
  if (created.error) return { filter: null, error: created.error }
  if (created.condition) conditions.push(created.condition)
  const role = roleCondition(input.roleId)
  if (role.error) return { filter: null, error: role.error }
  if (role.condition) conditions.push(role.condition)
  if (conditions.length === 0) return { filter: null, error: null }
  return { filter: JSON.stringify({ conditions }), error: null }
}

export function readUserFilter(raw: string | null | undefined): UserFilterInput {
  const input = emptyUserFilter()
  if (!raw) return input
  let conditions: FilterCondition[]
  try {
    const parsed = JSON.parse(raw) as { conditions?: FilterCondition[] }
    conditions = Array.isArray(parsed.conditions) ? parsed.conditions : []
  } catch {
    return input
  }
  for (const condition of conditions) {
    if (condition.field === "username" && condition.op === "ilike" && typeof condition.value === "string") {
      input.username = unwrapContains(condition.value)
    }
    if (condition.field === "email" && condition.op === "ilike" && typeof condition.value === "string") {
      input.email = unwrapContains(condition.value)
    }
    if (condition.field === "is_active" && condition.op === "eq" && typeof condition.value === "boolean") {
      input.active = condition.value ? "true" : "false"
    }
    if (condition.field === "role_id" && condition.op === "eq" && typeof condition.value === "number") {
      input.roleId = String(condition.value)
    }
    if (condition.field === "created_at" && condition.op === "ge" && typeof condition.value === "string") {
      input.createdFrom = toDatetimeLocal(condition.value)
    }
    if (condition.field === "created_at" && condition.op === "le" && typeof condition.value === "string") {
      input.createdTo = toDatetimeLocal(condition.value)
    }
    if (condition.field === "created_at" && condition.op === "between" && Array.isArray(condition.value)) {
      input.createdFrom = toDatetimeLocal(String(condition.value[0] ?? ""))
      input.createdTo = toDatetimeLocal(String(condition.value[1] ?? ""))
    }
  }
  return input
}

export function filterQuery(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === "string" && raw.length > 0 ? raw : null
}

export function userListPath(range: RowRange, filter: string | null): string {
  const params = new URLSearchParams()
  params.set("start", String(range.start))
  params.set("end", String(range.end))
  if (filter) params.set("filter", filter)
  return `/api/v1/users?${params.toString()}`
}

export function membershipFilter(username: string, roleId: number): string {
  return JSON.stringify({
    couple: "and",
    conditions: [
      { field: "username", op: "eq", value: username },
      { field: "role_id", op: "eq", value: roleId },
    ],
  })
}

export function heldRoleIds(roles: readonly { id: number }[], totals: readonly number[]): number[] {
  return roles.filter((_, index) => (totals[index] ?? 0) > 0).map((role) => role.id)
}

const LIST_ROUTE_LIMIT = 100
const LIST_ROUTE_RESERVE = 20
const LIST_ROUTE_WINDOW_MS = 60_000

export function mergeRoleIds(applied: readonly number[], selected: readonly number[], fresh: readonly number[]): number[] {
  const wanted = new Set(selected)
  const baseline = new Set(applied)
  const removed = new Set(applied.filter((id) => !wanted.has(id)))
  const next = new Set(fresh.filter((id) => !removed.has(id)))
  for (const id of selected) if (!baseline.has(id)) next.add(id)
  return [...next].sort((left, right) => left - right)
}

export function takeListBudget(
  usedAt: readonly number[],
  now: number,
  count: number,
  limit = LIST_ROUTE_LIMIT,
  reserve = LIST_ROUTE_RESERVE,
): { ok: boolean; usedAt: number[] } {
  const fresh = usedAt.filter((stamp) => now >= stamp && now - stamp < LIST_ROUTE_WINDOW_MS)
  if (count < 1) return { ok: true, usedAt: fresh }
  if (fresh.length + count > limit - reserve) return { ok: false, usedAt: fresh }
  return { ok: true, usedAt: [...fresh, ...Array.from({ length: count }, () => now)] }
}

let listProbeStamps: number[] = []

export function reserveListProbes(count: number, now = Date.now()): boolean {
  const next = takeListBudget(listProbeStamps, now, count)
  listProbeStamps = next.usedAt
  return next.ok
}

export function settleUserWindow(range: RowRange, itemCount: number, total: number): RowRange {
  if (total < 1) return range.start === 1 ? range : DEFAULT_RANGE
  if (range.start > total) return lastWindow(range, total)
  return clampEndToTotal(retreatIfPageEmpty(range, itemCount), total)
}

function lastWindow(range: RowRange, total: number): RowRange {
  const next = { start: Math.max(1, total - windowLength(range) + 1), end: total }
  return canRequest(next) ? next : DEFAULT_RANGE
}

export function userIdParam(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) return null
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id > MAX_DATABASE_ID) return null
  return id
}

export function createUserBody(input: { username: string; email: string; password: string; allowMultiLogin: boolean }) {
  return {
    username: input.username.trim(),
    email: input.email.trim(),
    password: input.password,
    allow_multi_login: input.allowMultiLogin,
  }
}

export function updateUserBody(input: { email: string; isActive: boolean; allowMultiLogin: boolean }) {
  return {
    email: input.email.trim(),
    is_active: input.isActive,
    allow_multi_login: input.allowMultiLogin,
  }
}

export function resetPasswordBody(password: string) {
  return { new_password: password }
}

export function formatUserError(error: unknown): string {
  if (!(error instanceof HttpError)) return "暂时不可用"
  if (error.status === 502 || error.status === 503 || error.status === 504) return "暂时不可用"
  if (error.status === 429) return error.retryAfter ? `请稍后再试（${error.retryAfter}）` : "请稍后再试"
  if (error.status === 403) return error.body.message || "没有权限"
  if (error.status === 400 && error.body.detail) return `${error.body.message}（${error.body.detail}）`
  return error.body.message || "暂时不可用"
}

export function formatTimestamp(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", hour12: false }).format(date)
}

function textCondition(field: string, raw: string): { condition?: FilterCondition; error?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return {}
  const pattern = `%${trimmed.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
  if (pattern.length > ILIKE_MAX) return { error: "筛选内容过长" }
  return { condition: { field, op: "ilike", value: pattern } }
}

function createdCondition(from: string, to: string): { condition?: FilterCondition; error?: string } {
  const start = bound(from)
  const end = bound(to)
  if (start === "invalid" || end === "invalid") return { error: "创建时间无效" }
  if (start && end) return { condition: { field: "created_at", op: "between", value: [start, end] } }
  if (start) return { condition: { field: "created_at", op: "ge", value: start } }
  if (end) return { condition: { field: "created_at", op: "le", value: end } }
  return {}
}

function bound(raw: string): string | null | "invalid" {
  if (!raw.trim()) return null
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return "invalid"
  return date.toISOString()
}

function roleCondition(raw: string): { condition?: FilterCondition; error?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return {}
  if (!/^[1-9]\d*$/.test(trimmed)) return { error: "角色无效" }
  const id = Number(trimmed)
  if (id > MAX_DATABASE_ID) return { error: "角色无效" }
  return { condition: { field: "role_id", op: "eq", value: id } }
}

function unwrapContains(pattern: string): string {
  if (pattern.length < 2 || !pattern.startsWith("%") || !pattern.endsWith("%")) return pattern
  return pattern.slice(1, -1).replace(/\\([\\%_])/g, "$1")
}

function toDatetimeLocal(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
