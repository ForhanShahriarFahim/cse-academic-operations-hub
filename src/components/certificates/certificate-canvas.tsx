"use client";

import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import {
  CERT_FONTS,
  pageGeometry,
  resolveFieldDisplayText,
  type CertOrientation,
  type CertPageSize,
  type CertificateField,
  type CertificateLayout,
  type CertificateOverlay,
} from "@/lib/certificates";
import styles from "./certificate-print.module.css";

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export interface CertificateCanvasProps {
  pageSize: CertPageSize;
  orientation: CertOrientation;
  backgroundFileId: number;
  layout: CertificateLayout;
  /** Live or frozen values when rendering preview/issued/print; omit in designer sample mode. */
  values?: Readonly<Record<string, string | undefined>>;
  sampleMode?: "en" | "bn";
  serialPreview?: string;
  voided?: boolean;
  /** Interactive designer mode props */
  interactive?: boolean;
  showFrames?: boolean;
  showCenterGuide?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onMoveField?: (id: string, x: number, y: number) => void;
  onResizeField?: (id: string, width: number) => void;
  onMoveOverlay?: (id: string, x: number, y: number) => void;
  onResizeOverlay?: (id: string, width: number) => void;
  printReady?: boolean;
}

function pageClass(pageSize: CertPageSize, orientation: CertOrientation): string {
  if (pageSize === "letter") return orientation === "portrait" ? styles.pageLetterPortrait : styles.pageLetterLandscape;
  return orientation === "portrait" ? styles.pageA4Portrait : styles.pageA4Landscape;
}

/**
 * Shared certificate sheet projection used by the field designer, live preview,
 * certificate detail thumbnail and exact A4/Letter print page (D-7).
 */
export function CertificateCanvas({
  pageSize,
  orientation,
  backgroundFileId,
  layout,
  values,
  sampleMode = "en",
  serialPreview,
  voided = false,
  interactive = false,
  showFrames = false,
  showCenterGuide = false,
  selectedId = null,
  onSelect,
  onMoveField,
  onResizeField,
  onMoveOverlay,
  onResizeOverlay,
  printReady = false,
}: CertificateCanvasProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const geom = pageGeometry(pageSize, orientation);

  const sheetStyle = {
    aspectRatio: `${geom.widthMm} / ${geom.heightMm}`,
    "--page-w-mm": `${geom.widthMm}mm`,
    "--page-h-mm": `${geom.heightMm}mm`,
  } as CSSProperties;

  function startDrag(
    e: PointerEvent<HTMLElement>,
    kind: "field" | "overlay",
    item: { id: string; x: number; y: number; width: number },
  ) {
    if (!interactive) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect?.(item.id);
    const rect = sheetRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = item.x;
    const origY = item.y;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const onMove = (ev: globalThis.PointerEvent) => {
      const dxPct = ((ev.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((ev.clientY - startClientY) / rect.height) * 100;
      let nextX = clamp(round2(origX + dxPct), 0, round2(100 - item.width));
      const nextY = clamp(round2(origY + dyPct), 0, 95);
      // Gentle horizontal center snap within 0.6%
      const center = nextX + item.width / 2;
      if (Math.abs(center - 50) <= 0.6) nextX = clamp(round2(50 - item.width / 2), 0, round2(100 - item.width));
      if (kind === "field") onMoveField?.(item.id, nextX, nextY);
      else onMoveOverlay?.(item.id, nextX, nextY);
    };

    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  }

  function startResize(
    e: PointerEvent<HTMLElement>,
    kind: "field" | "overlay",
    item: { id: string; x: number; width: number },
  ) {
    if (!interactive) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect?.(item.id);
    const rect = sheetRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    const startClientX = e.clientX;
    const origWidth = item.width;
    const minW = kind === "field" ? 5 : 3;
    const maxW = kind === "field" ? round2(100 - item.x) : Math.min(50, round2(100 - item.x));
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const onMove = (ev: globalThis.PointerEvent) => {
      const dxPct = ((ev.clientX - startClientX) / rect.width) * 100;
      const nextW = clamp(round2(origWidth + dxPct), minW, maxW);
      if (kind === "field") onResizeField?.(item.id, nextW);
      else onResizeOverlay?.(item.id, nextW);
    };

    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  }

  function handleKeyDown(
    e: KeyboardEvent<HTMLElement>,
    kind: "field" | "overlay",
    item: { id: string; x: number; y: number; width: number },
  ) {
    if (!interactive) return;
    const step = e.shiftKey ? 2 : 0.5;
    let dx = 0;
    let dy = 0;
    if (e.key === "ArrowLeft") dx = -step;
    else if (e.key === "ArrowRight") dx = step;
    else if (e.key === "ArrowUp") dy = -step;
    else if (e.key === "ArrowDown") dy = step;
    else return;

    e.preventDefault();
    onSelect?.(item.id);
    const nextX = clamp(round2(item.x + dx), 0, round2(100 - item.width));
    const nextY = clamp(round2(item.y + dy), 0, 95);
    if (kind === "field") onMoveField?.(item.id, nextX, nextY);
    else onMoveOverlay?.(item.id, nextX, nextY);
  }

  const renderField = (field: CertificateField) => {
    const selected = interactive && selectedId === field.id;
    const text = resolveFieldDisplayText(field, values, { sampleMode, serialPreview });
    const font = CERT_FONTS[field.fontFamily] ?? CERT_FONTS["source-serif"];
    const style = {
      left: `${field.x}%`,
      top: `${field.y}%`,
      width: `${field.width}%`,
      fontFamily: font.cssFamily,
      fontWeight: field.fontWeight,
      fontStyle: field.italic ? "italic" : "normal",
      textTransform: field.uppercase ? "uppercase" : "none",
      color: field.color,
      textAlign: field.align,
      lineHeight: field.lineHeight,
      "--fs-screen": `calc(${field.fontSizePt} * 100cqw / ${geom.widthPt})`,
      "--fs-pt": `${field.fontSizePt}pt`,
    } as CSSProperties;

    const cls = [
      styles.field,
      interactive ? styles.interactive : "",
      showFrames && !selected ? styles.framed : "",
      selected ? styles.selected : "",
    ].filter(Boolean).join(" ");

    return (
      <div
        key={field.id}
        className={cls}
        style={style}
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-label={interactive ? `${field.label} field at X ${field.x}%, Y ${field.y}%, width ${field.width}%. Use arrow keys to move.` : undefined}
        aria-pressed={interactive ? selected : undefined}
        onFocus={interactive ? () => onSelect?.(field.id) : undefined}
        onPointerDown={(e) => startDrag(e, "field", field)}
        onKeyDown={(e) => handleKeyDown(e, "field", field)}
      >
        {text || (interactive ? `[${field.label}]` : "")}
        {selected ? (
          <span
            className={styles.handle}
            aria-hidden="true"
            title="Drag to resize width"
            onPointerDown={(e) => startResize(e, "field", field)}
          />
        ) : null}
      </div>
    );
  };

  const renderOverlay = (overlay: CertificateOverlay) => {
    const selected = interactive && selectedId === overlay.id;
    const cls = [
      styles.overlay,
      interactive ? styles.interactive : "",
      showFrames && !selected ? styles.framed : "",
      selected ? styles.selected : "",
    ].filter(Boolean).join(" ");

    return (
      <div
        key={overlay.id}
        className={cls}
        style={{ left: `${overlay.x}%`, top: `${overlay.y}%`, width: `${overlay.width}%` }}
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-label={interactive ? `Signature ${overlay.label} at X ${overlay.x}%, Y ${overlay.y}%, width ${overlay.width}%. Use arrow keys to move.` : undefined}
        aria-pressed={interactive ? selected : undefined}
        onFocus={interactive ? () => onSelect?.(overlay.id) : undefined}
        onPointerDown={(e) => startDrag(e, "overlay", overlay)}
        onKeyDown={(e) => handleKeyDown(e, "overlay", overlay)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private DB asset rendered at exact print aspect */}
        <img src={`/certificates/files/${overlay.fileId}`} alt={overlay.label} draggable={false} />
        {selected ? (
          <span
            className={styles.handle}
            aria-hidden="true"
            title="Drag to resize signature width"
            onPointerDown={(e) => startResize(e, "overlay", overlay)}
          />
        ) : null}
      </div>
    );
  };

  return (
    <div className={styles.stage}>
      <div
        ref={sheetRef}
        className={`${styles.sheet} ${printReady ? pageClass(pageSize, orientation) : ""}`}
        style={sheetStyle}
        aria-label={`Certificate sheet, ${geom.label}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private DB asset rendered at exact print dimensions */}
        <img src={`/certificates/files/${backgroundFileId}`} alt="" className={styles.bg} draggable={false} />
        {interactive && showCenterGuide ? <div className={styles.guide} aria-hidden="true" /> : null}
        {layout.overlays.map(renderOverlay)}
        {layout.fields.map(renderField)}
        {voided ? (
          <div className={styles.voidStamp} aria-label="Voided certificate">
            <span>VOID</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
