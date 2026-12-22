import { describe, expect, it } from "vitest";
import { spreadLabels, ticks } from "./chartLayout";

describe("ticks", () => {
  it.each([
    [0, [0, 1]],
    [3, [0, 1, 2, 3]],
    [26, [0, 10, 20, 30]],
    [476, [0, 100, 200, 300, 400, 500]],
    [860, [0, 200, 400, 600, 800, 1000]],
  ])("covers %d with round steps", (max, expected) => {
    expect(ticks(max)).toEqual(expected);
  });
});

describe("spreadLabels", () => {
  it("leaves labels that are far enough apart alone", () => {
    expect(spreadLabels([100, 20, 60], 15, 0, 200)).toEqual([100, 20, 60]);
  });

  it("separates close labels, keeping their order", () => {
    expect(spreadLabels([52, 50, 51], 15, 0, 200)).toEqual([80, 50, 65]);
  });

  it("pushes labels back inside the lower edge", () => {
    expect(spreadLabels([198, 199, 200], 15, 0, 200)).toEqual([170, 185, 200]);
  });
});
