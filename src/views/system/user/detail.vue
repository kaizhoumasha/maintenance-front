<script setup lang="ts">
import { useQuery, useQueryClient } from "@tanstack/vue-query"
import { computed, ref, watch } from "vue"
import { RouterLink, useRoute, useRouter } from "vue-router"
import { HttpError } from "@/api/client"
import { getApi } from "@/app/api"
import { handleUnauthorized } from "@/app/unauthorized"
import { useSessionStore } from "@/auth/session"
import {
  formatUserError,
  heldRoleIds,
  mergeRoleIds,
  membershipFilter,
  reserveListProbes,
  resetPasswordBody,
  updateUserBody,
  userIdParam,
  userListPath,
  type RoleOption,
  type UserPage,
  type UserRecord,
} from "@/views/system/user/model"

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const queryClient = useQueryClient()
const userId = computed(() => userIdParam(route.params.id))

const email = ref("")
const isActive = ref(true)
const allowMultiLogin = ref(false)
const password = ref("")
const selected = ref<number[]>([])
const notice = ref("")
const pending = ref(false)
const loadedId = ref<number | null>(null)
const rolesReadyFor = ref<number | null>(null)
const viewEpoch = ref(0)
watch(userId, () => {
  viewEpoch.value += 1
}, { flush: "sync" })
const appliedProfile = ref<{ email: string; isActive: boolean; allowMultiLogin: boolean } | null>(null)
const appliedRoles = ref<number[] | null>(null)
let detailSerial = 0
const savedThrough = ref(0)

function startedBeforeSave(value: UserRecord) {
  const read = value as UserRecord & { fetchSerial?: number; fetchEpoch?: number }
  if (typeof read.fetchEpoch === "number" && read.fetchEpoch !== viewEpoch.value) return true
  return typeof read.fetchSerial === "number" && read.fetchSerial <= savedThrough.value
}

function sameIds(left: number[], right: number[]) {
  if (left.length !== right.length) return false
  const ordered = (values: number[]) => [...values].sort((first, second) => first - second)
  return ordered(left).every((value, index) => value === ordered(right)[index])
}

function stillHere(id: number, epoch: number) {
  return userId.value === id && viewEpoch.value === epoch
}

const canUpdate = computed(() => session.hasPermission("admin:user:update"))
const canReset = computed(() => session.hasPermission("admin:user:reset_password"))
const canAssign = computed(() => session.hasPermission("admin:user:assign_role"))
const canReadAssignment = computed(() => session.hasPermission("admin:role:read") && session.hasPermission("admin:user:list"))

const { data: record, error: userError, isPending: userPending } = useQuery({
  queryKey: computed(() => ["users", "detail", userId.value]),
  enabled: computed(() => userId.value !== null),
  queryFn: async ({ signal }): Promise<UserRecord> => {
    const fetchSerial = ++detailSerial
    const fetchEpoch = viewEpoch.value
    const data = await getApi().request<UserRecord>(`/api/v1/users/${userId.value}`, { signal })
    return Object.assign({ ...data }, { fetchSerial, fetchEpoch })
  },
})

const {
  data: assignment,
  error: rolesError,
  isPending: rolesPending,
  isError: rolesFailed,
} = useQuery({
  queryKey: computed(() => ["users", "roles", userId.value, record.value?.username]),
  enabled: computed(() => canReadAssignment.value && record.value?.id === userId.value),
  queryFn: async ({ signal }) => {
    const current = record.value
    if (!current) throw new Error("缺少用户")
    const roles = await getApi().request<RoleOption[]>("/api/v1/roles", { signal })
    return { roles, selected: await probeMembership(current.username, roles, signal) }
  },
})

function applyProfile(value: UserRecord) {
  email.value = value.email
  isActive.value = value.is_active
  allowMultiLogin.value = value.allow_multi_login
  appliedProfile.value = { email: value.email, isActive: value.is_active, allowMultiLogin: value.allow_multi_login }
  loadedId.value = value.id
}

watch(userId, (id) => {
  loadedId.value = null
  rolesReadyFor.value = null
  appliedProfile.value = null
  appliedRoles.value = null
  savedThrough.value = 0
  notice.value = ""
  password.value = ""
  pending.value = false
  selected.value = []
  email.value = ""
  isActive.value = true
  allowMultiLogin.value = false
  if (id === null) return
  const cached = queryClient.getQueryData<UserRecord>(["users", "detail", id])
  if (cached?.id === id) applyProfile(cached)
})

watch(
  record,
  (value) => {
    if (!value || userId.value !== value.id || startedBeforeSave(value)) return
    const current = appliedProfile.value
    const dirty =
      current !== null &&
      (email.value !== current.email || isActive.value !== current.isActive || allowMultiLogin.value !== current.allowMultiLogin)
    if (dirty) return
    applyProfile(value)
  },
  { immediate: true },
)

watch(
  assignment,
  (value) => {
    if (!value || userId.value === null) return
    if (appliedRoles.value !== null && !sameIds(selected.value, appliedRoles.value)) return
    selected.value = [...value.selected]
    appliedRoles.value = [...value.selected]
    rolesReadyFor.value = userId.value
  },
  { immediate: true },
)

watch(userError, (error) => {
  const id = userId.value
  if (!error || id === null) return
  notice.value = formatUserError(error)
  if (error instanceof HttpError && error.status === 404) void leaveMissing(id, viewEpoch.value)
})

async function leaveMissing(id: number, epoch: number) {
  if (!stillHere(id, epoch)) return
  await queryClient.invalidateQueries({ queryKey: ["users", "list"] })
  if (!stillHere(id, epoch)) return
  await router.replace("/system/user")
}

async function saveProfile() {
  if (pending.value || userId.value === null) return
  const id = userId.value
  const epoch = viewEpoch.value
  pending.value = true
  notice.value = ""
  try {
    const updated = await getApi().request<UserRecord>(`/api/v1/users/${id}`, {
      method: "PUT",
      body: JSON.stringify(updateUserBody({ email: email.value, isActive: isActive.value, allowMultiLogin: allowMultiLogin.value })),
    })
    if (stillHere(id, epoch)) {
      savedThrough.value = detailSerial
      await queryClient.cancelQueries({ queryKey: ["users", "detail", id] })
      queryClient.setQueryData(["users", "detail", id], updated)
      loadedId.value = updated.id
      email.value = updated.email
      isActive.value = updated.is_active
      allowMultiLogin.value = updated.allow_multi_login
      appliedProfile.value = { email: updated.email, isActive: updated.is_active, allowMultiLogin: updated.allow_multi_login }
    } else {
      await queryClient.invalidateQueries({ queryKey: ["users", "detail", id] })
    }
    await queryClient.invalidateQueries({ queryKey: ["users", "list"] })
    if (!stillHere(id, epoch)) return
    notice.value = "已保存"
  } catch (error) {
    if (!stillHere(id, epoch)) return
    notice.value = formatUserError(error)
    if (error instanceof HttpError && error.status === 409) {
      await queryClient.invalidateQueries({ queryKey: ["users", "detail", id] })
    }
    if (error instanceof HttpError && error.status === 404) await leaveMissing(id, epoch)
  } finally {
    if (stillHere(id, epoch)) pending.value = false
  }
}

async function resetPassword() {
  if (pending.value || userId.value === null) return
  const id = userId.value
  const epoch = viewEpoch.value
  pending.value = true
  notice.value = ""
  try {
    await getApi().request(`/api/v1/users/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify(resetPasswordBody(password.value)),
    })
    const me = await getApi().request<{ id: number }>("/api/v1/users/me").catch(() => null)
    if (me?.id === id) {
      await handleUnauthorized()
      return
    }
    if (!stillHere(id, epoch)) return
    password.value = ""
    notice.value = "已重置密码，该用户需要重新登录"
  } catch (error) {
    if (!stillHere(id, epoch)) return
    notice.value = formatUserError(error)
    if (error instanceof HttpError && error.status === 404) await leaveMissing(id, epoch)
  } finally {
    if (stillHere(id, epoch)) pending.value = false
  }
}

function listBudgetError() {
  return new HttpError(
    400,
    { trace_id: "", code: "LIST_BUDGET", message: "角色读取会占满用户列表的请求限额，请稍后再试", detail: null },
    null,
  )
}

async function probeMembership(username: string, roles: RoleOption[], signal?: AbortSignal) {
  if (!reserveListProbes(roles.length)) throw listBudgetError()
  const pages = await Promise.all(
    roles.map((role) =>
      getApi().request<UserPage>(userListPath({ start: 1, end: 1 }, membershipFilter(username, role.id)), { signal }),
    ),
  )
  return heldRoleIds(roles, pages.map((page) => page.total))
}

async function saveRoles() {
  if (pending.value || userId.value === null || record.value?.username === undefined) return
  const id = userId.value
  const epoch = viewEpoch.value
  const username = record.value.username
  pending.value = true
  notice.value = ""
  try {
    const roles = await getApi().request<RoleOption[]>("/api/v1/roles")
    const fresh = await probeMembership(username, roles)
    const roleIds = mergeRoleIds(appliedRoles.value ?? [], [...selected.value], fresh)
    await getApi().request(`/api/v1/users/${id}/roles`, {
      method: "PUT",
      body: JSON.stringify({ role_ids: roleIds }),
    })
    await queryClient.invalidateQueries({ queryKey: ["users", "roles", id] })
    if (!stillHere(id, epoch)) return
    selected.value = roleIds
    appliedRoles.value = [...roleIds]
    rolesReadyFor.value = id
    notice.value = "已保存角色"
  } catch (error) {
    if (!stillHere(id, epoch)) return
    notice.value = formatUserError(error)
    if (error instanceof HttpError && error.status === 409) {
      await queryClient.invalidateQueries({ queryKey: ["users", "roles", id] })
    }
    if (error instanceof HttpError && error.status === 404) await leaveMissing(id, epoch)
  } finally {
    if (stillHere(id, epoch)) pending.value = false
  }
}
</script>

<template>
  <section class="max-w-3xl">
    <RouterLink to="/system/user" class="text-sm text-oxide hover:text-ink">返回列表</RouterLink>
    <h1 class="mt-3 text-2xl font-medium">用户详情</h1>
    <p v-if="userId === null" class="mt-4 text-sm text-alert">用户不存在</p>
    <p v-else-if="userPending || (record && loadedId !== userId)" class="mt-4 text-sm text-oxide">正在读取</p>
    <p v-else-if="record" class="mt-2 font-mono text-sm text-lane">{{ record.username }}</p>
    <p data-testid="user-notice" class="mt-4 min-h-5 text-sm text-alert" role="alert">{{ notice }}</p>

    <form v-if="record && loadedId === userId" class="mt-8 border border-rule bg-plate p-5" @submit.prevent="saveProfile">
      <label class="block font-mono text-[11px] tracking-[0.12em] text-oxide">
        邮箱
        <input v-model="email" data-testid="user-email" class="plate-field" :disabled="!canUpdate" />
      </label>
      <label class="mt-6 flex items-center gap-2 text-sm">
        <input v-model="isActive" data-testid="user-active" type="checkbox" :disabled="!canUpdate" />
        启用
      </label>
      <p class="mt-2 text-sm text-oxide">停用会使该用户已有会话失效。</p>
      <label class="mt-6 flex items-center gap-2 text-sm">
        <input v-model="allowMultiLogin" data-testid="user-multi" type="checkbox" :disabled="!canUpdate" />
        允许多处登录
      </label>
      <button
        v-if="canUpdate"
        type="submit"
        data-testid="user-save"
        class="mt-6 bg-ink px-4 py-2 text-sm text-floor hover:bg-white disabled:opacity-50"
        :disabled="pending"
        @click.prevent="saveProfile"
      >
        保存
      </button>
    </form>

    <form v-if="record && loadedId === userId && canReset" class="mt-4 border border-rule p-5" @submit.prevent="resetPassword">
      <h2 class="text-base font-medium">重置密码</h2>
      <p class="mt-2 text-sm text-oxide">重置密码会使该用户已有会话失效。</p>
      <label class="mt-4 block font-mono text-[11px] tracking-[0.12em] text-oxide">
        新密码
        <input v-model="password" data-testid="user-password" type="password" autocomplete="new-password" class="plate-field" />
      </label>
      <button type="submit" data-testid="user-reset" class="mt-6 bg-ink px-4 py-2 text-sm text-floor hover:bg-white disabled:opacity-50" :disabled="pending" @click.prevent="resetPassword">
        重置密码
      </button>
    </form>

    <section v-if="record && loadedId === userId" class="mt-4 border border-rule p-5">
      <h2 class="text-base font-medium">角色</h2>
      <p v-if="!canReadAssignment" class="mt-2 text-sm text-oxide">无法读取当前角色，因此不能在这里替换。</p>
      <p v-else-if="rolesPending" class="mt-2 text-sm text-oxide">正在读取角色</p>
      <p v-else-if="rolesFailed" class="mt-2 text-sm text-alert">{{ formatUserError(rolesError) }}</p>
      <template v-else-if="assignment">
        <p class="mt-2 text-sm text-oxide">保存会替换该用户的全部角色。</p>
        <label v-for="role in assignment.roles" :key="role.id" class="mt-3 flex items-center gap-2 text-sm">
          <input v-model="selected" :value="role.id" type="checkbox" :data-testid="`role-${role.id}`" :disabled="!canAssign" />
          {{ role.name }}
        </label>
        <button
          v-if="canAssign"
          type="button"
          data-testid="user-roles-save"
          class="mt-6 bg-ink px-4 py-2 text-sm text-floor hover:bg-white disabled:opacity-50"
          :disabled="pending"
          @click="saveRoles"
        >
          保存角色
        </button>
      </template>
    </section>
  </section>
</template>
