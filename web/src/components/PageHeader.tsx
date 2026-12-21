import type { ReactNode } from "react";

// The title row at the top of every page.
// `badge` sits next to the title, `actions` is where a page puts its buttons,
// and `breadcrumb` is the path back to the list.
export function PageHeader({
  title,
  subtitle,
  badge,
  actions,
  breadcrumb,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
}) {
  return (
    <>
      {breadcrumb && <nav className="breadcrumb" aria-label="Breadcrumb">{breadcrumb}</nav>}
      <div className="page-header">
        <div>
          <div className="title-row">
            <h1 className="page-title">{title}</h1>
            {badge}
          </div>
          {subtitle && <p className="page-subtitle">{subtitle}</p>}
        </div>
        {actions && <div>{actions}</div>}
      </div>
    </>
  );
}
