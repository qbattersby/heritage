/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { computeKinships, type KinPerson, type KinUnion } from '../../lib/kinship';

self.onmessage = ({ data }: MessageEvent<{ selfId: string; persons: KinPerson[]; unions: KinUnion[] }>) => {
  self.postMessage(computeKinships(data.selfId, data.persons, data.unions));
};
