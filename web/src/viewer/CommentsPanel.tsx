import { useState, type FormEvent } from "react";
import type { PinnedComment } from "../api/types";
import { formatDateTime } from "../lib/format";

// The list next to the 3D model: one thread, its pins and their replies.
// The viewer owns what is selected; this component only shows it and reports clicks.
export function CommentsPanel(props: {
  // Buyer and manager: the invited suppliers, to pick whose thread to look at.
  // Empty for a supplier, who has only its own thread.
  threads: { id: string; name: string }[];
  threadId: string;
  onThread: (id: string) => void;
  comments: PinnedComment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  canWrite: boolean;
  // The three stages of adding a comment.
  stage: "idle" | "placing" | "writing";
  onStartAdd: () => void;
  onCancelAdd: () => void;
  onPin: (text: string) => Promise<unknown>;
  onReply: (commentId: string, text: string) => Promise<unknown>;
  error: string | null;
  loading: boolean;
}) {
  const { threads, threadId, comments, selectedId, stage, canWrite } = props;
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  async function pin(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    await props.onPin(draft.trim()).then(() => setDraft(""), () => {});
    setBusy(false);
  }
  async function sendReply(event: FormEvent, commentId: string) {
    event.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    await props.onReply(commentId, reply.trim()).then(() => setReply(""), () => {});
    setBusy(false);
  }

  return (
    <aside className="comments" aria-label="Comments on the model">
      <div className="comments-head">
        <h3 className="comments-title">Comments</h3>
        {threads.length > 0 ? (
          <div className="field">
            <label htmlFor="comment-thread">Thread with</label>
            <select
              id="comment-thread"
              className="input"
              value={threadId}
              onChange={(e) => props.onThread(e.target.value)}
            >
              {threads.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <div className="field-hint">Each supplier has its own thread and cannot see the others.</div>
          </div>
        ) : (
          <div className="field-hint">Only your company and the buyer can see these comments.</div>
        )}
      </div>

      {props.error && (
        <div className="alert alert-danger" role="alert">
          {props.error}
        </div>
      )}

      {canWrite && (
        <div className="comments-add">
          {stage === "idle" && (
            <button type="button" className="btn btn-block" onClick={props.onStartAdd}>
              Add comment
            </button>
          )}
          {stage === "placing" && (
            <>
              <div className="comments-hint">Click the spot on the model that your comment is about.</div>
              <button type="button" className="btn btn-block" onClick={props.onCancelAdd}>
                Cancel
              </button>
            </>
          )}
          {stage === "writing" && (
            <form onSubmit={pin}>
              <label htmlFor="comment-new" className="visually-hidden">
                Comment
              </label>
              <textarea
                id="comment-new"
                className="input"
                rows={3}
                maxLength={1000}
                placeholder="Your comment for the marked spot"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                autoFocus
              />
              <div className="comments-actions">
                <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
                  Pin comment
                </button>
                <button type="button" className="btn" onClick={props.onCancelAdd}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      <ol className="comments-list">
        {props.loading && <li className="comments-empty">Loading</li>}
        {!props.loading && comments.length === 0 && (
          <li className="comments-empty">
            No comments yet.{canWrite ? " Select Add comment, then click a spot on the model." : ""}
          </li>
        )}
        {comments.map((comment, index) => {
          const selected = comment._id === selectedId;
          return (
            <li key={comment._id} className={selected ? "comment comment-selected" : "comment"}>
              <button
                type="button"
                className="comment-open"
                aria-pressed={selected}
                onClick={() => props.onSelect(comment._id)}
              >
                <span className="comment-number">{index + 1}</span>
                <span className="comment-body">
                  {comment.messages.map((m, i) => (
                    <span key={i} className={i === 0 ? "comment-message" : "comment-message comment-reply"}>
                      <span className="comment-meta">
                        {m.authorName} · {formatDateTime(m.at)}
                      </span>
                      <span className="comment-text">{m.text}</span>
                    </span>
                  ))}
                </span>
              </button>
              {selected && canWrite && (
                <form className="comment-reply-form" onSubmit={(e) => sendReply(e, comment._id)}>
                  <label htmlFor="comment-reply" className="visually-hidden">
                    Reply
                  </label>
                  <input
                    id="comment-reply"
                    className="input"
                    maxLength={1000}
                    placeholder="Reply"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                  />
                  <button type="submit" className="btn" disabled={busy || !reply.trim()}>
                    Send
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
