// node dev/shot.cjs <out.png> "<query for /dev/preview.html>" [port]; prints draw calls and triangles (shadow pass included)
const { chromium } = require("playwright"); const [, , out, query, port = 5180] = process.argv;
(async () => { const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const p = await b.newPage({ viewport: { width: 1200, height: 750 } }); p.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log(m.text().slice(0, 600))); p.on("pageerror", (e) => console.log(String(e)));
  await p.goto(`http://localhost:${port}/dev/preview.html?${query}`); await p.waitForFunction("window.ready", null, { timeout: 60000 }); console.log(await p.evaluate("window.info")); await p.screenshot({ path: out }); await b.close(); })();
