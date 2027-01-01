// Tiny headless-Chrome driver (no dependencies) used to look at and play-test builds.
//   import { launch } from './cdp.mjs'
//   const page = await launch({ width: 1280, height: 720 });
//   await page.goto('file:///F:/clutch/Clutch.html'); await page.wait('window.__ready === true');
//   await page.shot('out.png'); console.log(page.logs); await page.close(); process.exit(0);   // exit() is required: the socket keeps node alive
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch({ width = 1280, height = 720, args = [], headless = true } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clutch-chrome-'));
  const child = spawn(CHROME, [
    ...(headless ? ['--headless=new'] : []), '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    `--window-size=${width},${height}`, `--user-data-dir=${profile}`, '--remote-debugging-port=0', ...args, 'about:blank'
  ], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch { /* starting */ }
    if (!target) await sleep(100);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map(), logs = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push(`[${m.params.type}] ` + m.params.args.map(a => a.value ?? a.description ?? a.type).join(' ').slice(0, 900));
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      logs.push('[EXCEPTION] ' + (d.exception?.description || d.text).slice(0, 1200));
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('[log-error] ' + m.params.entry.text.slice(0, 400));
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  for (const d of ['Page', 'Runtime', 'Log']) await send(d + '.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const page = {
    logs, send,
    async goto(url) { await send('Page.navigate', { url }); await sleep(150); },
    // Evaluates an expression (promises are awaited) and returns its JSON value.
    async eval(expression, timeout = 120000) {
      const r = await Promise.race([
        send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
        sleep(timeout).then(() => { throw new Error('eval timeout: ' + expression.slice(0, 120)); })
      ]);
      if (r.error) throw new Error(JSON.stringify(r.error));
      if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result.result.value;
    },
    async wait(expression, timeout = 30000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        try { if (await page.eval(`!!(${expression})`)) return true; } catch { /* navigating */ }
        await sleep(60);
      }
      throw new Error(`timeout waiting for ${expression}\nlogs:\n${logs.slice(-12).join('\n')}`);
    },
    async shot(file, { jpeg = /\.jpe?g$/i.test(file), quality = 88, clip } = {}) {
      const r = await send('Page.captureScreenshot', { format: jpeg ? 'jpeg' : 'png', ...(jpeg ? { quality } : {}), ...(clip ? { clip: { scale: 1, ...clip } } : {}) });
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
      return file;
    },
    // code is a KeyboardEvent.code such as 'KeyW', 'Space', 'ControlLeft'
    async key(code, down = true) {
      const key = /^Key/.test(code) ? code.slice(3).toLowerCase() : /^Digit/.test(code) ? code.slice(5) : code === 'Space' ? ' ' : code.replace(/Left|Right$/, '');
      const vk = /^(Key|Digit)/.test(code) ? key.toUpperCase().charCodeAt(0) : { Space: 32, Escape: 27, Tab: 9, Enter: 13, ShiftLeft: 16, ControlLeft: 17 }[code] || 0;
      await send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key, windowsVirtualKeyCode: vk });
    },
    async tap(code, ms = 60) { await page.key(code, true); await sleep(ms); await page.key(code, false); },
    async mouse(type, x, y, button = 'left', extra = {}) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : button, buttons: type === 'mouseReleased' ? 0 : button === 'left' ? 1 : 2, clickCount: 1, ...extra });
    },
    async click(x, y, button = 'left') { await page.mouse('mouseMoved', x, y); await page.mouse('mousePressed', x, y, button); await page.mouse('mouseReleased', x, y, button); },
    async close() {
      try { await Promise.race([send('Browser.close'), sleep(1500)]); } catch { /* closing */ }
      try { ws.close(); child.kill(); } catch { /* gone */ }
      for (let i = 0; i < 10; i++) { await sleep(200); try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { /* locked */ } }
    }
  };
  return page;
}
