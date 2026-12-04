"use client";

import { useState } from "react";

/** A slider that shows its current value as a percentage. */
export function RangeField({ name, min, max, initial }: { name: string; min: number; max: number; initial: number }) {
  const [v, setV] = useState(initial);
  return (
    <span className="range-field">
      <input type="range" name={name} min={min} max={max} step={5} value={v} onChange={(e) => setV(Number(e.target.value))} />
      <output htmlFor={name}>{v}%</output>
    </span>
  );
}
