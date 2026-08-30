import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import katex from 'katex'

const output = resolve('tests/fixtures/formulas/inclusion-exclusion-2-18.png')
const css = await readFile(resolve('node_modules/katex/dist/katex.min.css'), 'utf8')
const latex = String.raw`\begin{aligned}
P(E_1 + E_2 + \cdots + E_N)
&= \sum_{n=1}^{N} P(E_n)
- \sum_{n=1}^{N-1} \sum_{m=n+1}^{N} P(E_n E_m) \\
&\quad + \cdots + (-1)^{N-1} P(E_1 E_2 \cdots E_N).
\end{aligned}`
const formula = katex.renderToString(latex, { displayMode: true, throwOnError: true, strict: false })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1500, height: 360 }, deviceScaleFactor: 1 })
await page.setContent(`<style>${css}\n*{box-sizing:border-box}html,body{margin:0;width:1500px;height:360px;overflow:hidden;background:#fff}body{position:relative;display:grid;place-items:center;padding:34px}.katex{font-size:1.85rem}.eqno{position:absolute;right:90px;top:50%;font:30px 'Times New Roman',serif}</style>${formula}<span class="eqno">(2.18)</span>`)
await page.screenshot({ path: output })
await browser.close()
console.log(output)
