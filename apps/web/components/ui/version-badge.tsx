'use client';

import { useEffect, useState } from 'react';
import { formatBuildInfo, parseBuildInfo } from '@/lib/version';
import { fetchVersionBadgeBody, VERSION_BADGE_FALLBACK_LABEL } from '@/lib/version-badge-fetch';
import { Badge } from '@/components/ui/badge';

export default function VersionBadge() {
  const [label, setLabel] = useState(VERSION_BADGE_FALLBACK_LABEL);

  useEffect(() => {
    let cancelled = false;
    fetchVersionBadgeBody()
      .then((body) => {
        if (cancelled) return;
        const info = parseBuildInfo(body);
        setLabel(info ? `BETA - ${formatBuildInfo(info)}` : VERSION_BADGE_FALLBACK_LABEL);
      })
      .catch(() => {
        if (!cancelled) setLabel(VERSION_BADGE_FALLBACK_LABEL);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Badge variant="brand" data-testid="version-badge" className="ml-1 align-middle">
      {label}
    </Badge>
  );
}
