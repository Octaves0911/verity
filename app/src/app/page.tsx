import { ENGINE_NAME } from '@verity/core';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-3xl p-8">
      <h1 className="text-3xl font-semibold">Verity</h1>
      <p className="mt-2" style={{ color: 'var(--muted)' }}>
        Know what changed. Prove it.
      </p>
      <p className="font-figures mt-6 text-sm">engine: {ENGINE_NAME}</p>
    </main>
  );
}
