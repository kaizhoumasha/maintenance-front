export function confirmedPoint(position: Record<string, unknown> | null | undefined): string | null {
  const code = position?.location_code
  return typeof code === "string" && code.length > 0 ? code : null
}

export function pointDiffers(position: Record<string, unknown> | null | undefined, bound: string): boolean {
  const code = confirmedPoint(position)
  return code != null && code !== bound
}

export function jsonText(value: unknown): string {
  return value == null ? "" : JSON.stringify(value, null, 2)
}
