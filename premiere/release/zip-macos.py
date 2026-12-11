"""Create a macOS delivery ZIP with an executable installer script."""
import sys
import zipfile
from pathlib import Path

directory = Path(sys.argv[1])
version = sys.argv[2]
with zipfile.ZipFile(directory / f'Bonk-{version}-macOS.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    for name in [f'Bonk-{version}-macos.zxp', 'Install-Bonk.command', 'READ-ME-FIRST.txt']:
        entry = zipfile.ZipInfo(name)
        entry.create_system = 3
        entry.external_attr = (0o100755 if name.endswith('.command') else 0o100644) << 16
        content = (directory / name).read_bytes()
        if name.endswith('.command'):
            content = content.replace(b'\r\n', b'\n')
        archive.writestr(entry, content, compress_type=zipfile.ZIP_DEFLATED)
