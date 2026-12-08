import { validateEventBeforeProcessing, validateEventAfterProcessing } from "../helpers/eventValidation";
import { requestFullScreen, exitFullScreen, fullScreenElement } from "../helpers/fullScreen";
import { v4 as randomUuid } from "uuid";
import { EPSILON } from "../helpers/timeFragment";
import waitUntil from "../helpers/waitUntil";
import throwError from "../helpers/throwError";
import setPropsFromApi, { appendContinuousPlaybackContentFromApi } from "../helpers/setPropsFromApi";
import findSegmentIndex from "../helpers/findSegmentIndex";
import { withinSegmentLimit } from "../helpers/contentVariants";
import diffObject from "../helpers/diffObject";
import sectionEnabled from "../helpers/sectionEnabled";
import downloadFile from "../helpers/downloadFile";
import chooseAdvert from "../helpers/chooseAdvert";
import choosePersistentAdvert from "../helpers/choosePersistentAdvert";
import chooseIntroOutro from "../helpers/chooseIntroOutro";
import chooseMediaSession from "../helpers/chooseMediaSession";
import chooseWidget from "../helpers/chooseWidget";

// The pause, in milliseconds, either side of an intro, an outro or an advert,
// so that one doesn't cut straight into the other.
const pauseBetweenMedia = 300;

class RootController {
  constructor(player, PlayerClass) {
    this.player = player;
    this.PlayerClass = PlayerClass;
    this.eventListeners = { "<any>": {} };
  }

  addEventListener(eventType, callback) {
    const knownType = eventType === "<any>" || this[`handle${eventType}`];
    if (!knownType) { throwError(`Cannot add listener for unknown event type '${eventType}'.`); }

    const listenerHandle = `listener-handle-${randomUuid()}`;

    this.eventListeners[eventType] = this.eventListeners[eventType] || {};
    this.eventListeners[eventType][listenerHandle] = callback;

    return listenerHandle;
  }

  removeEventListener(eventType, listenerHandle) {
    this.eventListeners[eventType] = this.eventListeners[eventType] || {};
    delete this.eventListeners[eventType][listenerHandle];
  }

  async processEvent(event) {
    await waitUntil(() => this.player);
    validateEventBeforeProcessing(event);

    const handler = this[`handle${event.type}`];
    const propsBefore = this.player.properties();

    if (this.#ignoreDueToAdvert(event)) {
      event.status = "ignored-due-to-advert";
    } else if (this.#ignoreDueToIntroOutro(event)) {
      event.status = "ignored-due-to-intro-outro";
    } else if (this.#ignoreDueToScrubbing(event)) {
      event.status = "ignored-due-to-scrubbing";
    } else if (this.#ignoreDueToPrecedence(event)) {
      event.status = "ignored-due-to-precedence";
    } else if (handler) {
      await handler.call(this, event);

      // Defer playback of intros/outros/adverts until the user presses play so
      // that the user interface shows the content rather than the interstitial.
      this.#playDeferredIntroOutro();
      this.#playDeferredAdvert();
      this.#skipContentWithNoSources();

      event.status = "handled";
    } else {
      throwError("No handler function for event.", event);
    }

    const propsAfter = this.player.properties();

    event.changedProps = diffObject(propsBefore, propsAfter);
    event.processedAt = new Date().toISOString();

    validateEventAfterProcessing(event);

    this.#sendEventToListeners(event.type, event);
    this.#sendEventToListeners("<any>", event);
  }

  // Please document all events and keep in-sync with /doc/player-events.md

  handlePressedChangeRate()             { this.#setRate(i => i + 1, { cycle: true }); }
  handlePressedEnterOnChangeRate()      { this.#setRate(i => i + 1, { cycle: true }); }
  handlePressedSpaceOnChangeRate()      { this.#setRate(i => i + 1, { cycle: true }); }
  handlePressedUpOnChangeRate()         { this.#setRate(i => i + 1); }
  handlePressedRightOnChangeRate()      { this.#setRate(i => i + 1); }
  handlePressedDownOnChangeRate()       { this.#setRate(i => i - 1); }
  handlePressedLeftOnChangeRate()       { this.#setRate(i => i - 1); }

  handlePressedChangeVersion({ summary }) {
    this.player.summary = summary;
  }

  handlePressedPrevSegment()            { this.#setSegment(i => i - 1); }
  handlePressedNextSegment()            { this.#setSegment(i => i + 1); }

  handlePressedSeekBack({ seconds })    { this.#setTime(t => t - seconds); }
  handlePressedSeekAhead({ seconds })   { this.#setTime(t => t + seconds); }
  handlePressedPrevTrack()              { this.#setTrack(i => i - 1); }
  handlePressedNextTrack()              { this.#setTrack(i => i + 1); }

  handlePressedAdvertLink()             { /* Do nothing */ }
  handlePressedAdvertButton()           { /* Do nothing */ }
  handlePressedAdvertImage()            { /* Do nothing */ }
  handlePressedAdvertVideo()            { /* Do nothing */ }
  handlePressedBeyondWords()            { /* Do nothing */ }
  handlePressedSourceUrl()              { /* Do nothing */ }

  handleContentAvailable()              { /* Do nothing. */ }
  handleAgentAvailableWithoutContent()  { /* Do nothing. */ }
  handleAgentClientChanged()            { /* Do nothing */ }
  handleDurationUpdated()               { /* Do nothing */ }
  handleMetadataLoaded({ loadedMedia }) { this.player.loadedMedia = loadedMedia; }
  handleMediaLoaded({ loadedMedia })    { this.player.loadedMedia = loadedMedia; }
  handleMediaSeeked()                   { /* Do nothing */ }
  handlePlaybackRateUpdated()           { /* Do nothing */ }

  handleVisibilityChanged()             { chooseWidget(this.PlayerClass); }

  handlePressedVideoBackground()        { this.#playOrPause(); }
  handlePressedEnterOnProgressBar()     { this.#playOrPause(); }
  handlePressedSpaceOnProgressBar()     { this.#playOrPause(); }
  handlePressedEnterOnProgressCircle()  { this.#playOrPause(); }
  handlePressedSpaceOnProgressCircle()  { this.#playOrPause(); }

  handlePressedLeftOnProgressBar()      { this.#setTime(t => t - 5); }
  handlePressedRightOnProgressBar()     { this.#setTime(t => t + 5); }
  handlePressedLeftOnProgressCircle()   { this.#setTime(t => t - 5); }
  handlePressedRightOnProgressCircle()  { this.#setTime(t => t + 5); }

  handlePressedProgressBar({ ratio }) {
    this.preScrubState = this.player.playbackState;
    this.pauseTimeout = setTimeout(() => this.#pauseIfPlaying(), 100);
    this.#setTime((_, duration) => ratio * duration);
    if (ratio !== 0) { this.segmentPlayed = true; }
  }

  handleScrubbedProgressBar({ ratio }) {
    this.#setTime((_, duration) => ratio * duration - 0.01);
    if (ratio !== 0) { this.segmentPlayed = true; }
  }

  handleFinishedScrubbingProgressBar() {
    clearTimeout(this.pauseTimeout);
    this.player.playbackState = this.preScrubState;
    delete this.preScrubState;
  }

  handleIdentifiersChanged() {
    setPropsFromApi(this.player).then(() => {
      delete this.nextIntroOutro;
      delete this.nextAdvert;
      delete this.playedAtTheEnd;
      this.#chooseAndSetIntroOutro({ atTheStart: true });
      this.#chooseAndSetAdvert({ atTheStart: true });
    });
  }

  handleNoContentAvailable({ description }) {
    console.warn(`BeyondWords.Player: ${description}`);
  }

  handlePressedPlay({ emittedFrom, widgetSegment, widgetIsCurrent }) {
    if (emittedFrom === "segment-widget" && !widgetIsCurrent) {
      this.#playFromSegment(widgetSegment);
    } else {
      this.player.playbackState = "playing";
    }
  }

  handlePressedPause() {
    this.player.playbackState = "paused";
  }

  handlePlaybackPlaying() {
    const otherPlayers = this.PlayerClass.instances().filter(p => p !== this.player);
    const playingPlayers = otherPlayers.filter(p => p.playbackState === "playing");

    playingPlayers.forEach(p => p.playbackState = "paused");
    chooseMediaSession(this.PlayerClass);

    // Only once content plays: an item without media only plays its intro and
    // outro, which would otherwise append the next item and play the outro again.
    // A tier doesn't continue to new items, whichever variant is playing.
    if (this.#isContent() && typeof this.player.segmentLimit !== 'number') { appendContinuousPlaybackContentFromApi(this.player); }
  }

  handlePlaybackPaused() {
    const isPlaying = this.player.playbackState === "playing";
    const atTheEnd = this.player.currentTime >= this.player.duration - 0.5;

    // If you bypass the player SDK and call video.pause() on the HTML element,
    // update the state so the UI is correct. This can happen when a phone call.
    if (isPlaying && !atTheEnd && !this.preScrubState) { this.player.playbackState = "paused"; }
  }

  handleCurrentTimeUpdated() {
    // The media element is paused while a VAST advert plays, and its time also
    // updates when a paused element seeks, which isn't heard.
    if (this.#isVastAdvert() || !this.player.mediaElement.video.paused) { this.heardAt = performance.now(); }
    if (!this.midrollPlayed) { this.#chooseAndSetAdvert(); }

    const atTheStart = this.player.currentTime <= EPSILON;
    const atTheEnd = this.player.currentTime >= this.player.duration;
    const videoPaused = this.player.mediaElement.video.paused || this.#isVastAdvert();

    if (!atTheStart && !atTheEnd && !videoPaused) { this.player.playbackState = "playing"; }

    const nearTheStart = this.player.currentTime <= 0.5;
    const mediaRestarted = !this.#isAdvert() && this.midrollPlayed && nearTheStart;

    // Fix Safari restarting the media from the beginning after a mid-roll advert.
    // We've already restored the player state once, but I think ima.js is then overriding it.
    if (mediaRestarted && this.prevTime) { this.#restorePlayerState(true); }
  }

  handlePlaybackEnded(event) {
    // Heard up to its end, later than its last time update. Content restored at
    // its end after a post-roll ends again unheard but counts too, so what follows
    // it, e.g. an outro, waits a whole pause from there.
    if (event?.type === "PlaybackEnded") { this.heardAt = performance.now(); }
    if (this.#isMidrollAdvert()) { this.midrollPlayed = true; }
    this.segmentPlayed = false;

    const wasIntro = this.#isIntro();
    const wasOutro = this.#isOutro();
    const wasAdvert = this.#isAdvert();

    // A tier's segment limit applies to the article, so playback stops after each
    // one instead of moving on, and the post-roll plays there as it would after
    // the last. The summary isn't limited.
    const endsPlayback = event?.type === "SegmentLimitReached" || (typeof this.player.segmentLimit === 'number' && !this.player.summary);

    this.#chooseAndSetAdvert({ atTheEnd: true, wasIntro, endsPlayback });
    if (wasAdvert) { return; } // Don't skip track because the content hasn't played yet.

    this.#chooseAndSetIntroOutro({ atTheEnd: true });
    if (wasIntro) { return; } // Don't skip track because the content/advert hasn't played yet.

    // The content ends again after this advert, which mustn't be chosen twice:
    // VAST adverts aren't skipped as played media.
    if (this.#isAdvert()) { this.playedAtTheEnd = [...(this.playedAtTheEnd || []), this.player.advertIndex]; }
    if (this.#isOutro() || this.#isAdvert()) { return; } // Don't skip track until post-roll has played.

    if (endsPlayback) {
      this.#stopPlayback();
    } else {
      if (wasOutro) { this.#pauseBeforeNextMedia(); } // Another playlist item follows the outro when it plays after each.
      this.#setTrack(i => i + 1);
    }
  }

  handlePlaybackNotAllowed({ description }) {
    console.warn(`BeyondWords.Player: ${description}`);

    const atTheStart = this.player.contentIndex <= 0 && this.player.currentTime <= EPSILON;
    this.player.playbackState = atTheStart ? "stopped" : "paused";
  }

  handlePlaybackErrored({ mediaType, preloading, errorMessage }) {
    console.warn(`BeyondWords.Player: ${mediaType} playback error: ${errorMessage}`);
    const wasMidroll = this.#isMidrollAdvert();

    if (this.#isIntro() || this.#isOutro()) {
      this.#chooseAndSetIntroOutro({ errored: true }); // TODO: how to pass atTheStart, atTheEnd?
    } else if (this.#isAdvert()) {
      this.#chooseAndSetAdvert({ errored: true }); // TODO: how to pass atTheStart, atTheEnd?
    } else if (preloading && mediaType === "VAST") {
      this.#chooseAndSetAdvert({ preloadingErrored: true }); // TODO: how to pass atTheStart, atTheEnd?
    } else if (this.#hasDeferred() && this.player.playbackState === "playing") {
      // Do nothing. The deferred intro/outro/advert is applied after this handler and replaces this media.
    } else {
      this.handlePlaybackEnded();
    }

    if (wasMidroll && !this.#isAdvert()) { this.midrollPlayed = true; }
  }

  handleSegmentLimitReached(event) {
    this.handlePlaybackEnded(event);
  }

  handleCompanionAdvertChanged({ clickThroughUrl, imageUrl }) {
    this.player.companionAdvert = { clickThroughUrl, imageUrl };
  }

  handlePressedMaximize() {
    if (fullScreenElement()) {
      exitFullScreen();
    } else {
      requestFullScreen(this.player.target);
    }
  }

  handleFullScreenModeUpdated() {
    const isFullScreen = fullScreenElement() === this.player.target;
    const addOrRemove = isFullScreen ? "add" : "remove";

    this.player.isFullScreen = isFullScreen;
    this.player.target.classList[addOrRemove]("maximized");
  }

  handlePressedPlaylistItem({ index }) {
    this.#setTrack(() => index);
    this.player.playbackState = "playing";
  }

  handlePressedTogglePlaylist() {
    const parts = this.player.playlistStyle.split("-");

    const isPlaylist = this.player.content.length > 1;
    const isShowing = parts[0] === "show" || parts[0] === "auto" && isPlaylist;

    parts[0] = isShowing ? "hide" : "show";
    this.player.playlistStyle = parts.join("-");
  }

  handlePressedDownload({ contentIndex, audioIndex, videoIndex, summary }) {
    const contentItem = this.player.content[contentIndex];

    const audio = (summary ? contentItem.summarization.audio : contentItem.audio) || [];
    const video = (summary ? contentItem.summarization.video : contentItem.video) || [];

    const mediaUrl = (audio[audioIndex] || video[videoIndex])?.url;
    if (!mediaUrl) { console.warn("BeyondWords.Player: No media URL found for download."); return; }

    const extension = mediaUrl.split(".").pop();
    const suffix = summary ? " - Summary" : "";
    const filename = `${contentItem.title}${suffix}.${extension}`;

    return downloadFile(mediaUrl, filename);
  }

  handlePressedCloseWidget() {
    // Closing a docked video dismisses only the visual - the audio keeps
    // playing and the video returns to the inline position.
    const closingVideoOnly = this.player.playerStyle === "default" && this.player.video === true;

    for (const player of this.PlayerClass.instances()) {
      if (!closingVideoOnly) { player.playbackState = "paused"; }
      player.widgetStyle = "closed-by-user";
    }
  }

  handleCurrentSegmentUpdated({ segment, contentIndex, segmentIndex, segmentElement }) {
    if (this.#isContent()) {
      this.player.currentSegment = { ...segment, contentIndex, segmentIndex, segmentElement };
    } else if (!this.segmentPlayed) {
      this.player.segmentContainers?.reset();
      this.player.currentSegment = null;
    }
  }

  handleHoveredSegmentUpdated({ segment, contentIndex, segmentIndex, segmentElement }) {
    if (segment) {
      this.player.hoveredSegment = { ...segment, contentIndex, segmentIndex, segmentElement };
    } else {
      this.player.hoveredSegment = null;
    }
  }

  handlePressedSegment({ segment, contentIndex, segmentIndex, segmentElement }) {
    const enabled = sectionEnabled("hovered", segment, this.player.clickableSections);
    if (!enabled) { return; }

    const hasChanged = this.#currentSegmentChanged({ contentIndex, segmentIndex });
    if (!hasChanged && !this.#isAdvert()) { this.#playOrPause(); return; }

    const changeTrack = contentIndex !== this.player.contentIndex;
    if (changeTrack) { this.#setTrack(() => contentIndex); }

    this.#playFromSegment({ contentIndex, segmentIndex, segmentElement, ...segment });
  }

  // private

  #ignoreDueToAdvert({ type }) {
    return this.#isAdvert() && (
      type.includes("ChangeRate") ||
      type.includes("PrevSegment") ||
      type.includes("NextSegment") ||
      type.includes("SeekBack") ||
      type.includes("SeekAhead") ||
      type.includes("Progress") && !type.includes("Space") && !type.includes("Enter")
    );
  }

  #ignoreDueToIntroOutro({ type }) {
    return (this.#isIntro() || this.#isOutro()) && (
      type.includes("ChangeRate") ||
      type.includes("SeekBack") ||
      type.includes("SeekAhead") ||
      type.includes("Progress") && !type.includes("Space") && !type.includes("Enter")
    );
  }

  #ignoreDueToScrubbing({ type }) {
    return this.preScrubState && (
      type.includes("CurrentTimeUpdated") ||
      type.includes("PlaybackEnded")
    );
  }

  #ignoreDueToPrecedence({ type, precedence }) {
    return type.includes("PressedSegment") && precedence > 0;
  }

  #sendEventToListeners(eventType, event) {
    const typeListeners = this.eventListeners[eventType] || {};
    Object.values(typeListeners).forEach(f => f(event));
  }

  #hasIntro() {
    return this.player.introsOutros.some(o => o.placement === "pre-roll");
  }

  #hasOutro() {
    return this.player.introsOutros.some(o => o.placement === "post-roll");
  }

  #isIntro(index = this.player.introsOutrosIndex) {
    return this.player?.introsOutros?.[index]?.placement === "pre-roll";
  }

  #isOutro(index = this.player.introsOutrosIndex) {
    return this.player?.introsOutros?.[index]?.placement === "post-roll";
  }

  #isAdvert() {
    return this.player.advertIndex !== -1;
  }

  #isMidrollAdvert(index = this.player.advertIndex) {
    return this.player.adverts[index]?.placement === "mid-roll";
  }

  #isVastAdvert() {
    return !!this.player.adverts[this.player.advertIndex]?.vastUrl;
  }

  #isContent() {
    return !this.#isIntro() && !this.#isOutro() && !this.#isAdvert();
  }

  #hasDeferred() {
    return typeof this.nextIntroOutro !== "undefined" || typeof this.nextAdvert !== "undefined";
  }

  #playOrPause() {
    if (this.player.playbackState === "playing") {
      this.player.playbackState = "paused";
    } else {
      this.player.playbackState = "playing";
    }
  }

  #pauseIfPlaying() {
    if (this.player.playbackState === "playing") {
      this.player.playbackState = "paused";
    }
  }

  #playFromSegment({ contentIndex, segmentIndex, segmentElement, ...segment }) {
    this.#setTime(() => segment.startTime, contentIndex);
    this.player.currentSegment = { contentIndex, segmentIndex, segmentElement, ...segment };
    this.player.playbackState = "playing";
    this.segmentPlayed = true;
  }

  #setRate(indexFn, { cycle } = {}) {
    const playbackRates = this.player.playbackRates;
    const maxIndex = playbackRates.length - 1;

    const currentIndex = playbackRates.indexOf(this.player.playbackRate);
    const tryIndex = indexFn(currentIndex);

    let updatedIndex;

    if (cycle) {
      updatedIndex = tryIndex % playbackRates.length;
    } else {
      updatedIndex = Math.max(0, Math.min(maxIndex, tryIndex));
    }

    this.player.playbackRate = playbackRates[updatedIndex] || 1;
  }

  #setSegment(indexFn) {
    const segments = this.player.content[this.player.contentIndex].segments;

    const currentIndex = findSegmentIndex(segments, this.player.currentTime, this.player.summary);
    const tryIndex = indexFn(currentIndex);

    // If the user clicks next during the intro, skip to the advert or content.
    if (this.#isIntro() && tryIndex >= 0) {
      this.handlePlaybackEnded();

    // If the user clicks previous during the outro, skip back to the last segment.
    // Set 0.01 to ensure the intro doesn't play again if there are no segments.
    } else if (this.#isOutro() && tryIndex < 0) {
      this.#setIntroOutro(-1);
      this.#setTime(() => segments[segments.length - 1]?.startTime || 0.01);
      this.player.playbackState = "playing";

    // If the user clicks previous on the first segment, skip back to the intro.
    } else if (this.#isContent() && tryIndex < 0 && this.#hasIntro()) {
      this.#setTime(() => 0);
      this.#chooseAndSetIntroOutro({ atTheStart: true });

    // If the user clicks next on the last segment, play the outro.
    } else if (this.#isContent() && tryIndex === segments.length && this.#hasOutro()) {
      this.#setTime(() => this.player.duration - 0.01);

    // Otherwise, set the time to the startTime of the segment.
    } else if (this.#isContent() && tryIndex >= 0 && tryIndex < segments.length && withinSegmentLimit(segments, tryIndex, this.player.summary, this.player.segmentLimit)) {
      this.#setTime(() => segments[tryIndex].startTime);
    }
  }

  #setTrack(indexFn) {
    const tryIndex = indexFn(this.player.contentIndex);
    const outOfBounds = tryIndex < 0 || tryIndex >= this.player.content.length;

    if (outOfBounds) {
      this.#stopPlayback();
    } else {
      this.player.contentIndex = tryIndex;

      if (!this.#isAdvert()) {
        this.#setTime(() => 0);
        this.midrollPlayed = false;
        delete this.playedAtTheEnd;
      }
    }

    // Avoid playing back-to-back adverts: post-roll at the end of content
    // followed by pre-roll at the start when content is replayed by the user.
    if (!outOfBounds) {
      this.#chooseAndSetAdvert({ atTheStart: true });
    }
  }

  #stopPlayback() {
    delete this.nextIntroOutro;
    delete this.nextAdvert;
    delete this.playedAtTheEnd;
    delete this.prevTime; // Or a replay after a mid-roll jumps back to where the content stopped.
    this.player.playbackState = "stopped";
    this.player.mediaElement?.holdPlayback(0); // Or a replay straight away waits for a pause that has nothing after it. Once stopped, or ending it plays what it held back.
    this.#setTime(() => 0);
    this.#chooseAndSetIntroOutro({ atTheStart: true });
  }

  #setTime(timeFn, contentIndex) {
    if (this.#isAdvert() || this.#isIntro()) {
      this.prevTime = timeFn();
      this.prevContent = contentIndex;
      delete this.playedAtTheEnd; // The content won't resume where it ended.
    } else {
      const duration = this.player.duration || 0;
      this.player.currentTime = timeFn(this.player.currentTime, duration);
    }
  }

  #chooseAndSetIntroOutro({ atTheStart, atTheEnd, errored } = {}) {
    const { content, introsOutros, outroPlaybackMode, currentTime } = this.player;

    const introsOutrosIndex = typeof this.nextIntroOutro !== "undefined" ? this.nextIntroOutro : this.player.introsOutrosIndex;
    const advertIndex = typeof this.nextAdvert !== "undefined" ? this.nextAdvert : this.player.advertIndex;
    const contentIndex = typeof this.prevContent !== "undefined" ? this.prevContent : this.player.contentIndex;

    this.#setIntroOutro(chooseIntroOutro({ introsOutros, introsOutrosIndex, advertIndex, content, contentIndex, currentTime, outroPlaybackMode, atTheStart, atTheEnd, errored }));
  }

  #chooseAndSetAdvert({ atTheStart, atTheEnd, endsPlayback, wasIntro, errored, preloadingErrored } = {}) {
    const { adverts, content, currentTime, minDurationForMidroll, minTimeUntilEndForMidroll } = this.player;

    let introsOutrosIndex = typeof this.nextIntroOutro !== "undefined" ? this.nextIntroOutro : this.player.introsOutrosIndex;
    const advertIndex = typeof this.nextAdvert !== "undefined" ? this.nextAdvert : this.player.advertIndex;
    const contentIndex = typeof this.prevContent !== "undefined" ? this.prevContent : this.player.contentIndex;
    const videoMightBeShown = this.player.playerStyle === "video" || this.player.widgetStyle === "video";

    if (wasIntro) { atTheStart = true; atTheEnd = false; introsOutrosIndex = -1; } // Choose from pre-roll advert placements after the intro.
    this.#setAdvert(chooseAdvert({ introsOutrosIndex, adverts, advertIndex, preloadAdvertIndex: this.player.preloadAdvertIndex, content, contentIndex, currentTime, atTheStart, atTheEnd, endsPlayback, playedAtTheEnd: this.playedAtTheEnd, errored, minDurationForMidroll, minTimeUntilEndForMidroll, videoMightBeShown, summary: this.player.summary }));
    if (!this.#isAdvert()) {
      const preloadAdvertIndex = chooseAdvert({ introsOutrosIndex, adverts, advertIndex: this.player.preloadAdvertIndex, content, contentIndex, currentTime: currentTime + 5, atTheStart, atTheEnd, endsPlayback, playedAtTheEnd: this.playedAtTheEnd, errored: preloadingErrored, minDurationForMidroll, minTimeUntilEndForMidroll, videoMightBeShown, summary: this.player.summary });
      // As when an active mid-roll errors. Otherwise it's retried once its ban expires, wherever the content is by then.
      // Nothing played, so there's no position to go back to: drop any stale one, which the Safari restart fix would jump to.
      if (preloadingErrored && preloadAdvertIndex === -1 && this.#isMidrollAdvert(this.player.preloadAdvertIndex)) { this.midrollPlayed = true; delete this.prevTime; }
      const preloadAdvert = this.player.adverts?.[preloadAdvertIndex];
      if (preloadAdvert?.vastUrl && ["mid-roll", "post-roll"].includes(preloadAdvert?.placement)) {
        this.player.preloadAdvertIndex = preloadAdvertIndex;
      } else {
        this.player.preloadAdvertIndex = -1;
      }
    } else {
      this.player.preloadAdvertIndex = -1;
    }

    const persistentAdImage = this.player.persistentAdImage;
    const persistentIndex = this.player.persistentIndex;

    this.player.persistentIndex = choosePersistentAdvert(persistentAdImage, persistentIndex, advertIndex, adverts);
  }

  #playDeferredIntroOutro() {
    if (this.player.playbackState !== "playing") { return; }
    if (typeof this.nextIntroOutro === "undefined") { return; }

    this.#setIntroOutro(this.nextIntroOutro);
    delete this.nextIntroOutro;
  }

  #playDeferredAdvert() {
    if (this.player.playbackState !== "playing") { return; }
    if (typeof this.nextAdvert === "undefined") { return; }

    this.#setAdvert(this.nextAdvert);
    delete this.nextAdvert;
  }

  #skipContentWithNoSources() {
    for (let i = 0; i <= this.player.content?.length; i += 1) {
      if (!this.#isPlayingContentWithNoSources()) { return; }
      this.handlePlaybackEnded();
    }
  }

  #isPlayingContentWithNoSources() {
    return this.player.playbackState === "playing" && this.#isContent() && this.player.mediaElement?.hasNoSources();
  }

  #setIntroOutro(index) {
    const defer = this.player.playbackState !== "playing" && index !== -1;
    if (defer) { this.nextIntroOutro = index; return; } else { delete this.nextIntroOutro; }

    const wasIntro = this.#isIntro();
    const isIntro = this.#isIntro(index);
    const introStarted = !wasIntro && isIntro;
    const introFinished = wasIntro && !isIntro;

    const wasOutro = this.#isOutro();
    const isOutro = this.#isOutro(index);
    const outroStarted = !wasOutro && isOutro;
    const outroFinished = wasOutro && !isOutro;

    // After an intro and before an outro. The content is restored at its end
    // after an outro, like after a post-roll.
    if (introFinished || outroStarted) { this.#pauseBeforeNextMedia(); }
    if (outroFinished) { this.player.mediaElement?.holdPlayback(0); }

    if (introStarted || outroStarted) { this.#overridePlayerState(); this.player.currentTime = 0; }

    this.player.introsOutrosIndex = index;

    if ((introFinished && !this.#isAdvert()) || outroFinished) { this.#restorePlayerState(); }
  }

  #setAdvert(index) {
    const defer = this.player.playbackState !== "playing" && index !== -1;
    if (defer) { this.nextAdvert = index; return; } else { delete this.nextAdvert; }

    const wasAdvert = this.#isAdvert();
    const isAdvert = index !== -1;

    const advertsStarted = !wasAdvert && isAdvert;
    const advertsFinished = wasAdvert && !isAdvert;

    // Either side of an advert. After a post-roll the content is restored at
    // its end, where it has to play straight away to end again: it would start
    // over if a pause that is still under way held it there.
    const trackChanged = this.player.contentIndex !== this.prevContent;
    const contentEnded = !trackChanged && this.playedAtTheEnd?.includes(this.player.advertIndex);

    if (advertsStarted || (advertsFinished && !contentEnded)) { this.#pauseBeforeNextMedia(); }
    if (advertsFinished && contentEnded) { this.player.mediaElement?.holdPlayback(0); }

    if (advertsStarted)  { this.#overridePlayerState(); this.player.currentTime = 0; }

    this.player.advertIndex = index;

    if (advertsFinished) { this.#restorePlayerState(); }
  }

  // Holds the next media back until the pause is up, counted from when something
  // was last heard. So there is no pause when playback starts with an advert,
  // after media that failed to play, or where one has already passed, e.g. either
  // side of content that was skipped. Call this before setting the props that
  // change the media, because the media element updates as soon as they are set.
  #pauseBeforeNextMedia() {
    const playing = this.player.playbackState === "playing";
    const remaining = pauseBetweenMedia - (performance.now() - this.heardAt);

    this.player.mediaElement?.holdPlayback(playing && remaining > 0 ? remaining : 0);
  }

  #overridePlayerState() {
    if (!this.#isIntro()) { this.prevTime = this.player.currentTime; }

    this.prevRate = this.player.playbackRate;
    this.prevContent = this.player.contentIndex;

    this.player.playbackRate = 1;
  }

  #restorePlayerState(mediaRestarted = false) {
    this.player.playbackRate = this.prevRate || 1;

    const trackChanged = this.player.contentIndex !== this.prevContent;
    if (!trackChanged || mediaRestarted) { this.player.currentTime = this.prevTime; }
    if (trackChanged && !mediaRestarted) { delete this.playedAtTheEnd; } // The new track plays from the start.

    if (mediaRestarted) {
      delete this.prevTime;
      delete this.prevRate;
    }

    delete this.prevContent;
  }

  #currentSegmentChanged({ contentIndex, segmentIndex }) {
    return (
      this.player.currentSegment?.contentIndex !== contentIndex ||
      this.player.currentSegment?.segmentIndex !== segmentIndex
    );
  }
}

export default RootController;
