// CRC-32 (IEEE, same as Python zlib.crc32) over UTF-8 bytes – used to find ego/prov bucket shards.
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const enc = new TextEncoder();

export function crc32(s: string): number {
  let c = 0xffffffff;
  for (const b of enc.encode(s)) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
