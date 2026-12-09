<script>
  import { onMount, tick } from "svelte";
  import VastContainer from "./VastContainer.svelte";
  import orderedMediaSources from "../helpers/orderedMediaSources";
  import loadHlsIfNeeded from "../helpers/loadHlsIfNeeded";
  import { loadMetadata, loadMedia } from "../helpers/loadMedia";
  import timeFragment, { EPSILON } from "../helpers/timeFragment";
  import newEvent from "../helpers/newEvent";
  import parseMargin from "../helpers/parseMargin";
  import translate from "../helpers/translate";
  import blurElement from "../helpers/blurElement";
  import isIosSafari from "../helpers/isIosSafari";
  import findSegmentIndex from "../helpers/findSegmentIndex";
  import { withinSegmentLimit } from "../helpers/contentVariants";
  import findLoadedMedia from "../helpers/findLoadedMedia";
  import chooseSegmentElement from "../helpers/chooseSegmentElement";

  export let videoSizes;
  export let content;
  export let contentIndex;
  export let summary;
  export let activeIntroOrOutro;
  export let activeAdvert;
  export let preloadAdvert;
  export let advertConsent;
  export let maxImageSize;
  export let projectId;
  export let playlistId;
  export let contentId;
  export let contentLanguage;
  export let platform;
  export let vendorIdentifier;
  export let bundleIdentifier;
  export let playbackState;
  export let duration;
  export let currentTime;
  export let playbackRate;
  export let segmentLimit;
  export let prevPercentage;
  export let showUserInterface;
  export let videoBehindWidget;
  export let videoBehindStatic;
  export let videoMightBeShown;
  export let aspectRatio;
  export let isFullScreen;
  export let widgetPosition;
  export let widgetWidth;
  export let widgetMargin;
  export let widgetTarget;
  export let onEvent = () => {};
  export let metadataLoaded;
  export let video = undefined;

  let Hls, hls;
  let timeout;
  let time = 0;
  let loadCount = 0;
  let initialTime = currentTime;
  let loadedMedia;
  let timeUpdateTimeout;
  let noSourcesTimeout;
  let holdTimeout = null;

  const setTime = (t) => time = t;
  const preferVideo = () => videoMightBeShown;
  const hasVideo = () => sources.some(s => s.format === "video");
  export const hasNoSources = () => !!mediaObject && sources.length === 0 && !vastUrl;

  // Leaves a moment of silence before the next media starts, e.g. between an
  // advert and the content. Only the start is held back: the player's state has
  // already moved on, so nothing is left to do when the time is up but play.
  // Zero milliseconds ends a hold that is under way. A hidden page isn't held,
  // because its timers are throttled, or suspended on a locked phone, and
  // nothing else would start the media.
  export const holdPlayback = (milliseconds) => {
    if (document.hidden) { milliseconds = 0; }

    clearTimeout(holdTimeout);
    holdTimeout = milliseconds ? setTimeout(() => holdTimeout = null, milliseconds) : null;
  };

  const play = () => {
    if (holdTimeout) { return; }

    if (video?.paused) {
      video?.play()?.catch(handlePlayError);

      if (video.playbackRate !== playbackRate) {
        video.playbackRate = playbackRate;
      }
    }
  };

  const pause = () => !video?.paused && video?.pause();

  $: stylesNeeded = content.length > 0 && (videoBehindStatic || videoBehindWidget);
  $: if (stylesNeeded) { import("../helpers/loadTheStyles.ts"); }

  $: !activeAdvert && tick().then(() => setTime(currentTime));
  $: currentTime = time;

  let contentItem;
  $: { 
    const nextContentItem = content[contentIndex];
    if (nextContentItem !== contentItem) contentItem = nextContentItem;
  }
  $: segments = contentItem?.segments || [];

  $: contentIndex, activeIntroOrOutro, activeAdvert, loadCount += 1;
  $: isFirstLoad = loadCount === 1;
  $: startPosition = isFirstLoad && initialTime;

  $: mediaObject = activeIntroOrOutro;
  $: !activeIntroOrOutro && (mediaObject = activeAdvert);
  $: !activeIntroOrOutro && !activeAdvert && !summary && (mediaObject = contentItem);
  $: !activeIntroOrOutro && !activeAdvert && summary && (mediaObject = contentItem?.summarization);

  $: sources = orderedMediaSources(mediaObject, preferVideo(), videoSizes);

  $: sources, metadataLoaded = false;
  $: sources, prevPercentage = 0;

  $: loadHlsIfNeeded(sources[0], video).then(lib => Hls = lib);
  $: hls = loadMetadata(sources[0], video, Hls, hls, handleHlsError, handleLoadedMetadata, play);

  $: (playbackState === "playing" || preferVideo()) && loadMedia(hls, startPosition);

  $: vastUrl = activeAdvert?.vastUrl;
  $: placement = activeAdvert?.placement;
  $: customUrl = activeAdvert?.clickThroughUrl;
  $: preloadVastUrl = preloadAdvert?.vastUrl;

  $: controlPlayback = !vastUrl && (metadataLoaded || isIosSafari());
  $: holdTimeout, controlPlayback && (playbackState === "playing" ? play() : pause()); // Runs again when a hold ends.
  $: vastUrl && pause(); // The content mustn't play while a VAST advert loads.

  $: videoBehindStaticWidget = videoBehindWidget && widgetTarget;
  $: videoBehindSlidingWidget = videoBehindWidget && !widgetTarget;

  $: margin = parseMargin(widgetMargin);
  $: marginWidth = `calc(${margin.left} + ${margin.right})`;

  $: position = videoBehindSlidingWidget && widgetPosition !== "auto" ? `fixed-${widgetPosition}` : "";
  $: style = videoBehindSlidingWidget ? `width: ${widgetWidth}; --margin: ${widgetMargin}; --margin-width: ${marginWidth}` : "";

  $: atTheStart = playbackState !== "playing" && currentTime <= EPSILON;

  // TODO: is it possible to also set the currentTime when changing to video for continuity?
  $: videoMightBeShown && loadedMedia?.format === "audio" && hasVideo() && atTheStart && (mediaObject = mediaObject);
  $: isMinimalUi = loadedMedia?.format === "video" && aspectRatio < 1 && !isFullScreen;

  $: segmentIndex = activeIntroOrOutro || activeAdvert || atTheStart ? -1 : findSegmentIndex(segments, currentTime, summary);
  $: segmentIndex, handleSegmentUpdate();

  $: videoBehindSlidingWidget && animate();

  $: mediaObject, sources, vastUrl, playbackState, checkForNoSources();
  $: sources.length === 0 && !vastUrl && unloadPreviousMedia();

  const animate = () => {
    if (timeout) { clearTimeout(timeout); }
    timeout = setTimeout(() => timeout = null, 500);
  };

  const handlePlay = () => {
    onEvent(newEvent({
      type: "PlaybackPlaying",
      description: "The media began playing from its current playback time.",
      initiatedBy: "media",
    }));

    if (!activeIntroOrOutro && !activeAdvert && !withinSegmentLimit(segments, 0, summary, segmentLimit)) {
      handleSegmentLimitReached();
    }
  };

  const handlePause = () => {
    if (vastUrl) { return; } // The content was paused for the VAST advert, not by the user.
    onEvent(newEvent({
      type: "PlaybackPaused",
      description: "The media became paused at its current playback time.",
      initiatedBy: "media",
    }));
  };

  const handleEnded = () => {
    onEvent(newEvent({
      type: "PlaybackEnded",
      description: "The media finished playing because it reached the end.",
      initiatedBy: "media",
    }));
  };

  const handlePlaying = () => {
    clearTimeout(timeUpdateTimeout);
    timeUpdateTimeout = setTimeout(() => {
      setTime(video.currentTime - 0.1);
    }, 3000);
  };

  const handleDurationChange = () => {
    onEvent(newEvent({
      type: "DurationUpdated",
      description: "The media's duration was updated.",
      initiatedBy: "media",
    }));
  };

  const handleLoadedMetadata = () => {
    if (metadataLoaded) { return; }

    metadataLoaded = true;
    loadedMedia = findLoadedMedia(sources, video);

    onEvent(newEvent({
      type: "MetadataLoaded",
      description: "The media finished loading its metadata.",
      initiatedBy: "media",
      loadedMedia,
    }));
  };

  const handleLoadedData = () => {
    loadedMedia = findLoadedMedia(sources, video);

    onEvent(newEvent({
      type: "MediaLoaded",
      description: "The media finished loading its first frame of data.",
      initiatedBy: "media",
      loadedMedia,
    }));
  };

  const handleSegmentLimitReached = () => {
    onEvent(newEvent({
      type: "SegmentLimitReached",
      description: "The media's segment limit was reached.",
      initiatedBy: "media",
    }));
  };

  const handleTimeUpdate = () => {
    // Ensure the correct duration is sent to analytics for vast ads.
    if (vastUrl) { return; }

    clearTimeout(timeUpdateTimeout);
    timeUpdateTimeout = undefined;
    onEvent(newEvent({
      type: "CurrentTimeUpdated",
      description: "The media's current time was updated.",
      initiatedBy: "media",
    }));

    if (!activeIntroOrOutro && !activeAdvert && !withinSegmentLimit(segments, segmentIndex, summary, segmentLimit)) {
      handleSegmentLimitReached();
    }
  };

  const handleSeeked = () => {
    onEvent(newEvent({
      type: "MediaSeeked",
      description: "The media completed the seek operation.",
      initiatedBy: "media",
    }));
  };

  const handleSegmentUpdate = () => {
    const segment = segments[segmentIndex];
    const segmentElement = chooseSegmentElement(segment);

    onEvent(newEvent({
      type: "CurrentSegmentUpdated",
      description: "The media's current segment was updated.",
      initiatedBy: "media",
      segment,
      contentIndex,
      segmentIndex,
      segmentElement, // Might be undefined.
      precedence: 0,
    }));
  };

  const handleRateChange = () => {
    onEvent(newEvent({
      type: "PlaybackRateUpdated",
      description: "The media's playback rate was updated.",
      initiatedBy: "media",
    }));
  };

  const handlePlayError = (error) => {
    if (error?.name === "NotSupportedError") { video.src = null; }
    if (error?.name === "AbortError") { controlPlayback && playbackState === "playing" && play(); return; } // Unless it was stopped or paused since, or a VAST advert took over.
    if (error?.name !== "NotAllowedError") { throw error; }

    onEvent(newEvent({
      type: "PlaybackNotAllowed",
      description: "The media cannot play because there was no user event.",
      initiatedBy: "media",
    }));
  };

  const checkForNoSources = () => {
    clearTimeout(noSourcesTimeout);
    if (playbackState === "playing" && hasNoSources()) {
      noSourcesTimeout = setTimeout(() => {
        playbackState === "playing" && hasNoSources() && handleNoSourcesError();
      })
    }
  };

  const unloadPreviousMedia = async () => {
    await tick();
    if (sources.length > 0 || vastUrl || !video?.currentSrc) { return; }
    const prevRate = video.playbackRate;
    video.removeAttribute("src");
    video.load();
    video.playbackRate = prevRate;
  };

  const handleNoSourcesError = () => {
    console.warn("BeyondWords.Player: error while loading media");

    onEvent(newEvent({
      type: "PlaybackErrored",
      description: "The media failed to play.",
      initiatedBy: "media",
      mediaType: "native",
      errorMessage: "The video tag does not contains any sources.",
    }));
  };

  const handleSourceError = (sourceIndex) => () => {
    console.warn(`BeyondWords.Player: error while loading ${sources[sourceIndex]?.contentType} source`);

    const isLastSource = sourceIndex === sources.length - 1;
    if (!isLastSource) { return; }

    onEvent(newEvent({
      type: "PlaybackErrored",
      description: "The media failed to play.",
      initiatedBy: "media",
      mediaType: "native",
      mediaUrl: sources[0].url,
      errorMessage: "The video tag contains sources but none are playable.",
    }));
  };

  const handleHlsError = async (event, data) => {
    if (!data.fatal) { return; }

    hls?.detachMedia?.();
    hls?.destroy?.();
    // Don't set hls to null, otherwise we'd call loadMetadata again.

    onEvent(newEvent({
      type: "PlaybackErrored",
      description: "The media failed to play.",
      initiatedBy: "media",
      mediaType: "HLS",
      mediaUrl: sources[0].url,
      errorMessage: `${data.type} ${data.details}`,
    }));
  };

  const handleFullScreenChange = () => {
    onEvent(newEvent({
      type: "FullScreenModeUpdated",
      description: "The browser entered or exited full screen mode.",
      initiatedBy: "browser",
    }));
  };

  onMount(() => {
    const listener1 = addEventListener("fullscreenchange", handleFullScreenChange);
    const listener2 = addEventListener("webkitfullscreenchange", handleFullScreenChange);

    return () => {
      clearTimeout(noSourcesTimeout);
      clearTimeout(holdTimeout);
      removeEventListener("fullscreenchange", listener1);
      removeEventListener("fullscreenchange", listener2);
    };
  });
</script>

<svelte:document on:visibilitychange={() => document.hidden && holdPlayback(0)} />

{#if content.length > 0}
  <div class="media-element {position}" class:animating={timeout} class:behind-static={videoBehindStatic || videoBehindStaticWidget} class:behind-sliding-widget={videoBehindSlidingWidget} class:headless={!showUserInterface} class:minimal-ui={isMinimalUi} {style}>
    <div class="inner" style={`--aspect-ratio: ${aspectRatio}`}>
      <!-- svelte-ignore a11y-media-has-caption -->
      <video bind:this={video}
            bind:duration
            bind:currentTime={time}
            bind:playbackRate
            preload="metadata"
            playsinline
            disablepictureinpicture
            on:play={handlePlay}
            on:pause={handlePause}
            on:ended={handleEnded}
            on:playing={handlePlaying}
            on:durationchange={handleDurationChange}
            on:loadedmetadata={handleLoadedMetadata}
            on:loadeddata={handleLoadedData}
            on:timeupdate={handleTimeUpdate}
            on:seeked={handleSeeked}
            on:ratechange={handleRateChange}>
        {#key platform === "ios" && sources.map(({ url }) => url).join("")}
          {#if hls !== "pending" && !window.disableMediaLoad}
            {#each sources as { url, contentType, format }, i (i)}
              <source src={`${url}${timeFragment(isFirstLoad, initialTime, format)}`} type={contentType} on:error={handleSourceError(i)}>
            {/each}
          {/if}
        {/key}
      </video>

      {#if vastUrl || preloadVastUrl}
        {#key vastUrl || preloadVastUrl}
          <VastContainer vastUrl={vastUrl || preloadVastUrl} preloading={!!preloadVastUrl && !vastUrl} held={!!holdTimeout} {onEvent} {placement} {advertConsent} {maxImageSize} {projectId} {playlistId} {contentId} {contentLanguage} {platform} {vendorIdentifier} {bundleIdentifier} {video} bind:playbackState bind:duration bind:currentTime />
        {/key}
      {/if}

      {#if customUrl}
        <a class="custom-advert-link" href={customUrl} target="_blank" on:mouseup={blurElement} aria-label={translate("visitAdvert")}>&nbsp;</a>
      {/if}
    </div>
  </div>
{/if}

<style>
  :global(.beyondwords-player) {
    position: relative;
  }

  .media-element {
    display: none;
    align-items: center;
    justify-content: center;
    background: var(--beyondwords-video-background, black);
    overflow: hidden;
    min-width: 300px;
  }

  .media-element.minimal-ui {
    min-width: 200px;
  }

  .media-element:not(.headless) {
    border-radius: var(--beyondwords-media-radius, 8px);
  }

  .inner {
    width: 100%;
    height: 0;
    padding-bottom: calc(100% / var(--aspect-ratio));
    position: relative;
  }

  .inner video {
    position: absolute;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  /* A composited video isn't reliably clipped by an ancestor's radius, so it
     carries the same corners itself. */
  .media-element:not(.headless) .inner video {
    border-radius: var(--beyondwords-media-radius, 8px);
  }

  .behind-static {
    display: flex;
    position: absolute;
    width: 100%;
  }

  .headless {
    position: static;
  }

  .behind-sliding-widget {
    display: flex;
    position: fixed;
    width: 0;
    bottom: -100px /* ~!important */;
    right: 0;
    margin: var(--margin);
    animation: fly-widget 0.33s forwards;
    opacity: 0 /* ~!important */;
    z-index: 999;
  }

  .behind-sliding-widget:not(.animating) {
    bottom: 0;
    opacity: 1;
  }

  .fixed-left {
    right: auto;
    left: 0;
  }

  .fixed-center {
    left: 0;
    margin-left: auto;
    margin-right: auto;
    max-width: min(720px, 100% - var(--margin-width));
  }

  .custom-advert-link {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    right: 0;
    text-decoration: none;
  }

  @keyframes fly-widget {
    from { bottom: -100px; opacity: 0; }
    to { bottom: 0; opacity: 1; }
  }

  :global(.beyondwords-player.maximized),
  :global(.beyondwords-player.maximized .external-widget) {
    display: flex;
    align-items: center;
    background: var(--beyondwords-video-background, black);
  }

  :global(.beyondwords-player.maximized) .media-element {
    max-width: none;
    border-radius: 0;
    position: absolute;
    width: 100%;
    height: 100%;
  }

  :global(.beyondwords-player.maximized) .media-element .inner {
    height: 100%;
    padding-bottom: 0;
  }
</style>
