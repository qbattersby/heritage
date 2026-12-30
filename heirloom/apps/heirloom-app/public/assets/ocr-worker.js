// Heritage, 2026-12-30. AGPL-3.0-only.
// One job per dedicated worker. Only the selected language and the LSTM core
// are loaded. No image URL, record ID or credentials are sent to the worker.
self.onmessage = async ({ data: { language, image } }) => {
  try {
    if (!['eng', 'fra'].includes(language) || !(image instanceof ArrayBuffer)) throw Error();
    importScripts('./ocr-core.js');
    const unpack = async name => {
      const res = await fetch(name, { credentials: 'omit', redirect: 'error', mode: 'same-origin' });
      if (!res.ok) throw Error();
      return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    };
    const [wasmBinary, dictionary] = await Promise.all([
      unpack('./ocr-core.bin'), unpack('./ocr-' + language + '.bin'),
    ]);
    const core = await TesseractCore({
      wasmBinary,
      TesseractProgress(percent) { self.postMessage({ percent }); },
      printErr() {},
    });
    core.FS.writeFile('/' + language + '.traineddata', new Uint8Array(dictionary));
    core.FS.writeFile('/input', new Uint8Array(image));
    const api = new core.TessBaseAPI();
    if (api.Init(null, language, 1, undefined) !== 0 || api.SetImageFile(1, 0) !== 0) throw Error();
    api.Recognize(null);
    const text = api.GetUTF8Text().trim();
    api.End();
    self.postMessage({ text });
  } catch {
    self.postMessage({ failed: true });
  } finally {
    self.close();
  }
};
