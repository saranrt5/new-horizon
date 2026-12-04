import { BOARD, STALE_DAYS, type Card } from "@/lib/tracking/board";

/** Interviews pipeline: applications after Submit, by lane, with days in stage. No weekly target (Saran, 12-04). */
export function InterviewBoard({ cards }: { cards: Card[] }) {
  return (
    <section className="panel" aria-labelledby="board-h">
      <div className="panel-head">
        <h2 id="board-h">Interview pipeline</h2>
        <span>{cards.length} active</span>
      </div>
      <div className="board">
        {BOARD.map(([lane, label]) => {
          const mine = cards.filter((c) => c.lane === lane);
          return (
            <div key={lane} className="lane">
              <h3>
                {label} <span className="muted">{mine.length}</span>
              </h3>
              {mine.map((c) => (
                <div key={c.id} className="card">
                  <b>{c.company}</b>
                  <span className="muted">{c.title}</span>
                  <small className={c.days >= STALE_DAYS ? "amber" : "muted"}>
                    {c.status === "confirmed" ? "Receipt in · " : ""}
                    {c.days === 0 ? "today" : `${c.days} d in stage`}
                    {c.days >= STALE_DAYS && lane === "waiting" ? " · follow up" : ""}
                  </small>
                </div>
              ))}
              {mine.length ? null : <p className="muted">None yet</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
