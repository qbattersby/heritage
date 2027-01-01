"""Synthetic regression for loading the runnable child OCI layout into Docker."""
import json
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import images
import pulled_images
import release_build
import release_oci
from test_release_images_oci import MT_MANIFEST, ReleaseFixture


class ReleaseLoadTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.fixture = ReleaseFixture(root)
        self.part, self.arch = 'api', 'amd64'
        self.info = self.fixture.layouts[(f'linux/{self.arch}', self.part)]
        self.layout = self.info['dir']
        self.manifest = self.info['manifest_desc']['digest']
        self.config = self.info['config_desc']['digest']
        self.ref = images.tag(self.part, self.fixture.source_sha)
        self.descriptor = release_oci.child(
            self.layout, self.part, self.arch, self.fixture.source_sha,
            self.fixture.tag, self.fixture.commit)
        self.original = json.loads(json.dumps(self.descriptor))
        self.manifest_doc = json.loads(
            (self.info['blobs'] / self.manifest[7:]).read_bytes())

    def image_info(self, *, containerd):
        labels = self.fixture.labels(self.part)
        info = {'Os': 'linux', 'Architecture': self.arch, 'Config': {'Labels': labels},
                'ConfigID': self.config, 'ConfigId': self.config}
        if containerd:
            return {**info, 'Id': self.manifest, 'Descriptor': {
                'mediaType': MT_MANIFEST, 'digest': self.manifest}}
        return {**info, 'Id': self.config}

    def load_annotations(self, tar_path):
        with tarfile.open(tar_path, mode='r:') as tar:
            index = json.loads(tar.extractfile('index.json').read())
            self.assertEqual(len(index['manifests']), 1)
            descriptor = index['manifests'][0]
            annotations = descriptor['annotations']
            self.assertEqual(annotations['org.opencontainers.image.ref.name'], self.ref)
            self.assertEqual(annotations['io.containerd.image.name'], 'docker.io/' + self.ref)
            self.assertEqual(descriptor['digest'], self.manifest)
            self.assertEqual(descriptor['mediaType'], self.original['mediaType'])
            self.assertEqual(descriptor['platform'], self.original['platform'])
            self.assertEqual(descriptor['size'], self.original['size'])
            expected = [{
                'Config': f'blobs/sha256/{self.config[7:]}',
                'RepoTags': [self.ref],
                'Layers': [f"blobs/sha256/{layer['digest'][7:]}"
                           for layer in self.manifest_doc['layers']],
            }]
            manifest_bytes = tar.extractfile('manifest.json').read()
            self.assertEqual(json.loads(manifest_bytes), expected)
            self.assertEqual(manifest_bytes, json.dumps(
                expected, separators=(',', ':'), sort_keys=True).encode('utf-8'))
            names = set(tar.getnames())
            blob_paths = {f'blobs/sha256/{self.manifest[7:]}',
                          f'blobs/sha256/{self.config[7:]}'}
            blob_paths.update(f"blobs/sha256/{layer['digest'][7:]}"
                              for layer in self.manifest_doc['layers'])
            self.assertEqual(names, {
                'blobs', 'blobs/sha256', 'oci-layout', 'index.json',
                'manifest.json'} | blob_paths)
            for path in blob_paths:
                self.assertEqual(
                    tar.extractfile(path).read(),
                    (self.info['blobs'] / path.rsplit('/', 1)[1]).read_bytes())
            self.assertNotIn(
                f"blobs/sha256/{self.info['attestation_desc']['digest'][7:]}", names)

    def set_manifest_layers(self, layers):
        manifest = {**self.manifest_doc, 'layers': layers}
        manifest_data = json.dumps(
            manifest, separators=(',', ':'), sort_keys=True).encode('utf-8')
        descriptor = self.fixture.blob(self.info['blobs'], manifest_data)
        self.manifest_doc = manifest
        self.manifest = descriptor['digest']
        self.descriptor = {**self.descriptor, 'digest': self.manifest,
                           'size': descriptor['size']}
        self.original = json.loads(json.dumps(self.descriptor))

    def run_load(self, inspect):
        calls = []

        def docker(*args):
            calls.append(args)
            if args[0] == 'load':
                self.load_annotations(args[2])
            return ''

        with patch.object(pulled_images, '_docker', side_effect=docker), \
                patch.object(pulled_images, '_inspect', side_effect=inspect):
            result = release_build._load_child(
                self.layout, self.descriptor, self.part, self.arch,
                self.fixture.source_sha, self.fixture.commit, self.fixture.tag)
        self.assertEqual(result, (self.manifest, self.config))
        self.assertEqual(self.descriptor, self.original)
        self.assertEqual(self.descriptor['annotations'], self.original['annotations'])
        self.assertNotIn('io.containerd.image.name', self.descriptor['annotations'])
        return calls

    def test_manifest_json_preserves_layer_order_and_duplicates(self):
        first = self.manifest_doc['layers'][0]
        second = {'mediaType': first['mediaType'],
                  **self.fixture.blob(self.info['blobs'], b'synthetic second layer')}
        self.set_manifest_layers([second, first, second])
        calls = self.run_load(lambda ref: self.image_info(containerd=True))
        self.assertEqual([call[0] for call in calls], ['load'])

    def test_containerd_load_uses_both_annotations_without_tag(self):
        blobs = {path.name: path.read_bytes() for path in self.info['blobs'].iterdir()}
        seen = []

        def inspect(ref):
            seen.append(ref)
            return self.image_info(containerd=True)

        calls = self.run_load(inspect)
        self.assertEqual(seen, [self.ref])
        self.assertEqual([call[0] for call in calls], ['load'])
        self.assertEqual({path.name: path.read_bytes()
                          for path in self.info['blobs'].iterdir()}, blobs)

    def test_classic_fallback_inspects_config_and_tags_exact_config_id(self):
        seen = []

        def inspect(ref):
            seen.append(ref)
            return None if ref == self.ref else self.image_info(containerd=False)

        calls = self.run_load(inspect)
        self.assertEqual(seen, [self.ref, self.config])
        self.assertEqual([call[0] for call in calls], ['load', 'tag'])
        self.assertEqual(calls[1], ('tag', self.config, self.ref))


if __name__ == '__main__':
    unittest.main()
