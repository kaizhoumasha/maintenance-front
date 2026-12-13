export interface Position {
  role: string
  name: string
  position_code: string | null
  device_code: string | null
  capacity: number | null
}

export interface Exchange {
  operation_id: string | null
  message_id: number | null
  exchange_id: string | null
  response_observed_at_ms: number | null
  consumed_at_ms: number | null
}

export interface Decision extends Exchange {
  round_id: number
  purpose: string
  round_no: number
  result: string | null
  response_recorded_at_ms: number | null
  wait_count: number
  first_wait_at_ms: number | null
  last_wait_at_ms: number | null
  next_eligible_at_ms: number | null
}

export interface Command {
  command_code: string
  device_code: string | null
  status: string | null
  delivery_status: string | null
  ack_recorded: boolean | null
  result_received: boolean | null
  applied_result_id: string | null
  result_ref: string | null
  result: string | null
  consumed_at_ms: number | null
  hold_reason: string | null
  needs_reconciliation: boolean | null
}

export interface Plate {
  id: number
  barcode: string | null
  source: Record<string, string | number | null>
  target: Record<string, string | number | null> | null
  grant: Decision | null
  decisions: Decision[]
  pick: Command | null
  put: Command | null
  platform_scan_event_id: number | null
  scanned_at_ms: number | null
  report: (Exchange & { response_code: string | null }) | null
  stage: string
  waiting_for: string | null
  last_progress_at_ms: number | null
}

export interface Group {
  task_id: string | null
  business_type: "inbound" | "outbound" | null
  task_status: string | null
  bin_work_id: number | null
  bin_code: string | null
  arrival_id: string | null
  scanned_at_ms: number | null
  pending: boolean
  hold_reason: string | null
  source_rack_job_id: string | null
  source_preparation_action_id: string | null
  release: Command | null
  work_plan: Decision | null
  waiting_for: string | null
  plates: Plate[]
}

interface Task {
  task_id: string
  business_type: "inbound" | "outbound"
  status: string
}

export interface Snapshot {
  business_code: "smt_auto"
  observed_at_ms: number
  line_code: string
  line_name: string
  is_enabled: boolean
  outstanding: boolean | null
  task: (Task & { other_open_count: number; other_open_count_capped: boolean }) | null
  recent_task: Task | null
  positions: Position[] | null
  work: {
    groups: Group[]
    rack_jobs: Array<{
      id: string
      task_id: string | null
      point: string | null
      rack_id: string
      state: string
      actual_face: string | null
      action_id: string | null
      action_kind: string | null
      action_phase: string | null
      transport_task_id: string | null
      review_reason: string | null
    }>
    returns: Array<{
      id: string
      bin_code: string | null
      return_state: string
      scan3_event_id: number | null
      scan4_event_id: number | null
      transport_task_id: string | null
    }>
    truncated: boolean
  } | null
}

const labels: Record<string, string> = {
  inbound: "入库",
  outbound: "出库",
  PREPARING: "准备中",
  EXECUTING: "执行中",
  QUEUED: "排队中",
  COMPLETED: "已完成",
  CANCELLED: "已取消",
  WORK_PLAN: "首盘计划",
  MATERIAL_DECIDE: "物料决策",
  GRANTED: "已取得计划",
  PICK: "取盘",
  PICK_APPLIED: "取盘结果已应用",
  SCANNED: "已扫码",
  PUT: "放盘",
  PUT_APPLIED: "放盘结果已应用",
  PUT_FAILED: "放盘失败",
  MOVEMENT_REPORT: "移库报告",
  REPORT_APPLIED: "移库报告已应用",
  CLOSED: "盘料已收尾",
  WES_APPLY_RESULT: "等待 WES 应用执行结果",
  WES_REVIEW_RESULT: "等待 WES 核验执行结果",
  WES_APPLY_DECISION: "等待 WES 应用决策",
  WES_APPLY_REPORT: "等待 WES 应用移库报告",
  WMS_DECISION: "等待 WMS 回复",
  WMS_AUTHORIZATION: "等待 WMS 授权",
  WMS_REPORT: "等待 WMS 确认移库报告",
  ECS_RESULT: "等待 ECS 执行回报",
  ECS_DELIVERY: "等待 ECS 接收",
  ECS_DELIVERY_FAILED: "ECS 下发失败",
  RECONCILIATION: "需要对账",
  EVIDENCE_INCOMPLETE: "证据不足",
}

export function label(value: string | null) {
  return value ? labels[value] ?? value : "—"
}

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
})

export function time(value: number | null) {
  return value == null ? "—" : dateTime.format(value)
}
