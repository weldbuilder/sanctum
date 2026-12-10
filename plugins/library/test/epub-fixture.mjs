// Builds EPUB and other zip files in memory, so no binary fixture is committed.
import { deflateRawSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data) => (data.reduce((c, byte) => crcTable[(c ^ byte) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** A zip of [name, content] pairs (names are kept exactly as given, duplicates too). `stored` skips compression. */
export function zip(entries, { stored = false } = {}) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content);
    const packed = stored ? data : deflateRawSync(data);
    const label = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(label.length, 26);
    const header = Buffer.alloc(46);
    local.copy(header, 0, 0, 30);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    local.copy(header, 8, 6, 30);
    header.writeUInt32LE(offset, 42);
    central.push(header, label);
    parts.push(local, label, packed);
    offset += 30 + label.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

const xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
const page = (title, body) => `${xml}<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`;

/** The files of a small EPUB 3: container, package, nav, NCX and one XHTML page per chapter ({ title, paragraphs }). */
export function epubFiles({ title = 'The Lamp Room', author = 'Echo', chapters } = {}) {
  chapters ??= [
    { title: 'The Door', paragraphs: ['Echo found a door at the end of the hall.', 'Sam held the lamp.'] },
    { title: 'The Stair', paragraphs: ['The stair went down, and Sam went first.'] },
    { title: 'The Lamp Room', paragraphs: ['At the bottom, Echo lit every lamp.'] },
  ];
  const id = (i) => `c${i + 1}`;
  return [
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', `${xml}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ['OEBPS/content.opf', `${xml}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:1</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${chapters.map((_, i) => `<item id="${id(i)}" href="${id(i)}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine toc="ncx">${chapters.map((_, i) => `<itemref idref="${id(i)}"/>`).join('')}</spine></package>`],
    ['OEBPS/nav.xhtml', page('Contents', `<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol>${chapters.map((c, i) => `<li><a href="${id(i)}.xhtml">${c.title}</a></li>`).join('')}</ol></nav>`)],
    ['OEBPS/toc.ncx', `${xml}<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${chapters.map((c, i) => `<navPoint id="n${i}"><navLabel><text>${c.title}</text></navLabel><content src="${id(i)}.xhtml"/></navPoint>`).join('')}</navMap></ncx>`],
    ...chapters.map((c, i) => [`OEBPS/${id(i)}.xhtml`, page(c.title, `<h1>${c.title}</h1>${c.paragraphs.map((p) => `<p>${p}</p>`).join('')}`)]),
  ];
}

export const epub = (options) => zip(epubFiles(options));
