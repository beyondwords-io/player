// Whether an element sits in something fixed to the bottom of the window: a
// publisher's floating container. Growing such an element moves its top edge
// up instead of its bottom edge down, so a panel in it opens upward. (The
// player's own docked widget is known to be, and needs no guessing.)
//
// The nearest fixed ancestor decides, and only if it fits closely around the
// element: a fixed container that holds much more, like an app shell or a
// scrolling area under a fixed header, is the page's layout, not a float.
//
// Its computed top and bottom are no help: for a positioned element both
// resolve to pixels, set or not. Where it sits is. A container is anchored at
// the bottom when its bottom edge is on screen and nearer the window's bottom
// than its top edge is to the window's top - or when the container is so tall
// that its top has run off the window or close to it, which says nothing
// about the edge that holds it, and floating panels sit at the bottom. Its
// bottom edge stays put as it folds, so the answer does too.
const HUG_SLACK = 64;

const anchoredToBottom = (element: Element | null | undefined, view: Window = window): boolean => {
  if (!element) { return false; }

  const own = element.getBoundingClientRect();

  for (let node: Element | null = element; node; node = node.parentElement) {
    if (view.getComputedStyle(node).position !== "fixed") { continue; }

    const box = node.getBoundingClientRect();
    if (box.height > own.height + HUG_SLACK) { return false; }

    const bottomGap = view.innerHeight - box.bottom;
    const topGap = box.top;
    return bottomGap >= 0 && (topGap < 0 || bottomGap < topGap || box.height > view.innerHeight / 2);
  }

  return false;
};

export default anchoredToBottom;
