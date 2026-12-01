<script setup lang="ts">
import { useQuery, useQueryClient } from "@tanstack/vue-query"
import { computed, ref, watch } from "vue"
import { RouterLink, useRoute, useRouter } from "vue-router"
import { getApi } from "@/app/api"
import { useSessionStore } from "@/auth/session"
import RangePager from "@/components/list/RangePager.vue"
import { DEFAULT_RANGE } from "@/components/list/range"
import { useRowRange } from "@/components/list/useRowRange"
import {
  buildUserFilter,
  createUserBody,
  filterQuery,
  formatTimestamp,
  formatUserError,
  readUserFilter,
  settleUserWindow,
  userListPath,
  type RoleOption,
  type UserFilterInput,
  type UserPage,
} from "@/views/system/user/model"

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const queryClient = useQueryClient()
const { range, replaceRange } = useRowRange()

const username = ref("")
const email = ref("")
const active = ref<UserFilterInput["active"]>("")
const createdFrom = ref("")
const createdTo = ref("")
const roleId = ref("")
const notice = ref("")
const creating = ref(false)
const pending = ref(false)
const createUsername = ref("")
const createEmail = ref("")
const createPassword = ref("")
const createMulti = ref(false)

const appliedFilter = computed(() => filterQuery(route.query.filter))
const canCreate = computed(() => session.hasPermission("admin:user:create"))
const canReadRoles = computed(() => session.hasPermission("admin:role:read"))

watch(
  appliedFilter,
  (value) => {
    const input = readUserFilter(value)
    username.value = input.username
    email.value = input.email
    active.value = input.active
    createdFrom.value = input.createdFrom
    createdTo.value = input.createdTo
    roleId.value = input.roleId
  },
  { immediate: true },
)

const { data: users, error: listError, isPending: listPending } = useQuery({
  queryKey: computed(() => ["users", "list", range.value.start, range.value.end, appliedFilter.value]),
  queryFn: () => getApi().request<UserPage>(userListPath(range.value, appliedFilter.value)),
})

const { data: roleOptions } = useQuery({
  queryKey: ["roles"],
  enabled: canReadRoles,
  queryFn: () => getApi().request<RoleOption[]>("/api/v1/roles"),
})

watch(users, (result) => {
  if (!result) return
  const next = settleUserWindow(range.value, result.items.length, result.total)
  if (next.start !== range.value.start || next.end !== range.value.end) void replaceRange(next)
})

let listNotice = ""
watch(listError, (error) => {
  if (error) {
    listNotice = formatUserError(error)
    notice.value = listNotice
    return
  }
  if (listNotice !== "" && notice.value === listNotice) notice.value = ""
  listNotice = ""
})

function draft(): UserFilterInput {
  return {
    username: username.value,
    email: email.value,
    active: active.value,
    createdFrom: createdFrom.value,
    createdTo: createdTo.value,
    roleId: roleId.value,
  }
}

function applyFilter() {
  const built = buildUserFilter(draft())
  if (built.error) {
    notice.value = built.error
    return
  }
  notice.value = ""
  const query: Record<string, string | string[]> = {}
  for (const [key, value] of Object.entries(route.query)) {
    if (key === "filter") continue
    if (typeof value === "string") query[key] = value
    else if (Array.isArray(value)) {
      const items = value.filter((item): item is string => typeof item === "string")
      if (items.length > 0) query[key] = items
    }
  }
  if (built.filter !== appliedFilter.value) {
    query.start = String(DEFAULT_RANGE.start)
    query.end = String(DEFAULT_RANGE.end)
  }
  if (built.filter) query.filter = built.filter
  void router.replace({ query })
}

function clearFilter() {
  username.value = ""
  email.value = ""
  active.value = ""
  createdFrom.value = ""
  createdTo.value = ""
  roleId.value = ""
  applyFilter()
}

async function submitCreate() {
  if (pending.value) return
  pending.value = true
  notice.value = ""
  try {
    await getApi().request("/api/v1/users", {
      method: "POST",
      body: JSON.stringify(
        createUserBody({
          username: createUsername.value,
          email: createEmail.value,
          password: createPassword.value,
          allowMultiLogin: createMulti.value,
        }),
      ),
    })
    createUsername.value = ""
    createEmail.value = ""
    createPassword.value = ""
    createMulti.value = false
    creating.value = false
    notice.value = "已创建"
    await queryClient.invalidateQueries({ queryKey: ["users", "list"] })
  } catch (error) {
    notice.value = formatUserError(error)
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <section class="max-w-6xl">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl font-medium">用户管理</h1>
        <p class="mt-2 max-w-2xl text-sm leading-relaxed text-oxide">按用户名、邮箱、启用状态、创建时间和角色查看账号。</p>
      </div>
      <button
        v-if="canCreate"
        type="button"
        data-testid="user-create-toggle"
        class="bg-ink px-4 py-2 text-sm text-floor hover:bg-white"
        @click="creating = !creating"
      >
        新建用户
      </button>
    </div>

    <form class="mt-8 grid gap-4 border border-rule bg-plate p-5 md:grid-cols-3" @submit.prevent="applyFilter">
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        用户名
        <input v-model="username" data-testid="filter-username" class="plate-field" />
      </label>
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        邮箱
        <input v-model="email" data-testid="filter-email" class="plate-field" />
      </label>
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        启用状态
        <select v-model="active" data-testid="filter-active" class="plate-field">
          <option value="">全部</option>
          <option value="true">启用</option>
          <option value="false">停用</option>
        </select>
      </label>
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        创建自
        <input v-model="createdFrom" data-testid="filter-from" type="datetime-local" class="plate-field" />
      </label>
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        创建至
        <input v-model="createdTo" data-testid="filter-to" type="datetime-local" class="plate-field" />
      </label>
      <label v-if="canReadRoles" class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        角色
        <select v-model="roleId" data-testid="filter-role" class="plate-field">
          <option value="">全部角色</option>
          <option v-for="role in roleOptions ?? []" :key="role.id" :value="String(role.id)">{{ role.name }}</option>
        </select>
      </label>
      <div class="flex items-end gap-4 md:col-span-3">
        <button type="submit" data-testid="filter-apply" class="bg-ink px-4 py-2 text-sm text-floor hover:bg-white" @click.prevent="applyFilter">筛选</button>
        <button type="button" class="text-sm text-oxide hover:text-ink" @click="clearFilter">清除</button>
      </div>
    </form>

    <form v-if="creating" class="mt-4 grid gap-4 border border-rule p-5 md:grid-cols-2" @submit.prevent="submitCreate">
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        用户名
        <input v-model="createUsername" data-testid="create-username" autocomplete="off" class="plate-field" />
      </label>
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        邮箱
        <input v-model="createEmail" data-testid="create-email" autocomplete="off" class="plate-field" />
      </label>
      <label class="font-mono text-[11px] tracking-[0.12em] text-oxide">
        密码
        <input v-model="createPassword" data-testid="create-password" type="password" autocomplete="new-password" class="plate-field" />
      </label>
      <label class="flex items-center gap-2 self-end text-sm">
        <input v-model="createMulti" data-testid="create-multi" type="checkbox" />
        允许多处登录
      </label>
      <div>
        <button type="submit" data-testid="user-create-submit" class="bg-ink px-4 py-2 text-sm text-floor hover:bg-white disabled:opacity-50" :disabled="pending" @click.prevent="submitCreate">
          创建
        </button>
      </div>
    </form>

    <p data-testid="user-notice" class="mt-4 min-h-5 text-sm text-alert" role="alert">{{ notice }}</p>
    <p v-if="listPending" class="mt-6 text-sm text-oxide">正在读取</p>
    <div v-else-if="users" class="mt-6 overflow-x-auto">
      <table class="w-full border-collapse text-left text-sm">
        <thead class="font-mono text-[11px] tracking-[0.12em] text-oxide">
          <tr>
            <th class="py-2 pr-4 font-normal">用户名</th>
            <th class="py-2 pr-4 font-normal">邮箱</th>
            <th class="py-2 pr-4 font-normal">状态</th>
            <th class="py-2 pr-4 font-normal">登录</th>
            <th class="py-2 font-normal">创建时间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in users.items" :key="item.id" class="border-t border-rule">
            <td class="py-3 pr-4">
              <RouterLink class="text-ink underline decoration-rule underline-offset-4 hover:decoration-lane" :to="`/system/user/${item.id}`">
                {{ item.username }}
              </RouterLink>
            </td>
            <td class="py-3 pr-4">{{ item.email }}</td>
            <td class="py-3 pr-4">{{ item.is_active ? "启用" : "停用" }}</td>
            <td class="py-3 pr-4">{{ item.allow_multi_login ? "多处" : "单处" }}</td>
            <td class="py-3 font-mono text-[13px] text-oxide">{{ formatTimestamp(item.created_at) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="users.items.length === 0" class="mt-4 text-sm text-oxide">没有用户</p>
    </div>
    <div class="mt-6">
      <RangePager :range="range" :total="users?.total ?? 0" @change="replaceRange" />
    </div>
  </section>
</template>
