export interface WorkLine {
  id: number
  line_code: string
  line_name: string
  business_code: string | null
  is_enabled: boolean
  device_bindings: Record<string, string>
  position_bindings: Record<string, string>
  positions: Array<{ position_code: string; capacity: number | null }>
}

export interface WorkLinePage {
  items: WorkLine[]
  total: number
}

interface RackInteraction {
  at_ms: number | null
  exchange_id: string | null
}

export interface RackAction {
  submit: { request: RackInteraction; response: RackInteraction | null } | null
  callback: RackInteraction | null
}

export interface RackRow {
  rack_id: string
  rack_face: string | null
  enter: RackAction
  rotate: RackAction | null
  depart: RackAction
  actual_position?: Record<string, unknown> | null
  actual_face?: string | null
}

export interface ScanTrace {
  event: {
    receipt_id: string | null
    event_type: string
    received_at_ms: number | null
    exchange_id: string | null
    data: Record<string, unknown> | null
  }
  commands: ScanCommand[]
}

export interface ScanCommand {
  command_code: string
  device_code: string
  task_type: string
  trigger_command_code: string | null
  submit: {
    request: { sent_at_ms: number | null; exchange_id: string | null; params: Record<string, unknown> | null }
    ack: { received_at_ms: number | null; exchange_id: string | null; payload: Record<string, unknown> | null } | null
  }
  callback: { received_at_ms: number | null; exchange_id: string | null; result: string | null; data: Record<string, unknown> | null } | null
}

export interface ScanPoint {
  code: string
  device_id: number | null
  device_code: string | null
  events: ScanTrace[]
}

export interface BinMove {
  transport_task_id: string
  moves: Array<{
    container_id: string
    source: Record<string, unknown>
    target: Record<string, unknown>
  }>
  submit: RackAction["submit"]
  positions: Array<RackInteraction & {
    container_id: string | null
    milestone: string | null
    final_position: Record<string, unknown> | null
  }>
  callback: RackInteraction | null
}

export interface Snapshot {
  observed_at_ms: number
  snapshot_revision?: Record<string, string>
  work_line_id: number
  business_code: "smt_manual"
  line_code: string
  line_name: string
  is_enabled: boolean
  outstanding: boolean | null
  task: {
    task_id: string
    business_type: string
    status: string
    issued_timestamp: number
    other_open_count: number
  } | null
  recent_task?: {
    task_id: string
    business_type: string
    status: string
    issued_timestamp: number
    closed_at_ms: number | null
    cancel_reason: string | null
  } | null
  positions: Array<{ code: string; object: "bin" | "rack"; capacity: number | null; occupied: number; in_transit: number }> | null
  scans: ScanPoint[] | null
  inlet: { bins?: Array<Record<string, unknown>>; bin_moves?: BinMove[] } | null
  outlet: {
    bins?: Array<Record<string, unknown>>
    bin_moves?: BinMove[]
    return_batch?: {
      request?: Record<string, unknown> | null
      response?: Record<string, unknown> | null
      members?: Array<{ sequence_no: number | null; bin_code: string; return_state: string; target: Record<string, unknown> | null }>
      history_limit?: number
      current_batch_limit?: number
    } | null
  } | null
  racks: Record<string, RackRow[]> | null
}

export function positionBinding(line: WorkLine, code: string): string {
  return line.position_bindings[code] ?? code
}

export function normalizeSnapshot(snapshot: Snapshot): Snapshot {
  return {
    ...snapshot,
    positions: snapshot.positions ?? [],
    scans: snapshot.scans ?? [],
    inlet: snapshot.inlet ?? { bins: [] },
    outlet: snapshot.outlet ?? { bins: [], return_batch: null },
    racks: snapshot.racks ?? { FIVE_RACK: [], TRANSFER_RACK: [], RETURN_RACK: [] },
  }
}
