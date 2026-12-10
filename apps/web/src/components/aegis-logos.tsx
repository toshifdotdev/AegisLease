import Image from "next/image";

export function AegisLogoMark({
  className = "h-5 w-5",
}: {
  className?: string;
}) {
  return (
    <Image
      src="/icon.svg"
      alt=""
      width={80}
      height={80}
      className={className}
      unoptimized
      loading="eager"
    />
  );
}
