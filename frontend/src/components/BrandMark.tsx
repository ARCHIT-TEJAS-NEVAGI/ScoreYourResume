interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
}

export function BrandMark({ size = 'md' }: BrandMarkProps) {
  const dims =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-12 h-12' : 'w-9 h-9';

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`${dims} shrink-0 drop-shadow-[0_2px_4px_rgba(22,22,20,0.16)]`}
    >
      <rect width="64" height="64" rx="14" fill="#161614" />
      <rect
        x="4"
        y="4"
        width="56"
        height="56"
        rx="11"
        stroke="#C24124"
        strokeWidth="2"
        strokeOpacity="0.55"
      />
      <path
        d="M19 14H36L46 24V49C46 50.6569 44.6569 52 43 52H19C17.3431 52 16 50.6569 16 49V17C16 15.3431 17.3431 14 19 14Z"
        fill="#FAF6EE"
      />
      <path d="M36 14L46 24H39C37.3431 24 36 22.6569 36 21V14Z" fill="#E6DEC8" />
      <rect x="22" y="29" width="16" height="2.6" rx="1.3" fill="#161614" fillOpacity="0.72" />
      <rect x="22" y="35" width="12" height="2.6" rx="1.3" fill="#161614" fillOpacity="0.4" />
      <circle cx="44" cy="44" r="11" fill="#C24124" stroke="#161614" strokeWidth="2.5" />
      <path
        d="M39.5 44.2L42.6 47.2L48.7 41.1"
        stroke="#FAF6EE"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
