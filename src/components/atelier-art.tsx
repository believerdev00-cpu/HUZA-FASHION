/**
 * Line art for the Home hero: a dress on a hanger, a needle and thread. Each
 * stroke draws itself in (globals.css .draw). The dress is its own <svg> so its
 * endless sway moves a whole layer (cheap on phones) instead of repainting the
 * drawing on every frame.
 */
export function AtelierArt({ className = "" }: { className?: string }) {
  const n = (i: number) => ({ "--i": i }) as React.CSSProperties;
  return (
    <div aria-hidden="true" className={`relative ${className}`}>
      <svg
        viewBox="0 0 320 400"
        {...STROKE}
        className="sway-layer block h-auto w-full"
      >
        <g className="draw">
          {/* hanger */}
          <path
            pathLength={1}
            style={n(0)}
            d="M160 22c0-9 7-14 13-12s8 9 3 14c-4 4-16 8-16 17"
          />
          <path pathLength={1} style={n(1)} d="M160 41 78 86h164L160 41" />
          {/* bodice */}
          <path
            pathLength={1}
            style={n(2)}
            d="M112 86c4 16 6 30 4 46l-6 46h100l-6-46c-2-16 0-30 4-46"
          />
          <path
            pathLength={1}
            style={n(3)}
            d="M134 86c6 12 14 18 26 18s20-6 26-18"
          />
          {/* waist seam and skirt */}
          <path
            pathLength={1}
            style={n(4)}
            d="M110 178c16 6 34 9 50 9s34-3 50-9"
          />
          <path
            pathLength={1}
            style={n(5)}
            d="M110 178c-18 54-38 112-58 168 36 14 72 20 108 20s72-6 108-20c-20-56-40-114-58-168"
          />
          {/* folds */}
          <path pathLength={1} style={n(6)} d="M138 188c-6 50-14 104-24 168" />
          <path pathLength={1} style={n(7)} d="M160 190v172" />
          <path pathLength={1} style={n(8)} d="M182 188c6 50 14 104 24 168" />
        </g>
      </svg>
      <svg
        viewBox="0 0 320 400"
        {...STROKE}
        className="absolute inset-0 h-full w-full"
      >
        <g className="draw">
          {/* needle and a loose thread */}
          <path
            pathLength={1}
            style={n(9)}
            d="M262 236l40-76"
            strokeWidth="2"
          />
          <ellipse
            pathLength={1}
            style={n(9)}
            cx="299"
            cy="166"
            rx="2.2"
            ry="5"
            transform="rotate(28 299 166)"
          />
          <path
            pathLength={1}
            style={n(10)}
            d="M299 166c18 22-8 46-30 60s-34 44-12 66 52 4 56 34"
          />
          {/* tape measure */}
          <path
            pathLength={1}
            style={n(11)}
            d="M18 300c26-30 58-34 70-14s-10 44-38 50-40-8-32-36"
          />
        </g>
      </svg>
    </div>
  );
}

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;
