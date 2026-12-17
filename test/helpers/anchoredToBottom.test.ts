import anchoredToBottom from "../../src/helpers/anchoredToBottom";

describe("anchoredToBottom", () => {
  // jsdom has no layout, so each test places the elements itself.
  const place = (node, { top, bottom }, { fixed = true } = {}) => {
    if (fixed) { node.style.position = "fixed"; }
    node.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => {} });
  };

  // A floating container that fits around the player, as a publisher's does.
  const float = (wrapper, player, box) => {
    place(wrapper, box);
    place(player, box, { fixed: false });
  };

  let wrapper;
  let player;

  beforeEach(() => {
    window.innerHeight = 900;
    wrapper = document.createElement("div");
    player = document.createElement("div");
    wrapper.appendChild(player);
    document.body.appendChild(wrapper);
  });

  afterEach(() => wrapper.remove());

  it("is false for a player in the flow of the page", () => {
    expect(anchoredToBottom(player)).toEqual(false);
  });

  it("is true inside a container floating at the bottom of the window", () => {
    float(wrapper, player, { top: 672, bottom: 884 });
    expect(anchoredToBottom(player)).toEqual(true);
  });

  it("is false inside a container floating at the top of the window", () => {
    float(wrapper, player, { top: 16, bottom: 228 });
    expect(anchoredToBottom(player)).toEqual(false);
  });

  it("counts the element itself", () => {
    place(player, { top: 828, bottom: 884 });
    expect(anchoredToBottom(player)).toEqual(true);
  });

  it("is false inside a fixed container that holds much more than the player", () => {
    // An app shell filling the window, and a scrolling area under a fixed
    // header, which ends at the window's bottom edge.
    place(player, { top: 100, bottom: 312 }, { fixed: false });

    place(wrapper, { top: 0, bottom: 900 });
    expect(anchoredToBottom(player), "app shell").toEqual(false);

    place(wrapper, { top: 56, bottom: 900 });
    expect(anchoredToBottom(player), "under a header").toEqual(false);
  });

  it("allows a container a little larger than the player, for its padding", () => {
    place(wrapper, { top: 660, bottom: 884 });
    place(player, { top: 672, bottom: 872 }, { fixed: false });
    expect(anchoredToBottom(player)).toEqual(true);
  });

  // A short window: 400px, the container 16px off the bottom.
  describe("a panel tall for its window", () => {
    beforeEach(() => { window.innerHeight = 400; });

    it("is still anchored at the bottom when it runs off the top", () => {
      float(wrapper, player, { top: -86, bottom: 384 });
      expect(anchoredToBottom(player), "open, 470px").toEqual(true);

      float(wrapper, player, { top: 328, bottom: 384 });
      expect(anchoredToBottom(player), "folded, 56px").toEqual(true);
    });

    it("is still anchored at the bottom when it nearly fills the window", () => {
      float(wrapper, player, { top: 9, bottom: 384 });
      expect(anchoredToBottom(player)).toEqual(true);
    });

    it("is not, when it is held at the top and runs off the bottom", () => {
      float(wrapper, player, { top: 16, bottom: 486 });
      expect(anchoredToBottom(player)).toEqual(false);
    });
  });

  it("goes by the nearest fixed ancestor", () => {
    const shell = document.createElement("div");
    document.body.appendChild(shell);
    shell.appendChild(wrapper);
    place(shell, { top: 0, bottom: 900 });
    float(wrapper, player, { top: 672, bottom: 884 });

    expect(anchoredToBottom(player)).toEqual(true);
    shell.remove();
  });

  it("is false with no element", () => {
    expect(anchoredToBottom(undefined)).toEqual(false);
  });
});
