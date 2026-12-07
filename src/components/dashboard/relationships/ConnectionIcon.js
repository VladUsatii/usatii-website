export function ConnectionIcon({ className = "h-4 w-4" }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <circle cx="5" cy="6" r="2.5" />
    <circle cx="19" cy="6" r="2.5" />
    <circle cx="12" cy="18" r="2.5" />
    <path d="M5 8.5v1c0 3.5 7 2.5 7 6M19 8.5v1c0 3.5-7 2.5-7 6" />
  </svg>;
}
