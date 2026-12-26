import { Canvas } from "@react-three/fiber";
import { memo, useEffect, useMemo, useState } from "react";
import { useComments, useWriteComment } from "../api/queries";
import type { Anchor, Part } from "../api/types";
import { CommentsPanel } from "./CommentsPanel";
import { loadModel, type LoadedModel, type ModelFile } from "./loadModel";
import { ModelScene, type Axis, type ViewSettings } from "./ModelScene";
import type { PinView } from "./Pins";

const numberFormat = new Intl.NumberFormat("en-GB");

// The 3D view of a part: the model, the view controls under it, and the
// numbers measured while loading and drawing it.
//
// memo(): the RFQ page around it re-renders whenever live data changes (a
// quote arrives, a status updates). The viewer only re-renders when its own
// part changes, so that never disturbs the camera or costs a frame.
const NO_PINS: PinView[] = [];

// Who is discussing the model. Left out while the RFQ has not been sent.
export interface Discussion {
  rfqId: string;
  canWrite: boolean;
  // For staff: the invited suppliers. Empty for a supplier.
  threads: { id: string; name: string }[];
}

export const PartViewer = memo(function PartViewer({ part, discussion }: { part: Part; discussion?: Discussion }) {
  const [model, setModel] = useState<LoadedModel | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ViewSettings>({ section: 0, sectionAxis: "x", explode: 0 });
  const [fitRequest, setFitRequest] = useState(0);
  const [measuring, setMeasuring] = useState(false);
  const [speed, setSpeed] = useState<{ fps: number; screenFps: number; frameMs: number; drawCalls: number } | null>(null);
  // Which file is shown, for a part that also keeps the file from before optimisation.
  const [file, setFile] = useState<ModelFile>("current");

  useEffect(() => {
    let current = true;
    setModel(null);
    setError(null);
    setProgress(0);
    setSpeed(null);
    loadModel(part._id, file, (fraction) => current && setProgress(fraction))
      .then((loaded) => current && setModel(loaded))
      .catch((err: Error) => current && setError(err.message));
    return () => {
      current = false;
    };
  }, [part._id, file]);

  // ---- comments pinned to the model
  const comments = useComments(discussion?.rfqId ?? "", !!discussion);
  const write = useWriteComment(discussion?.rfqId ?? "");
  const [threadId, setThreadId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "placing" | "writing">("idle");
  const [draftAnchor, setDraftAnchor] = useState<Anchor | null>(null);
  const [focus, setFocus] = useState<{ anchor: Anchor; tick: number } | null>(null);

  // Staff look at one supplier's thread at a time. A supplier only ever
  // receives its own pins from the API, so there is nothing to choose.
  const threads = discussion?.threads ?? [];
  const activeThread = threads.some((t) => t.id === threadId) ? threadId : (threads[0]?.id ?? "");
  const thread = useMemo(
    () => (comments.data ?? []).filter((c) => threads.length === 0 || c.supplierId === activeThread),
    [comments.data, threads.length, activeThread],
  );
  const pins = useMemo<PinView[]>(() => {
    const saved = thread.map((c, i) => ({
      id: c._id,
      label: String(i + 1),
      anchor: c.anchor,
      tone: c._id === selectedId ? ("selected" as const) : ("normal" as const),
    }));
    return draftAnchor ? [...saved, { id: "draft", label: "+", anchor: draftAnchor, tone: "draft" as const }] : saved;
  }, [thread, selectedId, draftAnchor]);

  function select(id: string) {
    const comment = thread.find((c) => c._id === id);
    if (!comment) return;
    setSelectedId(id);
    setFocus((f) => ({ anchor: comment.anchor, tick: (f?.tick ?? 0) + 1 }));
  }
  function cancelAdd() {
    setStage("idle");
    setDraftAnchor(null);
    write.pin.reset();
  }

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

      <div className={discussion ? "viewer-layout viewer-layout-split" : "viewer-layout"}>
        <div className="viewer-main">
      <div className={stage === "placing" ? "viewer viewer-placing" : "viewer"}>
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
                setSpeed(value);
                setMeasuring(false);
              }}
              pins={file === "current" ? pins : NO_PINS}
              onSelectPin={select}
              placing={stage === "placing" && file === "current"}
              onPlace={(anchor) => {
                setDraftAnchor(anchor);
                setStage("writing");
              }}
              focus={focus}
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
        {part.modelOriginalFile && (
          <div className="viewer-tool">
            <label htmlFor="viewer-file">File</label>
            <select
              id="viewer-file"
              className="input"
              value={file}
              onChange={(e) => setFile(e.target.value as ModelFile)}
            >
              <option value="current">Optimised</option>
              <option value="original">Original</option>
            </select>
          </div>
        )}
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
              ) : speed ? (
                `${speed.fps.toFixed(0)} frames per second (browser offers ${speed.screenFps.toFixed(0)}), ${speed.frameMs.toFixed(1)} ms per frame, ${speed.drawCalls} draw calls`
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
        {discussion && (
          <CommentsPanel
            threads={threads}
            threadId={activeThread}
            onThread={(id) => {
              setThreadId(id);
              setSelectedId(null);
              cancelAdd();
            }}
            comments={thread}
            selectedId={selectedId}
            onSelect={select}
            canWrite={discussion.canWrite && !!model && file === "current"}
            stage={stage}
            onStartAdd={() => setStage("placing")}
            onCancelAdd={cancelAdd}
            onPin={(text) =>
              write.pin
                .mutateAsync({ anchor: draftAnchor!, text, supplierId: activeThread || undefined })
                .then((created) => {
                  setStage("idle");
                  setDraftAnchor(null);
                  setSelectedId(created._id);
                })
            }
            onReply={(commentId, text) => write.reply.mutateAsync({ commentId, text })}
            error={comments.error?.message ?? write.pin.error?.message ?? write.reply.error?.message ?? null}
            loading={!comments.data && !comments.error}
          />
        )}
      </div>
    </div>
  );
});
