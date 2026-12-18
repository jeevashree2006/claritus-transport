/**
 * Extra filters for the Requirements list: stage, vehicle, transporter and a loading-date range,
 * with the active ones shown as removable chips. The page owns the values and does the filtering.
 * The fields sit behind a "Filters" drop button (closed at first, so the list is what you see); the chips stay visible.
 */
import { useState } from 'react';
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react';
import { Button, Input, Select } from '../../../components/ui-kit';
import { STAGES } from '../config/stages';
import './RequirementFilters.css';

export const NO_FILTERS = { vehicle: '', transporter: '', loadingFrom: '', loadingTo: '' };

const shortDate = (iso) => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : iso;
};

export default function RequirementFilters({ stage, onStageChange, filters, onFiltersChange, onClearAll, vehicles = [], transporters = [], stageDisabled = false }) {
  const [open, setOpen] = useState(false);
  const rangeError = filters.loadingFrom && filters.loadingTo && filters.loadingTo < filters.loadingFrom ? 'Must be on or after the first date' : '';

  // What is switched on, as chips (each can be removed on its own).
  const chips = [
    stage && { key: 'stage', label: `Stage: ${stage.label}`, remove: () => onStageChange('') },
    filters.vehicle && { key: 'vehicle', label: `Vehicle: ${filters.vehicle}`, remove: () => onFiltersChange({ vehicle: '' }) },
    filters.transporter && { key: 'transporter', label: `Transporter: ${filters.transporter}`, remove: () => onFiltersChange({ transporter: '' }) },
    filters.loadingFrom && { key: 'from', label: `Loading from ${shortDate(filters.loadingFrom)}`, remove: () => onFiltersChange({ loadingFrom: '' }) },
    filters.loadingTo && { key: 'to', label: `Loading until ${shortDate(filters.loadingTo)}`, remove: () => onFiltersChange({ loadingTo: '' }) },
  ].filter(Boolean);

  return (
    <div className="req-filterbar">
      <button
        type="button"
        className={`req-filterbar__toggle${open ? ' req-filterbar__toggle--open' : ''}`}
        aria-expanded={open}
        aria-controls="req-filter-fields"
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        Filters
        {chips.length > 0 && <span className="req-filterbar__count">{chips.length}</span>}
        <ChevronDown size={16} aria-hidden="true" className="req-filterbar__chevron" />
      </button>
      {open && (
      <div id="req-filter-fields" className="req-filterbar__fields" role="group" aria-label="More filters">
        <Select
          size="sm"
          label="Stage"
          value={stage ? String(stage.no) : ''}
          disabled={stageDisabled}
          title={stageDisabled ? 'Closed requirements have no open stage' : undefined}
          options={[{ value: '', label: 'All stages' }, ...STAGES.map((s) => ({ value: String(s.no), label: s.label }))]}
          onChange={(event) => onStageChange(event.target.value)}
        />
        <Select
          size="sm"
          label="Vehicle"
          value={filters.vehicle}
          options={[{ value: '', label: 'All vehicles' }, ...vehicles.map((v) => ({ value: v, label: v }))]}
          onChange={(event) => onFiltersChange({ vehicle: event.target.value })}
        />
        <Select
          size="sm"
          label="Transporter"
          value={filters.transporter}
          options={[{ value: '', label: 'All transporters' }, ...transporters.map((t) => ({ value: t, label: t }))]}
          onChange={(event) => onFiltersChange({ transporter: event.target.value })}
        />
        <Input
          type="date"
          label="Loading from"
          className="req-filterbar__date"
          value={filters.loadingFrom}
          onChange={(event) => onFiltersChange({ loadingFrom: event.target.value })}
        />
        <Input
          type="date"
          label="Loading until"
          className="req-filterbar__date"
          value={filters.loadingTo}
          min={filters.loadingFrom || undefined}
          error={rangeError}
          onChange={(event) => onFiltersChange({ loadingTo: event.target.value })}
        />
      </div>
      )}

      {chips.length > 0 && (
        <ul className="req-chips" aria-label="Active filters">
          {chips.map((chip) => (
            <li key={chip.key} className="req-chip">
              {chip.label}
              <button type="button" className="req-chip__remove" aria-label={`Remove filter: ${chip.label}`} onClick={chip.remove}>
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            <Button variant="ghost" size="sm" onClick={onClearAll}>
              Clear all
            </Button>
          </li>
        </ul>
      )}
    </div>
  );
}
