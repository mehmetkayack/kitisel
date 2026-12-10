import type { TopicDto } from '@upvine/shared';
import { StatusBadge } from '@upvine/ui';
import type { ContentStatus } from '@upvine/ui';

/** İçerik durumunu ortak rozet setine eşler (onaylanmış = yayına hazır, CMS'te taslak = "Sitede taslak"). */
export function toBadgeStatus(status: TopicDto['status'], publishedAs: TopicDto['publishedAs'] = null): ContentStatus {
  if (status === 'approved') return 'scheduled';
  if (status === 'published' && publishedAs === 'draft') return 'draft';
  if (status === 'rejected') return 'failed';
  return status;
}

export function ContentStatusBadge({ status, publishedAs, className }: { status: TopicDto['status']; publishedAs?: TopicDto['publishedAs']; className?: string }) {
  return <StatusBadge status={toBadgeStatus(status, publishedAs)} className={className} />;
}
