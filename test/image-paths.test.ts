// Image file paths in your message (S32): a pasted image Pi sent as its path shows as the image.

import { test } from "node:test";
import assert from "node:assert/strict";

import { createItemsBuilder, itemsFromEntries, type ChatItem } from "../src/model/items.ts";
import { renderChatRows, type RenderDeps } from "../src/view/render.ts";
import { deps, strip } from "./fake-deps.ts";

type User = Extract<ChatItem, { kind: "user" }>;
const entry = (id: string, content: unknown) => ({ type: "message", id, message: { role: "user", content, timestamp: 1 } });
const users = (content: unknown) => itemsFromEntries([entry("m", content)]).filter((i): i is User => i.kind === "user");
const P = "/tmp/pi-clipboard-39eb5a0a.png";

test("a message that is only an image path: no text, the path as an image", () => {
  const [u] = users(P);
  assert.equal(u!.text, "");
  assert.deepEqual(u!.imagePaths, [P]);
  assert.equal(u!.images, 1);
});

test("a path on its own line goes; the rest of the text stays", () => {
  const [u] = users(`${P}\nque es esto?`);
  assert.equal(u!.text, "que es esto?");
  assert.deepEqual(u!.imagePaths, [P]);
  const [v] = users([{ type: "text", text: `mira esto:\n\n  ${P}  \n` }]);
  assert.equal(v!.text, "mira esto:");
});

test("a path inside a sentence stays in the text, and is still drawn", () => {
  const [u] = users(`mira ${P} y dime`);
  assert.equal(u!.text, `mira ${P} y dime`);
  assert.deepEqual(u!.imagePaths, [P]);
});

test("other paths are untouched; ~/ paths count; the same path once; case-insensitive extensions", () => {
  const [a] = users("abre /tmp/notes.txt por favor");
  assert.equal(a!.imagePaths, undefined);
  assert.equal(a!.images, undefined);
  const [b] = users(`~/shots/A.JPG\n${P}\n${P}`);
  assert.equal(b!.text, "");
  assert.deepEqual(b!.imagePaths, ["~/shots/A.JPG", P]);
  assert.equal(b!.images, 2);
  const [c] = users("http://x.dev/a.png is a URL, not a file");
  assert.equal(c!.imagePaths, undefined);
});

test("real image blocks and paths add up", () => {
  const [u] = users([{ type: "text", text: P }, { type: "image", data: "AAAA", mimeType: "image/png" }]);
  assert.equal(u!.images, 2);
  assert.deepEqual(u!.imagePaths, [P]);
  assert.equal(u!.imageData?.length, 1);
});

test("the incremental builder reads paths the same as a fresh read", () => {
  const entries = [entry("m1", `${P}\nhola`), entry("m2", "sin imagen")];
  const b = createItemsBuilder();
  for (let n = 1; n <= entries.length; n++) assert.deepEqual(b.build(entries.slice(0, n)), itemsFromEntries(entries.slice(0, n)));
});

const ESC = "\x1b";
const seq = (data: string) => `${ESC}_Ga=T,i=${data};${ESC}\\`;

test("render: a path's image is read through readImage and drawn (clickable); unreadable ones keep the marker", () => {
  const read: string[] = [];
  const d: RenderDeps = {
    ...deps,
    image: (data) => [seq(data), "", ""],
    readImage: (path) => (read.push(path), path === P ? { data: "PIX", mimeType: "image/png" } : undefined),
  };
  const u: ChatItem = { id: "u", kind: "user", text: "", images: 2, imagePaths: [P, "/tmp/gone.png"] };
  const r = renderChatRows([u], 40, d);
  assert.deepEqual(read, [P, "/tmp/gone.png"]);
  assert.ok(r.lines.some((l) => l.includes(seq("PIX"))), "the file's image is drawn");
  assert.ok(r.lines.map(strip).some((l) => /🖼️ image attached/.test(l)), "the unreadable one keeps the marker");
  assert.equal([...(r.images ?? new Map()).values()][0]?.image?.data, "PIX", "click opens it in the modal");
  // Without readImage (or with no Kitty), both stay markers.
  const plain = renderChatRows([u], 40, deps).lines.map(strip).join("\n");
  assert.match(plain, /🖼️ 2 images attached/);
});
