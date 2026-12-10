library: the person's shelf of books, read in the app. Text (.txt) and Markdown (.md) books only for now; EPUB and PDF are not supported yet.

The person has a Library page (the Library tab): they upload a book, read it chapter by chapter, and keep progress, bookmarks and margin notes. Notes are marked `person` or `companion` and shown by the names set in Settings. There is no `res library` verb and no route for you yet; reading together is a later step.

The routes below answer the person's signed-in session and are listed so you know what the shelf holds. Under /api/plugins/library: GET /books (the shelf), GET /books/:id and /books/:id/chapters/:index (a book, then one chapter), PUT /books/:id/progress, POST /books/:id/bookmarks and /notes. A note may answer another with `replyTo`. Today the author is whatever the page sends; your own door to write as `companion` comes later.

Books are kept beside the app's database, in a `library` folder. A book may be up to 5 MB and 3000 chapters; a note up to 4000 characters, a quote 1000, a bookmark label and a title 200.
