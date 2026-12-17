import { describe, expect, it } from "vitest";
import { attachmentRefsIn, attachmentSrc, imageRef, rewriteAttachmentRefs } from "./refs";

describe("attachmentRefsIn", () => {
  it("finds every referenced id once, in first mention order", () => {
    const text = `Look at this ![shot](${attachmentSrc("aaa-bbb")}) and ${attachmentSrc("ccc")} then ${attachmentSrc("aaa-bbb")} again`;
    expect(attachmentRefsIn(text)).toEqual(["aaa-bbb", "ccc"]);
  });

  it("finds none in plain text or other paths", () => {
    expect(attachmentRefsIn("no images here")).toEqual([]);
    expect(attachmentRefsIn("/api/tasks/abc and /attachments/xyz")).toEqual([]);
  });
});

describe("rewriteAttachmentRefs", () => {
  it("swaps only the ids the rename maps", () => {
    const text = `${imageRef("old-1")} stays ${attachmentSrc("keep-me")} and ${imageRef("old-2")}`;
    expect(rewriteAttachmentRefs(text, (id) => `new-${id}`)).toBe(`${imageRef("new-old-1")} stays ${attachmentSrc("new-keep-me")} and ${imageRef("new-old-2")}`);
  });
});
