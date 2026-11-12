
// Accept only bounded, square JPEG data URLs produced by the avatar cropper.
// SVG, remote URLs, and arbitrary files are not accepted as account images.
export function validateAvatar(value) {
  if (value === '') return '';
  const invalid = () => { throw new Error('Avatar must be a square JPG image up to 512 × 512 pixels and 128 KB'); };
  if (typeof value !== 'string' || value.length > 180000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) invalid();
  const bytes = Buffer.from(value.slice('data:image/jpeg;base64,'.length), 'base64');
  if (bytes.length > 128 * 1024 || bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) invalid();
  let width, height;
  const frames = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset < bytes.length - 2) {
    if (bytes[offset++] !== 0xff) invalid();
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) invalid();
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) invalid();
    if (frames.has(marker)) {
      if (length < 8) invalid();
      height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5);
      break;
    }
    offset += length;
  }
  if (!width || width !== height || width > 512) invalid();
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}
