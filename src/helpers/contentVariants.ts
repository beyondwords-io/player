const contentVariantHasSection = (summary, section) => {
  if (summary) {
    return section === "summary";
  } else {
    return section === "title" || section === "body";
  }
};

// Content has one list of segments holding every variant, and an access tier's
// segment_limit counts those of the article. An image has nothing to listen to,
// so it isn't counted: with a limit of five and an image among the first six
// segments, there are five to hear. Nor is a video that plays in the background
// of the segments after it, unlike one that plays as a clip of its own.
const countsTowardsSegmentLimit = ({ section, contentType, videoSettings }) => (
  contentVariantHasSection(false, section) && contentType !== "image" && !(contentType === "video" && videoSettings?.playsInBackground)
);

// An access tier's segment_limit counts the segments of the article, so it is
// applied to the full variant. A summary is a preview in its own right - two of
// its three segments would be most of it - so a limit does not truncate it.
//
// Whether a tier grants the summary at all is a product decision that the tier
// itself will carry: see the follow-up issue on S-8870.
const withinSegmentLimit = (segments, index, summary, segmentLimit) => {
  if (typeof segmentLimit !== "number") { return true; }
  if (summary) { return true; }
  if (index < 0) { return true; }

  return (segments || []).slice(0, index).filter(countsTowardsSegmentLimit).length < segmentLimit;
};

// Where a preview of the article is shown to stop: the first segment to be
// heard that the limit doesn't allow. There is none when the article is within
// the limit. Playback stops a moment sooner when an image comes right before it.
const firstSegmentPastLimit = (segments, segmentLimit) => (
  (segments || []).filter(countsTowardsSegmentLimit).find((_segment, position) => !(position < segmentLimit))
);

export { contentVariantHasSection, firstSegmentPastLimit, withinSegmentLimit };
