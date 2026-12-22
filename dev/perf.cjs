// node dev/perf.cjs <base url> [qualities] [frames]   e.g. node dev/perf.cjs http://localhost:5180 high,medium 24
// Costs per frame of the real page in demo mode. The GPU here is software: its milliseconds only compare builds on the same machine.
const { chromium } = require("playwright"); const [, , base = "http://localhost:5180", qualities = "high,medium", frames = "24"] = process.argv;
(async () => {
  const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  for (const q of qualities.split(",")) {
    const phone = q === "medium";
    const p = await b.newPage(phone ? { viewport: { width: 393, height: 659 }, deviceScaleFactor: 3 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    p.on("pageerror", (e) => console.log("page error:", String(e)));
    await p.route((u) => u.hostname !== "localhost", (r) => r.abort());
    await p.goto(`${base}/?quality=${q}`);
    await p.waitForFunction("window.squadWorld && document.querySelector('.tag')", null, { timeout: 60000 });
    const out = await p.evaluate(async (n) => {
      const w = window.squadWorld, r = w.renderer, gl = r.getContext(), px = new Uint8Array(4);
      await w.ready; r.setAnimationLoop(null); await new Promise((f) => setTimeout(f, 500));
      let uploads = 0, dom = 0; for (const k of ["texImage2D", "texSubImage2D"]) { const f = gl[k].bind(gl); gl[k] = (...a) => { if (a.at(-1) && typeof a.at(-1) === "object") uploads++; return f(...a); }; }
      new MutationObserver((l) => { dom += l.length; }).observe(document.querySelector(".labels"), { attributes: true, childList: true, subtree: true, characterData: true });
      let t = performance.now(); // Builds before the plaza drew through w.composer and w.labels; later ones draw directly.
      const painter = w.composer ?? r, tags = w.labels ? [w.labels, "render"] : [w, "pin"], real = painter.render, lab = tags[0][tags[1]].bind(tags[0]);
      if (w.scenery.shadows) painter.render = function (...a) { return real.apply(this, a); };
      const step = w.tick.bind(w); w.tick = (x) => { w.lastDrawn = -1e9; w.lastMotion = performance.now(); step(x); }; // never at rest
      for (let i = 0; i < 3; i++) { w.tick((t += 16)); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } // shaders, first uploads
      const med = (a) => +a.sort((x, y) => x - y)[a.length >> 1].toFixed(2), mean = (a) => +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2);
      // 1. scripts only
      painter.render = () => {}; const before = w.scenery.shadows?.before; if (before) w.scenery.shadows.before = () => {}; const js = []; let labMs = 0; tags[0][tags[1]] = (...a) => { const s = performance.now(); lab(...a); labMs += performance.now() - s; };
      for (let k = 0; k < 20; k++) { const s = performance.now(); for (let i = 0; i < 20; i++) w.tick((t += 16)); js.push((performance.now() - s) / 20); }
      labMs /= 400; tags[0][tags[1]] = lab; if (before) w.scenery.shadows.before = before;
      // 2. drawing
      painter.render = real; r.info.autoReset = false; r.info.reset(); const ms = []; uploads = dom = 0;
      for (let i = 0; i < n; i++) { const s = performance.now(); w.tick((t += 16)); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - s); await 0; }
      const i = r.info;
      let meshes = 0; w.scene.traverse((o) => { if (o.isMesh) meshes++; });
      return { buffer: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`, jsMs: med(js), labelsMs: +labMs.toFixed(3), frameMs: { median: med([...ms]), mean: mean(ms), max: Math.max(...ms).toFixed(0) }, callsPerFrame: Math.round(i.render.calls / n), trianglesPerFrame: Math.round(i.render.triangles / n), programs: i.programs.length, shadowEveryMs: w.scenery.shadows?.every, textures: i.memory.textures, geometries: i.memory.geometries, meshes, uploadsPerFrame: +(uploads / n).toFixed(2), labelWritesPerFrame: +(dom / n).toFixed(1) };
    }, Number(frames));
    console.log(q, JSON.stringify(out)); await p.close();
  }
  await b.close();
})();
