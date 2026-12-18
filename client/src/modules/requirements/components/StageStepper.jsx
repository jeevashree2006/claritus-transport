/**
 * Horizontal 8-stage progress bar. Done stages are ticked, the current one is highlighted.
 * On phones the eight steps would scroll sideways and hide the current one, so there it shows a short summary
 * ("Step 4 of 8: Rate approval") with a progress bar instead.
 */
import { Check } from 'lucide-react';
import { STAGES } from '../config/stages';
import './StageStepper.css';

export default function StageStepper({ currentStage, status = 'open' }) {
  const stateOf = (stage) =>
    stage.no < currentStage ? 'done' : stage.no === currentStage && status !== 'cancelled' ? 'current' : 'todo';
  const doneCount = STAGES.filter((s) => stateOf(s) === 'done').length;
  const current = STAGES.find((s) => stateOf(s) === 'current');
  const cancelledAt = STAGES.find((s) => s.no === currentStage);
  const summary =
    status === 'cancelled'
      ? `Cancelled at step ${currentStage}${cancelledAt ? `: ${cancelledAt.label}` : ''}`
      : current
        ? `Step ${current.no} of ${STAGES.length}: ${current.label}`
        : `All ${STAGES.length} steps done`;

  return (
    <nav className="stepper-wrap" aria-label="Requirement progress">
      <div className="stepper-summary">
        <p className="stepper-summary__text">{summary}</p>
        <div
          className="stepper-summary__bar"
          role="progressbar"
          aria-label="Steps done"
          aria-valuemin={0}
          aria-valuemax={STAGES.length}
          aria-valuenow={doneCount}
          aria-valuetext={`${doneCount} of ${STAGES.length} steps done`}
        >
          <span style={{ width: `${(doneCount / STAGES.length) * 100}%` }} />
        </div>
        <span
          className="stepper-summary__truck truck-icon"
          aria-hidden="true"
          style={{ left: `${(doneCount / STAGES.length) * 100}%` }}
        />
        <p className="stepper-summary__hint">{doneCount} of {STAGES.length} done{current ? `. Next: ${current.hint}` : ''}</p>
      </div>
      <ol className="stepper">
        {STAGES.map((stage) => {
          // A cancelled requirement has no next step: the stage it stopped at is shown as not done.
          const state = stateOf(stage);
          return (
            <li
              key={stage.key}
              className={`stepper__step stepper__step--${state}`}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className="stepper__dot" aria-hidden="true">
                {state === 'done' ? <Check size={14} strokeWidth={3} /> : stage.no}
              </span>
              <span className="stepper__label">{stage.label}</span>
              <span className="stepper__hint">{stage.hint}</span>
              <span className="sr-only">
                {state === 'done' ? ' (done)' : state === 'current' ? ' (next step)' : ' (not started)'}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
