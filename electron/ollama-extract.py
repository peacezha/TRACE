"""Verify the pinned portable runtime and extract it into a new staging directory."""

import errno
import hashlib
from pathlib import Path, PureWindowsPath
import stat
import sys
import zipfile


def copy_chunks(source, write, phase, done, total):
    # Keep memory bounded even for the >600 MB CUDA DLLs.
    while chunk := source.read(1024 * 1024):
        done += len(chunk)
        if done > total:
            raise ValueError("Oversized runtime")
        write(chunk)
        if done == total or done // 16777216 != (done - len(chunk)) // 16777216:
            print(phase, done, flush=True)
    return done


def member_path(entry, destination):
    name = entry.orig_filename
    parts = name.removesuffix("/").split("/")
    kind = stat.S_IFMT(entry.external_attr >> 16)
    if (name != entry.filename or "\\" in name or ":" in name
            or any(not p or p.endswith((".", " ")) or PureWindowsPath(p).is_reserved() for p in parts)
            or (name != "ollama.exe" and name != "lib/" and not name.startswith("lib/ollama/"))
            or kind not in (0, stat.S_IFREG, stat.S_IFDIR)
            or entry.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError("Unsafe archive entry")
    target = destination.joinpath(*parts)
    if not target.resolve().is_relative_to(destination):
        raise ValueError("Unexpected extraction path")
    return target


def install(archive, directory, expected_digest, size, unpacked):
    destination = Path(directory).resolve(strict=True)
    # Hash and extract through the same open handle, without reopening a path
    # that could have been replaced between verification and extraction.
    with open(archive, "rb") as source:
        digest = hashlib.sha256()
        done = copy_chunks(source, digest.update, "verify", 0, size)
        if done != size or digest.hexdigest() != expected_digest:
            return 2
        with zipfile.ZipFile(source) as package:
            if sum(entry.file_size for entry in package.infolist()) != unpacked:
                raise ValueError("Unexpected uncompressed size")
            done = 0
            print("extract", 0, flush=True)
            for entry in package.infolist():
                target = member_path(entry, destination)
                if entry.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.open(entry) as reader, target.open("xb") as writer:
                    done = copy_chunks(reader, writer.write, "extract", done, unpacked)
            if done != unpacked:
                raise ValueError("Incomplete extraction")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(install(*sys.argv[1:4], int(sys.argv[4]), int(sys.argv[5])))
    except OSError as error:
        sys.exit(4 if error.errno == errno.ENOSPC else 3)
    except (ValueError, zipfile.BadZipFile):
        sys.exit(3)
