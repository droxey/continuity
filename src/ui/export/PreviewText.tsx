export function PreviewText({text,truncated}:{text:string,truncated:boolean}) {
  return <><pre className="preview">{text||"No preview text."}</pre>
    {truncated&&<p className="subtle">Showing the first part of the package. The download contains the complete file.</p>}</>;
}
