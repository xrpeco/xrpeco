import type { ReactNode } from 'react';
import Card from '../src/ui/Card.tsx';
import Section from '../src/ui/Section.tsx';

const Row = ({ children, title }: { children: ReactNode; title: ReactNode }) => (
  <Card title={title}>
    <p className="text-sm leading-relaxed text-base-content/80">{children}</p>
  </Card>
);

// What leaves the phone and where it stays. docs/security.md has the same facts with the code that makes them true.
export default function PrivacyPage() {
  return (
    <Section
      lead={
        <fbt desc="Privacy page: lead">
          What xrpeco sends, to whom, and what it keeps. Everything on the XRP Ledger is public and
          permanent, so the app writes there only what it must.
        </fbt>
      }
      title={<fbt desc="Privacy page: title">Privacy</fbt>}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Row title={<fbt desc="Privacy page: ledger heading">On the ledger (public)</fbt>}>
          <fbt desc="Privacy page: what the ledger shows">
            Your wallet address, every gift and payment, the one-line message on a gift, and the
            credentials your wallet accepted (for residence: the ward, the kind of document and a
            date, never your name or card). Anyone can read these next to each other, forever.
          </fbt>
        </Row>
        <Row title={<fbt desc="Privacy page: phone heading">On your phone</fbt>}>
          <fbt desc="Privacy page: what stays on the device">
            Your wallet key, sealed by your passkey; xrpeco never receives it. Saved pages and
            ledger reads for use without signal.
          </fbt>
        </Row>
        <Row title={<fbt desc="Privacy page: assistant heading">The assistant</fbt>}>
          <fbt desc="Privacy page: what goes to the AI model">
            What you type to the assistant, with your wallet address and prefecture, goes to an
            outside AI model to answer. Do not type names, addresses or card numbers there.
          </fbt>
        </Row>
        <Row title={<fbt desc="Privacy page: residence heading">Residence check</fbt>}>
          <fbt desc="Privacy page: what the residence check keeps">
            xrpeco keeps nothing about you here: it trusts the credential on the ledger and the
            authority that issued it. The identity authority checks your document and keeps only a
            one-way code made from your name and birth date, so one person holds residence on one
            wallet. “Remove residence” on your wallet asks it to delete both the code and the
            credential. On this test network the authority and its cards are stand-ins run alongside
            the app.
          </fbt>
        </Row>
        <Row
          title={<fbt desc="Privacy page: reports heading">Safety reports, posts and photos</fbt>}
        >
          <fbt desc="Privacy page: what reports and posts keep">
            A safety report is public under your wallet address so family can find it. Posts and
            their photos are public on the board; locations are rounded to about a kilometre, and
            photos are re-encoded, which drops their camera data.
          </fbt>
        </Row>
        <Row title={<fbt desc="Privacy page: accounts heading">Organizer accounts and limits</fbt>}>
          <fbt desc="Privacy page: what accounts and rate limits keep">
            An organizer’s email and passkeys, until the account is deleted. The test-XRP faucet
            keeps a one-way code of your network address next to each wallet it funded, to ration
            it.
          </fbt>
        </Row>
      </div>
    </Section>
  );
}
