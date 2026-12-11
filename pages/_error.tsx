import type { ErrorPageProps } from '@void/react';
import ErrorView from '../src/ui/Error.tsx';
import Section from '../src/ui/Section.tsx';

// A failed loader (D1 down, a binding timing out) keeps the layout, so Pay, Receive and Safety stay one tap away.
export default function ErrorPage({ error }: ErrorPageProps) {
  return (
    <Section center className="min-h-[60vh]">
      <ErrorView error={`${error.status} ${error.message}`} />
    </Section>
  );
}
