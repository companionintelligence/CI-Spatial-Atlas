import type { VisitHeading } from './review.js';

// In companion.visits.v1 this suffix is the only recorded distinction.
export const usesUploadTime = (visit: VisitHeading) => visit.roomName.endsWith(' · upload times');

export function visitTiming(before: VisitHeading, after: VisitHeading) {
  const a = usesUploadTime(before), b = usesUploadTime(after);
  if (!a && !b) return { ordered: true, earlier: 'Earlier', later: 'Later', note: '' };
  return {
    ordered: false, earlier: 'Visit A', later: 'Visit B',
    note: (a && b ? 'Both dates show when the scans were uploaded.' : 'One date shows an upload and the other shows a capture.') +
      ' Capture order is unknown. Distances describe positions only.',
  };
}
