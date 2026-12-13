<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query"
import { computed, ref } from "vue"
import { getApi } from "@/app/api"
import { useSessionStore } from "@/auth/session"
import { time, type Decision, type Exchange } from "./model"

const props = defineProps<{ title: string; exchange: Exchange; decision?: Decision; reply?: string | null }>()
const session = useSessionStore()
const side = ref<"request" | "response" | null>(null)
const canReadBody = computed(() => session.hasPermission("integration:payload:read"))
const path = computed(() => canReadBody.value && props.exchange.exchange_id && side.value
  ? `/api/v1/integrations/http-exchanges/WMS/${props.exchange.exchange_id}/${side.value}`
  : null)
const { data, error } = useQuery({
  queryKey: computed(() => ["smt-auto", "body", path.value] as const),
  enabled: computed(() => path.value !== null),
  queryFn: ({ queryKey: [, , bodyPath] }) => getApi().request<unknown>(bodyPath!),
})
</script>

<template>
  <div class="min-w-0 space-y-1 border border-rule px-3 py-2 text-xs">
    <p>{{ title }}<span v-if="decision"> · 第 {{ decision.round_no }} 轮</span></p>
    <p class="break-all font-mono text-oxide">{{ exchange.operation_id ?? "—" }} · 消息 {{ exchange.message_id ?? "—" }}</p>
    <p>回复 {{ reply ?? decision?.result ?? "—" }} · {{ time(exchange.response_observed_at_ms ?? decision?.response_recorded_at_ms ?? null) }}</p>
    <p>WES 应用 {{ time(exchange.consumed_at_ms) }}</p>
    <template v-if="decision?.wait_count">
      <p>WMS WAIT {{ decision.wait_count }} 次 · {{ time(decision.first_wait_at_ms) }} 至 {{ time(decision.last_wait_at_ms) }}</p>
      <p v-if="decision.next_eligible_at_ms != null">下次可请求 {{ time(decision.next_eligible_at_ms) }}</p>
    </template>
    <div v-if="exchange.exchange_id && canReadBody" class="flex gap-3">
      <button v-for="entry in (['request', 'response'] as const)" :key="entry" type="button"
        class="text-lane underline" :aria-expanded="side === entry" @click="side = side === entry ? null : entry">
        {{ entry === "request" ? "原始请求" : "原始回复" }}
      </button>
    </div>
    <p v-if="path && error" role="alert" class="text-alert">报文暂不可用</p>
    <pre v-else-if="path && data !== undefined" class="max-h-64 overflow-auto whitespace-pre-wrap break-all bg-floor p-2">{{ typeof data === "string" ? data : JSON.stringify(data, null, 2) }}</pre>
    <p v-else-if="path" class="text-oxide">正在读取报文…</p>
  </div>
</template>
