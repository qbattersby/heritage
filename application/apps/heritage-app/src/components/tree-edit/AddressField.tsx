/* Modified 2026-12-26 for the private family browser. AGPL-3.0-only. */
// Enter addresses locally. Never send fragments of a private record to a geocoder.
export function AddressField({ value, onChange, placeholder, className }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return <input value={value} aria-label={placeholder} placeholder={placeholder}
    className={className} autoComplete="off" onChange={e => onChange(e.target.value)} />;
}
