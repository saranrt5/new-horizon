import { TopBar } from "../top-bar";
import { Runs } from "./runs";

export const dynamic = "force-dynamic";
// Retry now runs the tailoring job inside this page's function.
export const maxDuration = 60;

/** Kept for old links; the menu now opens runs inside Settings. */
export default function RunsPage() {
  return (
    <>
      <TopBar title="Runs" />
      <div className="page">
        <Runs />
      </div>
    </>
  );
}
