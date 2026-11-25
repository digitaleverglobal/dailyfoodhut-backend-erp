// Integration check using a temporary directory; no database or .env needed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-check-'));
process.env.UPLOAD_DIR = dir;
const express = require('express');
const uploads = require('../app/middlewares/upload');
const { uploadDir, getUploadedFilePath } = require('../app/config/uploads');
const app = express();
app.use('/images', express.static(uploadDir));
const cases = {
  uploadSingle: ['image'],
  uploadFile: ['file'],
  uploadPdf: ['file'],
  uploadUserDocuments: ['image', 'cv'],
  uploadMultiple: ['gallery_images', 'gallery_images'],
};
for (const name of Object.keys(cases)) {
  app.post('/' + name, uploads[name], (req, res) => {
    const files = req.file ? [req.file] : Array.isArray(req.files) ? req.files : Object.values(req.files).flat();
    res.json(files.map(getUploadedFilePath));
  });
}
const server = app.listen(0, '127.0.0.1', async () => {
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [name, fields] of Object.entries(cases)) {
      const form = new FormData();
      for (const field of fields) {
        form.append(field, new Blob(['upload test bytes'], { type: 'application/pdf' }), 'test.pdf');
      }
      const response = await fetch(base + '/' + name, { method: 'POST', body: form });
      assert.equal(response.status, 200);
      for (const publicPath of await response.json()) {
        assert.match(publicPath, /^images\/[^/]+\.pdf$/);
        assert.ok(fs.existsSync(path.join(dir, path.basename(publicPath))));
        const download = await fetch(base + '/' + publicPath);
        assert.equal(download.status, 200);
        assert.equal(await download.text(), 'upload test bytes');
      }
    }
    assert.equal(getUploadedFilePath(undefined), undefined);
    console.log('PASS: all five upload handlers save externally and serve through /images.');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
server.on('error', (error) => {
  fs.rmSync(dir, { recursive: true, force: true });
  console.error(error);
  process.exitCode = 1;
});
