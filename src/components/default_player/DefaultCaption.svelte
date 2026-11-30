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
  <span class="caption-left">
    {#if disclosureText && disclosureLink}
      <a class="caption-link" href={disclosureLink} target="_blank" rel="noopener noreferrer" style="color: {linkColor}; border-bottom-color: {linkColor}; outline-color: {linkColor}; --hover-color: {hoverColor}">{disclosureText}</a>
    {:else if disclosureText}
      <span class="caption-text" style="color: {color}">{disclosureText}</span>
    {/if}
  </span>
  {#if logoIconEnabled}
    <a class="caption-link" href={attributionHref} target="_blank" rel="noopener" style="color: {color}; border-bottom-color: {color}; outline-color: {color}; --hover-color: {hoverColor}" on:click={handleAttributionClick} aria-label={translate("visitBeyondWords")}>{translate("poweredByBeyondWords")}</a>
  {/if}
</div>

<style>
  :global(.beyondwords-player.maximized) .caption.outside { display: none; }

  .caption {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    background: transparent;
  }

  .caption.outside { padding: 6px 8px 0; }

  /* The disclosure is a transparency notice, so it wraps rather than being
     cut off. As inline text, a linked disclosure keeps its dotted underline
     on every line. */
  /* Sized like the text it holds, so wrapped lines sit as close as the text
     does rather than at the player's full line height. A single line keeps
     exactly the height it had before it could wrap. */
  .caption-left {
    flex: 1 1 auto;
    min-width: 0;
    font-size: calc(10em / 16);
  }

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

  /* The attribution is a fixed label: it keeps its line. */
  .caption > .caption-link {
    flex-shrink: 0;
    font-size: calc(10em / 16);
    white-space: nowrap;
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
