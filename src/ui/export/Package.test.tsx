import {renderToStaticMarkup} from "react-dom/server";
import {test,expect} from "vitest";
import {PreviewText} from "./PreviewText";
test("renders imported markup as inert characters and marks truncated previews",()=>{
  const html=renderToStaticMarkup(<PreviewText text="<img onerror=boom>" truncated/>);
  expect(html).not.toContain("<img");
  expect(html).toContain("&lt;img");
  expect(html).toContain("first part");
});
