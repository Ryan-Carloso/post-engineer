import { formatBuildInfo, getBuildInfo } from '@/lib/version';
import { Badge } from '@/components/ui/badge';

export default function VersionBadge() {
  return (
    <Badge variant="brand" data-testid="version-badge" className="ml-1 align-middle">
      {`BETA - ${formatBuildInfo(getBuildInfo())}`}
    </Badge>
  );
}
