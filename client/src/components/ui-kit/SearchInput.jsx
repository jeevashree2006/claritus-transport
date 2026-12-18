import { Search, X } from 'lucide-react';
import './SearchInput.css';

/**
 * Search box with a clear button. Controlled: the page owns the text and does the filtering.
 *   <SearchInput value={query} onChange={setQuery} placeholder="Search requirements" label="Search requirements" />
 * Escape clears the box.
 */
export function SearchInput({ value, onChange, placeholder = 'Search', label = 'Search', className = '' }) {
  return (
    <div className={['search-input', className].filter(Boolean).join(' ')}>
      <Search size={16} aria-hidden="true" className="search-input__icon" />
      <input
        type="search"
        className="search-input__control"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && value) {
            event.preventDefault();
            onChange('');
          }
        }}
      />
      {value && (
        <button type="button" className="search-input__clear" aria-label="Clear search" onClick={() => onChange('')}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default SearchInput;
