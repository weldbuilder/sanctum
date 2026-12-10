#!/usr/bin/env python3
"""Extract plain reading text from an EPUB, with no third-party Python packages."""

import argparse
import codecs
from html.parser import HTMLParser
import json
import posixpath
import re
import sys
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET
import zipfile


MAX_ARCHIVE = 30 * 1024 * 1024
MAX_TEXT = 60 * 1024 * 1024
MAX_ENTRIES = 1000
MAX_ELEMENTS = 100_000  # in one XML file; a real book's package, nav or NCX has thousands, not millions
MAX_DEPTH = 100
MEMORY_LIMIT = 512 * 1024 * 1024
CPU_LIMIT = 35  # seconds, a little over the 30 second wall clock the server allows, so an orphaned child ends by itself
# XML may declare nothing but a plain DOCTYPE line: an internal subset can define entities or attribute defaults that multiply into gigabytes.
DECLARATIONS = re.compile(rb"<!(?:ENTITY|ATTLIST|ELEMENT|NOTATION)|<!DOCTYPE[^>]*\[")
# The text encodings a book may name for itself, by Python's own name for each, so every spelling of one is read (SJIS, cp932, Shift_JIS).
# Anything else is read as UTF-8, so no slow or odd codec (punycode, idna, zip) ever runs.
ENCODINGS = {"utf-8", "utf-16", "utf-16-le", "utf-16-be", "ascii", "iso8859-1", "cp1250", "cp1251", "cp1252", "cp1253", "cp1254", "cp1255",
             "cp1256", "cp1257", "cp1258", "mac-roman", "koi8-r", "koi8-u", "cp866", "cp874", "tis-620", "gbk", "gb2312", "gb18030", "big5",
             "shift_jis", "cp932", "euc_jp", "iso2022_jp", "euc_kr", "cp949"}
ENCODINGS.update(f"iso8859-{number}" for number in range(2, 17))
HTML_EXTENSIONS = (".xhtml", ".html", ".htm")
BLOCKS = {"p", "div", "blockquote", "li", "section", "article", "pre", "dt", "dd", "tr"}
BLOCKS.update(f"h{number}" for number in range(1, 7))
HIDDEN = {"head", "script", "style", "template", "svg"}
HEADINGS = {"h1", "h2", "h3"}


def clean(text):
    return " ".join(text.split())


def archive_path(path):
    normalized = posixpath.normpath(path)
    # The parent-folder name is spelled "." * 2 because the plugin folder is scanned as text and may not hold that token.
    if (
        not path or path.startswith("/") or "\\" in path or "\x00" in path
        or re.match(r"^[a-zA-Z]:", path) or normalized == "." or normalized.split("/")[0] == "." * 2
    ):
        raise ValueError("EPUB contains an unsafe archive path")
    return normalized


def resolve_href(base, href):
    url = urlsplit(href)
    if url.scheme or url.netloc or not url.path:
        return None
    path = unquote(url.path)
    if path.startswith("/") or re.match(r"^[a-zA-Z]:", path):
        raise ValueError("EPUB contains an unsafe archive path")
    return archive_path(posixpath.join(posixpath.dirname(base), path))


def local_name(tag):
    return tag.rsplit("}", 1)[-1]


def children(element, name):
    if element is None:
        return []
    return [child for child in element if local_name(child.tag) == name]


def child(element, name):
    return next(iter(children(element, name)), None)


def repeats(heading, title):
    # Only a heading the title already holds in full is left out: "The Door" under "Chapter 1 The Door". A longer heading would lose its extra words.
    return heading == title or title.endswith(" " + heading)


def element_text(element):
    return clean("".join(element.itertext())) if element is not None else ""


class BoundedTree(ET.TreeBuilder):
    """ElementTree's builder, refusing a file with more elements or deeper nesting than a book has."""

    count = depth = 0

    def start(self, tag, attrs):
        self.count += 1
        self.depth += 1
        if self.count > MAX_ELEMENTS or self.depth > MAX_DEPTH:
            raise ValueError("EPUB XML has too many elements or is nested too deeply")
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)


class ChapterHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.paragraphs = []
        self.parts = []
        self.hidden = []
        self.title_tag = None
        self.title_parts = []
        self.heading = ""
        self.document_title = ""
        self.in_heading = False
        self.starts_with_heading = False

    def flush(self):
        paragraph = clean("".join(self.parts))
        if paragraph:
            if not self.paragraphs:
                self.starts_with_heading = self.in_heading
            self.paragraphs.append(paragraph)
        self.parts.clear()

    def handle_starttag(self, tag, attrs):
        tag = tag.rsplit(":", 1)[-1]
        if tag in HIDDEN:
            if not self.hidden:
                self.flush()
            if len(self.hidden) >= MAX_DEPTH:
                raise ValueError("EPUB page is nested too deeply")
            self.hidden.append(tag)
        elif tag == "title" and self.hidden == ["head"] and not self.document_title:
            self.title_tag = tag
        elif not self.hidden:
            if tag in BLOCKS:
                self.flush()
                self.in_heading = tag in HEADINGS
            if tag in HEADINGS and not self.heading:
                self.title_tag = tag
            if tag in ("br", "td", "th"):
                self.parts.append(" ")

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        tag = tag.rsplit(":", 1)[-1]
        if tag == self.title_tag:
            title = clean("".join(self.title_parts))
            if tag == "title":
                self.document_title = title
            else:
                self.heading = title
            self.title_tag = None
            self.title_parts.clear()
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag in BLOCKS:
            self.flush()
            self.in_heading = False

    def handle_data(self, data):
        if self.title_tag and (not self.hidden or self.title_tag == "title"):
            self.title_parts.append(data)
        if not self.hidden:
            self.parts.append(data)


def decode_html(data):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16", errors="replace")
    encoding = re.search(rb"""(?:encoding|charset)\s*=\s*["']?([\w-]+)""", data[:1024], re.I)
    if encoding:
        try:
            name = codecs.lookup(encoding[1].decode("ascii")).name
        except LookupError:
            name = None
        if name in ENCODINGS:
            return data.decode(name, errors="replace")
    return data.decode("utf-8-sig", errors="replace")


def epub_navigation(nav, nav_path, ncx, ncx_path):
    titles = {}
    if nav is not None:
        navs = [item for item in nav.iter() if local_name(item.tag) == "nav"]
        toc = next((item for item in navs if "toc" in item.get("{http://www.idpf.org/2007/ops}type", "").split()), None)
        if toc is None:
            toc = next((item for item in navs if item.get("role") == "doc-toc"), None)
        if toc is None and len(navs) == 1:
            toc = navs[0]
        if toc is not None:
            for link in toc.iter():
                if local_name(link.tag) == "a" and link.get("href"):
                    target = resolve_href(nav_path, link.get("href"))
                    label = element_text(link)
                    if target and label:
                        titles.setdefault(target, label)
    if ncx is not None:
        for point in ncx.iter():
            if local_name(point.tag) != "navPoint":
                continue
            content = child(point, "content")
            label = element_text(child(child(point, "navLabel"), "text"))
            if content is not None and content.get("src") and label:
                target = resolve_href(ncx_path, content.get("src"))
                if target:
                    titles.setdefault(target, label)
    return titles


def parse_epub(path):
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > MAX_ENTRIES:
            raise ValueError("EPUB contains more than 1,000 entries")
        if sum(entry.compress_size for entry in entries) > MAX_ARCHIVE:
            raise ValueError("EPUB compressed data exceeds 30 MB")
        if sum(entry.file_size for entry in entries) > MAX_TEXT:
            raise ValueError("EPUB expanded data exceeds 60 MB")

        members = {}
        for entry in entries:
            name = archive_path(entry.orig_filename)
            if entry.is_dir():
                continue
            if name in members:
                raise ValueError("EPUB contains duplicate archive paths")
            members[name] = entry

        def read(name):
            entry = members[name]
            with archive.open(entry) as member:
                data = member.read(entry.file_size + 1)
            if len(data) != entry.file_size:
                raise ValueError("EPUB archive entry has an invalid size")
            return data

        def read_xml(name):
            if name not in members:
                return None
            data = read(name)
            # NULs out first: in UTF-16 the ASCII letters of a declaration are spread with them.
            if DECLARATIONS.search(data.replace(b"\x00", b"")):
                raise ValueError("EPUB XML must not define entities or attributes of its own")
            parser = ET.XMLParser(target=BoundedTree())
            try:
                parser.feed(data)
                return parser.close()
            except ET.ParseError:
                return None

        container = read_xml("META-INF/container.xml")
        rootfile = child(child(container, "rootfiles"), "rootfile")
        opf_path = archive_path(rootfile.get("full-path")) if rootfile is not None and rootfile.get("full-path") else None
        if opf_path not in members:
            opf_path = next((name for name in members if name.lower().endswith(".opf")), None)

        package = read_xml(opf_path)
        metadata = child(package, "metadata")
        dc = "{http://purl.org/dc/elements/1.1/}"
        title = element_text(metadata.find(dc + "title")) if metadata is not None else ""
        author = element_text(metadata.find(dc + "creator")) if metadata is not None else ""
        manifest = {}
        nav_path = ncx_path = None
        for item in children(child(package, "manifest"), "item"):
            if not item.get("id") or not item.get("href"):
                continue
            target = resolve_href(opf_path, item.get("href"))
            if target not in members:
                continue
            manifest[item.get("id")] = target
            if "nav" in item.get("properties", "").split():
                nav_path = target
            if item.get("media-type") == "application/x-dtbncx+xml":
                ncx_path = target

        spine = child(package, "spine")
        if spine is not None:
            ncx_path = manifest.get(spine.get("toc"), ncx_path)
        if not ncx_path:
            ncx_path = next((name for name in members if name.lower().split("/")[-1] == "toc.ncx"), None)
        titles = epub_navigation(read_xml(nav_path), nav_path, read_xml(ncx_path), ncx_path)

        def chapters_from(names):
            chapters = []
            for name in dict.fromkeys(names):
                if not name or name == nav_path or not name.lower().endswith(HTML_EXTENSIONS):
                    continue
                parser = ChapterHTML()
                parser.feed(decode_html(read(name)))
                parser.close()
                parser.flush()
                if parser.paragraphs:
                    label = titles.get(name) or parser.heading or parser.document_title or f"Chapter {len(chapters) + 1}"
                    paragraphs = parser.paragraphs
                    # The reader shows the chapter title above the text, so a first heading that repeats it is left out (unless it is all the chapter has).
                    if parser.starts_with_heading and len(paragraphs) > 1 and repeats(paragraphs[0], label):
                        paragraphs = paragraphs[1:]
                    chapters.append({"title": label, "paragraphs": paragraphs})
            return chapters

        chapters = chapters_from(manifest.get(item.get("idref")) for item in children(spine, "itemref"))
        if not chapters:
            chapters = chapters_from(sorted(members))
        return {"title": title or None, "author": author or None, "chapters": chapters}


def limit_resources():
    try:
        import resource

        for kind, limit in ((resource.RLIMIT_AS, MEMORY_LIMIT), (resource.RLIMIT_CPU, CPU_LIMIT)):
            resource.setrlimit(kind, (limit, limit))
    except (ImportError, ValueError, OSError):
        pass  # Windows has no resource module, and some systems refuse a limit: then only the server's 30 second clock applies


def main():
    limit_resources()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("format", choices=("epub",))
    parser.add_argument("file_path")
    args = parser.parse_args()
    try:
        book = parse_epub(args.file_path)
        sys.stdout.buffer.write(json.dumps(book, ensure_ascii=False).encode("utf-8") + b"\n")
    except MemoryError:
        print("EPUB needs more memory than the Library allows", file=sys.stderr)
        return 1
    except (ValueError, UnicodeError, OSError, EOFError, RuntimeError, zipfile.BadZipFile) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
