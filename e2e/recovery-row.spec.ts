import { test, expect, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'

let server: ViteDevServer
test.beforeAll(async () => {
  server = await createServer({
    configFile: false, envFile: false,
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { entries: ['e2e/recovery-row.html'] },
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api/v1') },
  })
  await server.listen()
})
test.afterAll(async () => { await server?.close() })

const file = { attachments: [{ contentType: 'application/pdf' }] }
async function render(page: Page, snapshot: string, raw: object) {
  await page.evaluate(([id, message]) => {
    (window as Window & { renderRow(id: string, message: object): void }).renderRow(id, message)
  }, [snapshot, raw] as const)
}

test('reusing a message row isolates downloads across snapshots and system events', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => {
    if (/order of hooks|more hooks|fewer hooks/i.test(msg.text())) errors.push(msg.text())
  })
  const base = server.resolvedUrls!.local[0]
  const requests: string[] = []
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const match = url.pathname.match(/snapshots\/(.*?)\/items\/same-message\/attachments$/)
    if (!match) return url.origin === new URL(base).origin ? route.continue() : route.abort()
    const id = match[1]
    requests.push(id)
    if (id === 'second') await pending
    await route.fulfill({ json: [{ id, name: id + '.pdf', size: 20, resolved: true }] })
  })
  await page.goto(base + 'e2e/recovery-row.html')
  await render(page, 'first', file)
  await expect(page.getByTitle('Download first.pdf')).toBeVisible()
  await render(page, 'second', file)
  try {
    await expect.poll(() => requests).toContain('second')
    expect(await page.getByTitle('Download first.pdf').count()).toBe(0)
  } finally {
    release()
  }
  await expect(page.getByTitle('Download second.pdf')).toHaveAttribute('href', /snapshots\/second\/items\/second\/content/)
  await render(page, 'system', { ...file, eventDetail: {} })
  await expect(page.locator('.chat-item-system')).toBeVisible()
  await expect(page.locator('.chat-item-attachments')).toHaveCount(0)
  await page.getByRole('checkbox').click()
  await expect(page.locator('body')).not.toHaveAttribute('data-selected')
  await render(page, 'plain', { body: { content: 'hello' } })
  await expect(page.getByText('hello')).toBeVisible()
  await render(page, 'marker', { ...file, body: { content: '<systemEventMessage/>' } })
  await expect(page.locator('.chat-item-system')).toBeVisible()
  await render(page, 'third', file)
  await expect(page.getByTitle('Download third.pdf')).toBeVisible()
  expect(requests).toEqual(['first', 'second', 'third'])
  expect(errors).toEqual([])
})
