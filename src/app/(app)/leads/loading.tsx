/** Loading: the table's shape in quiet grey, no shimmer or animation. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading leads">
      <div className="mb-5 h-6 w-24 rounded-[var(--radius-control)] bg-surface-2" />
      <div className="mb-4 h-4 w-80 max-w-full rounded-[var(--radius-control)] bg-surface-2" />
      <ul className="border-t border-rule">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="flex items-center gap-4 border-b border-rule py-3.5">
            <span className="h-4 w-24 rounded-[var(--radius-control)] bg-surface-2" />
            <span className="h-4 w-40 rounded-[var(--radius-control)] bg-surface-2" />
            <span className="h-4 flex-1 rounded-[var(--radius-control)] bg-surface-2 max-md:hidden" />
            <span className="h-4 w-16 rounded-[var(--radius-control)] bg-surface-2" />
          </li>
        ))}
      </ul>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
