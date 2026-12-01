import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/**
 * Owner: account 3. The crimson tape that winds through the front page, like a trust boundary
 * drawn across the drawing. It is decoration only: hidden from screen readers and never in the way
 * of a pointer. The words on it travel slowly unless motion is paused or the visitor asked for less.
 */

type Point = readonly [number, number];

/** A smooth curve through the points (Catmull-Rom turned into cubic Bezier segments). */
export function smoothPath(points: readonly Point[]): string {
  if (points.length < 2) return "";
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(points[0]![0])} ${f(points[0]![1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const c1: Point = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Point = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

export function Ribbon({
  points,
  pointsFrom,
  words = ["TRUST BOUNDARY", "VERIFY EVERY FLOW"],
  moving,
  reverse = false,
  className,
}: {
  /** Where the tape runs, as fractions of the box it sits in (values outside 0 to 1 start or end off the edge). */
  points?: readonly Point[];
  /** Works the points out from the page as laid out (for example, through the middle of each card), as fractions like `points`. */
  pointsFrom?: (box: HTMLElement) => readonly Point[];
  words?: readonly string[];
  moving: boolean;
  reverse?: boolean;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const textRef = useRef<SVGTextPathElement>(null);
  const [size, setSize] = useState<{ w: number; h: number; points: readonly Point[] } | null>(null);
  const id = useId().replace(/:/g, "");

  useLayoutEffect(() => {
    const box = svgRef.current?.parentElement;
    if (!box) return;
    const measure = () => setSize({ w: box.clientWidth, h: box.clientHeight, points: pointsFrom ? pointsFrom(box) : (points ?? []) });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
    // The points are read whenever the box is measured; a new array on every render must not re-measure.
  }, []);

  // The words slide along the tape by one repeat and start over, which reads as an endless band.
  useEffect(() => {
    const tp = textRef.current;
    if (!moving || !tp || !size?.w) return;
    const text = tp.parentElement as unknown as SVGTextElement | null;
    const total = typeof text?.getComputedTextLength === "function" ? text.getComputedTextLength() : 0;
    const unit = total / REPEATS;
    if (!unit) return;
    let frame = 0;
    let offset = 0;
    let last = performance.now();
    const step = (now: number) => {
      offset = (offset + ((now - last) / 1000) * 38) % unit; // about 38 pixels a second
      last = now;
      tp.setAttribute("startOffset", String(reverse ? -unit + offset : -offset));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [moving, size, reverse]);

  const d = size ? smoothPath(size.points.map(([x, y]) => [x * size.w, y * size.h] as const)) : "";
  const phrase = words.map((w) => `${w}  `).join("");

  return (
    <svg ref={svgRef} className={className ? `rb ${className}` : "rb"} width={size?.w ?? 0} height={size?.h ?? 0} aria-hidden="true" focusable="false">
      {d && (
        <>
          <path id={`rb-${id}`} d={d} className="rb-band" />
          <text className="rb-text" dy="0.36em">
            <textPath ref={textRef} href={`#rb-${id}`} startOffset="0">
              {phrase.repeat(REPEATS)}
            </textPath>
          </text>
        </>
      )}
    </svg>
  );
}

/** How many times the phrase is written along a tape; enough to cover the longest path on a wide screen. */
const REPEATS = 14;
