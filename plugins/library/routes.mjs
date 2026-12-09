// The Library's routes, mounted by the plugin loader at /api/plugins/library behind the session check.
import { dirname, join, resolve } from 'node:path';
import * as journal from './journal.mjs';
import * as library from './storage.mjs';

const mutating = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const formTypes = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']);
const UPLOAD_LIMIT = '5mb';

function decodedHeader(req, name) {
  const value = req.get(name);
  if (value === undefined) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    throw library.libraryError(400, `The ${name} header is not valid text.`);
  }
}

export default (api) => {
  const router = api.Router();
  // Each tenant keeps its books beside its own database; `api.config` answers for the tenant asking.
  const dir = () => join(dirname(resolve(api.config.server.db_path)), 'library');
  const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
  const json = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Send the body as application/json.' }));

  let uploading = false;
  const oneUploadAtATime = (req, res, next) => {
    if (uploading) return res.status(429).json({ error: 'Another upload is in progress. Try again in a moment.' });
    uploading = true;
    const release = () => { uploading = false; };
    req.once('aborted', release);
    res.once('close', release);
    next();
  };
  const textBook = (req, res, next) => {
    const type = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (!type || formTypes.has(type)) return res.status(415).json({ error: 'Send the file itself as the body, not a form.' });
    try {
      res.locals.filename = decodedHeader(req, 'X-Filename');
      library.bookFile(res.locals.filename);
    } catch (error) {
      return next(error);
    }
    next();
  };

  router.use((req, res, next) => {
    if (mutating.has(req.method) && String(req.get('sec-fetch-site') || '').toLowerCase() === 'cross-site') {
      return res.status(403).json({ error: 'Requests from another site are refused.' });
    }
    next();
  });

  router.post('/upload', textBook, oneUploadAtATime, api.express.raw({ type: '*/*', limit: UPLOAD_LIMIT }), route(async (req, res) => {
    const book = await library.ingestBook(dir(), {
      filename: res.locals.filename,
      title: decodedHeader(req, 'X-Title'),
      author: decodedHeader(req, 'X-Author'),
      buffer: req.body,
    });
    res.status(201).json({ book });
  }));

  router.get('/journal', route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ pages: await journal.list(dir()) });
  }));
  router.post('/journal/:id/replies', json, route(async (req, res) => {
    res.status(201).json({ page: await journal.addReply(dir(), req.params.id, req.body) });
  }));

  router.get('/books', route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ books: await library.listBooks(dir(), api.log) });
  }));
  router.get('/books/:id', route(async (req, res) => {
    res.json({ book: await library.getBook(dir(), req.params.id) });
  }));
  router.get('/books/:id/chapters/:index', route(async (req, res) => {
    const chapter = await library.getChapter(dir(), req.params.id, req.params.index);
    if (!chapter) return res.status(404).json({ error: 'The book has no such chapter.' });
    res.json({ chapter });
  }));
  router.put('/books/:id/progress', json, route(async (req, res) => {
    res.json({ progress: await library.updateProgress(dir(), req.params.id, req.body) });
  }));
  router.patch('/books/:id/meta', json, route(async (req, res) => {
    res.json({ book: await library.updateBookMeta(dir(), req.params.id, req.body) });
  }));
  router.post('/books/:id/bookmarks', json, route(async (req, res) => {
    const { entry, entries } = await library.addBookmark(dir(), req.params.id, req.body);
    res.status(201).json({ bookmark: entry, bookmarks: entries });
  }));
  router.delete('/books/:id/bookmarks/:entryId', route(async (req, res) => {
    res.json({ bookmarks: await library.deleteBookmark(dir(), req.params.id, req.params.entryId) });
  }));
  router.post('/books/:id/notes', json, route(async (req, res) => {
    const { entry, entries } = await library.addNote(dir(), req.params.id, req.body);
    res.status(201).json({ note: entry, notes: entries });
  }));
  router.delete('/books/:id/notes/:entryId', route(async (req, res) => {
    res.json({ notes: await library.deleteNote(dir(), req.params.id, req.params.entryId) });
  }));
  router.delete('/books/:id', route(async (req, res) => {
    await library.deleteBook(dir(), req.params.id);
    res.json({ ok: true });
  }));

  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.too.large') return res.status(413).json({ error: `The file is over the ${UPLOAD_LIMIT.toUpperCase().replace('MB', ' MB')} limit.` });
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) api.log('library request failed', error);
    res.status(status).json({ error: status === 500 ? 'The library could not do that.' : error.message });
  });
  return router;
};
