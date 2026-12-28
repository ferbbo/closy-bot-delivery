/** Closy, as a message that arrives. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 44 44" className={className} aria-hidden="true">
      <path
        d="M22 3C11.5 3 3 11 3 21c0 4 1.3 7.5 3.5 10.5L4 41l9.8-2.7C16.3 39.4 19 40 22 40c10.5 0 19-8.2 19-19S32.5 3 22 3Z"
        className="fill-call"
      />
      <path
        d="M29 15.5a9 9 0 1 0 0 12"
        fill="none"
        className="stroke-rail"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}
