// Whether an element sits in something fixed to the bottom of the window: the
// player's own docked widget, or a publisher's floating container. Growing such
// an element moves its top edge up instead of its bottom edge down, so a panel
// in it opens upward.
//
// The nearest fixed ancestor decides. Its computed top and bottom are no help:
// for a positioned element both resolve to pixels, set or not. Where it sits
// is, so one nearer the bottom of the window than the top counts as anchored
// there. One that fills the window, like an app shell, is nearer neither.
const anchoredToBottom = (element: Element | null | undefined, view: Window = window): boolean => {
  for (let node = element; node; node = node.parentElement) {
    if (view.getComputedStyle(node).position !== "fixed") { continue; }

    const box = node.getBoundingClientRect();
    return view.innerHeight - box.bottom < box.top;
  }

  return false;
};

export default anchoredToBottom;
