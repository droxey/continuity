export class DownloadBuffer {
  private parts: ArrayBuffer[] = [];
  private cancelled = false;
  byteLength = 0;

  append(part: ArrayBuffer) {
    if (this.cancelled) throw new Error("Download cancelled.");
    this.parts.push(part);
    this.byteLength += part.byteLength;
  }

  finish(mime: string) {
    if (this.cancelled) throw new Error("Download cancelled.");
    const file = new Blob(this.parts, {type: mime});
    this.parts = [];
    this.byteLength = 0;
    return file;
  }

  cancel() {
    this.cancelled = true;
    this.parts = [];
    this.byteLength = 0;
  }
}
