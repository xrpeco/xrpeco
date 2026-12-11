import { Link } from '@void/react';
import { Home } from 'lucide-react';
import { buttonClasses } from '../src/ui/Button.tsx';
import EcoMark from '../src/ui/EcoMark.tsx';
import Section from '../src/ui/Section.tsx';

export default function NotFoundPage() {
  return (
    <Section center className="min-h-[60vh]">
      <div className="card mx-auto w-full max-w-md border-base-300 bg-base-100 shadow-sm card-border">
        <div className="card-body items-center gap-4 text-center sm:p-8">
          <EcoMark className="size-16 text-secondary" />
          <p className="font-mono text-sm tracking-[0.3em] text-base-content/70">404</p>
          <h1 className="font-display text-3xl leading-tight font-semibold tracking-tight">
            <fbt desc="Not found: heading">Not found</fbt>
          </h1>
          <p className="text-sm text-base-content/70">
            <fbt desc="Not found: explanation">
              This page or donation box does not exist. Donation boxes are listed on the home page.
            </fbt>
          </p>
          <div className="card-actions pt-2">
            <Link className={buttonClasses()} href="/">
              <Home aria-hidden className="size-4" />
              <fbt desc="Not found: home link">Go to the home page</fbt>
            </Link>
          </div>
        </div>
      </div>
    </Section>
  );
}
