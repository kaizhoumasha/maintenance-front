<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query"
import { ChevronDown } from "@lucide/vue"
import { computed, ref, watch } from "vue"
import { getApi } from "@/app/api"
import { HttpError } from "@/api/client"
import ArmCommands from "./ArmCommands.vue"
import CommandEvidence from "./CommandEvidence.vue"
import Evidence from "./Evidence.vue"
import PlatformScanEvents from "./PlatformScanEvents.vue"
import { label, time, type Group, type Plate, type Snapshot } from "./model"

const selectedId = ref<number | null>(null)
const selectedRole = ref<string | null>(null)
interface WorkLine {
  id: number
  line_code: string
  line_name: string
  is_enabled: boolean
  position_bindings: Record<string, string>
  device_bindings: Record<string, string>
  positions: Array<{ position_code: string; capacity: number | null }>
}
const params = new URLSearchParams({
  start: "1",
  end: "100",
  filter: JSON.stringify({ conditions: [{ field: "business_code", op: "eq", value: "smt_auto" }] }),
})
const { data: lines, isPending: linesPending, error: linesError } = useQuery({
  queryKey: ["smt-auto", "work-lines"],
  queryFn: async () => {
    const page = await getApi().request<{ items: WorkLine[] }>(`/api/v1/work-lines?${params}`)
    return page.items
  },
})
watch(lines, (value) => {
  if (!value?.some((line) => line.id === selectedId.value)) selectedId.value = value?.[0]?.id ?? null
}, { immediate: true })
watch(selectedId, () => { selectedRole.value = null })
const selectedLine = computed(() => lines.value?.find((line) => line.id === selectedId.value))

const { data: snapshot, isPending: snapshotPending, error: snapshotError } = useQuery({
  queryKey: computed(() => ["smt-auto", "sorting-task", selectedId.value] as const),
  enabled: computed(() => selectedId.value !== null),
  refetchInterval: 5000,
  queryFn: ({ queryKey: [, , id] }) => getApi().request<Snapshot>(`/api/v1/work-lines/${id}/sorting-task`),
})

const rails = [
  { title: "扫码", grid: "grid-cols-2 lg:grid-cols-4", roles: ["SCAN1", "SCAN2", "SCAN3", "SCAN4"] },
  { title: "机械臂与扫码平台", grid: "grid-cols-2 lg:grid-cols-3", roles: ["BIN_ARM", "RACK_ARM", "PLATFORM_SCANNER"] },
]
const stationLabels = {
  INLET: "投箱交接", FIVE_RACK: "料架", INBOUND_LEFT: "左侧来源架", INBOUND_RIGHT: "右侧来源架",
  TRANSFER_RACK: "转运架", RETURN_RACK: "退料架", OUTLET: "回流交接",
  BIN_ARM: "料箱侧机械臂", RACK_ARM: "货架侧机械臂", PLATFORM_SCANNER: "扫码平台",
} as const
const stationRoles = ["INLET", "FIVE_RACK", "INBOUND_LEFT", "INBOUND_RIGHT", "TRANSFER_RACK", "RETURN_RACK", "OUTLET"] as const
const positions = computed(() => {
  const entries = new Map(snapshot.value?.positions?.map((point) => [point.role, point]))
  const line = selectedLine.value
  if (!line) return entries
  for (const role of [...stationRoles, ...rails.flatMap((rail) => rail.roles)]) {
    if (entries.has(role)) continue
    const positionCode = line.position_bindings?.[role] ?? null
    entries.set(role, {
      role,
      name: stationLabels[role as keyof typeof stationLabels] ?? role,
      position_code: positionCode,
      device_code: line.device_bindings?.[role] ?? null,
      capacity: line.positions?.find((position) => position.position_code === positionCode)?.capacity ?? null,
    })
  }
  return entries
})
const point = computed(() => selectedRole.value ? positions.value.get(selectedRole.value) : undefined)
const work = computed(() => snapshot.value?.work)
function rackCount(role: string) {
  const code = positions.value.get(role)?.position_code
  return code ? work.value?.rack_jobs.filter((rack) => rack.point === code).length ?? 0 : 0
}
const groups = computed(() => {
  const buckets = new Map<string | null, Group[]>()
  for (const group of work.value?.groups ?? []) {
    const bucket = buckets.get(group.task_id) ?? []
    bucket.push(group)
    buckets.set(group.task_id, bucket)
  }
  return [...buckets.entries()]
})
const pointRacks = computed(() => {
  if (!point.value?.position_code) return []
  return work.value?.rack_jobs.filter((rack) => rack.point === point.value?.position_code) ?? []
})
const pointReturns = computed(() => {
  const rows = work.value?.returns ?? []
  if (selectedRole.value === "SCAN3") return rows.filter((row) => row.scan3_event_id != null)
  if (selectedRole.value === "SCAN4") return rows.filter((row) => row.scan4_event_id != null)
  return []
})
const pointReleases = computed(() => {
  const device = point.value?.device_code
  return device ? work.value?.groups.filter((group) => group.release?.device_code === device) ?? [] : []
})
function plateKey(group: Group, plate: Plate) {
  return `${group.business_type}:${group.task_id}:${plate.id}`
}

function groupKey(group: Group) {
  if (group.bin_work_id != null) return `bin:${group.bin_work_id}`
  if (group.source_preparation_action_id) return `action:${group.source_preparation_action_id}`
  return `source:${group.business_type}:${group.plates[0]?.id ?? group.source_rack_job_id}`
}

function location(value: Plate["target"]) {
  if (value == null) return "—"
  return [value.rack_id, value.location_code ?? value.rack_location ?? value.bin_location ?? value.zone_code,
    value.rack_face, value.slot_id, value.bin_code, value.cell_id]
    .filter((part) => part != null).join(" / ") || "—"
}
</script>

<template>
  <section class="space-y-5">
    <header class="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-4">
      <div>
        <p class="font-mono text-[11px] uppercase tracking-[0.18em] text-oxide">runtime / smt_auto</p>
        <h1>自动分拣</h1>
      </div>
      <p class="font-mono text-xs text-oxide">业务读取 {{ snapshot ? time(snapshot.observed_at_ms) : "尚未读取" }}</p>
    </header>

    <p v-if="linesPending" class="border border-rule bg-plate p-4 text-sm text-oxide">正在读取工作线…</p>
    <p v-else-if="linesError" role="alert" class="border border-alert/40 bg-plate p-4 text-sm text-alert">工作线读取失败</p>
    <p v-else-if="!lines?.length" class="border border-rule bg-plate p-4 text-sm text-oxide">没有自动分拣工作线</p>
    <template v-else>
      <div class="flex flex-wrap gap-1 border-b border-rule" role="tablist" aria-label="自动分拣工作线">
        <button v-for="line in lines" :key="line.id" type="button"
          class="border-b-2 px-3 py-2 font-mono text-sm"
          :class="selectedId === line.id ? '-mb-px border-lane text-ink' : 'border-transparent text-oxide hover:text-ink'"
          role="tab" :aria-selected="selectedId === line.id" @click="selectedId = line.id">
          {{ line.line_code }}
        </button>
      </div>

      <p v-if="snapshotPending" class="border border-rule bg-plate p-4 text-sm text-oxide">正在读取快照…</p>
      <p v-if="snapshotError" role="alert" class="border border-alert/40 bg-plate p-4 text-sm text-alert">
        {{ snapshot ? "刷新失败，正在显示上次成功读取的数据" : snapshotError instanceof HttpError && snapshotError.status === 404 ? "当前后端未提供这条工作线的运行快照，以下显示工作线配置" : `快照读取失败：${snapshotError.message}` }}
      </p>
      <article v-if="selectedLine" :key="selectedLine.id" class="space-y-5">
        <div class="grid gap-4 lg:grid-cols-[1fr_minmax(16rem,24rem)] lg:items-stretch">
          <div class="min-w-0">
            <p class="font-mono text-4xl leading-none tracking-tight">{{ selectedLine.line_code }}</p>
            <p class="mt-2 text-sm text-oxide">{{ snapshot?.line_name ?? selectedLine.line_name }} · smt_auto</p>
            <p class="mt-3 inline-flex items-center gap-2 text-sm" :class="(snapshot?.is_enabled ?? selectedLine.is_enabled) ? 'text-emerald-300' : 'text-amber-200'">
              <span class="size-1.5 bg-current" aria-hidden="true"></span>{{ (snapshot?.is_enabled ?? selectedLine.is_enabled) ? "启用" : "停用" }}
            </p>
          </div>
          <div class="min-w-0 border border-rule bg-plate px-4 py-3">
            <p class="font-mono text-[11px] tracking-[0.16em] text-oxide">sorting_task</p>
            <p class="mt-1 break-all font-mono text-base leading-snug">{{ snapshot?.task?.task_id ?? (snapshot ? "无当前任务" : "任务状态未读取") }}</p>
            <p v-if="snapshot?.task" class="mt-1 text-sm text-oxide">{{ label(snapshot.task.business_type) }} · {{ label(snapshot.task.status) }}</p>
            <p v-if="snapshot?.task?.other_open_count" class="mt-1 text-xs text-oxide">
              另有 {{ snapshot.task.other_open_count }}{{ snapshot.task.other_open_count_capped ? "+" : "" }} 个未结束任务
            </p>
            <template v-if="snapshot?.recent_task">
              <p class="mt-2 break-all font-mono text-[11px] leading-5 text-oxide">最近 {{ snapshot.recent_task.task_id }}</p>
              <p class="font-mono text-[11px] text-oxide">{{ label(snapshot.recent_task.status) }} · {{ label(snapshot.recent_task.business_type) }}</p>
            </template>
          </div>
        </div>
        <p v-if="snapshot?.outstanding" class="border border-alert/40 bg-alert/10 px-3 py-2 text-sm text-alert">工作线已停用，仍有待收尾作业</p>

        <div class="station-rail auto-station-rail">
          <button v-for="role in stationRoles" :key="role" type="button" class="station min-w-0"
            :class="{ 'is-open': selectedRole === role, 'is-busy': rackCount(role) > 0 }"
            :aria-expanded="selectedRole === role" @click="selectedRole = selectedRole === role ? null : role">
            <span class="station-node" aria-hidden="true"></span>
            <span class="flex items-start justify-between gap-2">
              <span class="text-sm">{{ stationLabels[role] }}</span>
              <ChevronDown :size="15" class="shrink-0 text-oxide" :class="{ 'rotate-180': selectedRole === role }" />
            </span>
            <span class="mt-3 block break-all font-mono text-lg leading-none tracking-tight">{{ positions.get(role)?.position_code ?? "未绑定" }}</span>
            <span class="mt-1 block font-mono text-[11px] tracking-[0.14em] text-oxide">{{ role }}</span>
            <span v-if="role === 'INLET' || role === 'OUTLET'" class="mt-3 block text-xs text-oxide">料箱</span>
            <span v-else class="mt-3 block font-mono text-xs leading-5 text-oxide">未结束 {{ work ? rackCount(role) : "—" }} · 额度 {{ positions.get(role)?.capacity ?? "—" }}</span>
          </button>
        </div>

        <section v-for="rail in rails" :key="rail.title" aria-label="点位与设备">
          <h2 class="mb-2 font-mono text-[11px] tracking-[0.16em] text-oxide">{{ rail.title }}</h2>
          <div class="grid gap-2" :class="rail.grid">
            <button v-for="role in rail.roles" :key="role" type="button"
              class="min-w-0 border px-3 py-2.5 text-left"
              :class="selectedRole === role ? 'border-lane bg-lane/10' : 'border-rule bg-plate hover:border-lane/40'"
              :aria-expanded="selectedRole === role"
              @click="selectedRole = selectedRole === role ? null : role">
              <span class="flex items-start justify-between gap-1 font-mono text-[11px] tracking-[0.14em] text-oxide">
                {{ positions.get(role)?.name ?? role }}
                <ChevronDown :size="15" class="shrink-0 text-oxide" :class="{ 'rotate-180': selectedRole === role }" />
              </span>
              <span class="mt-1 block break-all text-sm">
                {{ positions.get(role)?.device_code ?? "未绑定" }}
              </span>
            </button>
          </div>
        </section>

        <section v-if="selectedRole" aria-label="点位详情" class="detail-well space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <h2 class="text-lg">{{ point?.name ?? selectedRole }}</h2>
              <p class="break-all font-mono text-xs text-oxide">{{ point?.position_code ?? point?.device_code ?? "未绑定" }}<span v-if="point?.capacity != null"> · 额度 {{ point.capacity }}</span></p>
            </div>
            <button type="button" class="border border-rule px-3 py-1 text-sm" @click="selectedRole = null">收起</button>
          </div>
          <template v-if="selectedRole === 'PLATFORM_SCANNER'">
            <PlatformScanEvents v-if="point?.device_code" :key="point.device_code" :work-line-id="selectedLine.id" :device-code="point.device_code" />
          </template>
          <template v-else-if="selectedRole === 'BIN_ARM' || selectedRole === 'RACK_ARM'">
            <ArmCommands v-if="point?.device_code" :key="point.device_code" :work-line-id="selectedLine.id"
              :device-code="point.device_code" :section="selectedRole === 'BIN_ARM' ? 'bin_arm' : 'rack_arm'" />
          </template>
          <p v-else-if="!work" class="text-sm text-oxide">点位运行记录未读取</p>
          <p v-else-if="!pointRacks.length && !pointReturns.length && !pointReleases.length" class="text-sm text-oxide">当前快照暂无与此点位关联的证据</p>
          <div v-for="rack in pointRacks" :key="rack.id" class="space-y-1 border border-rule p-3 text-xs">
            <p>货架 {{ rack.rack_id }} · {{ rack.state }}<span v-if="rack.actual_face"> · 已确认架面 {{ rack.actual_face }}</span></p>
            <p class="break-all font-mono text-oxide">任务 {{ rack.task_id ?? "—" }} · 调度 {{ rack.id }}</p>
            <p v-if="rack.action_id" class="break-all font-mono text-oxide">{{ rack.action_kind }} · {{ rack.action_phase }} · {{ rack.action_id }}</p>
            <p v-if="rack.transport_task_id" class="break-all font-mono text-oxide">搬运任务 {{ rack.transport_task_id }}</p>
            <p v-if="rack.review_reason" class="text-alert">待核查 {{ rack.review_reason }}</p>
          </div>
          <div v-for="row in pointReturns" :key="row.id" class="space-y-1 border border-rule p-3 text-xs">
            <p>回流料箱 {{ row.bin_code ?? "—" }} · {{ row.return_state }}</p>
            <p class="break-all font-mono text-oxide">回流 {{ row.id }} · 扫码事件 {{ selectedRole === "SCAN3" ? row.scan3_event_id : row.scan4_event_id }}</p>
          </div>
          <template v-for="group in pointReleases" :key="groupKey(group)">
            <p class="break-all text-xs text-oxide">任务 {{ group.task_id ?? "—" }} · 料箱 {{ group.bin_code ?? group.bin_work_id }}</p>
            <CommandEvidence v-if="group.release" title="料箱放行" :command="group.release" />
          </template>
        </section>

        <section v-if="work" class="space-y-3">
          <h2 class="text-base">任务作业</h2>
          <p v-if="work?.truncated" class="text-sm text-oxide">作业数量超过快照上限，以下为部分记录。</p>
          <p v-if="!groups.length" class="border border-rule bg-plate p-4 text-sm text-oxide">当前快照暂无料箱或盘料记录</p>
          <section v-for="[taskId, taskGroups] in groups" :key="taskId ?? 'unknown'" class="space-y-2">
            <h3 class="break-all font-mono text-xs text-oxide">
              <span v-if="['COMPLETED', 'CANCELLED'].includes(taskGroups[0].task_status ?? '')">
                {{ taskGroups.some((group) => group.pending) ? "待收尾 · " : "最近完结作业 · " }}
              </span>
              {{ taskId ?? "任务证据不足" }} · {{ label(taskGroups[0].business_type) }} · {{ label(taskGroups[0].task_status) }}
            </h3>
            <div v-for="group in taskGroups" :key="groupKey(group)" class="space-y-2 border border-rule bg-plate p-3">
              <div class="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <p class="break-all">{{ group.bin_work_id != null ? `料箱 ${group.bin_code ?? group.bin_work_id}` : `架面作业 ${group.source_rack_job_id ?? "—"}` }}</p>
                <p v-if="group.waiting_for" class="text-xs text-oxide">{{ label(group.waiting_for) }}</p>
              </div>
              <p v-if="group.hold_reason" class="break-all text-xs text-alert">待核查 {{ group.hold_reason }}</p>
              <details v-if="group.work_plan || group.release || group.arrival_id" class="space-y-2 text-xs text-oxide">
                <summary class="cursor-pointer">查看作业证据</summary>
                <p v-if="group.arrival_id" class="break-all">到达 {{ group.arrival_id }} · 扫码 {{ time(group.scanned_at_ms) }}</p>
                <Evidence v-if="group.work_plan" :key="group.work_plan.round_id" title="首盘计划" :exchange="group.work_plan" :decision="group.work_plan" />
                <CommandEvidence v-if="group.release" title="料箱放行" :command="group.release" />
              </details>
              <details v-for="plate in group.plates" :key="plateKey(group, plate)" class="space-y-2 border-t border-rule pt-2">
                <summary class="cursor-pointer break-words text-sm">
                  盘料 {{ plate.barcode ?? plate.id }} · {{ label(plate.stage) }}
                  <span v-if="plate.waiting_for" class="text-oxide"> · {{ label(plate.waiting_for) }}</span>
                </summary>
                <p class="break-all text-xs text-oxide">{{ location(plate.source) }} → {{ location(plate.target) }} · 最近推进 {{ time(plate.last_progress_at_ms) }}</p>
                <div class="grid gap-2 lg:grid-cols-2">
                  <Evidence v-if="plate.grant" :key="plate.grant.round_id" title="取盘计划" :exchange="plate.grant" :decision="plate.grant" />
                  <CommandEvidence v-if="plate.pick" title="取盘命令" :command="plate.pick" />
                  <p v-if="plate.platform_scan_event_id != null" class="border border-rule px-3 py-2 text-xs">扫码事件 {{ plate.platform_scan_event_id }} · {{ time(plate.scanned_at_ms) }}</p>
                  <Evidence v-for="decision in plate.decisions.filter((row) => row.round_id !== plate.grant?.round_id)" :key="'decision-' + decision.round_id" :title="label(decision.purpose)" :exchange="decision" :decision="decision" />
                  <CommandEvidence v-if="plate.put" title="放盘命令" :command="plate.put" />
                  <Evidence v-if="plate.report" :key="plate.report.operation_id ?? undefined" title="移库报告" :exchange="plate.report" :reply="plate.report.response_code" />
                </div>
              </details>
            </div>
          </section>
        </section>
      </article>
    </template>
  </section>
</template>

<style scoped src="../stations.css"></style>
