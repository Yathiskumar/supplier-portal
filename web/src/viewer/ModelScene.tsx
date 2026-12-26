import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { DoubleSide, FrontSide, type Material, PMREMGenerator, Plane, Sphere, Vector3 } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { LoadedModel } from "./loadModel";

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
  onMeasured: (fps: number) => void;
}) {
  const { model, settings, fitRequest, measuring, onMeasured } = props;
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
  const meter = useRef({ frames: 0, started: 0, angle: 0 });
  useEffect(() => {
    if (!measuring || !controls.current) return;
    meter.current = { frames: 0, started: performance.now(), angle: controls.current.getAzimuthalAngle() };
    invalidate();
  }, [measuring, invalidate]);
  useFrame(() => {
    if (!measuring || !controls.current) return;
    const state = meter.current;
    const elapsed = performance.now() - state.started;
    if (elapsed >= 3000) {
      controls.current.setAzimuthalAngle(state.angle);
      controls.current.update();
      onMeasured(state.frames / (elapsed / 1000));
      return;
    }
    state.frames += 1;
    controls.current.setAzimuthalAngle(state.angle + (elapsed / 3000) * Math.PI * 2);
    controls.current.update();
    invalidate();
  });

  return (
    <>
      <primitive object={model.scene} />
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} />
    </>
  );
}
