import { ref } from 'vue'
import { authApi } from '../api/authApi'

/**
 * 展示时间统一在这里转换：数据库/接口时间戳是 UTC，展示时区由服务端 /api/admin/time 下发。
 */
const timeZone = ref(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
let pending: Promise<void> | null = null

export function ensureServerTimeZone(): Promise<void> {
  if (!pending) {
    pending = authApi
      .time()
      .then((data) => {
        if (data?.timeZone) timeZone.value = data.timeZone
      })
      .catch(() => {
        pending = null
      })
  }
  return pending
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function zoneParts(date: Date) {
  const zone = timeZone.value
  let formatter = formatters.get(zone)
  if (!formatter) {
    const options: Intl.DateTimeFormatOptions = {
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }
    try {
      formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: zone })
    } catch {
      formatter = new Intl.DateTimeFormat('en-US', options)
    }
    formatters.set(zone, formatter)
  }
  return Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value])) as Record<string, string>
}

/** Stored timestamps carry no zone suffix; they are always UTC. */
function parseStoredUtc(value: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/.exec((value ?? '').trim())
  if (!match) return null
  const time = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  )
  return Number.isNaN(time) ? null : new Date(time)
}

function render(
  value: string | null | undefined,
  fallback: string,
  build: (parts: Record<string, string>) => string,
) {
  void ensureServerTimeZone()
  const date = parseStoredUtc(value)
  if (!date) return value ? String(value) : fallback
  return build(zoneParts(date))
}

export function formatDateTime(value: string | null | undefined, fallback = '—') {
  return render(
    value,
    fallback,
    (parts) => `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`,
  )
}

export function formatDate(value: string | null | undefined, fallback = '—') {
  return render(value, fallback, (parts) => `${parts.year}-${parts.month}-${parts.day}`)
}
