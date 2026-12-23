"""Downloads, and a read-only, seekable file over HTTP range requests (so
pyarrow can read just the footer and the column chunks it needs from a remote
Parquet file)."""

from __future__ import annotations

import io
import sys
from pathlib import Path

import httpx

USER_AGENT = "cars.dont.fit data build (https://cars.dont.fit)"


def download(url: str, path: Path) -> Path:
    """`url` to `path`, once: an existing `path` is kept. Streams to `.part`, then renames."""
    if path.exists():
        return path
    print(f"downloading {url}", file=sys.stderr)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    with httpx.stream("GET", url, headers={"User-Agent": USER_AGENT}, timeout=600, follow_redirects=True) as r:
        r.raise_for_status()
        with tmp.open("wb") as f:
            for chunk in r.iter_bytes():
                f.write(chunk)
    tmp.rename(path)
    return path


class HttpFile(io.RawIOBase):
    def __init__(self, url: str, block: int = 8 << 20):
        self.url = url
        self.block = block
        self.client = httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=120, follow_redirects=True)
        res = self.client.head(url)
        res.raise_for_status()
        self.size = int(res.headers["content-length"])
        self.pos = 0
        self.blocks: dict[int, bytes] = {}
        self.requests = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        self.pos = {io.SEEK_SET: 0, io.SEEK_CUR: self.pos, io.SEEK_END: self.size}[whence] + offset
        return self.pos

    def _fetch(self, start: int, end: int) -> bytes:
        self.requests += 1
        res = self.client.get(self.url, headers={"Range": f"bytes={start}-{end - 1}"})
        res.raise_for_status()
        if res.status_code != 206:
            raise ValueError(f"{self.url}: expected 206 Partial Content, got {res.status_code}")
        return res.content

    def read(self, n: int = -1) -> bytes:
        end = self.size if n < 0 else min(self.size, self.pos + n)
        if end <= self.pos:
            return b""
        # Big reads (column chunks) go straight through; small ones are served from cached blocks.
        if end - self.pos >= self.block:
            out = self._fetch(self.pos, end)
        else:
            parts = []
            for b in range(self.pos // self.block, (end - 1) // self.block + 1):
                if b not in self.blocks:
                    self.blocks[b] = self._fetch(b * self.block, min(self.size, (b + 1) * self.block))
                parts.append(self.blocks[b])
            data = b"".join(parts)
            off = self.pos - (self.pos // self.block) * self.block
            out = data[off:off + end - self.pos]
        self.pos = end
        return out

    def readinto(self, buf) -> int:
        data = self.read(len(buf))
        buf[:len(data)] = data
        return len(data)
