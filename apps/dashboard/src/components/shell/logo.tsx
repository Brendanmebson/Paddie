export const Logo = () => (
  <span className="inline-flex items-center gap-2">
    <svg viewBox="0 0 64 64" aria-hidden="true" className="size-5">
      <rect width="64" height="64" rx="14" className="fill-accent" />
      <g fill="none" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className="stroke-on-accent">
        <path d="M14 52V12h20a16 16 0 0 1 0 32" />
        <path d="M24 52V22h10a6 6 0 0 1 0 12" strokeOpacity="0.6" />
      </g>
    </svg>
    <svg viewBox="0 0 87 20" role="img" aria-label="PADDIE" className="h-3 w-auto">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M1.5 18V2h5a4.5 4.5 0 0 1 0 9h-5M15 18l6-16 6 16M17.3 12.5h7.4M33 2v16h4a8 8 0 0 0 0-16zM51 2v16h4a8 8 0 0 0 0-16zM70 2v16M86 2h-9v16h9M77 10h8"
      />
    </svg>
  </span>
);
