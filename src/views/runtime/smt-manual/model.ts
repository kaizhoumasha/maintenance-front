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

export interface RackAction {
  dispatch: "none" | "sending" | "failed" | "uncertain" | "accepted"
  arrival: "none" | "waiting" | "arrived" | "time_unavailable"
  dispatched_at_ms: number | null
  arrived_at_ms: number | null
  request: Record<string, unknown> | null
  callback: Record<string, unknown> | null
  failure: Record<string, unknown> | null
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

export interface ScanInteraction {
  kind: string
  at_ms: number | null
  body: Record<string, unknown>
  command_code?: string | null
}

export interface ScanPoint {
  code: string
  device_id: number | null
  device_code: string | null
  interactions: ScanInteraction[]
}

export interface Snapshot {
  observed_at_ms: number
  snapshot_revision?: Record<string, string>
  work_line_id: number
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
  inlet: { bins?: Array<Record<string, unknown>> } | null
  outlet: {
    bins?: Array<Record<string, unknown>>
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

export interface DeviceStatus {
  result?: {
    fetched_at?: string
    fetched_at_ms?: number
    devices?: Array<Record<string, unknown>>
  }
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
