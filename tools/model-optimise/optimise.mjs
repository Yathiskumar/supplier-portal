// Shrinks one glTF model for the portal's 3D viewer and prints the before and
// after numbers.
//
//   node optimise.mjs <input.glb> <output.glb> [--keep 0.5] [--texture 1024]
//
//   --keep     share of the triangles to keep (default 0.5)
//   --texture  longest side of a texture in pixels (default 1024)
import { statSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const [input, output, ...rest] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: node optimise.mjs <input.glb> <output.glb> [--keep 0.5] [--texture 1024]");
  process.exit(1);
}
const option = (name, fallback) => {
  const at = rest.indexOf(`--${name}`);
  return at === -1 ? fallback : Number(rest[at + 1]);
};
const keep = option("keep", 0.5);
const textureSize = option("texture", 1024);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

// What is counted before and after.
function measure(document, file) {
  let triangles = 0;
  let vertices = 0;
  const root = document.getRoot();
  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      const positions = primitive.getAttribute("POSITION");
      triangles += (indices ? indices.getCount() : positions.getCount()) / 3;
      vertices += positions.getCount();
    }
  }
  const textureBytes = root.listTextures().reduce((sum, t) => sum + (t.getImage()?.byteLength ?? 0), 0);
  return {
    "File size (MB)": (statSync(file).size / 1e6).toFixed(2),
    Triangles: Math.round(triangles).toLocaleString("en"),
    Vertices: vertices.toLocaleString("en"),
    Meshes: root.listMeshes().length,
    Textures: root.listTextures().length,
    "Texture data (MB)": (textureBytes / 1e6).toFixed(2),
  };
}

const document = await io.read(input);
const before = measure(document, input);

await document.transform(
  // 1. Remove exact duplicates and anything nothing points to.
  dedup(),
  prune(),
  // 2. Merge vertices that sit at the same place, so the next step can work.
  weld(),
  // 3. Remove triangles where the shape changes least. `error` is the largest
  //    allowed move of the surface, as a share of the model's size.
  simplify({ simplifier: MeshoptSimplifier, ratio: keep, error: 0.001 }),
  // 4. Scale textures down and store them as WebP.
  textureCompress({ encoder: sharp, targetFormat: "webp", resize: [textureSize, textureSize] }),
  // 5. Store positions and the like as small whole numbers, then pack the
  //    result with Meshopt. The viewer unpacks it with a small decoder.
  meshopt({ encoder: MeshoptEncoder, level: "medium" }),
);

await io.write(output, document);
const after = measure(await io.read(output), output);

console.table(Object.fromEntries(Object.keys(before).map((k) => [k, { Before: before[k], After: after[k] }])));
