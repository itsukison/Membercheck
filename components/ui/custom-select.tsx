import { ChevronDown } from 'lucide-react';

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: { label: string; value: string | number }[];
  name?: string;
  className?: string;
}

export function CustomSelect({ value, onChange, options, name, className = '' }: CustomSelectProps) {
  return (
    <div className="relative">
      <select className={`field appearance-none pr-8 ${className}`} aria-label={name} name={name}
        value={value} onChange={e => onChange(e.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"/>
    </div>
  );
}
