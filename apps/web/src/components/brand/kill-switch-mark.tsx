import { useId } from "react";

// Minute Key outline from src/app/icon.svg (key ring + shaft with teeth).
const KEY_PATH =
  "M37 7A25 25 0 1 0 49 52l14 15 11-11-7-7-6 6-5-5 4-4-7-7A25 25 0 0 0 37 7ZM30 20a7 7 0 1 1 0 14 7 7 0 0 1 0-14Z";
const BIT_PATH = "M38 4a28 28 0 0 1 22 15L39 30Z";
// Jagged fracture across the shaft, roughly perpendicular to it.
const CRACK = "20,80 44,56 46,48 54,48 56,40 80,20";

/**
 * Kill switch mark: the Minute Key broken in two. Uses currentColor, so it
 * takes the danger color of whatever button holds it. The two halves part
 * further when an ancestor with the `group` class is hovered or focused.
 */
export function KillSwitchMark({
  className = "h-4 w-4",
  shards = false,
}: {
  className?: string;
  /** Small fragments at the break; only legible at 28px and above. */
  shards?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const part = "transition-transform duration-200 ease-[var(--al-ease)] motion-reduce:transition-none";
  return (
    <svg viewBox="0 0 80 80" className={className} fill="none" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={`${id}-ring`}>
          <polygon points={`0,0 80,0 ${CRACK.split(" ").reverse().join(" ")} 0,80`} />
        </clipPath>
        <clipPath id={`${id}-shaft`}>
          <polygon points={`${CRACK} 80,80`} />
        </clipPath>
      </defs>
      <g
        clipPath={`url(#${id}-ring)`}
        className={`${part} -translate-x-[3px] -translate-y-[3px] group-hover:-translate-x-[5px] group-hover:-translate-y-[5px] group-focus-visible:-translate-x-[5px] group-focus-visible:-translate-y-[5px]`}
      >
        <path fillRule="evenodd" fill="currentColor" d={KEY_PATH} />
        <path fill="currentColor" opacity={0.55} d={BIT_PATH} />
      </g>
      <g
        clipPath={`url(#${id}-shaft)`}
        className={`${part} [transform-box:view-box] origin-[50px_50px] translate-x-[7px] translate-y-[7px] rotate-[14deg] group-hover:translate-x-[11px] group-hover:translate-y-[11px] group-hover:rotate-[24deg] group-focus-visible:translate-x-[11px] group-focus-visible:translate-y-[11px] group-focus-visible:rotate-[24deg]`}
      >
        <path fillRule="evenodd" fill="currentColor" d={KEY_PATH} />
      </g>
      {shards && (
        <g fill="currentColor">
          <polygon points="51,44 57,41 55,49" />
          <polygon points="40,56 45,53 45,59" />
          <polygon points="60,35 64,34 62,40" />
        </g>
      )}
    </svg>
  );
}
