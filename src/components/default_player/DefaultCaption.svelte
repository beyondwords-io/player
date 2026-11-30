<script lang="ts">
  import newEvent from "../../helpers/newEvent";
  import translate from "../../helpers/translate";

  export let attributionHref: string;
  export let color: string;
  export let linkColor: string = color;
  export let disclosureLink: string | undefined = undefined;
  export let disclosureText: string | undefined = undefined;
  export let hoverColor: string;
  export let logoIconEnabled = true;
  export let onEvent: (event?: unknown) => void = () => {};

  // The same event the other styles' attribution emits, see BeyondWords.svelte.
  const handleAttributionClick = () => {
    onEvent(newEvent({
      type: "PressedBeyondWords",
      description: "The BeyondWords attribution was pressed to open the BeyondWords website in a new tab.",
      initiatedBy: "user",
    }));
  };
</script>

<div class="caption outside">
  {#if disclosureText}
    <span class="caption-left" class:linked={!!disclosureLink}>
      {#if disclosureLink}
        <a class="caption-link" href={disclosureLink} target="_blank" rel="noopener noreferrer" style="color: {linkColor}; border-bottom-color: {linkColor}; outline-color: {linkColor}; --hover-color: {hoverColor}">{disclosureText}</a>
      {:else}
        <span class="caption-text" style="color: {color}">{disclosureText}</span>
      {/if}
    </span>
  {/if}
  {#if logoIconEnabled}
    <a class="caption-link" href={attributionHref} target="_blank" rel="noopener" style="color: {color}; border-bottom-color: {color}; outline-color: {color}; --hover-color: {hoverColor}" on:click={handleAttributionClick} aria-label={translate("visitBeyondWords")}>{translate("poweredByBeyondWords")}</a>
  {/if}
</div>

<style>
  :global(.beyondwords-player.maximized) .caption.outside { display: none; }

  .caption {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    /* Wrapped lines are 4px apart, so a focused link's ring (2px out, 2px
       wide) clears the other link's underline and letters. */
    gap: 4px 12px;
    background: transparent;
  }

  .caption.outside { padding: 6px 8px 0; }

  /* The disclosure is a transparency notice, so it wraps rather than being
     cut off. As inline text, a linked disclosure keeps its dotted underline
     on every line. It is sized like the text it holds, so wrapped lines sit
     as close as the text does rather than at the player's full line height,
     and a single line keeps exactly the height it had before it could wrap.
     Once it would be left less than about 20 characters beside the
     attribution, and does not fit in less, the attribution moves to a line
     of its own instead. */
  .caption-left {
    flex: 1 1 12em;
    min-width: 0;
    max-width: max-content;
    font-size: calc(10em / 16);
  }

  /* An inline link's underline does not count towards the line's height, as
     it did when the link was a flex item, so the line makes room for it. */
  .caption-left.linked { padding-bottom: 1px; }

  .caption-text,
  .caption-link {
    font-weight: 500;
    letter-spacing: 0.02em;
  }

  .caption-left .caption-text,
  .caption-left .caption-link {
    font-size: 1em;
    overflow-wrap: anywhere;
  }

  /* The attribution is a fixed label: it keeps its line, and stays at the
     end when it wraps onto a line of its own. With large text in a very
     narrow player even a line of its own can be too short, and then it ends
     in an ellipsis, as it always did, rather than running off the player. */
  .caption > .caption-link {
    flex-shrink: 0;
    max-width: 100%;
    margin-inline-start: auto;
    overflow: hidden;
    font-size: calc(10em / 16);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .caption-link {
    text-decoration: none;
    border-bottom-width: 1px;
    border-bottom-style: dotted;
    cursor: pointer;
  }

  @media (hover: hover) and (pointer: fine) {
    .caption-link:hover {
      color: var(--hover-color);
      border-bottom-color: var(--hover-color);
    }
  }

  .caption-link:focus-visible {
    outline-width: 2px;
    outline-style: solid;
    outline-offset: 2px;
  }
</style>
