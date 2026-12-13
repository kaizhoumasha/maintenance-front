<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query"
import { computed, ref } from "vue"
import { getApi } from "@/app/api"
import { useSessionStore } from "@/auth/session"
import { time } from "./model"

interface ScanEvent {
  id: string
  receipt_id: string | null
  event_type: string
  received_at_ms: number
  exchange_id: string | null
  handling_outcome: string | null
  data: { barcode?: string; location?: string; scan_revision?: number; previous_command_code?: string }
}

const props = defineProps<{ workLineId: number; deviceCode: string }>()
const session = useSessionStore()
const selectedExchange = ref<string | null>(null)
const { data, isPending, error } = useQuery({
  queryKey: computed(() => ["smt-auto", "platform-scan", props.workLineId, props.deviceCode] as const),
  queryFn: ({ queryKey: [, , id] }) => getApi().request<{ platform_scan: ScanEvent[] | null }>(
    `/api/v1/work-lines/${id}/sorting-task?sections=platform_scan`,
  ),
  refetchInterval: 5000,
})
const canReadBody = computed(() => session.hasPermission("integration:payload:read"))
const { data: rawBody, error: bodyError } = useQuery({
  queryKey: computed(() => ["smt-auto", "platform-scan-body", selectedExchange.value] as const),
  enabled: computed(() => canReadBody.value && selectedExchange.value !== null),
  queryFn: ({ queryKey: [, , id] }) => getApi().request<unknown>(`/api/v1/integrations/http-exchanges/ECS/${id}/request`),
})
</script>

<template>
  <section aria-label="扫码上传 EVENT" class="space-y-2">
    <h3 class="text-sm">扫码上传 EVENT</h3>
    <p v-if="error" role="alert" class="text-sm text-alert">{{ data ? "刷新失败，正在显示上次读取的事件" : "扫码事件读取失败" }}</p>
    <p v-else-if="isPending" class="text-sm text-oxide">正在读取扫码事件…</p>
    <p v-else-if="!data?.platform_scan?.length" class="text-sm text-oxide">暂无扫码上传事件</p>

    <div v-if="data?.platform_scan?.length" class="max-h-[28rem] divide-y divide-rule overflow-auto border border-rule">
      <details v-for="event in data.platform_scan" :key="event.id" class="space-y-2 px-3 py-2 text-xs">
        <summary class="cursor-pointer break-all text-sm">
          <time class="mr-2 font-mono text-oxide">{{ time(event.received_at_ms) }}</time>
          {{ event.event_type }}<span v-if="event.data.barcode"> · {{ event.data.barcode }}</span>
        </summary>
        <p class="break-all font-mono text-oxide">
          {{ deviceCode }} · 回执 {{ event.receipt_id ?? "—" }}<span v-if="event.handling_outcome"> · {{ event.handling_outcome }}</span>
        </p>
        <pre v-if="Object.keys(event.data).length" class="overflow-auto whitespace-pre-wrap break-all bg-floor p-2">{{ JSON.stringify(event.data, null, 2) }}</pre>
        <button v-if="canReadBody && event.exchange_id" type="button" class="text-lane underline"
          :aria-expanded="selectedExchange === event.exchange_id"
          @click="selectedExchange = selectedExchange === event.exchange_id ? null : event.exchange_id">
          原始 EVENT JSON
        </button>
        <template v-if="canReadBody && event.exchange_id && selectedExchange === event.exchange_id">
          <p v-if="bodyError" role="alert" class="text-alert">报文暂不可用</p>
          <pre v-else-if="rawBody !== undefined" class="max-h-64 overflow-auto whitespace-pre-wrap break-all bg-floor p-2">{{ typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody, null, 2) }}</pre>
          <p v-else class="text-oxide">正在读取报文…</p>
        </template>
      </details>
    </div>
  </section>
</template>
