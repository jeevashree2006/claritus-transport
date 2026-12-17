/**
 * Full-page animated background for the sign-in screen (decorative): a dusk sky with a rotating recycling
 * emblem, a route pulsing from Chennai to Bengaluru, a city and recycling plant with rising smoke, and
 * trucks carrying paper bales along a two-lane road. Pure SVG + CSS: no video file, loads instantly.
 * Everything stops moving when the visitor has asked for reduced motion (see LoginPage.css).
 */

// A fixed skyline (same every time, no randomness at render): [x, width, height]
const BUILDINGS = (() => {
  const out = [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  let x = -10;
  while (x < 1610) {
    const w = 34 + Math.round(rnd() * 56);
    const h = 36 + Math.round(rnd() * 120);
    out.push([x, w, h]);
    x += w + 2 + Math.round(rnd() * 6);
  }
  return out;
})();

// A few lit windows that twinkle: [x, y, delay]
const WINDOWS = BUILDINGS.filter((_, i) => i % 3 === 0).flatMap(([x, w, h], i) => [
  [x + 8, 220 - h + 14, (i % 5) * 0.8],
  [x + Math.max(14, w - 14), 220 - h + 30, ((i + 2) % 5) * 0.9],
]);

const STARS = [[6, 7], [14, 18], [22, 6], [31, 14], [39, 5], [47, 11], [55, 4], [63, 15], [71, 7], [79, 12], [86, 5], [93, 16], [10, 30], [44, 24], [68, 27], [90, 29]];

/** Shared paint for the trucks (defined once, used by every truck). */
function TruckDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <linearGradient id="lt-trailer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#e6ebf2" />
          <stop offset="1" stopColor="#b8c2d2" />
        </linearGradient>
        <linearGradient id="lt-cab-a" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffc24d" />
          <stop offset="1" stopColor="#e08a0b" />
        </linearGradient>
        <linearGradient id="lt-cab-b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5aa2ff" />
          <stop offset="1" stopColor="#1f5fd1" />
        </linearGradient>
        <linearGradient id="lt-glass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d8f1ff" />
          <stop offset="0.5" stopColor="#7fb6d6" />
          <stop offset="1" stopColor="#3d6f94" />
        </linearGradient>
        <linearGradient id="lt-beam" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff3b0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff3b0" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** A lorry facing right: Claritas trailer, cab-over cab, headlight beam. `className` sets speed, lane and cab colour. */
function Truck({ className }) {
  return (
    <svg className={`login-truck ${className}`} viewBox="0 0 300 84" aria-hidden="true">
      <ellipse cx="140" cy="77" rx="128" ry="3.5" className="login-truck__shadow" />
      <polygon points="256,40 300,30 300,62 256,48" fill="url(#lt-beam)" className="login-truck__beam" />

      {/* trailer */}
      <rect x="4" y="8" width="174" height="50" rx="3" fill="url(#lt-trailer)" />
      <rect x="4" y="8" width="174" height="4" rx="2" fill="#fff" opacity="0.7" />
      <rect x="4" y="41" width="174" height="7" fill="#f59e0b" />
      <rect x="4" y="48" width="174" height="1.5" fill="#b45309" opacity="0.6" />
      <text x="90" y="31" textAnchor="middle" className="login-truck__brand">CLARITAS</text>
      <text x="90" y="37.5" textAnchor="middle" className="login-truck__sub">RECYCLERS · WASTE MANAGEMENT</text>
      <path d="M58 8 v33 M120 8 v33" stroke="#9aa6b8" strokeWidth="0.8" fill="none" />
      <rect x="2" y="50" width="3.5" height="6" rx="1" fill="#ef4444" />

      {/* chassis, fuel tank */}
      <rect x="2" y="58" width="256" height="6" rx="2" className="login-truck__chassis" />
      <rect x="150" y="60" width="26" height="9" rx="4" fill="#9aa6b8" />
      <rect x="150" y="60" width="26" height="3" rx="1.5" fill="#e5e9f0" opacity="0.8" />

      {/* cab-over cab */}
      <rect x="176" y="7" width="3.5" height="36" rx="1.5" fill="#6b7686" />
      <rect x="184" y="7" width="58" height="9" rx="3.5" className="login-truck__roof" />
      <path d="M182 14 H238 Q246 14 248.5 22 L255 52 Q256 58 256 64 H182 Z" className="login-truck__cab" />
      <path d="M214 19 H236 Q241 19 243 25 L246.5 41 H214 Z" fill="url(#lt-glass)" />
      <path d="M219 19 L212 41 H216 L224 19 Z" fill="#fff" opacity="0.25" />
      <path d="M188 20 H209 V41 H188 Z" fill="url(#lt-glass)" />
      <path d="M211.5 17 V62" stroke="#00000040" strokeWidth="1" fill="none" />
      <rect x="203" y="47" width="6" height="2.5" rx="1" fill="#00000055" />
      <rect x="179" y="23" width="4" height="13" rx="1.5" fill="#111827" />
      <rect x="244" y="44" width="10" height="14" rx="2" fill="#1f2937" />
      <path d="M245 47 h8 M245 51 h8 M245 55 h8" stroke="#9ca3af" strokeWidth="0.9" />
      <rect x="246" y="38.5" width="8.5" height="5" rx="1.5" fill="#fff8c9" />
      <rect x="241" y="58" width="20" height="6.5" rx="2.5" fill="#cbd5e1" />

      {/* wheel arches, mud flaps, wheels */}
      {[36, 58, 196, 236].map((cx) => (
        <path key={`arch${cx}`} d={`M${cx - 14} 64 a14 14 0 0 1 28 0 z`} fill="#0b1220" />
      ))}
      <rect x="68" y="62" width="3.5" height="12" rx="1" fill="#0b1220" />
      <rect x="170" y="62" width="3.5" height="12" rx="1" fill="#0b1220" />
      {[36, 58, 196, 236].map((cx) => (
        <g key={cx} className="login-truck__wheel" style={{ transformOrigin: `${cx}px 66px` }}>
          <circle cx={cx} cy="66" r="10.5" className="login-truck__tyre" />
          <circle cx={cx} cy="66" r="6" className="login-truck__rim" />
          <circle cx={cx} cy="66" r="2" className="login-truck__hub" />
          <path d={`M${cx - 5.5} 66 h11 M${cx} 60.5 v11`} className="login-truck__spoke" />
        </g>
      ))}
    </svg>
  );
}

export default function LoginScene() {
  return (
    <div className="login-scene" aria-hidden="true">
      <TruckDefs />
      <div className="login-sky" />
      <div className="login-glow" />

      {STARS.map(([x, y], i) => (
        <span key={i} className="login-star" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${(i % 6) * 0.7}s` }} />
      ))}

      {/* the recycling emblem, turning slowly */}
      <svg className="login-emblem" viewBox="-60 -60 120 120">
        <g fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round">
          {[0, 120, 240].map((deg) => (
            <g key={deg} transform={`rotate(${deg})`}>
              <path d="M0 -44 A44 44 0 0 1 38.1 22" />
              <path d="M47.6 27.5 L31.1 34.1 L28.6 16.5 Z" fill="currentColor" strokeWidth="2" />
            </g>
          ))}
        </g>
      </svg>

      {/* Chennai -> Bengaluru */}
      <svg className="login-route" viewBox="0 0 480 110" preserveAspectRatio="xMidYMid meet">
        <path id="login-route" d="M44 82 C 150 6, 330 6, 436 82" className="login-route__path" />
        <circle cx="44" cy="82" r="5" className="login-route__dot" />
        <circle cx="436" cy="82" r="5" className="login-route__dot" />
        <text x="44" y="102" textAnchor="middle" className="login-route__label">CHENNAI</text>
        <text x="436" y="102" textAnchor="middle" className="login-route__label">BENGALURU</text>
        <circle r="6" className="login-route__pulse">
          <animateMotion dur="7s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear">
            <mpath href="#login-route" />
          </animateMotion>
        </circle>
      </svg>

      <div className="login-cloud login-cloud--a" />
      <div className="login-cloud login-cloud--b" />
      <div className="login-cloud login-cloud--c" />

      {/* city and recycling plant */}
      <svg className="login-city" viewBox="0 0 1600 220" preserveAspectRatio="xMidYMax slice">
        {BUILDINGS.map(([x, w, h], i) => (
          <rect key={i} x={x} y={220 - h} width={w} height={h} className="login-city__block" />
        ))}
        {WINDOWS.map(([x, y, d], i) => (
          <rect key={i} x={x} y={y} width="5" height="7" className="login-city__window" style={{ animationDelay: `${d}s` }} />
        ))}
        <g className="login-plant">
          <rect x="1090" y="120" width="230" height="100" />
          <rect x="1120" y="60" width="20" height="62" />
          <rect x="1176" y="40" width="20" height="82" />
          <rect x="1070" y="150" width="30" height="70" />
          {[0, 1, 2].map((i) => (
            <circle key={`a${i}`} cx="1130" cy="56" r="11" className="login-puff" style={{ animationDelay: `${i * 2.3}s` }} />
          ))}
          {[0, 1, 2].map((i) => (
            <circle key={`b${i}`} cx="1186" cy="36" r="12" className="login-puff" style={{ animationDelay: `${i * 2.3 + 1.1}s` }} />
          ))}
        </g>
        <path d="M0 196 Q 260 150 520 188 T 1040 184 T 1600 176 V 220 H0 Z" className="login-city__hill" />
      </svg>

      <div className="login-road">
        <div className="login-road__asphalt" />
        <div className="login-road__lane" />
        <Truck className="login-truck--a" />
        <Truck className="login-truck--b" />
        <Truck className="login-truck--c" />
      </div>
    </div>
  );
}
