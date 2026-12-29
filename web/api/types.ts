export interface SessionPayload {
  username: string
  permissions: string[]
}

export interface ServerTimePayload {
  timeZone: string
  offsetMinutes: number
  now: string
}
