export function Placeholder({ title, phase }: { title: string; phase: number }) {
  return (
    <div className="placeholder">
      <h2>{title}</h2>
      <p className="muted">This module is planned for Phase {phase} of the build (see docs/technical-spec.md §10).</p>
    </div>
  );
}
