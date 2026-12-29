/** 统一时间规则：数据库/API 存 UTC 文本 `YYYY-MM-DD HH:MM:SS`，显示按服务端时区。 */

function parts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    hourCycle: 'h23',
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  return Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value])) as Record<string, string>
}

export function utcTimestamp(date = new Date()): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

export function resolveTimeZone(value?: string): string {
  const candidate = (value ?? '').trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date())
  } catch {
    throw new Error(`无效的时区：${value}`)
  }
  return candidate
}

export function localTimestamp(date: Date, timeZone: string): string {
  const p = parts(date, timeZone)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

export function timeZoneOffsetMinutes(timeZone: string, date = new Date()): number {
  const p = parts(date, timeZone)
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second))
  return Math.round((asUtc - date.getTime()) / 60000)
}
