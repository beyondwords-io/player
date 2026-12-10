import { contentVariantHasSection, firstSegmentPastLimit, withinSegmentLimit } from "../../src/helpers/contentVariants";

// Content comes back as one list of segments holding both variants, so an index
// into it is not a position within the variant being played. An access tier's
// segment_limit counts the article's segments, and mixing the two up stopped
// every summary dead on projects with a tier.
describe("contentVariants", () => {
  // The shape the API returns: title, body, then the summary, whose own
  // timeline starts again at zero.
  const segments = [
    { section: "title", startTime: 0 },
    { section: "body", startTime: 5 },
    { section: "body", startTime: 25 },
    { section: "body", startTime: 44 },
    { section: "summary", startTime: 0 },
    { section: "summary", startTime: 6.5 },
    { section: "summary", startTime: 19.5 },
  ];

  describe("contentVariantHasSection", () => {
    it("reads the article as its title and body, and the summary as itself", () => {
      expect(segments.filter(({ section }) => contentVariantHasSection(false, section)).length).toEqual(4);
      expect(segments.filter(({ section }) => contentVariantHasSection(true, section)).length).toEqual(3);
    });
  });

  // The article of five paragraphs with an image after the second: the image is
  // third in the list. The API says what each segment is, and an image is on
  // the timeline with next to no duration.
  const withAnImage = [
    { section: "title", contentType: "text", startTime: 0 },
    { section: "body", contentType: "text", startTime: 5 },
    { section: "body", contentType: "image", startTime: 25 },
    { section: "body", contentType: "text", startTime: 25.03 },
    { section: "body", contentType: "text", startTime: 44 },
    { section: "body", contentType: "text", startTime: 65 },
    { section: "summary", contentType: "text", startTime: 0 },
  ];

  describe("firstSegmentPastLimit", () => {
    it("is the article's segment that follows as many as the limit", () => {
      expect(firstSegmentPastLimit(segments, 0)).toBe(segments[0]);
      expect(firstSegmentPastLimit(segments, 2)).toBe(segments[2]);
      expect(firstSegmentPastLimit(segments, 3)).toBe(segments[3]);
    });

    it("is nothing when the article is within the limit, whatever the summary has", () => {
      expect(firstSegmentPastLimit(segments, 4)).toBeUndefined();
      expect(firstSegmentPastLimit(segments, 5)).toBeUndefined();
    });

    it("doesn't count an image, and is never one: there is nothing to hear in it", () => {
      expect(firstSegmentPastLimit(withAnImage, 1)).toBe(withAnImage[1]);
      expect(firstSegmentPastLimit(withAnImage, 2)).toBe(withAnImage[3]);
      expect(firstSegmentPastLimit(withAnImage, 3)).toBe(withAnImage[4]);
      expect(firstSegmentPastLimit(withAnImage, 4)).toBe(withAnImage[5]);
      expect(firstSegmentPastLimit(withAnImage, 5)).toBeUndefined();
    });

    // A real article: a paragraph, an image, a video that plays in the
    // background of what follows, a clip of audio, a paragraph, and a video that
    // plays as a clip of its own.
    const mixed = [
      { section: "body", contentType: "text", startTime: 0 },
      { section: "body", contentType: "image", startTime: 2.821 },
      { section: "body", contentType: "video", videoSettings: { playsInBackground: true }, startTime: 2.929 },
      { section: "body", contentType: "audio", startTime: 3.037 },
      { section: "body", contentType: "text", startTime: 6.085 },
      { section: "body", contentType: "video", videoSettings: { playsInBackground: false }, startTime: 8.436 },
    ];

    it("doesn't count a video that plays in the background, but does count audio and a video that plays on its own", () => {
      expect(firstSegmentPastLimit(mixed, 1)).toBe(mixed[3]);
      expect(firstSegmentPastLimit(mixed, 2)).toBe(mixed[4]);
      expect(firstSegmentPastLimit(mixed, 3)).toBe(mixed[5]);
      expect(firstSegmentPastLimit(mixed, 4)).toBeUndefined();
    });

    it("counts a video when it isn't known to play in the background", () => {
      const video = { section: "body", contentType: "video", startTime: 5 };

      expect(firstSegmentPastLimit([mixed[0], video, mixed[4]], 1)).toBe(video);
    });

    it("only leaves a video out for playing in the background", () => {
      const audio = { section: "body", contentType: "audio", videoSettings: { playsInBackground: true }, startTime: 5 };

      expect(firstSegmentPastLimit([mixed[0], audio, mixed[4]], 1)).toBe(audio);
    });

    it("copes with no segments", () => {
      expect(firstSegmentPastLimit(undefined, 2)).toBeUndefined();
      expect(firstSegmentPastLimit([], 0)).toBeUndefined();
    });
  });

  describe("withinSegmentLimit", () => {
    it("lets the article play up to the limit and no further", () => {
      expect(withinSegmentLimit(segments, 0, false, 2)).toEqual(true);
      expect(withinSegmentLimit(segments, 1, false, 2)).toEqual(true);
      expect(withinSegmentLimit(segments, 2, false, 2)).toEqual(false);
      expect(withinSegmentLimit(segments, 3, false, 2)).toEqual(false);
    });

    it("does not truncate a summary, which is a preview in itself", () => {
      [4, 5, 6].forEach((index) => expect(withinSegmentLimit(segments, index, true, 2)).toEqual(true));

      // Not even a title-only tier, which would otherwise stop it at once.
      [4, 5, 6].forEach((index) => expect(withinSegmentLimit(segments, index, true, 0)).toEqual(true));
    });

    it("locks the article to its title when the limit is zero", () => {
      expect(withinSegmentLimit(segments, 0, false, 0)).toEqual(false);
    });

    it("allows everything when there is no limit", () => {
      expect(withinSegmentLimit(segments, 3, false, undefined)).toEqual(true);
      expect(withinSegmentLimit(segments, 6, true, null)).toEqual(true);
    });

    it("allows the intro, the adverts and the start, which have no segment", () => {
      expect(withinSegmentLimit(segments, -1, false, 2)).toEqual(true);
    });

    it("allows everything when there are no segments to count", () => {
      expect(withinSegmentLimit(undefined, 2, false, 2)).toEqual(true);
      expect(withinSegmentLimit(undefined, 0, false, 0)).toEqual(false);
    });

    // With a limit of three there are three segments to hear and the image
    // among them, so the preview runs to the fifth in the list.
    it("doesn't count an image, so as many segments as the limit are heard", () => {
      [0, 1, 2, 3].forEach((index) => expect(withinSegmentLimit(withAnImage, index, false, 3)).toEqual(true));
      [4, 5].forEach((index) => expect(withinSegmentLimit(withAnImage, index, false, 3)).toEqual(false));
    });

    // Nothing more can be heard from there, so the preview ends on it and
    // skipping to it isn't allowed.
    it("is past the limit at an image that follows the last segment within it", () => {
      [0, 1].forEach((index) => expect(withinSegmentLimit(withAnImage, index, false, 2)).toEqual(true));
      [2, 3, 4, 5].forEach((index) => expect(withinSegmentLimit(withAnImage, index, false, 2)).toEqual(false));
    });

    it("doesn't let the reader step from an article as long as the limit into its summary", () => {
      expect(withinSegmentLimit(segments, 3, false, 4)).toEqual(true);
      expect(withinSegmentLimit(segments, 4, false, 4)).toEqual(false);
    });

    it("doesn't let an image that comes first play on a title-only tier", () => {
      const imageFirst = [{ section: "body", contentType: "image", startTime: 0 }, ...segments];

      expect(withinSegmentLimit(imageFirst, 0, false, 0)).toEqual(false);
      expect(withinSegmentLimit(imageFirst, 1, false, 0)).toEqual(false);

      // On a preview tier it is part of the preview, and doesn't shorten it.
      [0, 1, 2].forEach((index) => expect(withinSegmentLimit(imageFirst, index, false, 2)).toEqual(true));
      expect(withinSegmentLimit(imageFirst, 3, false, 2)).toEqual(false);
    });

    it("counts a segment whose type isn't known, as the API didn't always send it", () => {
      const untyped = withAnImage.map(({ section, startTime }) => ({ section, startTime }));

      [0, 1, 2].forEach((index) => expect(withinSegmentLimit(untyped, index, false, 3)).toEqual(true));
      expect(withinSegmentLimit(untyped, 3, false, 3)).toEqual(false);
    });
  });
});
