/** Shown the moment you open another screen, until its data arrives. */
export default function Loading() {
  return (
    <div className="page loading" role="status">
      <i className="spinner" aria-hidden="true" />
      Loading…
    </div>
  );
}
