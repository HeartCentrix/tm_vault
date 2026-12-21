import { test, expect, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'

declare global {
  interface Window {
    renderRow(id: string, message: object, email: boolean): void
    renderThread(count: number): void
    renderModes(mode: string): void
    renderSummary(resourceId: string): void
  }
}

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
async function render(page: Page, snapshot: string, raw: object, email = false) {
  await page.evaluate(([id, message, isEmail]) => {
    window.renderRow(id, message, isEmail)
  }, [snapshot, raw, email] as const)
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

for (const kind of ['email', 'chat']) {
  test(kind + ' distinguishes failed, retried and empty attachment lists', async ({ page }) => {
    const base = server.resolvedUrls!.local[0]
    let attempts = 0
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (!url.pathname.endsWith('/attachments')) {
        return url.origin === new URL(base).origin ? route.continue() : route.abort()
      }
      attempts++
      if (attempts === 1) return route.fulfill({ status: 503 })
      return route.fulfill({ json: attempts === 2 ? [{ id: 'a', name: 'found.pdf', resolved: true }] : [] })
    })
    await page.goto(base + 'e2e/recovery-row.html')
    const raw = { ...file, hasAttachments: true, body: { content: 'readable' } }
    await render(page, 'first', raw, kind === 'email')
    await expect(page.getByRole('alert')).toContainText('Could not load attachments')
    await expect(page.getByText('readable')).toBeVisible()
    await page.getByRole('button', { name: 'Retry attachments' }).click()
    await expect(page.getByTitle('Download found.pdf')).toBeVisible()
    await expect(page.locator('body')).not.toHaveAttribute('data-selected')
    await render(page, 'second', raw, kind === 'email')
    await expect(page.getByText('No attachments available in this snapshot.')).toBeVisible()
    await expect(page.getByTitle('Download found.pdf')).toHaveCount(0)
    expect(attempts).toBe(3)
  })
}

test('inline image failure retries the content without refetching the list', async ({ page }) => {
  const base = server.resolvedUrls!.local[0]
  let lists = 0
  let images = 0
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/attachments')) {
      lists++
      return route.fulfill({ json: [{ id: 'logo', name: 'logo.svg', contentId: 'logo', resolved: true }] })
    }
    if (url.pathname.endsWith('/logo/content')) {
      images++
      if (images === 1) return route.fulfill({ status: 503 })
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' })
    }
    return url.origin === new URL(base).origin ? route.continue() : route.abort()
  })
  await page.goto(base + 'e2e/recovery-row.html')
  await render(page, 'first', { body: { contentType: 'html', content: '<img src="cid:logo">' } }, true)
  await page.getByRole('button', { name: 'Retry inline images' }).click({ timeout: 5000 })
  await expect(page.frameLocator('iframe').locator('img')).toHaveAttribute('src', /^blob:/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect([lists, images]).toEqual([1, 2])
})

test('a long thread only requests attachments for opened messages', async ({ page }) => {
  const base = server.resolvedUrls!.local[0]
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window)
    window.fetch = (url, options) => {
      if (String(url).endsWith('/attachments')) {
        const id = String(url).split('/').at(-2)
        document.body.dataset.requests = (document.body.dataset.requests || '') + id + ','
        if (id === 'msg-1' && !document.body.dataset.aborted) {
          return new Promise<Response>((_, reject) => {
            options?.signal?.addEventListener('abort', () => {
              document.body.dataset.aborted = 'yes'
              reject(new DOMException('Cancelled', 'AbortError'))
            })
          })
        }
        return Promise.resolve(Response.json([{ id, name: id + '.pdf', resolved: true }]))
      }
      return fetch(url, options)
    }
  })
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin
    ? route.continue() : route.abort())
  await page.goto(base + 'e2e/recovery-row.html')
  const show = (count: number) => page.evaluate(n => {
    window.renderThread(n)
  }, count)
  const rows = page.locator('.chat-item-row')
  const requests = async () => (await page.locator('body').getAttribute('data-requests') || '').split(',').filter(Boolean)
  await show(100)
  await expect(rows).toHaveCount(100)
  await rows.last().getByRole('checkbox').click()
  expect(await requests()).toHaveLength(0)
  await rows.last().getByRole('button', { name: /msg-99.pdf/ }).click({ timeout: 3000 })
  await expect(page.getByTitle('Download msg-99.pdf')).toBeVisible()
  await show(250)
  await expect(rows).toHaveCount(250)
  await rows.first().locator('.chat-item-sender').click()
  await expect(page.getByTitle('Download msg-0.pdf')).toBeVisible()
  await rows.nth(99).locator('.chat-item-sender').click()
  await expect(rows.nth(99)).toHaveClass(/selected/)
  await expect(page.getByTitle('Download msg-99.pdf')).toBeVisible()
  expect(await requests()).toEqual(['msg-99', 'msg-0'])

  // Moving away cancels a pending lookup. Returning can still load the link.
  await rows.nth(1).locator('.chat-item-sender').click()
  await expect(rows.nth(1).getByRole('status')).toContainText('Loading attachments')
  await rows.first().locator('.chat-item-sender').click()
  await expect(page.locator('body')).toHaveAttribute('data-aborted', 'yes')
  await rows.nth(1).locator('.chat-item-sender').click()
  await expect(page.getByTitle('Download msg-1.pdf')).toBeVisible()
  expect(await requests()).toEqual(['msg-99', 'msg-0', 'msg-1', 'msg-1'])
})

test('hook order survives closed, open and unsupported recovery branches in StrictMode', async ({ page }) => {
  const errors: string[] = []
  const calls: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (/order of hooks|more hooks|fewer hooks|invalid hook call/i.test(message.text())) errors.push(message.text())
  })
  await page.route('**/api/**', route => {
    calls.push(route.request().method())
    return route.abort()
  })
  await page.goto(server.resolvedUrls!.local[0] + 'e2e/recovery-row.html')
  for (const mode of ['closed', 'download-file', 'download-mail', 'closed', 'restore-mail',
    'restore-chat', 'restore-mail', 'closed', 'download-file', 'closed']) {
    await page.evaluate(value => {
      window.renderModes(value)
    }, mode)
    await expect(page.locator('[data-mode]')).toHaveAttribute('data-mode', mode)
    await expect(page.locator('.bss-value')).toHaveText(mode === 'closed' ? '…' : '2 KB')
    await expect(page.locator('.modal-content')).toHaveCount(mode === 'closed' ? 0 : 1)
    if (mode === 'restore-chat') await expect(page.locator('.modal-title')).toContainText('not supported')
    if (mode === 'restore-mail') await expect(page.locator('.btn-recover')).toBeVisible()
    if (mode.startsWith('download')) await expect(page.locator('.btn-download')).toBeVisible()
    expect(errors).toEqual([])
  }
  expect(calls).toEqual([])
})

test('resource changes hide stale backup totals and ignore out-of-order results', async ({ page }) => {
  const base = server.resolvedUrls!.local[0]
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/storage-summary', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)
    if (id === 'slow') await held
    if (id === 'failed') return route.fulfill({ status: 503, json: {} })
    return route.fulfill({ json: { totalBytes: id === 'first' ? 1024 : id === 'slow' ? 2048 : 4096,
      dailySeries: [], deltas: { week: 0, month: 0, year: 0 } } })
  })
  await page.goto(base + 'e2e/recovery-row.html')
  const show = (id: string) => page.evaluate(resource => window.renderSummary(resource), id)
  const total = page.locator('.bss-value')
  await show('first')
  await expect(total).toHaveText('1 KB')
  const slow = page.waitForRequest('**/slow/storage-summary')
  try {
    await show('slow')
    await slow
    await expect(total).toHaveText('…')
    await show('current')
    await expect(total).toHaveText('4 KB')
  } finally {
    release()
  }
  await page.waitForLoadState('networkidle')
  await expect(total).toHaveText('4 KB')
  await show('failed')
  await expect(total).toHaveText('—')
})
