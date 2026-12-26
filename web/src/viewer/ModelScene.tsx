import { Bvh, OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { DoubleSide, FrontSide, type Material, Mesh, PMREMGenerator, Plane, Sphere, Vector3 } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { Anchor } from "../api/types";
import type { LoadedModel } from "./loadModel";
import { meshFor, pinInWorld, Pins, type PinView } from "./Pins";

export type Axis = "x" | "y" | "z";
const AXIS_NORMAL: Record<Axis, Vector3> = {
  x: new Vector3(-1, 0, 0),
  y: new Vector3(0, -1, 0),
  z: new Vector3(0, 0, -1),
};

export interface ViewSettings {
  // 0 = whole model, 1 = cut away completely, along `sectionAxis`.
  section: number;
  sectionAxis: Axis;
  // 0 = assembled, 1 = parts fully apart.
  explode: number;
}

// Everything inside the canvas. The canvas only draws a frame when something
// changed (`frameloop="demand"`), so each effect below ends with invalidate().
export function ModelScene(props: {
  model: LoadedModel;
  settings: ViewSettings;
  // Changes each time the user asks for "Fit to view".
  fitRequest: number;
  // Set while the frame rate is being measured.
  measuring: boolean;
  onMeasured: (result: { fps: number; screenFps: number; frameMs: number; drawCalls: number }) => void;
  // The comment pins to draw, and what to do when one is clicked.
  pins: PinView[];
  onSelectPin: (id: string) => void;
  // While true, a click on the model's surface reports that spot.
  placing: boolean;
  onPlace: (anchor: Anchor) => void;
  // Move the camera to this pin. `tick` changes on every request, so asking
  // for the same pin twice works.
  focus: { anchor: Anchor; tick: number } | null;
}) {
  const { model, settings, fitRequest, measuring, onMeasured, pins, onSelectPin, placing, onPlace, focus } = props;
  const { gl, scene, camera, invalidate } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);

  const sphere = useMemo(() => model.box.getBoundingSphere(new Sphere()), [model]);

  // Lighting: a small built-in room that reflects in the materials. It is
  // generated in the browser, so nothing is fetched from another server.
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = environment;
    gl.localClippingEnabled = true;
    invalidate();
    return () => {
      scene.environment = null;
      environment.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, invalidate]);

  // Fit to view: put the camera far enough back that the whole model is
  // inside the picture, looking at its centre.
  useEffect(() => {
    const fov = "fov" in camera ? (camera.fov * Math.PI) / 180 : 0.7;
    const distance = (sphere.radius / Math.sin(fov / 2)) * 0.9;
    camera.position.copy(sphere.center).add(new Vector3(1, 0.55, 1).normalize().multiplyScalar(distance));
    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();
    if (controls.current) {
      controls.current.target.copy(sphere.center);
      controls.current.minDistance = sphere.radius * 0.2;
      controls.current.maxDistance = sphere.radius * 12;
      controls.current.update();
    }
    invalidate();
  }, [fitRequest, sphere, camera, invalidate]);

  // Exploded view: each part moves away from the model's centre, in
  // proportion to how far from the centre it already is.
  const explodeDirections = useMemo(() => {
    const centre = model.box.getCenter(new Vector3());
    const raw = model.parts.map(({ mesh, home }) => {
      // Measured once, with every part at its home position.
      mesh.position.copy(home);
      mesh.updateMatrixWorld(true);
      mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(mesh.matrixWorld).sub(centre);
    });
    // Scaled so the part that is furthest out travels half a model radius.
    const longest = Math.max(...raw.map((v) => v.length()), 1e-9);
    return raw.map((v) => v.multiplyScalar((sphere.radius * 0.5) / longest));
  }, [model, sphere]);

  useEffect(() => {
    model.parts.forEach(({ mesh, home }, i) => {
      const parent = mesh.parent!;
      const target = parent.localToWorld(home.clone()).addScaledVector(explodeDirections[i], settings.explode);
      mesh.position.copy(parent.worldToLocal(target));
    });
    invalidate();
  }, [model, explodeDirections, settings.explode, invalidate]);

  // Section view: one cutting plane that every material obeys. Past the
  // plane nothing is drawn, so the inside of the part becomes visible.
  const plane = useMemo(() => new Plane(), []);
  const cutActive = settings.section > 0;
  useEffect(() => {
    const axis = settings.sectionAxis;
    const min = model.box.min[axis];
    const max = model.box.max[axis];
    // The plane travels from one side of the model's box to the other.
    plane.normal.copy(AXIS_NORMAL[axis]);
    plane.constant = max - settings.section * (max - min);
    const cutting = settings.section > 0;
    for (const { mesh } of model.parts) {
      const materials: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        material.userData.side ??= material.side;
        material.clippingPlanes = cutting ? [plane] : null;
        // Both faces while cutting, so the far inside wall is drawn too.
        material.side = cutting ? DoubleSide : (material.userData.side ?? FrontSide);
        material.needsUpdate = true;
      }
    }
    invalidate();
  }, [model, plane, settings.section, settings.sectionAxis, invalidate]);

  // Frame rate: orbit the camera for three seconds, drawing every frame, and
  // count the frames. The camera ends where it started.
  const meter = useRef({ frames: 0, ticks: 0, started: 0, angle: 0 });
  useEffect(() => {
    if (!measuring || !controls.current) return;
    meter.current = { frames: 0, ticks: 0, started: performance.now(), angle: controls.current.getAzimuthalAngle() };
    invalidate();
    // Counted next to the drawn frames: how often the browser offers a frame
    // at all. A browser in a power-saving mode offers only 30 a second, and
    // no model can be drawn faster than that.
    let id = requestAnimationFrame(function tick() {
      meter.current.ticks += 1;
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [measuring, invalidate]);
  useFrame(() => {
    if (!measuring || !controls.current) return;
    const state = meter.current;
    const elapsed = performance.now() - state.started;
    if (elapsed >= 3000) {
      controls.current.setAzimuthalAngle(state.angle);
      controls.current.update();
      // Frames per second cannot go above the screen's refresh rate, so the
      // time one frame really takes is measured too: draw 30 frames in a row
      // and wait for the graphics card to finish (reading a pixel forces that).
      const started = performance.now();
      for (let i = 0; i < 30; i += 1) gl.render(scene, camera);
      const context = gl.getContext();
      context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, new Uint8Array(4));
      onMeasured({
        fps: state.frames / (elapsed / 1000),
        screenFps: state.ticks / (elapsed / 1000),
        frameMs: (performance.now() - started) / 30,
        drawCalls: gl.info.render.calls,
      });
      return;
    }
    state.frames += 1;
    controls.current.setAzimuthalAngle(state.angle + (elapsed / 3000) * Math.PI * 2);
    controls.current.update();
    invalidate();
  });

  // A click on the surface while placing a comment. The hit point is turned
  // into the mesh's own coordinates before it is saved.
  function place(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    if (event.delta > 4) return; // the pointer moved: that was a drag to rotate, not a click
    const cutting = settings.section > 0;
    // The first surface under the pointer that is actually drawn (not cut away).
    const hit = event.intersections.find(
      (i) => i.object instanceof Mesh && i.face && !(cutting && plane.distanceToPoint(i.point) < 0),
    );
    if (!hit || !hit.face) return;
    const mesh = hit.object as Mesh;
    onPlace({
      meshName: mesh.name,
      point: mesh.worldToLocal(hit.point.clone()).toArray(),
      normal: hit.face.normal.toArray(),
    });
  }

  // Focus on a pin: glide the camera so it looks straight at the pin's surface.
  const glide = useRef<{ started: number; fromPos: Vector3; toPos: Vector3; fromTarget: Vector3; toTarget: Vector3 } | null>(null);
  useEffect(() => {
    if (!focus || !controls.current) return;
    const mesh = meshFor(model, focus.anchor);
    if (!mesh) return;
    const { position, normal } = pinInWorld(mesh, focus.anchor);
    // Keep roughly the current zoom, but never too far to see the pin clearly.
    const distance = Math.min(camera.position.distanceTo(controls.current.target), sphere.radius * 1.4);
    glide.current = {
      started: performance.now(),
      fromPos: camera.position.clone(),
      toPos: position.clone().addScaledVector(normal, Math.max(distance, sphere.radius * 0.5)),
      fromTarget: controls.current.target.clone(),
      toTarget: position,
    };
    invalidate();
  }, [focus, model, camera, sphere, invalidate]);
  useFrame(() => {
    const move = glide.current;
    if (!move || !controls.current) return;
    const t = Math.min((performance.now() - move.started) / 450, 1);
    const eased = 1 - (1 - t) ** 3;
    camera.position.lerpVectors(move.fromPos, move.toPos, eased);
    controls.current.target.lerpVectors(move.fromTarget, move.toTarget, eased);
    controls.current.update();
    if (t >= 1) glide.current = null;
    else invalidate();
  });

  // Marker size: about 26 pixels, whatever the height of the picture.
  const height = useThree((state) => state.size.height);
  const fovScale = "fov" in camera ? 2 * Math.tan((camera.fov * Math.PI) / 360) : 0.73;
  const pinSize = (26 / height) * fovScale;

  return (
    <>
      {/* Bvh builds a search tree over the triangles, so finding the triangle
          under the pointer takes a few steps instead of testing all 109,000. */}
      <Bvh>
        <primitive object={model.scene} onClick={placing ? place : undefined} />
      </Bvh>
      <Pins
        model={model}
        pins={pins}
        size={pinSize}
        clipPlane={cutActive ? plane : null}
        onSelect={onSelectPin}
      />
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} />
    </>
  );
}
