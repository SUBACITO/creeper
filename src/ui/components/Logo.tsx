export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <rect width="16" height="16" rx="3" fill="#5fbf72" />
      <path d="M3 4h3v3H3zM10 4h3v3h-3zM6 7h4v2h1v4H9v-2H7v2H5V9h1z" fill="#151515" />
    </svg>
  );
}
