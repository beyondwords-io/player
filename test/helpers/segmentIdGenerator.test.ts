import SegmentIdGenerator from "../../src/helpers/segmentIdGenerator";

describe("SegmentIdGenerator", () => {
  it("returns null if there is no segment or the segment has no element", () => {
    const ids = new SegmentIdGenerator();

    expect(ids.fetchOrAdd(null)).toEqual(null);
    expect(ids.fetchOrAdd(undefined)).toEqual(null);
    expect(ids.fetchOrAdd({ marker: "marker-1" })).toEqual(null);
    expect(ids.fetchOrAdd({ marker: "marker-1", segmentElement: null })).toEqual(null);
  });

  it("uses the marker if the segment has one", () => {
    const ids = new SegmentIdGenerator();
    const segmentElement = document.createElement("p");

    expect(ids.fetchOrAdd({ marker: "marker-1", segmentElement })).toEqual("marker-1");
  });

  it("generates an id for the element if the segment has no marker", () => {
    const ids = new SegmentIdGenerator();
    const segmentElement = document.createElement("p");

    const id = ids.fetchOrAdd({ segmentElement });

    expect(typeof id).toEqual("string");
    expect(id.length).toBeGreaterThan(0);
  });

  it("returns the same id each time for the same element", () => {
    const ids = new SegmentIdGenerator();
    const segmentElement = document.createElement("p");

    const id = ids.fetchOrAdd({ segmentElement });

    expect(ids.fetchOrAdd({ segmentElement })).toEqual(id);
    expect(ids.fetchOrAdd({ segmentElement, marker: null })).toEqual(id);
  });

  it("returns different ids for different elements", () => {
    const ids = new SegmentIdGenerator();

    const id1 = ids.fetchOrAdd({ segmentElement: document.createElement("p") });
    const id2 = ids.fetchOrAdd({ segmentElement: document.createElement("p") });

    expect(id1).not.toEqual(id2);
  });
});
