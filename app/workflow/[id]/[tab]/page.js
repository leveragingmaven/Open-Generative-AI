import MemberShell from '@/components/MemberShell';
import { getAgencyShellConfig } from '@/src/lib/agencyMode';
import { requireCreatorOsPageSession } from '@/src/lib/creatorOsPageGuard';

export const metadata = {
  title: 'Workflow — MavenSync Creative OS',
};

export default async function WorkflowTabPage() {
  const { identityKey } = await requireCreatorOsPageSession();
  return <MemberShell key={identityKey} identityKey={identityKey} {...getAgencyShellConfig()} />;
}
