/** The outer scale is shared with the static dial so the two layers align at any size. */
export function MinuteKey({ translucent = false }: { translucent?: boolean }) {
  return (
    <svg aria-hidden="true" className="h-full w-full" viewBox="0 0 560 458" fill="none">
      <defs>
        <linearGradient id="minute-gleam">
          <stop stopColor="white" stopOpacity="0"/>
          <stop offset=".54" stopColor="white" stopOpacity=".38"/>
          <stop offset="1" stopColor="white" stopOpacity="0"/>
        </linearGradient>
        <clipPath id="minute-metal"><use href="#minute-key" clipRule="evenodd"/></clipPath>
        <linearGradient id="minute-face" x1="0.17" y1="0" x2=".76" y2=".84">
          <stop stopColor="#ffffff"/><stop offset=".23" stopColor="#ceced1"/>
          <stop offset=".54" stopColor="#85858b"/><stop offset=".87" stopColor="#39393d"/><stop offset="1" stopColor="#a2a2a7"/>
        </linearGradient>
        <linearGradient id="minute-edge" x2="1" y2=".3">
          <stop stopColor="#606063"/><stop offset=".24" stopColor="#303033"/><stop offset=".4" stopColor="#6e6e71"/>
          <stop offset=".54" stopColor="#2e2e31"/><stop offset=".74" stopColor="#5c5c5f"/><stop offset="1" stopColor="#212124"/>
        </linearGradient>
        <linearGradient id="minute-rim" x1="0" x2=".53" y1="0" y2="1">
          <stop stopColor="#fbfbfe"/><stop offset=".6" stopColor="#b8b8bb"/><stop offset="1" stopColor="#a0a0a3"/>
        </linearGradient>
        <linearGradient id="minute-gold" x1="0" x2=".72" y2=".89">
          <stop stopColor="#fff9e9"/><stop offset=".4" stopColor="#d3c5ae"/><stop offset="1" stopColor="#9e876a"/>
        </linearGradient>
        <path id="minute-key" fillRule="evenodd" d="M37 7A25 25 0 1 0 49 52l14 15 11-11-7-7-6 6-5-5 4-4-7-7A25 25 0 0 0 37 7ZM30 20a7 7 0 1 1 0 14 7 7 0 0 1 0-14Z"/>
        <path id="minute-bit" d="M38 4a28 28 0 0 1 22 15L39 30Z"/>
        <pattern id="minute-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path stroke="#f5f5f8" strokeOpacity=".8" strokeWidth=".22" d="M0 0v3"/>
        </pattern>
      </defs>
      <g transform="translate(160 114) scale(3)">
        <g className="key-body">
          <use href="#minute-key" y="6" fill="#0c0c0f" opacity={translucent ? .3 : .8}/>
          <g fill="url(#minute-edge)" opacity={translucent ? .43 : 1} stroke="#4d4d50" strokeWidth=".34">
            <use href="#minute-key" y="4"/><use href="#minute-key" y="3"/><use href="#minute-key" y="2"/><use href="#minute-key" y="1"/>
          </g>
          <use href="#minute-key" fill="url(#minute-face)"
            fillOpacity={translucent ? .39 : 1}
            stroke={translucent ? "white" : "url(#minute-rim)"} strokeWidth={translucent ? .24 : .56}/>
          <use href="#minute-key" fill="url(#minute-hatch)" opacity={translucent ? .48 : 1}/>
          <path d="M32 10A22 22 0 1 0 45 50" stroke="#f3f3f6" strokeWidth=".36" opacity=".65"/>
          <path d="M47 45l17 17" stroke="#dddde0" strokeWidth=".56"/>
          <circle cx="30" cy="27" r="9" stroke="#f1f1f4" strokeWidth=".45"/>
          <g clipPath="url(#minute-metal)">
            <g className="reflection" transform="translate(-52 0)">
              <rect width="21" height="84" x="0" y="-6" transform="skewX(-18)" fill="url(#minute-gleam)"/>
            </g>
          </g>
          <g className="minute-bit">
            <use href="#minute-bit" y="3" fill="#5c513f"/><use href="#minute-bit" y="1.5" fill="#837463"/>
            <use href="#minute-bit" fill="url(#minute-gold)" stroke="#e5e5e8" strokeWidth=".52"/>
          </g>
        </g>
      </g>
    </svg>
  );
}
