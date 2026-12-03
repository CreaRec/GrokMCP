import { describe, expect, it } from "vitest";
import { detectCarrier, detectCarriers, normalizeTrackingNumber } from "./detect.js";

describe("normalizeTrackingNumber", () => {
  it("strips spaces and hyphens and uppercases", () => {
    expect(normalizeTrackingNumber("1z 999-aa10123456784")).toBe("1Z999AA10123456784");
  });
});

describe("detectCarriers", () => {
  it("detects UPS 1Z numbers", () => {
    expect(detectCarriers("1Z999AA10123456784")).toEqual(["ups"]);
    expect(detectCarrier("1Z999AA10123456784")).toBe("ups");
  });

  it("detects FedEx 12/15 digit numbers", () => {
    expect(detectCarriers("794612345678")).toEqual(["fedex"]);
    expect(detectCarriers("123456789012345")).toEqual(["fedex"]);
  });

  it("detects FedEx 20/22 digit numbers that do not start with 9", () => {
    expect(detectCarriers("12345678901234567890")).toEqual(["fedex"]);
    expect(detectCarriers("1234567890123456789012")).toEqual(["fedex"]);
  });

  it("marks 20-22 digit numbers starting with 9 as usps+fedex ambiguous", () => {
    expect(detectCarriers("9400111899223344556677")).toEqual(["usps", "fedex"]);
    expect(detectCarrier("9400111899223344556677")).toBeNull();
  });

  it("detects USPS S10 international numbers", () => {
    expect(detectCarriers("EJ123456789US")).toEqual(["usps"]);
    expect(detectCarriers("cp123456789us")).toEqual(["usps"]);
  });

  it("returns empty for unrecognized formats", () => {
    expect(detectCarriers("ABC")).toEqual([]);
    expect(detectCarriers("12345")).toEqual([]);
  });
});
