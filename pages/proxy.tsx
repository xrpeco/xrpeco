import { FamilyDelegation } from '../src/proxy/ui/FamilyDelegationCard.tsx';
import { OfflineReliefClaim } from '../src/proxy/ui/OfflineReliefClaimCard.tsx';
import { ProxyLookup, ProxyReport } from '../src/proxy/ui/ProxyAnpiCards.tsx';
import { VoucherCreate, VoucherRedeem } from '../src/proxy/ui/ProxyVoucherCards.tsx';
import SafetyNav from '../src/ui/SafetyNav.tsx';
import Section from '../src/ui/Section.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import { useWallet } from '../src/xrpl/walletStore.ts';

export default function ProxyPage() {
  const wallet = useWallet();

  return (
    <Section
      lead={
        <fbt desc="Proxy: intro">
          For family or neighbors without a phone. You sign with your own key, and everything you do
          shows as done on their behalf.
        </fbt>
      }
      title={<fbt desc="Proxy: page heading">Act for someone</fbt>}
    >
      <SafetyNav />
      <div className="grid gap-6 lg:grid-cols-2">
        {wallet ? (
          <ProxyReport address={wallet.address} />
        ) : (
          <WalletRequired>
            <fbt desc="Proxy: wallet required">Create a wallet to sign for someone else.</fbt>
          </WalletRequired>
        )}
        <ProxyLookup />
        {wallet ? (
          <>
            <VoucherCreate address={wallet.address} />
            <VoucherRedeem address={wallet.address} />
            <OfflineReliefClaim address={wallet.address} />
            <FamilyDelegation address={wallet.address} />
          </>
        ) : null}
      </div>
    </Section>
  );
}
