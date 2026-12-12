<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query"
import { AlertCircle, Check, ChevronDown, Copy } from "@lucide/vue"
import { computed, ref, watch } from "vue"
import { getApi } from "@/app/api"
import { useSessionStore } from "@/auth/session"
import {
  normalizeSnapshot,
  positionBinding,
  type RackAction,
  type RackRow,
  type BinMove,
  type ScanCommand,
  type ScanPoint,
  type Snapshot,
  type WorkLine,
  type WorkLinePage,
} from "./model"
import { confirmedPoint, jsonText, pointDiffers } from "./status"

const session = useSessionStore()
const selectedId = ref<number | null>(null)
const selectedPanel = ref<string | null>(null)
const copied = ref<string | null>(null)
const copyNotice = ref("")
const { data: workLinePage, isPending: linesPending, error: linesError } = useQuery({
  queryKey: ["smt-manual", "work-lines"],
  queryFn: () => getApi().request<WorkLinePage>("/api/v1/work-lines?start=1&end=100"),
})
const lines = computed(() => (workLinePage.value?.items ?? []).filter((line) => line.business_code === "smt_manual"))

watch(
  lines,
  (value) => {
    if (value.length === 0) {
      selectedId.value = null
      return
    }
    if (!value.some((line) => line.id === selectedId.value)) selectedId.value = value[0].id
  },
  { immediate: true },
)

const selectedLine = computed(() => lines.value.find((line) => line.id === selectedId.value) ?? null)
const { data: rawSnapshot, isPending: snapshotPending, error: snapshotError } = useQuery({
  queryKey: computed(() => ["work-lines", selectedId.value, "sorting-task"] as const),
  enabled: computed(() => selectedId.value !== null),
  refetchInterval: 5000,
  queryFn: ({ queryKey: [, workLineId] }) => getApi().request<Snapshot>(`/api/v1/work-lines/${workLineId}/sorting-task`),
})
const snapshot = computed(() => (rawSnapshot.value ? normalizeSnapshot(rawSnapshot.value) : null))

const pointCodes = ["INLET", "FIVE_RACK", "TRANSFER_RACK", "RETURN_RACK", "OUTLET"]
const rackLabels: Record<string, string> = {
  FIVE_RACK: "料架",
  TRANSFER_RACK: "转运架",
  RETURN_RACK: "人工取料架",
}
const pointLabels: Record<string, string> = {
  INLET: "投箱交接",
  FIVE_RACK: "料架",
  TRANSFER_RACK: "转运架",
  RETURN_RACK: "人工取料架",
  OUTLET: "回流交接",
}

function point(code: string) {
  return snapshot.value?.positions?.find((item) => item.code === code)
}

function pointBinding(code: string) {
  return selectedLine.value ? positionBinding(selectedLine.value, code) : code
}

function scan(code: string): ScanPoint | undefined {
  return snapshot.value?.scans?.find((item) => item.code === code)
}

function occupiedCount(code: string) {
  return point(code)?.occupied ?? 0
}

function transitCount(code: string) {
  return point(code)?.in_transit ?? 0
}

function quotaText(code: string) {
  const capacity = point(code)?.capacity
  return capacity == null ? "不限额" : String(capacity)
}

function stationBusy(code: string) {
  if (code === "OUTLET") return (snapshot.value?.outlet?.bins?.length ?? 0) > 0
  if (!rackLabels[code]) return false
  return occupiedCount(code) > 0 || transitCount(code) > 0
}

function scanEventCount(code: string) {
  return scan(code)?.events.length ?? 0
}

function togglePanel(key: string) {
  selectedPanel.value = selectedPanel.value === key ? null : key
}

const exchangeSteps = [
  { key: "submit", label: "下发", full: "WES 下发", side: "request" },
  { key: "response", label: "回复", full: "WMS 同步回复", side: "response" },
  { key: "result", label: "回报", full: "WMS 执行回报", side: "request" },
] as const

type RackSlot = "enter" | "rotate" | "depart"

const rackPhases: Array<{ slot: RackSlot; label: string }> = [
  { slot: "enter", label: "入场" },
  { slot: "depart", label: "离场" },
]

const openRacks = computed(() => {
  const panel = selectedPanel.value
  if (!panel) return [] as RackRow[]
  return snapshot.value?.racks?.[panel] ?? []
})

function phaseCells(action: RackAction | null) {
  return exchangeSteps.map((step) => {
    const record = step.key === "submit" ? action?.submit?.request : step.key === "response" ? action?.submit?.response : action?.callback
    return { ...step, at: record?.at_ms ?? null, exchangeId: record?.exchange_id ?? null }
  })
}

function placeNotable(position: Record<string, unknown> | null | undefined, bound: string) {
  if (!position) return false
  const code = confirmedPoint(position)
  return code == null || code !== bound
}

function binMoveInteractions(move: BinMove) {
  return [
    { label: "WES 下发", record: move.submit?.request, side: "request" },
    { label: "WMS 同步回复", record: move.submit?.response, side: "response" },
    ...move.positions.map((position) => ({
      label: ["逐箱位置回报", position.container_id, position.milestone, locationLabel(position.final_position)].filter(Boolean).join(" · "),
      record: position,
      side: "request",
    })),
    { label: "WMS 执行回报", record: move.callback, side: "request" },
  ]
}

function locationLabel(location: Record<string, unknown> | null) {
  if (!location) return ""
  return location.location_code ?? [location.rack_id, location.rack_face, location.slot_id].filter(Boolean).join(" / ")
}

function scanCommandStages(command: ScanCommand) {
  const { request, ack } = command.submit
  const callback = command.callback
  return [
    { label: "WES 下发", side: "request", at: request.sent_at_ms, id: request.exchange_id, body: request.params, pending: "尚未下发" },
    { label: "ECS 同步 ACK", side: "response", at: ack?.received_at_ms, id: ack?.exchange_id, body: ack?.payload, pending: "尚未收到 ACK" },
    { label: "ECS 执行回报", side: "request", at: callback?.received_at_ms, id: callback?.exchange_id, body: callback ? { result: callback.result, data: callback.data } : null, pending: "尚无执行回报" },
  ]
}

const canReadBody = computed(() => session.hasPermission("integration:payload:read"))
const bodyPath = ref<string | null>(null)
const { data: rawBody, error: bodyError } = useQuery({
  queryKey: computed(() => ["smt-manual", "interaction-body", bodyPath.value]),
  enabled: computed(() => canReadBody.value && bodyPath.value !== null),
  queryFn: ({ queryKey }) => getApi().request<unknown>(String(queryKey[2])),
  retry: false,
  gcTime: 0,
})

function interactionPath(exchangeId: string, side: string, peer = "TRANSPORT") {
  return `/api/v1/integrations/http-exchanges/${peer}/${exchangeId}/${side}`
}

function toggleBody(path: string) {
  bodyPath.value = bodyPath.value === path ? null : path
}

watch([selectedId, selectedPanel, canReadBody], () => {
  bodyPath.value = null
})

function placeText(position: Record<string, unknown> | null | undefined) {
  return confirmedPoint(position) ?? jsonText(position)
}

function formatTime(value: number | null | undefined) {
  if (value == null) return "无时刻"
  return new Date(value).toLocaleTimeString("zh-CN", { hour12: false })
}

async function copy(value: unknown, key: string) {
  const text = jsonText(value)
  if (!text) return
  copyNotice.value = ""
  try {
    await navigator.clipboard.writeText(text)
    copied.value = key
    window.setTimeout(() => {
      if (copied.value === key) copied.value = null
    }, 1200)
  } catch {
    copyNotice.value = "复制失败，请手动选择报文"
  }
}

</script>

<template>
  <section class="smt-board space-y-5">
    <header class="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-4">
      <div>
        <p class="font-mono text-[11px] uppercase tracking-[0.18em] text-oxide">runtime / smt_manual</p>
        <h1>SMT 人工作业</h1>
      </div>
      <p class="font-mono text-xs text-oxide">业务读取 {{ snapshot ? formatTime(snapshot.observed_at_ms) : "尚未读取" }}</p>
    </header>

    <div v-if="linesPending" class="border border-rule bg-plate px-4 py-6 text-sm text-oxide">正在读取工作线…</div>
    <div v-else-if="linesError" class="flex items-center gap-2 border border-alert/40 bg-plate px-4 py-4 text-sm text-alert"><AlertCircle :size="18" />工作线读取失败</div>
    <template v-else>
      <div v-if="lines.length === 0" class="border border-rule bg-plate px-4 py-8 text-sm text-oxide">没有可用的 smt_manual 工作线</div>
      <template v-else>
        <div class="flex flex-wrap gap-1 border-b border-rule" role="tablist" aria-label="人工作业线">
          <button
            v-for="line in lines"
            :key="line.id"
            type="button"
            class="border-b-2 px-3 py-2 font-mono text-sm"
            :class="selectedId === line.id ? '-mb-px border-lane text-ink' : 'border-transparent text-oxide hover:text-ink'"
            role="tab"
            :aria-selected="selectedId === line.id"
            @click="selectedId = line.id; selectedPanel = null"
          >
            {{ line.line_code }}
          </button>
        </div>

        <div v-if="snapshotPending" class="border border-rule bg-plate px-4 py-6 text-sm text-oxide">正在读取快照…</div>
        <div v-else-if="snapshotError" class="flex items-center gap-2 border border-alert/40 bg-plate px-4 py-4 text-sm text-alert"><AlertCircle :size="18" />快照读取失败</div>
        <article v-else-if="snapshot" class="space-y-5">
          <div class="grid gap-4 lg:grid-cols-[1fr_minmax(16rem,24rem)] lg:items-stretch">
            <div class="min-w-0">
              <p class="font-mono text-4xl leading-none tracking-tight">{{ snapshot.line_code }}</p>
              <p class="mt-2 text-sm text-oxide">{{ snapshot.line_name }} · smt_manual</p>
              <p class="mt-3 inline-flex items-center gap-2 text-sm" :class="snapshot.is_enabled ? 'text-emerald-300' : 'text-amber-200'">
                <span class="size-1.5 bg-current" aria-hidden="true"></span>
                {{ snapshot.is_enabled ? "启用" : "停用" }}
              </p>
            </div>
            <div class="min-w-0 border border-rule bg-plate px-4 py-3">
              <p class="font-mono text-[11px] tracking-[0.16em] text-oxide">sorting_task</p>
              <p class="mt-1 break-all font-mono text-base leading-snug">{{ snapshot.task?.task_id ?? "无未完成任务" }}</p>
              <p v-if="snapshot.task" class="mt-1 text-sm text-oxide">{{ snapshot.task.status }} · {{ snapshot.task.business_type }}</p>
              <p v-if="snapshot.recent_task" class="mt-2 break-all font-mono text-[11px] leading-5 text-oxide">最近 {{ snapshot.recent_task.task_id }}</p>
              <p v-if="snapshot.recent_task" class="font-mono text-[11px] text-oxide">{{ snapshot.recent_task.status }} · {{ snapshot.recent_task.business_type }}</p>
            </div>
          </div>

          <p v-if="snapshot.outstanding" class="border border-alert/40 bg-alert/10 px-3 py-2 text-sm text-alert">仍有未收完义务</p>

          <div class="station-rail">
            <button
              v-for="code in pointCodes"
              :key="code"
              type="button"
              class="station"
              :class="{ 'is-open': selectedPanel === code, 'is-busy': stationBusy(code) }"
              @click="togglePanel(code)"
            >
              <span class="station-node" aria-hidden="true"></span>
              <span class="flex items-start justify-between gap-2">
                <span class="text-sm">{{ pointLabels[code] }}</span>
                <ChevronDown :size="15" class="shrink-0 text-oxide" :class="selectedPanel === code ? 'rotate-180' : ''" />
              </span>
              <span class="mt-3 block break-all font-mono text-lg leading-none tracking-tight">{{ pointBinding(code) }}</span>
              <span class="mt-1 block font-mono text-[11px] tracking-[0.14em] text-oxide">{{ code }}</span>
              <span v-if="rackLabels[code]" class="mt-3 block font-mono text-xs leading-5 text-oxide">
                <span :class="occupiedCount(code) > 0 ? 'text-ink' : ''">未结束 {{ occupiedCount(code) }}</span>
                · 额度 {{ quotaText(code) }}
              </span>
              <span v-if="rackLabels[code]" class="block font-mono text-xs" :class="transitCount(code) > 0 ? 'text-lane' : 'text-oxide'">其中在途 {{ transitCount(code) }}</span>
              <span v-else class="mt-3 block text-xs text-oxide">料箱</span>
            </button>
          </div>

          <div>
            <p class="mb-2 font-mono text-[11px] tracking-[0.16em] text-oxide">扫码</p>
            <div class="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <button
                v-for="code in ['SCAN1', 'SCAN2', 'SCAN3', 'SCAN4']"
                :key="code"
                type="button"
                class="border px-3 py-2 text-left"
                :class="selectedPanel === code ? 'border-lane bg-lane/10' : 'border-rule bg-plate hover:border-lane/40'"
                :aria-label="code"
                @click="togglePanel(code)"
              >
                <span class="flex items-center justify-between gap-2">
                  <span class="font-mono text-[11px] tracking-[0.14em] text-oxide">{{ code }}</span>
                  <span v-if="scanEventCount(code)" class="font-mono text-[11px] text-oxide">{{ scanEventCount(code) }}</span>
                </span>
                <span class="mt-1 block truncate text-sm">{{ scan(code)?.device_code ?? "未绑定" }}</span>
              </button>
            </div>
          </div>

          <p v-if="copyNotice" role="alert" class="text-sm text-alert">{{ copyNotice }}</p>

          <section v-if="selectedPanel" class="detail-well" aria-live="polite">
            <div class="mb-4 flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="font-mono text-[11px] tracking-[0.14em] text-oxide">{{ selectedPanel }}</p>
                <h2 class="mt-1 text-lg font-medium tracking-tight">{{ pointLabels[selectedPanel] ?? scan(selectedPanel)?.device_code ?? selectedPanel }}</h2>
              </div>
              <button type="button" class="shrink-0 border border-rule px-3 py-1.5 text-sm text-oxide hover:text-ink" @click="selectedPanel = null">收起</button>
            </div>

            <div v-if="selectedPanel.startsWith('SCAN')" class="space-y-4">
              <p class="text-sm">设备码 <span class="font-mono">{{ scan(selectedPanel)?.device_code ?? "未绑定" }}</span></p>
              <div v-if="(scan(selectedPanel)?.events ?? []).length" class="trace-list max-h-[28rem] overflow-auto border border-rule">
                <details
                  v-for="({ event, commands }, index) in (scan(selectedPanel)?.events ?? [])"
                  :key="event.receipt_id ?? event.exchange_id ?? index"
                  data-scan-event
                  class="trace"
                >
                  <summary>
                    <span class="flex min-w-0 items-baseline gap-2">
                      <ChevronDown :size="14" class="trace-chevron" />
                      <time class="font-mono text-sm">{{ formatTime(event.received_at_ms) }}</time>
                      <span class="truncate text-sm">{{ event.data?.bin_code ?? event.event_type }}</span>
                    </span>
                    <span class="shrink-0 text-xs text-oxide">{{ commands.length }} 条指令</span>
                  </summary>
                  <div class="mt-3 space-y-3 pl-5">
                    <div>
                      <div class="flex flex-wrap items-center gap-2 text-xs">
                        <span>ECS 上报 · {{ event.event_type }}</span>
                        <button v-if="canReadBody && event.exchange_id" type="button" class="json-link"
                          aria-label="查看ECS 上报 JSON"
                          :aria-expanded="bodyPath === interactionPath(event.exchange_id, 'request', 'ECS')"
                          @click="toggleBody(interactionPath(event.exchange_id, 'request', 'ECS'))">JSON</button>
                      </div>
                      <pre v-if="event.data" class="payload">{{ jsonText(event.data) }}</pre>
                      <div v-if="canReadBody && event.exchange_id && bodyPath === interactionPath(event.exchange_id, 'request', 'ECS')">
                        <p v-if="bodyError" role="alert" class="mt-1 text-xs text-alert">报文暂不可用</p>
                        <p v-else-if="rawBody === undefined" class="mt-1 text-xs text-oxide">正在读取报文</p>
                        <pre v-else class="payload">{{ jsonText(rawBody) }}</pre>
                      </div>
                    </div>
                    <p v-if="commands.length === 0" class="text-xs text-oxide">尚无关联指令</p>
                    <section v-for="command in commands" :key="command.command_code" class="space-y-2 border-t border-rule pt-3">
                      <p class="break-all font-mono text-xs">{{ command.task_type }} · {{ command.device_code }} · {{ command.command_code }}</p>
                      <p v-if="command.trigger_command_code" class="break-all text-xs text-oxide">由指令 {{ command.trigger_command_code }} 的结果触发</p>
                      <div class="grid gap-2 lg:grid-cols-3">
                        <div v-for="stage in scanCommandStages(command)" :key="stage.label" class="min-w-0 border border-rule px-2.5 py-2">
                          <div class="flex flex-wrap items-center gap-2 text-xs">
                            <span class="size-1.5 shrink-0" :class="stage.at != null ? 'bg-lane' : 'bg-rule'" aria-hidden="true"></span>
                            <span>{{ stage.label }}</span>
                            <time v-if="stage.at != null" class="font-mono text-oxide">{{ formatTime(stage.at) }}</time>
                            <button v-if="canReadBody && stage.id" type="button" class="json-link"
                              :aria-label="`查看${stage.label} JSON`"
                              :aria-expanded="bodyPath === interactionPath(stage.id, stage.side, 'ECS')"
                              @click="toggleBody(interactionPath(stage.id, stage.side, 'ECS'))">JSON</button>
                          </div>
                          <p v-if="stage.at == null && !stage.id" class="mt-1 text-xs text-oxide">{{ stage.pending }}</p>
                          <pre v-if="stage.body" class="payload">{{ jsonText(stage.body) }}</pre>
                          <div v-if="canReadBody && stage.id && bodyPath === interactionPath(stage.id, stage.side, 'ECS')">
                            <p v-if="bodyError" role="alert" class="mt-1 text-xs text-alert">报文暂不可用</p>
                            <p v-else-if="rawBody === undefined" class="mt-1 text-xs text-oxide">正在读取报文</p>
                            <pre v-else class="payload">{{ jsonText(rawBody) }}</pre>
                          </div>
                        </div>
                      </div>
                    </section>
                  </div>
                </details>
              </div>
              <p v-else class="border border-rule px-3 py-4 text-sm text-oxide">尚无扫码事件</p>
            </div>

            <div v-else-if="selectedPanel === 'INLET' || selectedPanel === 'OUTLET'" class="space-y-4">
              <div v-if="selectedPanel === 'OUTLET'" class="space-y-2">
                <h3 class="text-sm font-medium">待分配回架队列</h3>
                <div v-if="snapshot.outlet?.bins?.length" class="overflow-auto border border-rule">
                  <table class="w-full text-left text-sm">
                    <thead class="text-oxide">
                      <tr><th class="px-3 py-2 font-medium">料箱</th><th class="px-3 py-2 font-medium">进入回流时间</th><th class="px-3 py-2 font-medium">状态</th></tr>
                    </thead>
                    <tbody>
                      <tr v-for="(bin, index) in snapshot.outlet.bins" :key="index" class="border-t border-rule">
                        <td class="px-3 py-2 font-mono">{{ bin.bin_code }}</td>
                        <td class="px-3 py-2 font-mono">{{ formatTime(Number(bin.recorded_at_ms)) }}</td>
                        <td class="px-3 py-2">{{ bin.return_state === "READY" ? "待分配" : "等待放行确认" }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p v-else class="border border-rule px-3 py-3 text-sm text-oxide">当前无待分配料箱</p>
              </div>
              <div v-if="selectedPanel === 'OUTLET' && snapshot.outlet?.return_batch" class="space-y-3 border border-rule p-3">
                <div class="flex items-center justify-between gap-3 text-sm">
                  <span>当前 return_batch</span>
                  <button type="button" class="inline-flex items-center gap-1 text-oxide hover:text-ink" @click="copy(snapshot.outlet.return_batch, 'return-batch')">
                    <Check v-if="copied === 'return-batch'" :size="14" />
                    <Copy v-else :size="14" />
                    {{ copied === 'return-batch' ? "已复制" : "复制 JSON" }}
                  </button>
                </div>
                <div v-if="snapshot.outlet.return_batch.members?.length" class="overflow-auto">
                  <table class="w-full min-w-[520px] text-left text-sm">
                    <thead class="text-oxide">
                      <tr><th class="px-3 py-2 font-medium">顺序</th><th class="px-3 py-2 font-medium">料箱</th><th class="px-3 py-2 font-medium">状态</th><th class="px-3 py-2 font-medium">目标</th></tr>
                    </thead>
                    <tbody>
                      <tr v-for="member in snapshot.outlet.return_batch.members" :key="member.bin_code" class="border-t border-rule">
                        <td class="px-3 py-2 font-mono">{{ member.sequence_no ?? "未排序" }}</td>
                        <td class="px-3 py-2 font-mono">{{ member.bin_code }}</td>
                        <td class="px-3 py-2">{{ member.return_state }}</td>
                        <td class="px-3 py-2 font-mono text-xs break-all">{{ member.target ? jsonText(member.target) : "未分配" }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <details class="trace">
                  <summary>
                    <span class="inline-flex items-center gap-2 text-xs text-oxide">
                      <ChevronDown :size="14" class="trace-chevron" />
                      报文
                    </span>
                  </summary>
                  <pre class="payload">{{ jsonText(snapshot.outlet.return_batch) }}</pre>
                </details>
              </div>
              <div class="space-y-2">
                <h3 class="text-sm font-medium">{{ selectedPanel === "INLET" ? "最近投箱搬运" : "最近回架搬运" }}</h3>
                <div
                  v-if="((selectedPanel === 'INLET' ? snapshot.inlet : snapshot.outlet)?.bin_moves ?? []).length"
                  class="trace-list max-h-[28rem] overflow-auto border border-rule"
                >
                  <details
                    v-for="move in (selectedPanel === 'INLET' ? snapshot.inlet : snapshot.outlet)?.bin_moves ?? []"
                    :key="move.transport_task_id"
                    class="trace"
                  >
                    <summary>
                      <span class="flex min-w-0 items-baseline gap-2">
                        <ChevronDown :size="14" class="trace-chevron" />
                        <span class="truncate font-mono text-sm">{{ move.moves.map((member) => member.container_id).join("、") }}</span>
                      </span>
                      <span class="shrink-0 font-mono text-xs text-oxide">
                        下发 {{ formatTime(move.submit?.request.at_ms) }} · 回报 {{ formatTime(move.callback?.at_ms) }}
                      </span>
                    </summary>
                    <p class="mt-2 break-all pl-5 font-mono text-[11px] text-oxide">{{ move.transport_task_id }}</p>
                    <ul class="mt-2 space-y-1 pl-5 font-mono text-sm">
                      <li v-for="member in move.moves" :key="member.container_id">
                        {{ member.container_id }} · {{ locationLabel(member.source) }} → {{ locationLabel(member.target) }}
                      </li>
                    </ul>
                    <div class="mt-3 space-y-2 border-l border-rule pl-5">
                      <div v-for="({ label, record, side }, index) in binMoveInteractions(move)" :key="index">
                        <div class="flex flex-wrap items-center gap-2 text-xs">
                          <span>{{ label }}</span>
                          <time v-if="record?.at_ms != null" class="font-mono text-oxide">{{ formatTime(record.at_ms) }}</time>
                          <button v-if="canReadBody && record?.exchange_id" type="button" class="json-link"
                            :aria-label="`查看${label} JSON`"
                            :aria-expanded="bodyPath === interactionPath(record.exchange_id, side)"
                            @click="toggleBody(interactionPath(record.exchange_id, side))">JSON</button>
                        </div>
                        <div v-if="canReadBody && record?.exchange_id && bodyPath === interactionPath(record.exchange_id, side)">
                          <p v-if="bodyError" role="alert" class="mt-1 text-xs text-alert">报文暂不可用</p>
                          <p v-else-if="rawBody === undefined" class="mt-1 text-xs text-oxide">正在读取报文</p>
                          <pre v-else class="payload">{{ jsonText(rawBody) }}</pre>
                        </div>
                      </div>
                    </div>
                  </details>
                </div>
                <p v-else class="border border-rule px-3 py-3 text-xs text-oxide">暂无搬运记录</p>
              </div>
            </div>

            <div v-else class="space-y-3">
              <p class="text-sm text-oxide">最近 10 条货架作业，含已离场。</p>
              <div v-if="openRacks.length" class="overflow-auto border border-rule">
                <table class="w-full text-left text-sm">
                  <thead class="bg-floor text-oxide">
                    <tr>
                      <th rowspan="2" class="px-3 py-2 align-bottom font-medium text-ink">货架</th>
                      <th v-for="phase in rackPhases" :key="phase.slot" colspan="3" class="border-l border-rule px-3 pt-2 pb-0 font-mono text-[11px] tracking-[0.14em]">{{ phase.label }}</th>
                    </tr>
                    <tr>
                      <template v-for="phase in rackPhases" :key="phase.slot">
                        <th v-for="step in exchangeSteps" :key="`${phase.slot}-${step.key}`" class="px-3 py-1.5 font-normal" :class="step.key === 'submit' ? 'border-l border-rule' : ''">{{ step.label }}</th>
                      </template>
                    </tr>
                  </thead>
                  <tbody>
                    <template v-for="(rack, index) in openRacks" :key="`${rack.rack_id}-${index}`">
                    <tr class="border-t border-rule">
                      <td class="px-3 py-3 font-mono">
                        <p class="text-base">{{ rack.rack_id }}</p>
                        <p v-if="rack.rack_face" class="mt-1 text-xs text-oxide">初始面 {{ rack.rack_face }}</p>
                        <p v-if="rack.actual_face && rack.actual_face !== rack.rack_face" class="mt-1 text-xs">实际面 {{ rack.actual_face }}</p>
                        <p v-if="placeNotable(rack.actual_position, pointBinding(selectedPanel ?? ''))" data-place class="mt-1 text-xs" :class="pointDiffers(rack.actual_position, pointBinding(selectedPanel ?? '')) ? 'text-amber-200' : 'text-oxide'">实际位置 {{ placeText(rack.actual_position) }}</p>
                      </td>
                      <template v-for="phase in rackPhases" :key="phase.slot">
                        <td
                          v-for="cell in phaseCells(rack[phase.slot])"
                          :key="`${phase.slot}-${cell.key}`"
                          class="px-3 py-3 align-top whitespace-nowrap"
                          :class="cell.key === 'submit' ? 'border-l border-rule' : ''"
                        >
                          <div class="flex flex-wrap items-center gap-x-2 font-mono text-xs">
                            <time v-if="cell.at != null">{{ formatTime(cell.at) }}</time>
                            <span v-else aria-label="无时刻">—</span>
                            <button
                              v-if="canReadBody && cell.exchangeId"
                              type="button"
                              class="json-link"
                              :aria-label="`查看${cell.full} JSON`"
                              :aria-expanded="bodyPath === interactionPath(cell.exchangeId, cell.side)"
                              @click="toggleBody(interactionPath(cell.exchangeId, cell.side))"
                            >JSON</button>
                          </div>
                          <div v-if="canReadBody && cell.exchangeId && bodyPath === interactionPath(cell.exchangeId, cell.side)" class="mt-1">
                            <p v-if="bodyError" role="alert" class="text-xs text-alert">报文暂不可用</p>
                            <p v-else-if="rawBody === undefined" class="text-xs text-oxide">正在读取报文</p>
                            <pre v-else class="payload max-w-96">{{ jsonText(rawBody) }}</pre>
                          </div>
                        </td>
                      </template>
                    </tr>
                    <tr v-if="rack.rotate" class="border-t border-rule">
                      <td :colspan="1 + rackPhases.length * exchangeSteps.length" class="px-3 py-2">
                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                          <span class="text-oxide">转向</span>
                          <span v-for="cell in phaseCells(rack.rotate)" :key="cell.key" class="inline-flex items-center gap-x-2 font-mono">
                            <span class="text-oxide">{{ cell.label }}</span>
                            <time v-if="cell.at != null">{{ formatTime(cell.at) }}</time>
                            <span v-else aria-label="无时刻">—</span>
                            <button
                              v-if="canReadBody && cell.exchangeId"
                              type="button"
                              class="json-link"
                              :aria-label="`查看${cell.full} JSON`"
                              :aria-expanded="bodyPath === interactionPath(cell.exchangeId, cell.side)"
                              @click="toggleBody(interactionPath(cell.exchangeId, cell.side))"
                            >JSON</button>
                          </span>
                        </div>
                        <template v-for="cell in phaseCells(rack.rotate)" :key="`${cell.key}-body`">
                          <div v-if="canReadBody && cell.exchangeId && bodyPath === interactionPath(cell.exchangeId, cell.side)" class="mt-1">
                            <p v-if="bodyError" role="alert" class="text-xs text-alert">报文暂不可用</p>
                            <p v-else-if="rawBody === undefined" class="text-xs text-oxide">正在读取报文</p>
                            <pre v-else class="payload max-w-96">{{ jsonText(rawBody) }}</pre>
                          </div>
                        </template>
                      </td>
                    </tr>
                    </template>
                  </tbody>
                </table>
              </div>
              <p v-else class="border border-rule px-3 py-4 text-sm text-oxide">最近没有货架</p>
            </div>
          </section>
        </article>
      </template>
    </template>
  </section>
</template>

<style scoped>
.detail-well {
  border: 1px solid var(--color-rule);
  border-top: 2px solid var(--color-lane);
  background: var(--color-plate);
  padding: 1rem 1.1rem 1.15rem;
}

.station-rail {
  display: grid;
  gap: 0.75rem;
}

.station {
  position: relative;
  border: 1px solid var(--color-rule);
  background: var(--color-plate);
  padding: 0.9rem 0.9rem 0.95rem 1.65rem;
  color: inherit;
  font: inherit;
  text-align: left;
}

.station:hover {
  border-color: rgb(62 198 255 / 0.45);
}

.station.is-open {
  border-color: var(--color-lane);
  background: rgb(62 198 255 / 0.08);
}

.station.is-open:hover {
  border-color: var(--color-lane);
}

.station-node {
  position: absolute;
  top: 1.05rem;
  left: 0.75rem;
  width: 0.45rem;
  height: 0.45rem;
  background: var(--color-oxide);
}

.station.is-busy .station-node,
.station.is-open .station-node {
  background: var(--color-lane);
}

.trace > summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem 0.75rem;
  cursor: pointer;
  list-style: none;
}

.trace > summary::-webkit-details-marker {
  display: none;
}

.trace .trace-chevron {
  color: var(--color-oxide);
  transform: rotate(-90deg);
}

.trace[open] .trace-chevron {
  transform: none;
}

.trace-list > .trace {
  padding: 0.7rem 0.85rem;
}

.trace-list > .trace + .trace {
  border-top: 1px solid var(--color-rule);
}

.payload {
  margin-top: 0.4rem;
  max-height: 16rem;
  overflow: auto;
  background: var(--color-floor);
  padding: 0.65rem 0.75rem;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.55;
}

.json-link {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--color-lane);
}

.json-link:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

@media (min-width: 1024px) {
  .station-rail {
    --station-gap: 0.75rem;
    position: relative;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--station-gap);
    padding-top: 0.9rem;
  }

  .station-rail::before {
    content: "";
    position: absolute;
    top: 0.2rem;
    left: calc((100% - 4 * var(--station-gap)) / 10);
    right: calc((100% - 4 * var(--station-gap)) / 10);
    height: 1px;
    background: rgb(147 164 188 / 0.7);
    pointer-events: none;
  }

  .station {
    min-height: 8.5rem;
    padding: 0.85rem 0.85rem 0.95rem;
  }

  .station-node {
    z-index: 1;
    top: 0;
    left: 50%;
    transform: translate(-50%, calc(-50% - 0.7rem));
    box-shadow: 0 0 0 3px var(--color-floor);
  }
}
</style>
