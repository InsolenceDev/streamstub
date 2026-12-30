import { chromium } from 'playwright-core'
import { AxeBuilder } from '@axe-core/playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { serve } from './serve.js'

export async function run(check) {
  const server = process.env.BASE_URL ? null : await serve()
  const url = process.env.BASE_URL || 'http://127.0.0.1:' + server.address().port + '/'
  let browser
  try {
    browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    })
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1360, height: 920 },
    })
    const page = await context.newPage()
    const errors = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(url).origin)
        errors.push(r.url())
    })
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 })
    await page.evaluate(() => document.fonts.ready)
    const get = (id) => page.locator('#' + id)
    const click = (id) => get(id).click()
    async function fit(width) {
      await page.setViewportSize({ width, height: 920 })
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      )
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Page overflow at ' + width,
      )
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll('.toolbar, .bar, .sectiontitle, .box-actions, button')]
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.id || node.className),
      )
      assert.deepEqual(clipped, [], 'Clipped controls at ' + width + 'px: ' + clipped.join(', '))
    }
    async function scan() {
      const { violations } = await new AxeBuilder({ page }).analyze()
      assert.deepEqual(
        violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary])]),
        [],
      )
    }
    async function download(id) {
      const promise = page.waitForEvent('download', { timeout: 30000 })
      await click(id)
      const f = await promise
      return { name: f.suggestedFilename(), bytes: await readFile(await f.path()) }
    }
    for (const width of [320, 361, 375, 390, 551, 640, 768, 801, 901, 961, 1024, 1360]) {
      await fit(width)
      if (process.argv.includes('--preview') && [390, 1360].includes(width))
        await page.screenshot({ path: 'docs/' + (width === 390 ? 'mobile' : 'preview') + '.png' })
    }
    await scan()
    await check({ page, context, get, click, download, fit, scan })
    assert.deepEqual(errors, [])
    console.log('Browser checks passed at ' + url)
  } finally {
    await browser?.close()
    server?.close()
  }
}
