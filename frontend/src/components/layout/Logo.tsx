import Link from "next/link";
import { cn } from "@/lib/cn";

export function Logo({
  className,
  href = "/",
  inverse = false,
  compact = false,
}: {
  className?: string;
  href?: string;
  inverse?: boolean;
  compact?: boolean;
}) {
  return (
    <Link href={href} className={cn("flex shrink-0 items-center", compact ? "gap-2.5" : "gap-3", className)}>
      <span
        className={cn(
          "relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#0E1A28] ring-1 ring-[#21C7D9]/55 shadow-glow",
          compact ? "h-9 w-9 sm:h-10 sm:w-10" : "h-12 w-12"
        )}
      >
        <img
          src="/logo-circle.webp"
          alt="CrisisTwin AI logo"
          width={48}
          height={48}
          decoding="async"
          className="h-full w-full rounded-full object-cover"
        />
      </span>
      <span className="leading-none">
        <span
          className={cn(
            "block font-extrabold tracking-tight",
            compact ? "text-[13px] sm:text-[15px]" : "text-base",
            inverse ? "text-[#EDF5FA]" : "text-ct-text"
          )}
        >
          CRISISTWIN<span className="text-cyan-600 dark:text-[#21C7D9]"> AI</span>
        </span>
        <span
          className={cn(
            "mt-0.5 block font-semibold uppercase tracking-[.14em]",
            compact ? "text-[9px] sm:text-[10px]" : "text-[10px]",
            inverse ? "text-slate-300" : "text-ct-muted"
          )}
        >
          Balochistan
        </span>
      </span>
    </Link>
  );
}
