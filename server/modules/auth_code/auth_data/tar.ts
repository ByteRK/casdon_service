import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, createReadStream, createWriteStream, openSync, writeSync } from 'node:fs'
import { mkdir, open, stat as fsStat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip, type Gzip } from 'node:zlib'
import { HttpError } from '../../../core/errors.js'

/**
 * 仓库不依赖 tar/gzip 第三方库：这里用 Node 内置 zlib 与自实现的 ustar 读写完成
 * 快照包（.tar.gz）和归档（.gz）的流式落盘/解压。所有入口都强制大小上限，
 * 所有包内路径都必须是通过校验的相对 POSIX 路径，避免目录穿越与 Windows 盘符/ADS 问题。
 */

const TAR_BLOCK_SIZE = 512
const TAR_RECORD_SIZE = 10240
const COPY_CHUNK_SIZE = 64 * 1024
const MAX_TAR_ENTRIES = 1000

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

export interface ReceiveOptions {
  maxBytes: number
  declaredLength?: number | null
  label?: string
}

export interface GunzipOptions {
  maxBytes: number
  label?: string
}

export interface TarGzFileEntry {
  name: string
  filePath: string
  expectedBytes?: number
  expectedSha256?: string
}

export interface TarGzBufferEntry {
  name: string
  data: Buffer
  expectedSha256?: string
}

export type TarGzEntry = TarGzFileEntry | TarGzBufferEntry

export interface ExtractedTarEntry {
  name: string
  path: string
  bytes: number
}

/**
 * 把请求体流式写入临时文件，超过上限立即 413，不把整个上传读进内存。
 *
 * 这里不用 `pipeline`：pipeline 在限额/写盘失败时会以错误销毁请求流，Node 会把它作为
 * request 的 'error' 事件抛出，可能让 Fastify/客户端把已发送的 413 变成连接错误。
 * 改为手动监听 data/end/error/close，超限时只 pause 并 reject，由 Fastify 的
 * discardPayload 负责安全丢弃剩余请求体；写盘使用同步小分块，避免额外写流错误竞态。
 */
export async function receiveRequestBody(
  stream: Readable,
  destinationPath: string,
  options: ReceiveOptions,
): Promise<{ bytes: number }> {
  const label = options.label ?? '请求内容'
  if (options.declaredLength !== undefined && options.declaredLength !== null && options.declaredLength > options.maxBytes) {
    throw new HttpError(413, `${label}过大`, [`上限 ${options.maxBytes} 字节`])
  }
  const handle = openSync(destinationPath, 'w')
  let total = 0
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        stream.off('data', onData)
        stream.off('end', onEnd)
        stream.off('error', onError)
        stream.off('close', onClose)
        if (error) reject(error)
        else resolve()
      }
      const onData = (raw: Buffer | string) => {
        const chunk = typeof raw === 'string' ? Buffer.from(raw) : raw
        total += chunk.length
        if (total > options.maxBytes) {
          stream.pause()
          finish(new HttpError(413, `${label}过大`, [`上限 ${options.maxBytes} 字节`]))
          return
        }
        try {
          writeSync(handle, chunk)
        } catch (error) {
          stream.pause()
          finish(new HttpError(500, '上传内容写入临时文件失败', [errorMessage(error)]))
        }
      }
      const onEnd = () => finish()
      const onError = (error: Error) => finish(new HttpError(400, '上传请求体读取失败', [errorMessage(error)]))
      const onClose = () => finish(new HttpError(400, '上传请求体读取失败', ['连接已关闭']))
      stream.on('data', onData)
      stream.on('end', onEnd)
      stream.on('error', onError)
      stream.on('close', onClose)
      stream.resume()
    })
  } finally {
    try {
      closeSync(handle)
    } catch {
      /* 忽略关闭错误 */
    }
  }
  return { bytes: total }
}

/** 流式 gunzip 到目标文件；同时计算解压后字节数与 SHA-256，并限制解压总量。 */
export async function gunzipFile(
  sourcePath: string,
  destinationPath: string,
  options: GunzipOptions,
): Promise<{ bytes: number; sha256: string }> {
  const label = options.label ?? '压缩包'
  const hash = createHash('sha256')
  let total = 0
  let limitError: HttpError | null = null
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback) {
      total += chunk.length
      if (total > options.maxBytes) {
        limitError = new HttpError(413, `${label}解压后过大`, [`上限 ${options.maxBytes} 字节`])
        callback(limitError)
        return
      }
      hash.update(chunk)
      callback(null, chunk)
    },
  })
  try {
    await pipeline(createReadStream(sourcePath), createGunzip(), limiter, createWriteStream(destinationPath))
  } catch (error) {
    if (limitError) throw limitError
    if (error instanceof HttpError) throw error
    throw new HttpError(400, 'gzip 数据无效或已损坏', [errorMessage(error)])
  }
  return { bytes: total, sha256: hash.digest('hex') }
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 包内路径安全校验；返回问题描述，null 表示安全。 */
export function tarEntryNameProblem(name: string): string | null {
  if (!name) return '条目名为空'
  if (name.length > 255) return '条目名过长'
  if (name.includes('\0')) return '条目包含空字符'
  if (name.startsWith('/') || isAbsolute(name)) return `条目使用绝对路径：${name}`
  if (/^[A-Za-z]:/.test(name)) return `条目包含盘符：${name}`
  if (name.includes('\\')) return `条目包含反斜杠：${name}`
  if (name.includes('\uFFFD')) return '条目名不是有效的 UTF-8'
  if (/[\x00-\x1f\x7f]/.test(name)) return `条目包含控制字符：${name}`
  for (const segment of name.split('/')) {
    if (!segment || segment === '.' || segment === '..') return `条目路径不安全：${name}`
    if (segment.length > 100) return `条目路径段过长：${name}`
    if (/[<>:"|?*]/.test(segment)) return `条目包含不安全字符：${name}`
    if (/[. ]$/.test(segment)) return `条目名以点或空格结尾：${name}`
    if (WINDOWS_RESERVED_NAME.test(segment)) return `条目使用保留设备名：${name}`
  }
  return null
}

function resolveTarDestination(root: string, name: string): string {
  const rootResolved = resolve(root)
  const destination = resolve(rootResolved, ...name.split('/'))
  const rel = relative(rootResolved, destination)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new HttpError(400, 'tar 条目路径不安全', [name])
  }
  return destination
}

function encodeOctal(value: number, fieldLength: number): Buffer {
  const text = value.toString(8)
  if (text.length > fieldLength - 1) throw new Error('tar 数值超出字段范围')
  return Buffer.from(`${text.padStart(fieldLength - 1, '0')}\0`, 'ascii')
}

function buildTarHeader(name: string, size: number, mtimeSeconds: number): Buffer {
  const problem = tarEntryNameProblem(name)
  if (problem) throw new Error(problem)
  const header = Buffer.alloc(TAR_BLOCK_SIZE)

  let shortName = name
  let prefix = ''
  if (Buffer.byteLength(name) > 100) {
    let splitAt = name.lastIndexOf('/')
    while (splitAt > 0) {
      const candidatePrefix = name.slice(0, splitAt)
      const candidateName = name.slice(splitAt + 1)
      if (Buffer.byteLength(candidatePrefix) <= 155 && Buffer.byteLength(candidateName) <= 100) {
        prefix = candidatePrefix
        shortName = candidateName
        break
      }
      splitAt = name.lastIndexOf('/', splitAt - 1)
    }
    if (!prefix) throw new Error(`tar 条目名过长：${name}`)
  }

  header.write(shortName, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  encodeOctal(0, 8).copy(header, 108)
  encodeOctal(0, 8).copy(header, 116)
  encodeOctal(size, 12).copy(header, 124)
  encodeOctal(mtimeSeconds, 12).copy(header, 136)
  header[156] = 0x30 // '0'：普通文件
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  header.write('casdon', 265, 32, 'utf8')
  header.write('casdon', 297, 32, 'utf8')
  encodeOctal(0, 8).copy(header, 329)
  encodeOctal(0, 8).copy(header, 337)
  if (prefix) header.write(prefix, 345, 155, 'utf8')

  // 校验和：把 chksum 字段当作 8 个空格后对全部 512 字节求和。
  header.fill(0x20, 148, 156)
  let checksum = 0
  for (let index = 0; index < TAR_BLOCK_SIZE; index += 1) checksum += header[index]!
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return header
}

function readCString(buffer: Buffer): string {
  const end = buffer.indexOf(0)
  return buffer.subarray(0, end === -1 ? buffer.length : end).toString('utf8')
}

function readTarOctal(header: Buffer, start: number, length: number): number {
  const text = header
    .subarray(start, start + length)
    .toString('ascii')
    .replace(/\0/g, '')
    .trim()
  if (!text) return 0
  if (!/^[0-7]+$/.test(text)) throw new HttpError(400, 'tar 头字段格式不正确')
  const value = Number.parseInt(text, 8)
  if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'tar 头字段超出范围')
  return value
}

function validateTarChecksum(header: Buffer): void {
  const storedText = header
    .subarray(148, 156)
    .toString('ascii')
    .replace(/\0/g, ' ')
    .trim()
  if (!/^[0-7]+$/.test(storedText)) throw new HttpError(400, 'tar 头校验和格式不正确')
  const stored = Number.parseInt(storedText, 8)
  let sum = 0
  for (let index = 0; index < TAR_BLOCK_SIZE; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : header[index]!
  }
  if (sum !== stored) throw new HttpError(400, 'tar 头校验和不匹配，包可能已损坏')
}

function readTarEntryName(header: Buffer): string {
  const rawName = readCString(header.subarray(0, 100))
  const magic = header.subarray(257, 263).toString('ascii')
  const rawPrefix = magic === 'ustar\0' && header[345] !== 0 ? readCString(header.subarray(345, 500)) : ''
  const name = rawPrefix ? `${rawPrefix}/${rawName}` : rawName
  const problem = tarEntryNameProblem(name)
  if (problem) throw new HttpError(400, 'tar 条目路径不安全', [problem])
  return name
}

function isZeroBlock(block: Buffer): boolean {
  for (let index = 0; index < block.length; index += 1) {
    if (block[index] !== 0) return false
  }
  return true
}

/**
 * 解析并解包 tar 到目标目录。只接受普通文件条目；拒绝绝对路径、`..`、盘符/反斜杠、
 * 重复条目、符号链接/目录等其它类型、被截断或校验和错误的包；总量与条目数有上限。
 */
export async function extractTar(
  tarPath: string,
  destinationDir: string,
  options: { maxExtractedBytes: number; maxEntries?: number },
): Promise<ExtractedTarEntry[]> {
  const handle = await open(tarPath, 'r')
  try {
    const info = await handle.stat()
    const fileSize = info.size
    if (fileSize > options.maxExtractedBytes) {
      throw new HttpError(413, '解压后内容过大', [`上限 ${options.maxExtractedBytes} 字节`])
    }
    const maxEntries = options.maxEntries ?? MAX_TAR_ENTRIES
    const header = Buffer.alloc(TAR_BLOCK_SIZE)
    const entries: ExtractedTarEntry[] = []
    const seen = new Set<string>()
    let offset = 0
    let extracted = 0
    let sawEndMarker = false

    while (offset < fileSize) {
      if (offset + TAR_BLOCK_SIZE > fileSize) throw new HttpError(400, 'tar 包结构损坏：头部不完整')
      const { bytesRead } = await handle.read(header, 0, TAR_BLOCK_SIZE, offset)
      if (bytesRead !== TAR_BLOCK_SIZE) throw new HttpError(400, 'tar 包结构损坏：头部不完整')
      if (isZeroBlock(header)) {
        sawEndMarker = true
        break
      }
      offset += TAR_BLOCK_SIZE

      validateTarChecksum(header)
      const name = readTarEntryName(header)
      const typeflag = header[156]
      if (typeflag !== 0 && typeflag !== 0x30) {
        throw new HttpError(400, 'tar 包包含不支持的条目类型', [`${name}（仅支持普通文件）`])
      }
      if (seen.has(name)) throw new HttpError(400, 'tar 包包含重复条目', [name])
      if (entries.length >= maxEntries) throw new HttpError(400, 'tar 包条目过多', [`上限 ${maxEntries} 个`])

      const size = readTarOctal(header, 124, 12)
      if (size > options.maxExtractedBytes - extracted) {
        throw new HttpError(413, '解压后内容过大', [`上限 ${options.maxExtractedBytes} 字节`])
      }
      if (offset + size > fileSize) throw new HttpError(400, 'tar 包被截断', [name])

      const destination = resolveTarDestination(destinationDir, name)
      await mkdir(dirname(destination), { recursive: true })
      const target = await open(destination, 'w')
      try {
        const chunk = Buffer.alloc(COPY_CHUNK_SIZE)
        let remaining = size
        let position = offset
        while (remaining > 0) {
          const toRead = Math.min(COPY_CHUNK_SIZE, remaining)
          const read = await handle.read(chunk, 0, toRead, position)
          if (read.bytesRead <= 0) throw new HttpError(400, 'tar 包被截断', [name])
          await target.write(chunk, 0, read.bytesRead)
          remaining -= read.bytesRead
          position += read.bytesRead
        }
      } finally {
        await target.close()
      }

      entries.push({ name, path: destination, bytes: size })
      seen.add(name)
      extracted += size
      offset += size
      const padding = (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE
      if (offset + padding > fileSize) throw new HttpError(400, 'tar 包被截断', [name])
      offset += padding
    }

    if (!sawEndMarker) throw new HttpError(400, 'tar 包缺少结束标记，可能已损坏或被截断')
    return entries
  } finally {
    await handle.close()
  }
}

async function writeGzip(gzip: Gzip, finished: Promise<void>, chunk: Buffer): Promise<void> {
  if (!chunk.length) return
  if (gzip.write(chunk)) return
  await Promise.race([
    once(gzip, 'drain'),
    finished.then(() => {
      throw new Error('写入归档失败')
    }),
  ])
}

/**
 * 动态生成 tar.gz（ustar）：按给定顺序写入条目，可同时校验文件大小与 SHA-256。
 * 任何校验失败都在 finish 前抛出，调用方删除临时文件后返回 JSON 错误，不会发送半截包。
 */
export async function writeTarGz(outputPath: string, entries: TarGzEntry[]): Promise<void> {
  const gzip = createGzip({ level: 6 })
  const output = createWriteStream(outputPath)
  const finished = pipeline(gzip, output)
  finished.catch(() => undefined)
  let offset = 0
  try {
    for (const entry of entries) {
      const problem = tarEntryNameProblem(entry.name)
      if (problem) throw new Error(problem)

      let size: number
      if ('data' in entry) {
        size = entry.data.length
      } else {
        const info = await fsStat(entry.filePath)
        if (!info.isFile()) throw new Error(`待打包文件不存在：${entry.name}`)
        size = info.size
        if (entry.expectedBytes !== undefined && size !== entry.expectedBytes) {
          throw new Error(`待打包文件大小与清单不一致：${entry.name}`)
        }
      }

      await writeGzip(gzip, finished, buildTarHeader(entry.name, size, Math.floor(Date.now() / 1000)))
      offset += TAR_BLOCK_SIZE

      if ('data' in entry) {
        if (entry.expectedSha256 !== undefined) {
          const actual = createHash('sha256').update(entry.data).digest('hex')
          if (actual !== entry.expectedSha256) throw new Error(`待打包内容哈希与清单不一致：${entry.name}`)
        }
        await writeGzip(gzip, finished, entry.data)
      } else {
        const hash = createHash('sha256')
        let copied = 0
        for await (const chunk of createReadStream(entry.filePath)) {
          const buffer = chunk as Buffer
          hash.update(buffer)
          copied += buffer.length
          await writeGzip(gzip, finished, buffer)
        }
        if (copied !== size) throw new Error(`待打包文件在读取过程中发生变化：${entry.name}`)
        if (entry.expectedSha256 !== undefined && hash.digest('hex') !== entry.expectedSha256) {
          throw new Error(`待打包文件哈希与清单不一致：${entry.name}`)
        }
      }

      offset += size
      const padding = (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE
      if (padding) {
        await writeGzip(gzip, finished, Buffer.alloc(padding))
        offset += padding
      }
    }

    // 两个全零块作为结束标记，再补齐到 10240 字节记录边界以兼容常见 tar 实现。
    const endPadding = (TAR_RECORD_SIZE - ((offset + 2 * TAR_BLOCK_SIZE) % TAR_RECORD_SIZE)) % TAR_RECORD_SIZE
    await writeGzip(gzip, finished, Buffer.alloc(2 * TAR_BLOCK_SIZE + endPadding))
    gzip.end()
    await finished
  } catch (error) {
    gzip.destroy()
    output.destroy()
    await finished.catch(() => undefined)
    throw error
  }
}
