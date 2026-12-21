/**
 * A modal panel sliding in from an edge (More sheet, device panel, side sheets, drawer, expanded floating sheets):
 * a scrim that closes it, Escape to close, focus moved in on open and given back on close, scroll contained. Open
 * sheets stack in the order they opened: each is drawn above the sheets open when it opened, and Escape closes only
 * the top one (one listener for all of them).
 */

import { type CSSProperties, type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";

export type SheetSide = "bottom" | "right" | "left" | "top";

export interface SheetProps {
  side: SheetSide;
  /** Accessible name; also the visible title unless `title` is `null`. */
  label: string;
  title?: ReactNode | null;
  onClose: () => void;
  children: ReactNode;
  /** Width (left/right) or max height (bottom/top) as CSS. */
  size?: string;
  className?: string;
  /** Extra header controls before the close button. */
  actions?: ReactNode;
  /** `false`: no header (the content draws its own). */
  header?: boolean;
}

/** app.css `.sheet`'s `z-index`: the first open sheet's; each sheet opened above it is drawn one higher. */
const SHEET_Z = 40;

interface OpenSheet {
  layer: number;
  close: { readonly current: () => void };
}

/** The open sheets in the order they opened; the last one is on top. */
const openSheets: OpenSheet[] = [];

/** The one keydown listener while any sheet is open: Escape closes the top sheet only. */
function onKey(e: KeyboardEvent): void {
  const top = openSheets.at(-1);
  if (e.key !== "Escape" || !top) return;
  e.stopPropagation();
  top.close.current();
}

export function Sheet(
  { side, label, title, onClose, children, size, className, actions, header = true }: SheetProps,
): ReactElement {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // One above every sheet open when this one opened.
  const [layer] = useState(() => (openSheets.at(-1)?.layer ?? 0) + 1);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = panel.current;
    const first = el?.querySelector<HTMLElement>("[data-autofocus]") ?? el;
    first?.focus({ preventScroll: true });
    const entry: OpenSheet = { layer, close };
    openSheets.push(entry);
    if (openSheets.length === 1) addEventListener("keydown", onKey);
    return () => {
      openSheets.splice(openSheets.indexOf(entry), 1);
      if (openSheets.length === 0) removeEventListener("keydown", onKey);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);

  const style: CSSProperties = { zIndex: SHEET_Z - 1 + layer, ...(size ? { ["--sheet-size" as string]: size } : {}) };
  return (
    <div className={`sheet sheet--${side}${className ? ` ${className}` : ""}`} style={style}>
      <div className="sheet__scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet__panel" role="dialog" aria-modal="true" aria-label={label} ref={panel} tabIndex={-1}>
        {side === "bottom" ? <div className="sheet__grabber" aria-hidden="true" /> : null}
        {header
          ? (
            <div className="sheet__header">
              <h2 className="sheet__title">{title === undefined ? label : title}</h2>
              {actions}
              <button type="button" className="icon-button" onClick={onClose} aria-label={`Close ${label}`}>
                <Icon name="close" />
              </button>
            </div>
          )
          : null}
        <div className="sheet__body">{children}</div>
      </div>
    </div>
  );
}
