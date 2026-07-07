// Headless E2E v2.2: manual (subscription-chat) workflow — no LLM API calls.
// upload → copy prompt (clipboard) → import SRT cut list → regions → export
import puppeteer from 'puppeteer-core'

const SCRATCH =
  '/private/tmp/claude-501/-Users-jiwon-Desktop-capcup-maker/66375690-bd9c-46f5-8c59-e8065e931764/scratchpad/'

const SRT = `1
00:00:05,500 --> 00:00:10,500
필러와 실패한 테이크
`

const browser = await puppeteer.launch({
  executablePath:
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
})
await browser
  .defaultBrowserContext()
  .overridePermissions('http://localhost:8000', [
    'clipboard-read',
    'clipboard-write',
    'clipboard-sanitized-write',
  ])
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 950 })
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message))

const shadowCount = (sel) => `(() => {
  const host = document.querySelector('.waveform-container > div')
  if (!host || !host.shadowRoot) return 0
  return host.shadowRoot.querySelectorAll('${sel}').length
})()`

await page.goto('http://localhost:8000/', { waitUntil: 'networkidle0' })
const input = await page.waitForSelector('input[type=file]')
await input.uploadFile(SCRATCH + 'stumble_test.mp4')
await page.waitForFunction(`${shadowCount('[part~="region"]')} >= 3`, {
  timeout: 60000,
})
console.log('uploaded, silence regions ready')

// 1. copy prompt (runs/reuses transcription first)
const [copyBtn] = await page.$$('.manual-panel button')
await copyBtn.click()
await page.waitForFunction(
  `document.querySelector('.manual-panel .hint')?.textContent.includes('복사됨') ||
   document.querySelector('.manual-panel .error') !== null`,
  { timeout: 300000, polling: 1000 },
)
const clipboard = await page.evaluate(() => navigator.clipboard.readText())
console.log('prompt copied, length:', clipboard.length)
console.log('  has rules:', clipboard.includes('filler'))
console.log('  has words:', /\[\d+\.\d{2}-\d+\.\d{2}\]/.test(clipboard))
console.log('  has format:', clipboard.includes('"cuts"'))

// 2. import SRT response
const buttons = await page.$$('.manual-panel button')
await buttons[1].click() // "2. 컷 목록 가져오기"
await page.waitForSelector('.manual-import textarea')
await page.type('.manual-import textarea', SRT)
await page.click('.manual-import-actions button.primary')

await page.waitForFunction(
  `document.body.innerText.includes('가져온 컷')`,
  { timeout: 10000 },
)
const regionCount = await page.evaluate(shadowCount('[part~="region"]'))
console.log('regions after import:', regionCount)
const stats = await page.$eval('.export-bar .stats', (el) =>
  el.innerText.replace(/\n/g, ' | '),
)
console.log('stats:', stats)
await page.screenshot({ path: SCRATCH + 'ui_v22.png' })

// 3. export
await page.click('.export-controls button.primary')
await page.waitForSelector('.export-bar.done', { timeout: 30000 })
console.log(
  'export:',
  (await page.$eval('.export-bar.done', (el) => el.innerText)).split('\n')[0],
)
await browser.close()
console.log('E2E v2.2 finished')
