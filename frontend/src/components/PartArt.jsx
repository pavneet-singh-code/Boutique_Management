/**
 * A small hand-drawn picture of each dress part (same style as the welcome
 * page's dress form: flat colours, dark outline), so a kameez never looks
 * like a kurti. Each part has its own colour. With `animate`, the garment
 * sways gently, like cloth on a hanger (not for people who ask for less motion).
 * Decoration next to the part's name, so hidden from screen readers.
 */
const INK = "#2b211d";
const CREAM = "#f6f1ea";
const MUSTARD = "#c1872e";

// fill, darker shade (folds), trim
const PALETTE = {
  suit: ["#7b1e2c", "#5c1420", MUSTARD],
  kameez: ["#3f7f7a", "#2c5c58", MUSTARD],
  kurti: ["#c1872e", "#97661d", "#7b1e2c"],
  salwar: ["#8f9a6e", "#6c7652", CREAM],
  patiala: ["#c2667a", "#9a4b5d", MUSTARD],
  farshi_salwar: ["#6b3b5e", "#4f2a45", MUSTARD],
  churidar: ["#3d4f7d", "#2b3a5e", CREAM],
  pant: ["#5b6470", "#424a54", CREAM],
  palazzo: ["#e3a27a", "#c3825c", "#7b1e2c"],
  lehenga: ["#7b1e2c", "#5c1420", MUSTARD],
  blouse: ["#c1872e", "#97661d", "#7b1e2c"],
  choli: ["#c2667a", "#9a4b5d", MUSTARD],
  anarkali: ["#3d4f7d", "#2b3a5e", MUSTARD],
  gown: ["#6b3b5e", "#4f2a45", MUSTARD],
  sharara: ["#8f9a6e", "#6c7652", MUSTARD],
  gharara: ["#e3a27a", "#c3825c", "#7b1e2c"],
  dupatta: ["#c2667a", "#9a4b5d", MUSTARD],
  other: ["#e4dcd2", "#c9bba9", "#7b1e2c"],
};

const line = { stroke: INK, strokeWidth: 2.2 };

/** A top (kameez, kurti, blouse, anarkali…), front view, flat. */
function Top({ c, len, flare = 4, sleeve = 34, neck = 10, waistSeam = false, slits = false, pleats = 0, placket = false, dots = false }) {
  const [fill, shade, trim] = c;
  const H = 12 + len; // hem
  const hw = 17 + flare; // half the hem's width
  // Longer than the waist: in at the waist, then out to the hem.
  const right = H > 50 ? `Q66 40 66 48 L${50 + hw} ${H}` : `L${50 + hw} ${H}`;
  const left = H > 50 ? "L34 48 Q34 40 31 33" : "L31 33";
  return (
    <g>
      {sleeve > 0 && (
        <>
          <path d={`M29 15 L${18 - sleeve / 10} ${15 + sleeve} L${27 - sleeve / 10} ${18 + sleeve} L32 33 Z`} fill={fill} {...line} />
          <path d={`M71 15 L${82 + sleeve / 10} ${15 + sleeve} L${73 + sleeve / 10} ${18 + sleeve} L68 33 Z`} fill={fill} {...line} />
          <path d={`M${18 - sleeve / 10} ${15 + sleeve} L${27 - sleeve / 10} ${18 + sleeve}`} stroke={trim} strokeWidth="3" />
          <path d={`M${82 + sleeve / 10} ${15 + sleeve} L${73 + sleeve / 10} ${18 + sleeve}`} stroke={trim} strokeWidth="3" />
        </>
      )}
      <path
        d={`M40 12 Q50 ${12 + neck} 60 12 L72 15 L69 33 ${right} Q50 ${H + 3} ${50 - hw} ${H} ${left} L28 15 Z`}
        fill={fill}
        {...line}
      />
      <path d={`M41 13 Q50 ${11 + neck} 59 13`} stroke={trim} strokeWidth="2.6" />
      {waistSeam && <path d="M34 46 Q50 49 66 46" stroke={trim} strokeWidth="3" />}
      {pleats > 0 &&
        Array.from({ length: pleats }, (_, i) => {
          const x = 36 + ((i + 1) * 28) / (pleats + 1);
          const hx = 50 - hw + ((i + 1) * hw * 2) / (pleats + 1);
          return <path key={i} d={`M${x} 49 Q${(x + hx) / 2} ${(49 + H) / 2} ${hx} ${H}`} stroke={shade} strokeWidth="1.8" />;
        })}
      {placket && (
        <>
          <path d={`M50 ${12 + neck} L50 ${12 + neck + 14}`} stroke={shade} strokeWidth="1.8" />
          {[4, 9, 14].map((y) => (
            <circle key={y} cx="50" cy={12 + neck + y} r="1.4" fill={trim} />
          ))}
        </>
      )}
      {slits && (
        <>
          <path d={`M${50 - hw + 2} ${H - 1} L${50 - hw + 4} ${H - 16}`} stroke={INK} strokeWidth="1.8" />
          <path d={`M${50 + hw - 2} ${H - 1} L${50 + hw - 4} ${H - 16}`} stroke={INK} strokeWidth="1.8" />
        </>
      )}
      <path d={`M${50 - hw + 2} ${H - 3} Q50 ${H} ${50 + hw - 2} ${H - 3}`} stroke={trim} strokeWidth="2.4" />
      {dots &&
        [36, 43, 50, 57, 64].map((x) => <circle key={x} cx={x} cy={H - 8} r="1.5" fill={trim} />)}
    </g>
  );
}

/** Trousers (salwar, churidar, pant…): waistband and two legs. */
function Legs({ c, top = 14, len = 98, waist = 16, hem = 8, gap = 2, crotch = 30, bulge = 0, cuff = false, nada = false, rings = false, crease = false, pleats = false }) {
  const [fill, shade, trim] = c;
  const y0 = top + 6;
  const B = top + len;
  const leg = (s) =>
    `M50 ${y0} L${50 - s * waist} ${y0} Q${50 - s * (waist + bulge)} ${(y0 + B) / 2} ${50 - s * (gap + hem)} ${B} L${50 - s * gap} ${B} L50 ${y0 + crotch} Z`;
  return (
    <g>
      <path d={leg(1)} fill={fill} {...line} />
      <path d={leg(-1)} fill={fill} {...line} />
      <rect x={50 - waist} y={top} width={waist * 2} height="6" rx="2" fill={CREAM} stroke={INK} strokeWidth="2.2" />
      {nada && <path d={`M52 ${top + 6} q-2 9 -6 12 M52 ${top + 6} q3 8 7 10`} stroke={trim === CREAM ? MUSTARD : trim} strokeWidth="2" />}
      {cuff && (
        <>
          <path d={`M${50 - gap - hem} ${B - 4} L${50 - gap} ${B - 4}`} stroke={trim === CREAM ? MUSTARD : trim} strokeWidth="3" />
          <path d={`M${50 + gap + hem} ${B - 4} L${50 + gap} ${B - 4}`} stroke={trim === CREAM ? MUSTARD : trim} strokeWidth="3" />
        </>
      )}
      {rings &&
        [8, 14, 20].map((d) => (
          <g key={d}>
            <path d={`M${50 - gap - hem - 0.5} ${B - d} q${hem / 2} 3 ${hem} 0`} stroke={shade} strokeWidth="1.6" />
            <path d={`M${50 + gap} ${B - d} q${hem / 2} 3 ${hem} 0`} stroke={shade} strokeWidth="1.6" />
          </g>
        ))}
      {crease && (
        <>
          <path d={`M${50 - waist / 2 - 1} ${y0 + 4} L${50 - gap - hem / 2} ${B - 2}`} stroke={shade} strokeWidth="1.6" />
          <path d={`M${50 + waist / 2 + 1} ${y0 + 4} L${50 + gap + hem / 2} ${B - 2}`} stroke={shade} strokeWidth="1.6" />
        </>
      )}
      {pleats &&
        [0, 1, 2].map((i) => (
          <g key={i}>
            <path d={`M${40 - i * 6} ${y0 + 2} Q${36 - i * 4} ${y0 + 30} ${44 - i * 3} ${B - 18}`} stroke={shade} strokeWidth="1.7" />
            <path d={`M${60 + i * 6} ${y0 + 2} Q${64 + i * 4} ${y0 + 30} ${56 + i * 3} ${B - 18}`} stroke={shade} strokeWidth="1.7" />
          </g>
        ))}
    </g>
  );
}

/** Sharara / gharara: fitted to the knee, then a wide flare. */
function FlaredLegs({ c, band = false }) {
  const [fill, shade, trim] = c;
  const leg = (s) => `M50 20 L${50 - s * 17} 20 L${50 - s * 18} 66 Q${50 - s * 30} 90 ${50 - s * 42} 112 L${50 - s * 3} 112 Q${50 - s * 4} 88 ${50 - s * 6} 66 L50 46 Z`;
  return (
    <g>
      <path d={leg(1)} fill={fill} {...line} />
      <path d={leg(-1)} fill={fill} {...line} />
      <rect x="33" y="14" width="34" height="6" rx="2" fill={CREAM} stroke={INK} strokeWidth="2.2" />
      {band ? (
        <>
          <path d="M31.5 63 L44.5 63 L44.5 69 L31.5 69 Z M55.5 63 L68.5 63 L68.5 69 L55.5 69 Z" fill={trim} stroke={INK} strokeWidth="2" />
          {[34, 37, 40, 43, 57, 60, 63, 66].map((x) => (
            <path key={x} d={`M${x} 63 L${x} 69`} stroke={INK} strokeWidth="1" opacity="0.6" />
          ))}
        </>
      ) : (
        <path d="M32 66 L44 66 M56 66 L68 66" stroke={trim} strokeWidth="3" />
      )}
      {/* Folds of the flare, inside each leg */}
      {[
        [35, 72, 22, 106],
        [39, 72, 33, 106],
        [42, 72, 42, 106],
      ].map(([x1, y1, x2, y2]) => (
        <g key={x1}>
          <path d={`M${x1} ${y1} Q${(x1 + x2) / 2 - 2} ${(y1 + y2) / 2} ${x2} ${y2}`} stroke={shade} strokeWidth="1.6" />
          <path d={`M${100 - x1} ${y1} Q${100 - (x1 + x2) / 2 + 2} ${(y1 + y2) / 2} ${100 - x2} ${y2}`} stroke={shade} strokeWidth="1.6" />
        </g>
      ))}
      <path d="M10 108 L47 108 M53 108 L90 108" stroke={trim} strokeWidth="2.6" />
    </g>
  );
}

function Farshi({ c }) {
  const [fill, shade, trim] = c;
  const leg = (s) => `M50 20 L${50 - s * 16} 20 Q${50 - s * 24} 60 ${50 - s * 44} 112 Q${50 - s * 24} 117 ${50 - s * 2} 112 L50 50 Z`;
  return (
    <g>
      <path d={leg(1)} fill={fill} {...line} />
      <path d={leg(-1)} fill={fill} {...line} />
      <rect x="34" y="14" width="32" height="6" rx="2" fill={CREAM} stroke={INK} strokeWidth="2.2" />
      {[10, 20, 30].map((d) => (
        <g key={d}>
          <path d={`M${44 - d / 4} 24 Q${40 - d / 2} 70 ${48 - d} 112`} stroke={shade} strokeWidth="1.6" />
          <path d={`M${56 + d / 4} 24 Q${60 + d / 2} 70 ${52 + d} 112`} stroke={shade} strokeWidth="1.6" />
        </g>
      ))}
      <path d="M8 108 Q27 113 47 108 M53 108 Q73 113 92 108" stroke={trim} strokeWidth="2.6" />
    </g>
  );
}

function Lehenga({ c }) {
  const [fill, shade, trim] = c;
  return (
    <g>
      <path d="M31 22 L69 22 Q80 64 94 108 Q72 116 50 112 Q28 116 6 108 Q20 64 31 22 Z" fill={fill} {...line} />
      {[-30, -18, -6, 6, 18, 30].map((dx) => (
        <path key={dx} d={`M${50 + dx / 3} 24 Q${50 + dx / 1.6} 70 ${50 + dx * 1.35} 110`} stroke={shade} strokeWidth="1.7" />
      ))}
      <path d="M12 99 Q50 108 88 99" stroke={trim} strokeWidth="4" />
      {[18, 30, 42, 58, 70, 82].map((x) => (
        <circle key={x} cx={x} cy={x < 50 ? 92 + (50 - x) / 12 : 92 + (x - 50) / 12} r="1.6" fill={trim} />
      ))}
      <rect x="29" y="15" width="42" height="8" rx="3" fill={trim} stroke={INK} strokeWidth="2.2" />
      <path d="M50 23 q-3 12 -8 16 M50 23 q3 12 8 15" stroke={INK} strokeWidth="1.6" />
      <circle cx="42" cy="40" r="2" fill={trim} stroke={INK} strokeWidth="1" />
      <circle cx="58" cy="39" r="2" fill={trim} stroke={INK} strokeWidth="1" />
    </g>
  );
}

function Dupatta({ c }) {
  const [fill, shade, trim] = c;
  return (
    <g>
      <path d="M50 18 q0 -8 6 -8 q5 0 5 5" stroke={INK} strokeWidth="2.2" />
      <path d="M22 30 L78 30" stroke={INK} strokeWidth="3" />
      <path d="M50 18 L22 30 M50 18 L78 30" stroke={INK} strokeWidth="2.2" />
      <path d="M24 30 L76 30 L72 102 Q60 108 54 98 Q48 110 40 100 Q32 108 28 102 Z" fill={fill} {...line} />
      {[36, 50, 62].map((x) => (
        <path key={x} d={`M${x} 32 Q${x - 3} 64 ${x + 1} 98`} stroke={shade} strokeWidth="1.6" />
      ))}
      <path d="M27 96 Q34 102 40 95 Q47 104 54 93 Q62 102 71 96" stroke={trim} strokeWidth="3" />
      {[28, 40, 54, 72].map((x, i) => (
        <g key={x}>
          <path d={`M${x} ${[102, 100, 98, 102][i]} l0 7`} stroke={INK} strokeWidth="1.6" />
          <circle cx={x} cy={[110, 108, 106, 110][i]} r="2.2" fill={trim} stroke={INK} strokeWidth="1" />
        </g>
      ))}
      {[34, 46, 58, 68].map((x) => (
        <circle key={x} cx={x} cy={48 + (x % 3) * 12} r="1.4" fill={trim} />
      ))}
    </g>
  );
}

function OtherPart({ c }) {
  const [fill, shade, trim] = c;
  return (
    <g>
      <path d="M20 40 L70 30 L80 92 L28 104 Z" fill={fill} {...line} />
      <path d="M26 50 L72 41 M29 64 L74 55 M31 78 L76 69" stroke={shade} strokeWidth="1.6" strokeDasharray="3 4" />
      <path d="M58 20 L86 84" stroke={INK} strokeWidth="3" />
      <ellipse cx="60" cy="24" rx="2" ry="4.5" transform="rotate(-24 60 24)" fill={CREAM} stroke={INK} strokeWidth="1.4" />
      <path d="M61 25 C 50 40 82 52 66 70 C 56 82 40 80 36 94" stroke={trim} strokeWidth="2.2" />
    </g>
  );
}

const DRAW = {
  suit: (c) => (
    <>
      <Legs c={PALETTE.salwar} top={52} len={62} waist={15} hem={7} bulge={6} crotch={18} cuff />
      <Top c={c} len={70} flare={6} sleeve={30} slits dots />
    </>
  ),
  kameez: (c) => <Top c={c} len={96} flare={5} sleeve={40} slits neck={12} />,
  kurti: (c) => <Top c={c} len={62} flare={7} sleeve={24} neck={8} placket />,
  salwar: (c) => <Legs c={c} waist={22} hem={7} gap={3} bulge={12} crotch={36} cuff nada />,
  patiala: (c) => <Legs c={c} waist={24} hem={6} gap={4} bulge={18} crotch={34} cuff nada pleats />,
  farshi_salwar: (c) => <Farshi c={c} />,
  churidar: (c) => <Legs c={c} waist={16} hem={5} gap={3} bulge={3} crotch={26} rings nada />,
  pant: (c) => <Legs c={c} waist={16} hem={10} gap={2} crotch={30} crease />,
  palazzo: (c) => <Legs c={c} waist={18} hem={24} gap={1} bulge={-6} crotch={34} crease cuff />,
  lehenga: (c) => <Lehenga c={c} />,
  blouse: (c) => <Top c={c} len={32} flare={0} sleeve={16} neck={14} dots />,
  choli: (c) => (
    <>
      <Top c={c} len={24} flare={-1} sleeve={10} neck={16} dots />
      <path d="M50 37 q-4 10 -10 14 M50 37 q4 10 10 13" stroke={c[2]} strokeWidth="2" />
      <circle cx="40" cy="51" r="2.2" fill={c[2]} stroke={INK} strokeWidth="1" />
      <circle cx="60" cy="50" r="2.2" fill={c[2]} stroke={INK} strokeWidth="1" />
    </>
  ),
  anarkali: (c) => <Top c={c} len={98} flare={30} sleeve={40} neck={12} waistSeam pleats={7} />,
  gown: (c) => (
    <>
      <Top c={c} len={102} flare={36} sleeve={0} neck={14} waistSeam pleats={5} />
      <path d="M36 12 L40 4 M64 12 L60 4" stroke={INK} strokeWidth="2.2" />
    </>
  ),
  sharara: (c) => <FlaredLegs c={c} />,
  gharara: (c) => <FlaredLegs c={c} band />,
  dupatta: (c) => <Dupatta c={c} />,
  other: (c) => <OtherPart c={c} />,
};

export default function PartArt({ part, className, animate = false }) {
  const draw = DRAW[part] || DRAW.other;
  const colors = PALETTE[part] || PALETTE.other;
  return (
    <svg
      viewBox="0 0 100 120"
      className={className}
      aria-hidden="true"
      focusable="false"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g className={animate ? "part-sway" : "part-sway-hover"}>{draw(colors)}</g>
    </svg>
  );
}
