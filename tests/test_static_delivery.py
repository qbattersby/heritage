"""Check that compression stays limited to public browser bundles."""
import gzip
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

APP = Path(__file__).resolve().parents[1] / 'application/apps/heritage-app'


class StaticDelivery(unittest.TestCase):
    def test_bundle_boundary(self):
        config = (APP / 'nginx.conf').read_text()
        pattern, body = next((pattern, body) for pattern, body in
                             re.findall(r'location ~ "([^"]+)" \{([^{}]+)\}', config)
                             if 'gzip_static on;' in body)
        for path in ('/assets/index-Cv0WQJx_.js', '/assets/TreeReview-CS1Jptzb.css',
                     '/assets/kinship.worker-CS2-0QX3.js'):
            self.assertRegex(path, pattern)
        for path in ('/', '/index.html', '/graphql', '/api/auth/me', '/api/media/index-12345678.js',
                     '/trees/index-12345678.css', '/assets/ocr-core.js', '/assets/ocr-worker.js',
                     '/assets/ocr-eng.bin', '/assets/places-12345678.bin', '/assets/photo-12345678.webp',
                     '/assets/index-12345678.js.gz', '/assets/extra/index-12345678.js'):
            self.assertNotRegex(path, pattern)
        self.assertIn('try_files $uri =404;', body)
        self.assertIn('gzip_static on;', body)
        self.assertIn('gzip_vary on;', body)
        self.assertIn('gzip_proxied any;', body)
        self.assertNotIn('proxy_pass', body)
        self.assertNotIn('add_header', body)  # Inherit all server security and cache headers.
        self.assertNotIn('gzip_static on;', config.replace(body, ''))

    @unittest.skipUnless(shutil.which('node'), 'The application build uses Node.js')
    def test_build_generates_matching_gzip_siblings(self):
        recipe = (APP / 'Dockerfile').read_text().replace('\\\n', '')
        command, = re.findall(r"^RUN node -e '([^']+)'", recipe, re.M)
        bundles = {'index-Cv0WQJx_.js', 'TreeReview-CS1Jptzb.css', 'kinship.worker-CS2-0QX3.js'}
        others = {'ocr-core.js', 'ocr-worker.js', 'ocr-eng.bin', 'photo-12345678.webp', 'index.js'}
        content = b'const example = "Hello";\n' * 100
        with tempfile.TemporaryDirectory() as folder:
            assets = Path(folder) / 'apps/heritage-app/dist/assets'
            assets.mkdir(parents=True)
            for name in bundles | others:
                (assets / name).write_bytes(content)
            subprocess.run(['node', '-e', command], cwd=folder, check=True)
            self.assertEqual({p.stem for p in assets.glob('*.gz')}, bundles)
            for name in bundles:
                self.assertEqual((assets / name).read_bytes(), content)
                self.assertEqual(gzip.decompress((assets / (name + '.gz')).read_bytes()), content)
