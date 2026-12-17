import anchoredToBottom from "../../src/helpers/anchoredToBottom";

describe("anchoredToBottom", () => {
  // jsdom has no layout, so each test places the fixed element itself.
  const place = (node, { top, bottom }) => {
    node.style.position = "fixed";
    node.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => {} });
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
    place(wrapper, { top: 672, bottom: 884 });
    expect(anchoredToBottom(player)).toEqual(true);
  });

  it("is false inside a container floating at the top of the window", () => {
    place(wrapper, { top: 16, bottom: 228 });
    expect(anchoredToBottom(player)).toEqual(false);
  });

  it("is false inside a fixed container that fills the window", () => {
    place(wrapper, { top: 0, bottom: 900 });
    expect(anchoredToBottom(player)).toEqual(false);
  });

  it("counts the element itself, like the player's own docked widget", () => {
    place(player, { top: 828, bottom: 884 });
    expect(anchoredToBottom(player)).toEqual(true);
  });

  it("goes by the nearest fixed ancestor", () => {
    const shell = document.createElement("div");
    document.body.appendChild(shell);
    shell.appendChild(wrapper);
    place(shell, { top: 0, bottom: 900 });
    place(wrapper, { top: 672, bottom: 884 });

    expect(anchoredToBottom(player)).toEqual(true);
    shell.remove();
  });

  it("is false with no element", () => {
    expect(anchoredToBottom(undefined)).toEqual(false);
  });
});
