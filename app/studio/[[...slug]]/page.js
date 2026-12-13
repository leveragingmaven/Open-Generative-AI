import MemberShell from '@/components/MemberShell';
import { getAgencyShellConfig } from '@/src/lib/agencyMode';
import { requireCreatorOsPageSession } from '@/src/lib/creatorOsPageGuard';

export const metadata = {
  title: 'Studio — MavenSync Creative OS',
};

export default async function StudioPage() {
  const { identityKey } = await requireCreatorOsPageSession();
  return <MemberShell key={identityKey} identityKey={identityKey} {...getAgencyShellConfig()} />;
}
