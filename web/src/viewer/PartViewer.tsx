import { Canvas } from "@react-three/fiber";
import { memo, useEffect, useState } from "react";
import type { Part } from "../api/types";
import { loadModel, type LoadedModel } from "./loadModel";
import { ModelScene, type Axis, type ViewSettings } from "./ModelScene";

const numberFormat = new Intl.NumberFormat("en-GB");

// The 3D view of a part: the model, the view controls under it, and the
// numbers measured while loading and drawing it.
//
// memo(): the RFQ page around it re-renders whenever live data changes (a
// quote arrives, a status updates). The viewer only re-renders when its own
// part changes, so that never disturbs the camera or costs a frame.
export const PartViewer = memo(function PartViewer({ part }: { part: Part }) {
  const [model, setModel] = useState<LoadedModel | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ViewSettings>({ section: 0, sectionAxis: "x", explode: 0 });
  const [fitRequest, setFitRequest] = useState(0);
  const [measuring, setMeasuring] = useState(false);
  const [fps, setFps] = useState<number | null>(null);

  useEffect(() => {
    let current = true;
    setModel(null);
    setError(null);
    setProgress(0);
    loadModel(part._id, (fraction) => current && setProgress(fraction))
      .then((loaded) => current && setModel(loaded))
      .catch((err: Error) => current && setError(err.message));
    return () => {
      current = false;
    };
  }, [part._id]);

  function reset() {
    setSettings({ section: 0, sectionAxis: "x", explode: 0 });
    setFitRequest((n) => n + 1);
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <h2 className="panel-title">3D model</h2>
        <span className="panel-note">
          {part.partNumber} · {part.name}
        </span>
      </div>

      <div className="viewer">
        {error ? (
          <div className="viewer-message">
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          </div>
        ) : !model ? (
          <div className="viewer-message" role="status">
            <div>Loading the model, {Math.round(progress * 100)}%</div>
            <progress className="viewer-progress" max={1} value={progress} />
          </div>
        ) : (
          <Canvas
            // Draw a frame only when something changed, not 60 times a second.
            frameloop="demand"
            // At most 1.5 device pixels per CSS pixel: sharp enough, and far
            // less work for a laptop with integrated graphics.
            dpr={[1, 1.5]}
            camera={{ fov: 40 }}
            aria-label={`3D model of ${part.name}. Drag to rotate, scroll to zoom.`}
          >
            <ModelScene
              model={model}
              settings={settings}
              fitRequest={fitRequest}
              measuring={measuring}
              onMeasured={(value) => {
                setFps(value);
                setMeasuring(false);
              }}
            />
          </Canvas>
        )}
      </div>

      <div className="viewer-tools">
        <button type="button" className="btn" disabled={!model} onClick={() => setFitRequest((n) => n + 1)}>
          Fit to view
        </button>
        <div className="viewer-tool">
          <label htmlFor="viewer-section">Section</label>
          <select
            className="input"
            aria-label="Section direction"
            value={settings.sectionAxis}
            disabled={!model}
            onChange={(e) => setSettings((s) => ({ ...s, sectionAxis: e.target.value as Axis }))}
          >
            <option value="x">Side to side</option>
            <option value="y">Top down</option>
            <option value="z">Front to back</option>
          </select>
          <input
            id="viewer-section"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.section}
            disabled={!model}
            onChange={(e) => setSettings((s) => ({ ...s, section: Number(e.target.value) }))}
          />
        </div>
        <div className="viewer-tool">
          <label htmlFor="viewer-explode">Exploded</label>
          <input
            id="viewer-explode"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.explode}
            disabled={!model}
            onChange={(e) => setSettings((s) => ({ ...s, explode: Number(e.target.value) }))}
          />
        </div>
        <button type="button" className="btn" disabled={!model} onClick={reset}>
          Reset view
        </button>
      </div>

      <div className="viewer-stats">
        {model ? (
          <>
            <span>{numberFormat.format(model.triangles)} triangles</span>
            <span>
              {model.parts.length} {model.parts.length === 1 ? "part" : "parts"}
            </span>
            <span>{(model.bytes / 1_048_576).toFixed(1)} MB</span>
            <span>Loaded in {(model.loadMs / 1000).toFixed(2)} s</span>
            <span>
              {measuring ? (
                "Measuring"
              ) : fps !== null ? (
                `${fps.toFixed(0)} frames per second`
              ) : (
                <button type="button" className="link-button" onClick={() => setMeasuring(true)}>
                  Measure frame rate
                </button>
              )}
            </span>
          </>
        ) : (
          <span>Drag to rotate, scroll to zoom, right-drag to move.</span>
        )}
        {part.modelCredit && <span className="viewer-credit">{part.modelCredit}</span>}
      </div>
    </div>
  );
});
