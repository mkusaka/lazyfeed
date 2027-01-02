import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { unstable_dev } from 'wrangler'
import type { Unstable_DevWorker } from 'wrangler'

describe('LazyFeed Worker Integration', () => {
  let worker: Unstable_DevWorker
  // Local upstream feed so tests don't depend on external sites
  const feedServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/rss+xml' })
    res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>${req.url}</title></channel></rss>`)
  })
  const feedUrl = (path: string) =>
    `http://127.0.0.1:${(feedServer.address() as AddressInfo).port}${path}`

  beforeAll(async () => {
    await new Promise<void>((resolve) => feedServer.listen(0, '127.0.0.1', resolve))
    worker = await unstable_dev('./src/index.ts', {
      experimental: { disableExperimentalWarning: true },
      config: './wrangler.test.jsonc',
    })
  })

  afterAll(async () => {
    await worker.stop()
    feedServer.close()
  })

  it('should return 400 for missing parameters', async () => {
    const res = await worker.fetch('/lazyfeed')
    expect(res.status).toBe(400)
    expect(await res.text()).toBe('url and cron are required')
  })

  it('should return 400 for invalid cron', async () => {
    const res = await worker.fetch('/lazyfeed?url=https://example.com/feed.xml&cron=invalid')
    expect(res.status).toBe(400)
    expect(await res.text()).toBe('invalid cron expression')
  })

  it('should successfully fetch and cache an RSS feed', async () => {
    const url = encodeURIComponent(feedUrl('/news'))
    const cron = encodeURIComponent('0 * * * *') // Every hour
    
    const res = await worker.fetch(`/lazyfeed?url=${url}&cron=${cron}`)
    
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/xml')
    
    const content = await res.text()
    expect(content).toContain('<?xml')
    expect(content).toContain('<rss')
    expect(content).toContain('/news')
  })

  it('should return cached content on second request', async () => {
    const url = encodeURIComponent(feedUrl('/news'))
    const cron = encodeURIComponent('0 * * * *') // Every hour
    
    // First request
    const res1 = await worker.fetch(`/lazyfeed?url=${url}&cron=${cron}`)
    expect(res1.status).toBe(200)
    const content1 = await res1.text()
    
    // Second request (should return cached content)
    const res2 = await worker.fetch(`/lazyfeed?url=${url}&cron=${cron}`)
    expect(res2.status).toBe(200)
    const content2 = await res2.text()
    
    // Content should be identical since it's cached
    expect(content2).toBe(content1)
  })

  it('should handle different RSS feeds with various cron patterns', async () => {
    // Test with another feed
    const imageUrl = encodeURIComponent(feedUrl('/image'))
    const dailyCron = encodeURIComponent('0 0 * * *') // Daily at midnight
    
    const res = await worker.fetch(`/lazyfeed?url=${imageUrl}&cron=${dailyCron}`)
    
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/xml')
    
    const content = await res.text()
    expect(content).toContain('<?xml')
    expect(content).toContain('<rss')
    
    // Test with different cron pattern - every 6 hours
    const techUrl = encodeURIComponent(feedUrl('/tech'))
    const sixHourCron = encodeURIComponent('0 */6 * * *')
    
    const res2 = await worker.fetch(`/lazyfeed?url=${techUrl}&cron=${sixHourCron}`)
    expect(res2.status).toBe(200)
  })
})