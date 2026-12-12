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

function togglePanel(key: string) {
  selectedPanel.value = selectedPanel.value === key ? null : key
}

const rackSlots = [
  ["enter", "入场"],
  ["rotate", "转向"],
  ["depart", "离场"],
] as const

function rackInteractions(action: RackAction | null) {
  return [
    ["WES 下发", "request", action?.submit?.request],
    ["WMS 同步回复", "response", action?.submit?.response],
    ["WMS 执行回报", "request", action?.callback],
  ] as const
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
  <section class="space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--color-rule)] pb-4">
      <div>
        <p class="font-mono text-xs uppercase tracking-[0.2em] text-[var(--color-oxide)]">runtime / smt_manual</p>
        <h1>SMT 人工作业</h1>
      </div>
      <div class="text-right text-sm text-[var(--color-oxide)]">
        <p>业务读取 {{ snapshot ? formatTime(snapshot.observed_at_ms) : "尚未读取" }}</p>
      </div>
    </header>

    <div v-if="linesPending" class="text-[var(--color-oxide)]">正在读取工作线…</div>
    <div v-else-if="linesError" class="flex items-center gap-2 text-[var(--color-alert)]"><AlertCircle :size="18" />工作线读取失败</div>
    <template v-else>
      <div v-if="lines.length === 0" class="border border-[var(--color-rule)] p-6 text-[var(--color-oxide)]">没有可用的 smt_manual 工作线</div>
      <template v-else>
        <div class="flex flex-wrap gap-2" role="tablist" aria-label="人工作业线">
          <button
            v-for="line in lines"
            :key="line.id"
            class="border px-4 py-2 font-mono text-sm transition"
            :class="selectedId === line.id ? 'border-[var(--color-lane)] bg-[var(--color-lane)]/10 text-[var(--color-ink)]' : 'border-[var(--color-rule)] text-[var(--color-oxide)]'"
            role="tab"
            :aria-selected="selectedId === line.id"
            @click="selectedId = line.id; selectedPanel = null"
          >
            {{ line.line_code }}
          </button>
        </div>

        <div v-if="snapshotPending" class="text-[var(--color-oxide)]">正在读取快照…</div>
        <div v-else-if="snapshotError" class="flex items-center gap-2 border border-[var(--color-alert)]/50 p-4 text-[var(--color-alert)]"><AlertCircle :size="18" />快照读取失败</div>
        <article v-else-if="snapshot" class="space-y-5">
          <div class="grid gap-4 border-b border-[var(--color-rule)] pb-5 md:grid-cols-[auto_1fr_auto] md:items-end">
            <div>
              <p class="font-mono text-3xl">{{ snapshot.line_code }}</p>
              <p class="text-sm text-[var(--color-oxide)]">{{ snapshot.line_name }} · smt_manual</p>
            </div>
            <div class="text-sm text-[var(--color-oxide)]">
              <p :class="snapshot.is_enabled ? 'text-emerald-300' : 'text-amber-200'">{{ snapshot.is_enabled ? "启用" : "停用" }}</p>
              <p v-if="snapshot.outstanding" class="text-[var(--color-alert)]">仍有未收完义务</p>
            </div>
            <div class="text-right">
              <p class="text-xs uppercase tracking-[0.15em] text-[var(--color-oxide)]">sorting_task</p>
              <p class="font-mono text-lg">{{ snapshot.task?.task_id ?? "无未完成任务" }}</p>
              <p v-if="snapshot.task" class="text-sm text-[var(--color-oxide)]">{{ snapshot.task.status }} · {{ snapshot.task.business_type }}</p>
              <p v-if="snapshot.recent_task" class="mt-1 text-xs text-[var(--color-oxide)]">最近 {{ snapshot.recent_task.task_id }} · {{ snapshot.recent_task.status }} · {{ snapshot.recent_task.business_type }}</p>
            </div>
          </div>

          <div class="grid gap-2 md:grid-cols-5">
            <button
              v-for="code in pointCodes"
              :key="code"
              class="min-h-28 border p-3 text-left transition"
              :class="selectedPanel === code ? 'border-[var(--color-lane)] bg-[var(--color-lane)]/10' : 'border-[var(--color-rule)] bg-[var(--color-plate)]'"
              @click="togglePanel(code)"
            >
              <div class="flex items-start justify-between gap-2">
                <span class="text-sm">{{ pointLabels[code] }}</span>
                <ChevronDown :size="16" :class="selectedPanel === code ? 'rotate-180' : ''" />
              </div>
              <p class="mt-2 font-mono text-sm">{{ code }}</p>
              <p class="mt-1 text-xs text-[var(--color-oxide)]">{{ pointBinding(code) }}</p>
              <p v-if="rackLabels[code]" class="mt-2 text-xs text-[var(--color-oxide)]">额度 {{ point(code)?.capacity ?? "不限额" }} · 未结束 {{ point(code)?.occupied ?? 0 }} · 其中在途 {{ point(code)?.in_transit ?? 0 }}</p>
              <p v-else class="mt-2 text-xs text-[var(--color-oxide)]">料箱</p>
            </button>
          </div>

          <div class="grid gap-2 md:grid-cols-4">
            <button
              v-for="code in ['SCAN1', 'SCAN2', 'SCAN3', 'SCAN4']"
              :key="code"
              class="border p-3 text-left transition"
              :class="selectedPanel === code ? 'border-[var(--color-lane)] bg-[var(--color-lane)]/10' : 'border-[var(--color-rule)] bg-[var(--color-plate)]'"
              :aria-label="code"
              @click="togglePanel(code)"
            >
              <span class="font-mono text-sm">{{ code }}</span>
              <p class="mt-2 text-sm">{{ scan(code)?.device_code ?? "未绑定" }}</p>
            </button>
          </div>

          <p v-if="copyNotice" role="alert" class="text-sm text-[var(--color-alert)]">{{ copyNotice }}</p>

          <section v-if="selectedPanel" class="border-t border-[var(--color-rule)] pt-5" aria-live="polite">
            <div class="mb-4 flex items-center justify-between gap-3">
              <h2>{{ pointLabels[selectedPanel] ?? selectedPanel }}</h2>
              <button class="text-sm text-[var(--color-oxide)]" @click="selectedPanel = null">收起</button>
            </div>

            <div v-if="selectedPanel.startsWith('SCAN')" class="space-y-4">
              <p class="text-sm">设备码 <span class="font-mono">{{ scan(selectedPanel)?.device_code ?? "未绑定" }}</span></p>
              <div class="space-y-2">
                <details
                  v-for="({ event, commands }, index) in (scan(selectedPanel)?.events ?? [])"
                  :key="event.receipt_id ?? event.exchange_id ?? index"
                  data-scan-event
                  class="border border-[var(--color-rule)] p-3"
                >
                  <summary class="cursor-pointer text-sm">
                    <time class="font-mono">{{ formatTime(event.received_at_ms) }}</time>
                    <span class="ml-2">{{ event.data?.bin_code ?? event.event_type }}</span>
                    <span class="ml-2 text-[var(--color-oxide)]">{{ commands.length }} 条指令</span>
                  </summary>
                  <div class="mt-3 space-y-3">
                    <div>
                      <div class="flex items-center gap-2 text-xs">
                        <span>ECS 上报 · {{ event.event_type }}</span>
                        <button v-if="canReadBody && event.exchange_id" type="button" class="underline"
                          aria-label="查看ECS 上报 JSON"
                          :aria-expanded="bodyPath === interactionPath(event.exchange_id, 'request', 'ECS')"
                          @click="toggleBody(interactionPath(event.exchange_id, 'request', 'ECS'))">JSON</button>
                      </div>
                      <pre v-if="event.data" class="mt-1 overflow-auto text-xs">{{ jsonText(event.data) }}</pre>
                      <div v-if="canReadBody && event.exchange_id && bodyPath === interactionPath(event.exchange_id, 'request', 'ECS')">
                        <p v-if="bodyError" role="alert" class="text-xs">报文暂不可用</p>
                        <p v-else-if="rawBody === undefined" class="text-xs">正在读取报文</p>
                        <pre v-else class="max-h-64 overflow-auto text-xs">{{ jsonText(rawBody) }}</pre>
                      </div>
                    </div>
                    <p v-if="commands.length === 0" class="text-xs text-[var(--color-oxide)]">尚无关联指令</p>
                    <section v-for="command in commands" :key="command.command_code" class="space-y-2 border-t border-[var(--color-rule)] pt-2">
                      <p class="break-all font-mono text-xs">{{ command.task_type }} · {{ command.device_code }} · {{ command.command_code }}</p>
                      <p v-if="command.trigger_command_code" class="break-all text-xs text-[var(--color-oxide)]">由指令 {{ command.trigger_command_code }} 的结果触发</p>
                      <div class="grid gap-3 lg:grid-cols-3">
                        <div v-for="stage in scanCommandStages(command)" :key="stage.label" class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2 text-xs">
                            <span>{{ stage.label }}</span>
                            <time v-if="stage.at != null" class="font-mono">{{ formatTime(stage.at) }}</time>
                            <button v-if="canReadBody && stage.id" type="button" class="underline"
                              :aria-label="`查看${stage.label} JSON`"
                              :aria-expanded="bodyPath === interactionPath(stage.id, stage.side, 'ECS')"
                              @click="toggleBody(interactionPath(stage.id, stage.side, 'ECS'))">JSON</button>
                          </div>
                          <p v-if="stage.at == null && !stage.id" class="mt-1 text-xs text-[var(--color-oxide)]">{{ stage.pending }}</p>
                          <pre v-if="stage.body" class="mt-1 overflow-auto text-xs">{{ jsonText(stage.body) }}</pre>
                          <div v-if="canReadBody && stage.id && bodyPath === interactionPath(stage.id, stage.side, 'ECS')">
                            <p v-if="bodyError" role="alert" class="text-xs">报文暂不可用</p>
                            <p v-else-if="rawBody === undefined" class="text-xs">正在读取报文</p>
                            <pre v-else class="max-h-64 overflow-auto text-xs">{{ jsonText(rawBody) }}</pre>
                          </div>
                        </div>
                      </div>
                    </section>
                  </div>
                </details>
                <p v-if="(scan(selectedPanel)?.events ?? []).length === 0" class="text-sm text-[var(--color-oxide)]">尚无扫码事件</p>
              </div>
            </div>

            <div v-else-if="selectedPanel === 'INLET' || selectedPanel === 'OUTLET'" class="space-y-4">
              <div v-if="selectedPanel === 'OUTLET'" class="space-y-2">
                <h3 class="text-sm">待分配回架队列</h3>
                <div v-if="snapshot.outlet?.bins?.length" class="overflow-auto">
                  <table class="w-full text-left text-sm">
                    <thead class="text-[var(--color-oxide)]">
                      <tr><th class="p-2">料箱</th><th class="p-2">进入回流时间</th><th class="p-2">状态</th></tr>
                    </thead>
                    <tbody>
                      <tr v-for="(bin, index) in snapshot.outlet.bins" :key="index" class="border-t border-[var(--color-rule)]">
                        <td class="p-2 font-mono">{{ bin.bin_code }}</td>
                        <td class="p-2 font-mono">{{ formatTime(Number(bin.recorded_at_ms)) }}</td>
                        <td class="p-2">{{ bin.return_state === "READY" ? "待分配" : "等待放行确认" }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p v-else class="text-sm text-[var(--color-oxide)]">当前无待分配料箱</p>
              </div>
              <div v-if="selectedPanel === 'OUTLET' && snapshot.outlet?.return_batch" class="space-y-3 border border-[var(--color-rule)] p-3">
                <div class="flex justify-between text-sm"><span>当前 return_batch</span><button class="inline-flex items-center gap-1" @click="copy(snapshot.outlet.return_batch, 'return-batch')"><Check v-if="copied === 'return-batch'" :size="14" /><Copy v-else :size="14" />{{ copied === 'return-batch' ? "已复制" : "复制 JSON" }}</button></div>
                <div v-if="snapshot.outlet.return_batch.members?.length" class="overflow-auto"><table class="w-full min-w-[520px] text-left text-sm"><thead class="text-[var(--color-oxide)]"><tr><th class="p-2">顺序</th><th class="p-2">料箱</th><th class="p-2">状态</th><th class="p-2">目标</th></tr></thead><tbody><tr v-for="member in snapshot.outlet.return_batch.members" :key="member.bin_code" class="border-t border-[var(--color-rule)]"><td class="p-2">{{ member.sequence_no ?? "未排序" }}</td><td class="p-2 font-mono">{{ member.bin_code }}</td><td class="p-2">{{ member.return_state }}</td><td class="p-2 text-xs">{{ member.target ? jsonText(member.target) : "未分配" }}</td></tr></tbody></table></div>
                <pre class="overflow-auto text-xs">{{ jsonText(snapshot.outlet.return_batch) }}</pre>
              </div>
              <div class="space-y-2">
                <h3 class="text-sm">{{ selectedPanel === "INLET" ? "最近投箱搬运" : "最近回架搬运" }}</h3>
                <details
                  v-for="move in (selectedPanel === 'INLET' ? snapshot.inlet : snapshot.outlet)?.bin_moves ?? []"
                  :key="move.transport_task_id"
                  class="border border-[var(--color-rule)] p-3"
                >
                  <summary class="cursor-pointer text-sm">
                    <span class="font-mono">{{ move.moves.map((member) => member.container_id).join("、") }}</span>
                    <span class="ml-2 text-xs text-[var(--color-oxide)]">
                      下发 {{ formatTime(move.submit?.request.at_ms) }} · 回报 {{ formatTime(move.callback?.at_ms) }}
                    </span>
                  </summary>
                  <p class="mt-2 break-all font-mono text-xs text-[var(--color-oxide)]">{{ move.transport_task_id }}</p>
                  <ul class="mt-2 space-y-1 text-xs">
                    <li v-for="member in move.moves" :key="member.container_id">
                      {{ member.container_id }} · {{ locationLabel(member.source) }} → {{ locationLabel(member.target) }}
                    </li>
                  </ul>
                  <div class="mt-2 space-y-2">
                    <div v-for="({ label, record, side }, index) in binMoveInteractions(move)" :key="index">
                      <div class="flex flex-wrap items-center gap-2 text-xs">
                        <span>{{ label }}</span>
                        <time v-if="record?.at_ms != null" class="font-mono">{{ formatTime(record.at_ms) }}</time>
                        <button v-if="canReadBody && record?.exchange_id" type="button" class="underline"
                          :aria-label="`查看${label} JSON`"
                          :aria-expanded="bodyPath === interactionPath(record.exchange_id, side)"
                          @click="toggleBody(interactionPath(record.exchange_id, side))">JSON</button>
                      </div>
                      <div v-if="canReadBody && record?.exchange_id && bodyPath === interactionPath(record.exchange_id, side)">
                        <p v-if="bodyError" role="alert" class="text-xs">报文暂不可用</p>
                        <p v-else-if="rawBody === undefined" class="text-xs">正在读取报文</p>
                        <pre v-else class="max-h-64 overflow-auto text-xs">{{ jsonText(rawBody) }}</pre>
                      </div>
                    </div>
                  </div>
                </details>
                <p v-if="!((selectedPanel === 'INLET' ? snapshot.inlet : snapshot.outlet)?.bin_moves?.length)" class="text-xs text-[var(--color-oxide)]">暂无搬运记录</p>
              </div>
            </div>

            <div v-else class="space-y-3">
              <p class="text-sm text-[var(--color-oxide)]">最近 10 条货架作业，含已离场。</p>
              <div class="overflow-auto">
                <table class="w-full min-w-[780px] text-left text-sm">
                  <thead class="text-[var(--color-oxide)]">
                    <tr><th class="p-2">货架</th><th class="p-2">入场</th><th class="p-2">转向</th><th class="p-2">离场</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="(rack, index) in (snapshot.racks?.[selectedPanel] ?? [])" :key="`${rack.rack_id}-${index}`" class="border-t border-[var(--color-rule)]">
                      <td class="p-2 font-mono">
                        <p>{{ rack.rack_id }}</p>
                        <p v-if="rack.rack_face" class="mt-1 text-xs text-[var(--color-oxide)]">初始面 {{ rack.rack_face }}</p>
                        <p v-if="rack.actual_face" class="mt-1 text-xs">实际面 {{ rack.actual_face }}</p>
                        <p v-if="rack.actual_position" data-place class="mt-1 text-xs" :class="pointDiffers(rack.actual_position, pointBinding(selectedPanel ?? '')) ? 'text-amber-200' : 'text-[var(--color-oxide)]'">实际位置 {{ placeText(rack.actual_position) }}</p>
                      </td>
                      <td v-for="[slot] in rackSlots" :key="slot" class="p-2 align-top">
                        <div class="space-y-2">
                          <div v-for="[label, side, record] in rackInteractions(rack[slot])" :key="label">
                            <div class="flex flex-wrap items-center gap-x-2 text-xs">
                              <span class="text-[var(--color-oxide)]">{{ label }}</span>
                              <time v-if="record?.at_ms != null" class="font-mono">{{ formatTime(record?.at_ms) }}</time>
                              <span v-else aria-label="无时刻">—</span>
                              <button
                                v-if="canReadBody && record?.exchange_id"
                                type="button"
                                class="underline"
                                :aria-label="`查看${label} JSON`"
                                :aria-expanded="bodyPath === interactionPath(record.exchange_id, side)"
                                @click="toggleBody(interactionPath(record.exchange_id, side))"
                              >JSON</button>
                            </div>
                            <div v-if="canReadBody && record?.exchange_id && bodyPath === interactionPath(record.exchange_id, side)" class="mt-1">
                              <p v-if="bodyError" role="alert" class="text-xs">报文暂不可用</p>
                              <p v-else-if="rawBody === undefined" class="text-xs">正在读取报文</p>
                              <pre v-else class="max-h-64 max-w-96 overflow-auto text-xs">{{ jsonText(rawBody) }}</pre>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-if="(snapshot.racks?.[selectedPanel] ?? []).length === 0" class="text-sm text-[var(--color-oxide)]">最近没有货架</p>
            </div>
          </section>
        </article>
      </template>
    </template>
  </section>
</template>
