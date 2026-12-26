import { Box3, Mesh, Vector3, type Object3D } from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ApiError, readSession } from "../api/client";

// A part's model, ready to draw, with the numbers the README reports.
export interface LoadedModel {
  scene: Object3D;
  // The separate pieces of the model, each with the place it started at.
  parts: { mesh: Mesh; home: Vector3 }[];
  // The box around the whole model in its normal (not exploded) state.
  box: Box3;
  triangles: number;
  bytes: number;
  loadMs: number;
}

// Downloads and parses a model once per part. A second viewer for the same
// part (or the same page opened again) reuses the finished result.
const cache = new Map<string, Promise<LoadedModel>>();

// "original" is the file from before optimisation, for parts that keep one.
export type ModelFile = "current" | "original";

export function loadModel(
  partId: string,
  file: ModelFile,
  onProgress: (fraction: number) => void,
): Promise<LoadedModel> {
  const key = `${partId}/${file}`;
  let model = cache.get(key);
  if (!model) {
    model = download(partId, file, onProgress);
    cache.set(key, model);
    // A failed download is not kept, so the next try starts again.
    model.catch(() => cache.delete(key));
  }
  return model;
}

async function download(
  partId: string,
  file: ModelFile,
  onProgress: (fraction: number) => void,
): Promise<LoadedModel> {
  const started = performance.now();
  const token = readSession<{ token: string }>()?.token;
  // The model comes through the API, not from a public folder, so the same
  // access rules apply to it as to everything else.
  const res = await fetch(`/api/parts/${partId}/model${file === "original" ? "?file=original" : ""}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok || !res.body) throw new ApiError(res.status, "MODEL_FAILED", "The 3D model could not be loaded.");

  // Read the file piece by piece, so a slow connection shows real progress.
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) onProgress(Math.min(received / total, 1));
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  // An optimised model is packed with Meshopt (tools/model-optimise). The
  // decoder is part of three.js, so nothing is fetched from the internet.
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer, "");
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);

  const parts: LoadedModel["parts"] = [];
  let triangles = 0;
  const names = new Set<string>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    // A comment pin finds its mesh by name, so every mesh needs a name of its own.
    if (!object.name || names.has(object.name)) object.name = `${object.name || "mesh"}#${parts.length}`;
    names.add(object.name);
    parts.push({ mesh: object, home: object.position.clone() });
    const geometry = object.geometry;
    triangles += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
  });

  return {
    scene,
    parts,
    box: new Box3().setFromObject(scene),
    triangles: Math.round(triangles),
    bytes: received,
    loadMs: Math.round(performance.now() - started),
  };
}
