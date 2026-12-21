import { useId, useState, type KeyboardEvent } from 'react';
import { TANZANIA_REGIONS } from '../tanzaniaRegions';
import './RegionCombobox.css';

export function RegionCombobox({ label, value, onChange, onBlur, name, error }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  name?: string;
  error?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const matches = TANZANIA_REGIONS.filter(region => region.toLowerCase().includes(value.trim().toLowerCase()));

  function choose(region: string) {
    onChange(region);
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') { setOpen(false); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { setOpen(true); setActive(0); return; }
      if (matches.length) setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    }
    if (event.key === 'Enter' && open && matches.length) {
      event.preventDefault();
      choose(matches[Math.min(active, matches.length - 1)]);
    }
  }

  return <div className="form-field region-combobox">
    <label htmlFor={id}>{label}</label>
    <input id={id} name={name} className="clinical-control" role="combobox" aria-autocomplete="list"
      aria-expanded={open} aria-controls={`${id}-list`} aria-invalid={!!error}
      aria-describedby={error ? `${id}-error` : undefined}
      aria-activedescendant={open && matches.length ? `${id}-option-${Math.min(active, matches.length - 1)}` : undefined}
      autoComplete="off" value={value} onChange={event => { onChange(event.target.value); setActive(0); setOpen(true); }}
      onFocus={() => { setActive(0); setOpen(true); }} onBlur={() => { setOpen(false); onBlur?.(); }}
      onKeyDown={handleKeyDown} />
    {open && <div id={`${id}-list`} className="region-combobox-list" role="listbox" aria-label={`${label} options`}>
      {matches.length ? matches.map((region, index) => <button key={region} id={`${id}-option-${index}`}
        type="button" role="option" aria-selected={index === active} className="region-combobox-option"
        onMouseDown={event => event.preventDefault()} onClick={() => choose(region)}>{region}</button>)
        : <div className="region-combobox-empty">No matching regions</div>}
    </div>}
    {error && <span id={`${id}-error`} className="field-error">{error}</span>}
  </div>;
}
