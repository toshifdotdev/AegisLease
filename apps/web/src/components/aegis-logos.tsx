import React from "react";

/**
 * Official AegisLease Brand Mark ("A-Evaporate")
 * Slanted solid titanium blade dissolving into time-sliced horizontal lease bars.
 */
export function AegisLogoMark({
  className = "h-5 w-5",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path d="M14.5 3.5H19.2L9.8 28.5H5L14.5 3.5Z" fill="#FFFFFF" />
      <rect x="17.5" y="10" width="5.4" height="2.6" rx="0.7" fill="#FFFFFF" />
      <rect x="18.8" y="14.5" width="6.6" height="2.6" rx="0.7" fill="#B4B4BE" />
      <rect x="13.8" y="19" width="12.8" height="2.7" rx="0.7" fill="#E4E4E7" />
      <rect x="21.5" y="23.5" width="5.5" height="2.6" rx="0.7" fill="#5E5E6A" />
    </svg>
  );
}
