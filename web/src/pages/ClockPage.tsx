import { useClock, useMoveClock } from "../api/queries";
import { PageHeader } from "../components/PageHeader";
import { StateMessage } from "../components/StateMessage";
import { formatDateTime } from "../lib/format";

const STEPS = [
  { label: "1 hour", step: { hours: 1 } },
  { label: "1 day", step: { days: 1 } },
  { label: "7 days", step: { days: 7 } },
  { label: "21 days", step: { days: 21 } },
];

// Manager only, and only in a test build: moves the portal's own clock
// forward so reminders and deadlines can be tried without waiting.
export function ClockPage() {
  const clock = useClock();
  const move = useMoveClock();

  return (
    <>
      <PageHeader
        title="Test clock"
        subtitle="Move the portal's time forward to try reminders and deadlines without waiting. For testing only."
      />
      <div className="panel">
        {move.error && (
          <div className="alert alert-danger" role="alert">
            The clock was not moved. {move.error.message}
          </div>
        )}
        {move.data && !move.error && (
          <div className="alert alert-success" role="status">
            {move.data.jobsRun === undefined
              ? "The clock is back on real time."
              : move.data.jobsRun === 0
                ? "The clock was moved. No reminder or deadline was due."
                : `The clock was moved. ${move.data.jobsRun} background ${move.data.jobsRun === 1 ? "job" : "jobs"} ran (reminders or closings).`}
          </div>
        )}
        {!clock.data ? (
          <StateMessage>Loading</StateMessage>
        ) : (
          <>
            <dl className="details">
              <dt>Portal time</dt>
              <dd>{formatDateTime(clock.data.now)}</dd>
              <dt>Compared with real time</dt>
              <dd>{clock.data.offsetMs === 0 ? "The same" : `${aheadBy(clock.data.offsetMs)} ahead`}</dd>
            </dl>
            <div className="step step-top">
              <div>
                <div className="step-title">Move forward by</div>
                <div className="step-text">
                  A reminder goes out 24 hours before an RFQ's deadline. At the deadline the RFQ closes.
                </div>
              </div>
              <div className="step-actions">
                {STEPS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className="btn"
                    disabled={move.isPending}
                    onClick={() => move.mutate(s.step)}
                  >
                    {s.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn"
                  disabled={move.isPending || clock.data.offsetMs === 0}
                  onClick={() => move.mutate("reset")}
                >
                  Back to real time
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function aheadBy(ms: number): string {
  const hours = Math.round(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  const d = days ? `${days} ${days === 1 ? "day" : "days"}` : "";
  const h = rest ? `${rest} ${rest === 1 ? "hour" : "hours"}` : "";
  return [d, h].filter(Boolean).join(" and ") || "Less than an hour";
}
