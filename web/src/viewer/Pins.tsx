import { createPortal, type ThreeEvent } from "@react-three/fiber";
import { useMemo } from "react";
import { CanvasTexture, type Mesh, type Plane, SRGBColorSpace, Vector3 } from "three";
import type { Anchor } from "../api/types";
import type { LoadedModel } from "./loadModel";

// What the scene needs to draw one pin.
export interface PinView {
  id: string;
  label: string;
  anchor: Anchor;
  tone: "normal" | "selected" | "draft";
}

const COLOURS = { normal: "#1d4f91", selected: "#b45309", draft: "#5a6877" };

// The round numbered marker, drawn once per number and colour and then reused.
const textures = new Map<string, CanvasTexture>();
function markerTexture(label: string, tone: PinView["tone"]): CanvasTexture {
  const key = `${label}/${tone}`;
  let texture = textures.get(key);
  if (!texture) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(48, 48, 42, 0, Math.PI * 2);
    ctx.fillStyle = COLOURS[tone];
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 46px 'IBM Plex Sans', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 48, 51);
    texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    textures.set(key, texture);
  }
  return texture;
}

// The mesh a pin belongs to, found by the name saved with the pin.
export function meshFor(model: LoadedModel, anchor: Anchor): Mesh | undefined {
  return model.parts.find((p) => p.mesh.name === anchor.meshName)?.mesh;
}

// Where a pin is in the scene right now, and which way its surface faces.
export function pinInWorld(mesh: Mesh, anchor: Anchor) {
  mesh.updateWorldMatrix(true, false);
  return {
    position: mesh.localToWorld(new Vector3(...anchor.point)),
    normal: new Vector3(...anchor.normal).transformDirection(mesh.matrixWorld),
  };
}

// The markers. Each one is a child of the mesh it was placed on, at the saved
// point in that mesh's own coordinates. Because of that it needs no updating:
// when the camera moves, or the mesh is moved by the exploded view, the pin
// goes with the surface it sits on.
export function Pins(props: {
  model: LoadedModel;
  pins: PinView[];
  // Marker size as a share of the picture's height, the same at any zoom.
  size: number;
  // The section plane while the model is cut open, so a pin on a cut-away part is hidden with it.
  clipPlane: Plane | null;
  onSelect: (id: string) => void;
}) {
  const { model, pins, size, clipPlane, onSelect } = props;
  const planes = useMemo(() => (clipPlane ? [clipPlane] : null), [clipPlane]);

  return (
    <>
      {pins.map((pin) => {
        const mesh = meshFor(model, pin.anchor);
        if (!mesh) return null; // the model no longer has this mesh
        // The mesh may be scaled, so sizes are converted into its own units.
        const scale = mesh.getWorldScale(new Vector3()).x || 1;
        const lift = (model.box.getSize(new Vector3()).length() * 0.012) / scale;
        const position = new Vector3(...pin.anchor.point).addScaledVector(new Vector3(...pin.anchor.normal), lift);
        return createPortal(
          <sprite
            key={pin.id}
            position={position}
            scale={size / scale}
            renderOrder={pin.tone === "normal" ? 1 : 2}
            onClick={(event: ThreeEvent<MouseEvent>) => {
              event.stopPropagation();
              if (pin.tone !== "draft") onSelect(pin.id);
            }}
          >
            <spriteMaterial
              map={markerTexture(pin.label, pin.tone)}
              // Constant size on screen, hidden when the model is in front of it.
              sizeAttenuation={false}
              depthWrite={false}
              clippingPlanes={planes}
            />
          </sprite>,
          mesh,
        );
      })}
    </>
  );
}
