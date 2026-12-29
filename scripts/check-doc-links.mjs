#!/usr/bin/env node
/** 检查 Markdown 中的相对链接目标是否存在。用法：node scripts/check-doc-links.mjs */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const root = process.cwd()

function walk(dir, output = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.git' || entry === 'data' || entry === '.tmp') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, output)
    else if (entry.endsWith('.md')) output.push(full)
  }
  return output
}

const files = walk(root)
const broken = []
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1]
    if (!target || target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    const withoutAnchor = target.split('#')[0]
    if (!withoutAnchor) continue
    const resolved = resolve(dirname(file), decodeURIComponent(withoutAnchor))
    if (!existsSync(resolved)) broken.push({ file: relative(root, file), target })
  }
}

if (broken.length) {
  console.error('发现失效的文档链接：')
  for (const item of broken) console.error(`  - ${item.file} -> ${item.target}`)
  process.exit(1)
}
console.log(`文档链接检查通过（${files.length} 个 Markdown 文件）。`)
