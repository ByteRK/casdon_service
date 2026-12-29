const STORAGE_KEY = 'casdon-service:post-login-redirect'

/** Accept only same-origin absolute paths; reject protocol-relative and backslash tricks. */
export function safeInternalPath(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
  if (raw === '/login' || raw.startsWith('/login?')) return null
  return raw
}

export function rememberRedirect(path: string) {
  try {
    const safe = safeInternalPath(path)
    if (safe) sessionStorage.setItem(STORAGE_KEY, safe)
  } catch {
    // Private mode / storage disabled: the query-string redirect still works.
  }
}

export function readRememberedRedirect(): string | null {
  try {
    return safeInternalPath(sessionStorage.getItem(STORAGE_KEY))
  } catch {
    return null
  }
}

export function clearRememberedRedirect() {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}
