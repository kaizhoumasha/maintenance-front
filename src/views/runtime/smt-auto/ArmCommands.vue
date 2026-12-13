<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query"
import { computed } from "vue"
import { getApi } from "@/app/api"
import CommandEvidence from "./CommandEvidence.vue"
import { time, type Command } from "./model"

type Section = "bin_arm" | "rack_arm"

interface ArmCommand {
  task_id: string
  plate_id: number
  barcode: string | null
  step: "pick" | "put"
  created_at_ms: number
  command: Command
}

const props = defineProps<{ workLineId: number; deviceCode: string; section: Section }>()
const { data: records, isPending, error } = useQuery({
  queryKey: computed(() => ["smt-auto", "arm-commands", props.workLineId, props.deviceCode, props.section] as const),
  queryFn: async ({ queryKey: [, , id, , section] }) => {
    const snapshot = await getApi().request<Record<Section, ArmCommand[] | null>>(
      `/api/v1/work-lines/${id}/sorting-task?sections=${section}`,
    )
    return snapshot[section] ?? []
  },
  refetchInterval: 5000,
})
</script>

<template>
  <section aria-label="机械臂指令" class="space-y-2">
    <h3 class="text-sm">机械臂指令</h3>
    <p v-if="error" role="alert" class="text-sm text-alert">{{ records ? "刷新失败，正在显示上次读取的指令" : "机械臂指令读取失败" }}</p>
    <p v-else-if="isPending" class="text-sm text-oxide">正在读取机械臂指令…</p>
    <p v-else-if="!records?.length" class="text-sm text-oxide">暂无机械臂指令</p>

    <div v-if="records?.length" class="max-h-[28rem] divide-y divide-rule overflow-auto border border-rule">
      <details v-for="record in records" :key="record.command.command_code" class="space-y-2 px-3 py-2 text-xs">
        <summary class="cursor-pointer break-all text-sm">
          <time class="mr-2 font-mono text-oxide">{{ time(record.created_at_ms) }}</time>
          {{ record.step === "pick" ? "取盘" : "放盘" }} · {{ record.barcode ?? record.plate_id }}
        </summary>
        <p class="break-all font-mono text-oxide">任务 {{ record.task_id }}</p>
        <CommandEvidence :title="record.step === 'pick' ? '取盘命令' : '放盘命令'" :command="record.command" />
      </details>
    </div>
  </section>
</template>
