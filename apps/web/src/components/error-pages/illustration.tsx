// Each symbol sits on the same minute dial as the AegisLease key.
// Compound paths keep the dial and its reflections independent of icon fonts.
const symbols = {
  missing: "M-121-68A92 92 0 1 0 31 24H75L68 6 83-5 72-24H31A92 92 0 0 0-33-89L-47-23Z M-54 0a28 28 0 1 1-56 0 28 28 0 1 1 56 0Z M103-24H166V22H140V4H121V24H99L108 5 96-6Z",
  page: "M-4-116A116 116 0 0 0-116-5L-146-5-95 47-43-5H-74A74 74 0 0 1-4-74Z M4 116A116 116 0 0 0 116 5H146L95-47 43 5H74A74 74 0 0 1 4 74Z",
  app: "M-48-105A116 116 0 1 0 48-105L48-58A75 75 0 1 1-48-58Z M-19-140H19V-8A19 19 0 0 1-19-8Z",
  console: "M-102-79a102 35 0 1 0 204 0 102 35 0 1 0-204 0Z M-102-51C-65-21 65-21 102-51V-9C74 15-74 15-102-9Z M-102 9C-67 32 67 32 102 9V51C68 81-68 81-102 51Z M-102 69C-65 99 65 99 102 69V84C102 131-102 131-102 84Z",
};

// Small pieces of the key suspended in the break between the two halves.
const fragments = "M81-31h10v10H81z M82-15h6v6h-6z M91 2h6v6h-6z M81 14h10v10H81z M94 33h5v5h-5z M70 38h6v6h-6z M89 53h3v3h-3z M99-49h6v6h-6z M74-62h4v4h-4z";

export function Illustration({ kind }: { kind: keyof typeof symbols }) {
  const key = kind === "missing";
  const id = `dial-${kind}`;
  const paint = (name: string) => `url(#${id}-${name})`;

  return (
    <svg viewBox="-250 -250 500 500" fill="none" focusable="false">
      <defs>
        <linearGradient id={`${id}-glass`} x1="0" y1="0" x2={key ? ".85" : ".55"} y2="1">
          <stop stopColor="#b9ffff" />
          <stop offset=".19" stopColor="#39e2d7" />
          <stop offset=".45" stopColor="#248ce7" />
          <stop offset=".76" stopColor="#3b53ce" />
          <stop offset="1" stopColor="#171c55" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x2=".2" y2="1">
          <stop stopColor="#e5ffff" />
          <stop offset=".53" stopColor="#70bfff" />
          <stop offset="1" stopColor="#6372f7" />
        </linearGradient>
        <linearGradient id={`${id}-gold`} x2="1" y2=".8">
          <stop stopColor="#fff2bf" />
          <stop offset=".65" stopColor="#faac47" />
          <stop offset="1" stopColor="#c46010" />
        </linearGradient>
        <pattern id={`${id}-lines`} width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0V4" stroke="#020c29" strokeOpacity=".32" strokeWidth="1.5" />
        </pattern>
        <path id={`${id}-symbol`} d={symbols[kind]} fillRule="evenodd" />
      </defs>
      <g stroke="#91c4ff">
        <circle r="216" strokeOpacity=".12" />
        <circle r="174" strokeOpacity=".24" strokeDasharray="2 6" />
        <circle r="194" strokeWidth="6" strokeOpacity=".42" pathLength="240" strokeDasharray=".18 .82" />
        <circle r="191" strokeWidth="12" strokeOpacity=".82" pathLength="60" strokeDasharray=".075 .925" />
        <circle r="202" strokeWidth="1.5" strokeOpacity=".8" pathLength="60" strokeDasharray="9 51" transform="rotate(-142)" />
        <path d="M-226 0H-204M226 0H204M0 226V204M0-226V-204" strokeOpacity=".65" />
        <path d="M-228-10V10M228-10V10M-10-228H10M-10 228H10" strokeOpacity=".22" />
      </g>
      <g transform="rotate(42)">
        <circle cy="-216" r="4" fill="#faac47" />
        <circle cy="-216" r="9" stroke="#faac47" strokeOpacity=".35" />
      </g>
      <g transform={key ? "rotate(45)" : undefined} strokeLinejoin="round">
        <use href={`#${id}-symbol`} y="8" fill="#101e51" stroke="#3858a2" />
        <use href={`#${id}-symbol`} fill={paint("glass")} stroke={paint("edge")} strokeWidth="2" />
        <use href={`#${id}-symbol`} fill={paint("lines")} />
        {key && <>
          <path d="M-45-36-115-83A106 106 0 0 1-32-101Z" fill={paint("gold")} stroke="#ffe5a2" />
          <path d={fragments} fill={paint("glass")} stroke="#85bfff" strokeWidth=".7" />
        </>}
      </g>
    </svg>
  );
}
