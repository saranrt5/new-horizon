"use client";

/** Shown inside the app shell when a screen fails to load (for example, the database did not answer). */
export default function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="page">
      <div className="notice warn" role="alert">
        <h1>This screen did not load</h1>
        <p>
          The data behind it could not be read just now, usually because the database or an AI service did not answer. Nothing you
          approved or submitted was changed.
        </p>
        {error.digest ? <p className="muted mono">Reference {error.digest} (in the Vercel logs)</p> : null}
        <p>
          <button type="button" className="button primary" onClick={reset}>
            Try again
          </button>
        </p>
      </div>
    </div>
  );
}
