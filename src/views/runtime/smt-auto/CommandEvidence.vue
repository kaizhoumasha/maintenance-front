<script setup lang="ts">
import { time, type Command } from "./model"

defineProps<{ title: string; command: Command }>()
</script>

<template>
  <div class="min-w-0 space-y-1 border border-rule px-3 py-2 text-xs">
    <p>{{ title }} · {{ command.device_code ?? "设备未知" }}</p>
    <p class="break-all font-mono text-oxide">{{ command.command_code }}</p>
    <p>下发 {{ command.delivery_status ?? command.status ?? "—" }} · ECS ACK {{ command.ack_recorded == null ? "证据不足" : command.ack_recorded ? "已记录" : "尚未记录" }}</p>
    <p>ECS 执行回报 {{ command.result ?? (command.result_received == null ? "证据不足" : command.result_received ? "已收到" : "尚未收到") }}</p>
    <p>WES 应用 {{ time(command.consumed_at_ms) }}</p>
    <p v-if="command.result_ref || command.applied_result_id" class="break-all font-mono text-oxide">结果 {{ command.result_ref ?? command.applied_result_id }}</p>
    <p v-if="command.needs_reconciliation || command.hold_reason" class="text-alert">需要核查 {{ command.hold_reason }}</p>
  </div>
</template>
