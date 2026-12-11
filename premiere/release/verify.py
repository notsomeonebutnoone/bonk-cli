"""Inspect customer artifacts and smoke-test the isolated Windows payload."""
import hashlib
import json
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[2]
downloads = root / 'release' / 'downloads'
manifest = (root / 'premiere' / 'panel' / 'CSXS' / 'manifest.xml').read_text()
version = re.search(r'ExtensionBundleVersion="(\d+\.\d+\.\d+)"', manifest).group(1)
for package in downloads.glob('*.zxp'):
    with zipfile.ZipFile(package) as archive:
        names = archive.namelist()
        assert 'META-INF/signatures.xml' in names
        assert not any(n.endswith(('.p12', '.pem')) or 'cookies.txt' in n or 'signing.json' in n for n in names)
        assert all(not n.startswith(('/', '\\')) and '..' not in Path(n).parts for n in names)
        config = json.loads(archive.read('config.json'))
        assert config['packaged'] is True
        assert 'cwd' not in config and 'worker' not in config
        for key, relative in config['runtimes'].items():
            assert hashlib.sha256(archive.read(relative)).hexdigest() == config['runtimeHashes'][key]
        for name in names:
            if name.endswith(('.js', '.json', '.html')):
                content = archive.read(name)
                assert b'Users\\Admin' not in content and b'Users/Admin' not in content
        print(package.name + ': signature present, runtime hashes match, no private build data')
        if 'windows' in package.name:
            with tempfile.TemporaryDirectory(prefix='bonk-package-smoke-') as temp:
                archive.extractall(temp)
                folder = Path(temp)
                runtime = folder / config['runtimes']['win32-x64']
                print('Bundled runtime:', subprocess.check_output([runtime, '--version'], text=True).strip())
                process = subprocess.Popen([runtime, folder / 'worker' / 'premiere-worker.js'],
                    cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                try:
                    ready = json.loads(process.stdout.readline())
                    assert ready['type'] == 'ready'
                    process.stdin.write(json.dumps({'action': 'start', 'urls': 'file:///not-allowed', 'outDir': temp}) + '\n')
                    process.stdin.flush()
                    error = json.loads(process.stdout.readline())
                    assert error['type'] == 'error' and 'http' in error['message']
                    process.stdin.write('cancel\n')
                    process.stdin.flush()
                    process.wait(timeout=15)
                    assert process.returncode == 0
                    print('Isolated worker: starts without Node/npm/repository dependencies and handles commands')
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.wait()
                    process.stdin.close()
                    process.stdout.close()
                    process.stderr.close()

exe = downloads / f'Bonk-{version}-Windows-Setup.exe'
subprocess.run([exe, '/verify-payload'], check=True, timeout=30)
print('Windows setup: embedded package checksum verified without installing')
with zipfile.ZipFile(downloads / f'Bonk-{version}-macOS.zip') as archive:
    assert archive.read(f'Bonk-{version}-macos.zxp') == (downloads / f'Bonk-{version}-macos.zxp').read_bytes()
    script = archive.getinfo('Install-Bonk.command')
    assert script.external_attr >> 16 & 0o111 == 0o111
    assert b'\r\n' not in archive.read(script)
print('macOS delivery ZIP: installer executable permissions and line endings verified')
for line in (downloads / 'SHA256SUMS.txt').read_text().splitlines():
    expected, name = line.split('  ', 1)
    assert hashlib.sha256((downloads / name).read_bytes()).hexdigest() == expected, name
print('All customer download checksums match')
