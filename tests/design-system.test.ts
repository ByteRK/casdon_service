import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function walk(dir: string, filter: (path: string) => boolean, output: string[] = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, filter, output)
    else if (filter(full)) output.push(full)
  }
  return output
}

const vueFiles = walk('web', (path) => path.endsWith('.vue'))
const viewFiles = walk('web/views', (path) => path.endsWith('.vue'))

describe('design system constraints', () => {
  it('uses only locally bundled FontAwesome icons and registers every glyph', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const deps = { ...packageJson.dependencies, ...packageJson.devDependencies }
    for (const forbidden of ['lucide-vue-next', '@element-plus/icons-vue', '@fortawesome/fontawesome-free', 'heroicons', 'iconify']) {
      expect(deps[forbidden]).toBeUndefined()
    }
    const iconSource = readFileSync('web/components/icons.ts', 'utf8')
    const classes = [...new Set([...iconSource.matchAll(/fa-solid fa-([a-z0-9-]+)/g)].map((match) => match[1]))]
    const subset = readFileSync('web/styles/fontawesome.css', 'utf8')
    expect(classes.length).toBeGreaterThan(60)
    for (const name of classes) {
      expect(new RegExp(`\\.fa-${name}(?=[,{])`).test(subset), `FontAwesome subset misses ${name}`).toBe(true)
    }
    for (const file of vueFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} imports lucide`).not.toMatch(/lucide/i)
      expect(source, `${file} imports another icon package`).not.toMatch(/@element-plus\/icons-vue|heroicons|iconify|font-awesome-vue/i)
    }
  })

  it('keeps styles centralized in tokens and shared style sheets', () => {
    for (const file of vueFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} should not define <style>`).not.toMatch(/<style[\s>]/i)
      expect(source, `${file} should not use inline visual style`).not.toMatch(
        /\sstyle="[^"]*(?:color|background|font-size|padding|margin|border-radius)\s*:/i,
      )
    }
    const tokens = readFileSync('web/styles/tokens.css', 'utf8')
    expect(tokens).toContain('--canvas:')
    expect(tokens).toContain('--accent:')
    expect(tokens).toContain('--home-line-sage:')
    expect(tokens).toContain('prefers-color-scheme: dark')
    expect(tokens).toContain('prefers-reduced-motion: reduce')
    const sheets = [
      'tokens.css',
      'base.css',
      'components.css',
      'element.css',
      'fontawesome.css',
      'pages-common.css',
      'pages-login.css',
      'pages-profiles.css',
      'pages-auth-data.css',
      'pages-device-remarks.css',
      'pages-home.css',
    ]
    for (const sheet of sheets) {
      expect(statSync(join('web/styles', sheet)).size, `${sheet} should exist and not be empty`).toBeGreaterThan(40)
    }
    const indexCss = readFileSync('web/styles/index.css', 'utf8')
    for (const sheet of sheets) expect(indexCss).toContain(sheet)
    const profilesCss = readFileSync('web/styles/pages-profiles.css', 'utf8')
    expect(profilesCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    const homeCss = readFileSync('web/styles/pages-home.css', 'utf8')
    expect(homeCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    const homeStageRule = /\.home-stage\s*\{([\s\S]*?)\}/.exec(homeCss)?.[1] ?? ''
    expect(homeStageRule).toMatch(/position:\s*fixed/)
    expect(homeStageRule).toMatch(/inset:\s*0/)
    expect(homeStageRule).not.toMatch(/border-radius/)
    const homeView = readFileSync('web/views/HomeView.vue', 'utf8')
    expect(homeView).toContain('class="home-stage"')
    expect(homeView).toContain('<canvas')
    expect(homeView).not.toMatch(/<(?:input|button|select|textarea)\b/)
    const homeScene = readFileSync('web/composables/useHomeScene.ts', 'utf8')
    expect(homeScene).toContain('requestAnimationFrame')
    expect(homeScene).toContain('prefers-reduced-motion: reduce')
    expect(homeScene).not.toMatch(/#[0-9a-fA-F]{6}\b/)
  })

  it('isolates views from raw transport URLs and toast implementations', () => {
    for (const file of viewFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} should call API adapters`).not.toMatch(/['"`]\/api\//)
      expect(source, `${file} still uses ElMessage`).not.toMatch(/ElMessage(Box)?\b/)
      expect(source, `${file} still uses fetch directly`).not.toMatch(/\bfetch\s*\(/)
      expect(source, `${file} should not use native confirm`).not.toMatch(/\b(?:window\.)?confirm\s*\(/)
    }
    for (const file of ['client.ts', 'authApi.ts', 'profilesApi.ts', 'index.ts', 'types.ts']) {
      expect(statSync(join('web/api', file)).size, `${file} should exist`).toBeGreaterThan(50)
    }
  })

  it('keeps the shell accessible and form fields top-aligned', () => {
    const layout = readFileSync('web/layouts/AppLayout.vue', 'utf8')
    expect(layout).toContain('class="skip-link"')
    expect(layout).toContain('aria-current')
    expect(layout).toContain(':inert="sidebarInert"')
    const profilesView = readFileSync('web/views/casdon_link/ProfilesView.vue', 'utf8')
    expect(profilesView).toContain('新增机型')
    expect(profilesView).toContain('role="alert"')
    expect(profilesView).toContain('for="profile-delete-password"')
    const editor = readFileSync('web/components/ProfileEditorDialog.vue', 'utf8')
    expect(editor).toContain('for="profile-editor-id"')
    expect(editor).toContain('保存并生效')
    expect(editor).toContain('aria-label="识别路径"')
    expect(editor).toContain('for="profile-editor-operation-password"')
    expect(editor).toContain('aria-expanded')
    expect(editor).toContain('上移动作')
    expect(editor).toContain('下移动作')
    expect(editor).toContain('上移分组')
    expect(editor).toContain('下移分组')

    const components = readFileSync('web/styles/components.css', 'utf8')
    const fieldStack = /\.field-stack\s*\{([\s\S]*?)\}/.exec(components)?.[1] ?? ''
    expect(fieldStack).toMatch(/display:\s*flex/)
    expect(fieldStack).toMatch(/flex-direction:\s*column/)
    expect(fieldStack).toMatch(/justify-content:\s*flex-start/)
    expect(fieldStack).not.toMatch(/display:\s*grid/)
    const profilesCss = readFileSync('web/styles/pages-profiles.css', 'utf8')
    expect(profilesCss).toMatch(/\.profiles-table\s*\{/)
    expect(profilesCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('keeps page copy minimal: labels, placeholders, states and short hints only', () => {
    const files = [...viewFiles, 'web/components/ProfileEditorDialog.vue']
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      const tags = source.match(/<(?:PageHeader|ContentCard|AppDialog|ConfirmDialog)\b[\s\S]*?>/g) ?? []
      for (const tag of tags) {
        expect(tag, `${file} should not stack title/description blocks`).not.toMatch(/\s(?::)?description=/)
      }
    }
    const profilesView = readFileSync('web/views/casdon_link/ProfilesView.vue', 'utf8')
    expect(profilesView).not.toContain('profile-stat__hint')
    expect(profilesView).not.toContain('保存即生效')
    const loginView = readFileSync('web/views/LoginView.vue', 'utf8')
    expect(loginView).not.toContain('login-brand__tagline')
    expect(loginView).not.toContain('内部服务管理')
    const profilesCss = readFileSync('web/styles/pages-profiles.css', 'utf8')
    expect(profilesCss).not.toContain('.profiles-note')
    expect(profilesCss).not.toContain('.profile-stat__hint')
  })
})
