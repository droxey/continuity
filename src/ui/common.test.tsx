import {renderToStaticMarkup} from "react-dom/server";
import {test,expect} from "vitest";
import {Busy,bytes} from "./common";

test("formats sizes from bytes up to GiB",()=>{
  expect(bytes(512)).toBe("512 B");
  expect(bytes(2048)).toBe("2 KiB");
  expect(bytes(5*1048576)).toBe("5 MiB");
  expect(bytes(1313018702)).toBe("1.22 GiB");
});

test("shows read and total bytes on an accessible progress bar while reading a file",()=>{
  const html=renderToStaticMarkup(<Busy label="Reading and validating locally…" percent={31} read={400000000} total={1313018702} onCancel={()=>{}}/>);
  expect(html).toContain('role="progressbar"');
  expect(html).toContain('aria-label="Bytes read"');
  expect(html).toContain('aria-valuenow="31"');
  expect(html).toContain('aria-valuetext="31%, 381.5 MiB of 1.22 GiB"');
  expect(html).toContain("width:31%");
  expect(html).toContain("381.5 MiB of 1.22 GiB");
  expect(html).toContain(">31%<");
  expect(html).toContain("Cancel");
});

test("shows a percent without sizes when the total is unknown, and no bar before reading starts",()=>{
  const reading=renderToStaticMarkup(<Busy label="Reading" percent={0} onCancel={()=>{}}/>);
  expect(reading).toContain('aria-valuetext="0%"');
  expect(reading).not.toContain(" of ");
  const idle=renderToStaticMarkup(<Busy label="Extracting" percent={null} onCancel={()=>{}}/>);
  expect(idle).not.toContain("progressbar");
  expect(idle).toContain("Extracting");
});
