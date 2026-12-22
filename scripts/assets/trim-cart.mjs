// The scan includes a power plug lying on the floor beside the cart; leave it out.
import { createRequire } from "node:module";
const need = createRequire(process.cwd() + "/tools/x.js"), { NodeIO } = need("@gltf-transform/core"), { ALL_EXTENSIONS } = need("@gltf-transform/extensions");
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read("raw/CoffeeCart_01/CoffeeCart_01.gltf");
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
  const pos = p.getAttribute("POSITION"), ix = p.getIndices(), a = ix.getArray(), v = [], keep = [];
  for (let i = 0; i < a.length; i += 3) if (![0, 1, 2].some((k) => pos.getElement(a[i + k], v)[0] < -0.69)) keep.push(a[i], a[i + 1], a[i + 2]);
  ix.setArray(new a.constructor(keep));
}
await io.write("raw/cart.glb", doc);
