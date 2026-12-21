import type { ReactNode } from "react";

// Shown in place of content: while loading, when there is nothing, or on an error.
export function StateMessage({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="state-message">
      {title && <strong>{title}</strong>}
      {children}
    </div>
  );
}
